import { CerberusCache } from "./CerberusCache";
import type { Key } from "./types";
import type { Store, KeyLocker } from "./interfaces";
import { MemoryStore } from "./stores/MemoryStore";

/** Minimal Store fake for tests */
class FakeStore implements Store {
  private map = new Map<Key, unknown>();

  async get<T>(key: Key): Promise<{ hit: boolean; value: T }> {
    if (this.map.has(key)) {
      return { hit: true, value: this.map.get(key) as T };
    }
    // value is ignored when hit=false in your code
    return { hit: false, value: undefined as unknown as T };
  }
  async set<T>(key: Key, value: T): Promise<void> {
    this.map.set(key, value);
  }
  async delete(key: Key): Promise<void> {
    this.map.delete(key);
  }

  // helpers for assertions
  has(key: Key) {
    return this.map.has(key);
  }
  getRaw<T>(key: Key): T | undefined {
    return this.map.get(key) as T | undefined;
  }
}

/** Microtask flush helper for “fire-and-forget” background refresh */
const flush = () => new Promise<void>((resolve) => setImmediate(() => resolve()));

describe("CerberusCache", () => {
  test("fresh hit: returns fresh value and does not call fetcher", async () => {
    const fresh = new FakeStore();
    const stale = new FakeStore();
    const dead = new FakeStore();

    await fresh.set("k", "fresh-val");
    const fetcher = jest.fn();

    const cache = new CerberusCache({ freshStore: fresh, staleStore: stale, deadStore: dead });

    const v = await cache.get("k", fetcher);
    expect(v).toBe("fresh-val");
    expect(fetcher).not.toHaveBeenCalled();
  });

  test("stale hit: serves stale immediately and triggers background refresh that updates caches", async () => {
    const fresh = new FakeStore();
    const stale = new FakeStore();
    const dead = new FakeStore();

    await stale.set("k", "stale-val");

    const fetcher = jest.fn(async () => "refreshed-val");
    const cache = new CerberusCache({ freshStore: fresh, staleStore: stale, deadStore: dead });

    const v = await cache.get("k", fetcher);
    expect(v).toBe("stale-val");
    // allow background task to run
    await flush();

    // After refresh, set() writes to fresh and stale, deletes dead
    expect(fresh.getRaw("k")).toBe("refreshed-val");
    expect(stale.getRaw("k")).toBe("refreshed-val");
    expect(dead.has("k")).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test("dead hit: serves dead immediately and triggers background refresh (success path)", async () => {
    const fresh = new FakeStore();
    const stale = new FakeStore();
    const dead = new FakeStore();

    await dead.set("k", "dead-val");

    const fetcher = jest.fn(async () => "refreshed-val");
    const cache = new CerberusCache({ freshStore: fresh, staleStore: stale, deadStore: dead });

    const v = await cache.get("k", fetcher);
    expect(v).toBe("dead-val");

    await flush();

    expect(fresh.getRaw("k")).toBe("refreshed-val");
    expect(stale.getRaw("k")).toBe("refreshed-val");
    expect(dead.has("k")).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test("stale hit with fetch failure: copies stale to dead if dead is empty", async () => {
    const fresh = new FakeStore();
    const stale = new FakeStore();
    const dead = new FakeStore();

    await stale.set("k", "stale-val");
    // ensure dead has no value so copyToDeadCache can copy
    const fetcher = jest.fn(async () => {
      throw new Error("boom");
    });

    const cache = new CerberusCache({ freshStore: fresh, staleStore: stale, deadStore: dead });

    const v = await cache.get("k", fetcher);
    expect(v).toBe("stale-val");

    await flush();

    // copyToDeadCache should have copied stale value into dead
    expect(dead.getRaw("k")).toBe("stale-val");
    // fresh should not be updated on failure
    expect(fresh.has("k")).toBe(false);
  });

  test("dead hit with fetch failure: returns dead; no stale->dead copy (dead already populated)", async () => {
    const fresh = new FakeStore();
    const stale = new FakeStore();
    const dead = new FakeStore();

    await dead.set("k", "dead-val");
    const fetcher = jest.fn(async () => {
      throw new Error("boom");
    });

    const cache = new CerberusCache({ freshStore: fresh, staleStore: stale, deadStore: dead });

    const v = await cache.get("k", fetcher);
    expect(v).toBe("dead-val");

    await flush();

    // dead remains as is; no promotion since refresh failed
    expect(dead.getRaw("k")).toBe("dead-val");
    expect(fresh.has("k")).toBe(false);
    expect(stale.has("k")).toBe(false);
  });

  test("cold miss (no caches): fetcher called; returns fresh; stores to fresh+stale; dead remains empty", async () => {
    const fresh = new FakeStore();
    const stale = new FakeStore();
    const dead = new FakeStore();

    const fetcher = jest.fn(async () => "fresh-val");
    const cache = new CerberusCache({ freshStore: fresh, staleStore: stale, deadStore: dead });

    const v = await cache.get("k", fetcher);

    expect(v).toBe("fresh-val"); // returns fetched value
    expect(fresh.getRaw("k")).toBe("fresh-val");
    expect(stale.getRaw("k")).toBe("fresh-val");
    expect(dead.has("k")).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test("dead present: returns dead immediately; background refresh updates fresh+stale and clears dead", async () => {
    const fresh = new FakeStore();
    const stale = new FakeStore();
    const dead = new FakeStore();
    await dead.set("k", "old-dead");

    const fetcher = jest.fn(async () => "refreshed-val");
    const cache = new CerberusCache({ freshStore: fresh, staleStore: stale, deadStore: dead });

    // Immediate response is the dead value
    const v = await cache.get("k", fetcher);
    expect(v).toBe("old-dead");

    // Let background refresh complete
    await flush();

    // After successful refresh, fresh+stale updated and dead cleared
    expect(fresh.getRaw("k")).toBe("refreshed-val");
    expect(stale.getRaw("k")).toBe("refreshed-val");
    expect(dead.has("k")).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test("set(): writes to fresh and stale, deletes dead", async () => {
    const fresh = new FakeStore();
    const stale = new FakeStore();
    const dead = new FakeStore();
    await dead.set("k", "old-dead");

    const cache = new CerberusCache({ freshStore: fresh, staleStore: stale, deadStore: dead });
    await cache.set("k", "v");

    expect(fresh.getRaw("k")).toBe("v");
    expect(stale.getRaw("k")).toBe("v");
    expect(dead.has("k")).toBe(false);
  });

  test("delete(): removes key from all stores", async () => {
    const fresh = new FakeStore();
    const stale = new FakeStore();
    const dead = new FakeStore();
    await fresh.set("k", "f");
    await stale.set("k", "s");
    await dead.set("k", "d");

    const cache = new CerberusCache({ freshStore: fresh, staleStore: stale, deadStore: dead });
    await cache.delete("k");

    expect(fresh.has("k")).toBe(false);
    expect(stale.has("k")).toBe(false);
    expect(dead.has("k")).toBe(false);
  });

  test("lock: background refresh is skipped if lockKey returns false", async () => {
    const fresh = new FakeStore();
    const stale = new FakeStore();
    const dead = new FakeStore();
    await stale.set("k", "stale-val");

    const keyLocker: KeyLocker = {
      async lockKey() {
        return false; // someone else refreshing -> skip
      },
      async releaseKey() {
        // should not be called
      },
    };

    const fetcher = jest.fn(async () => "refreshed-val");
    const cache = new CerberusCache({
      freshStore: fresh,
      staleStore: stale,
      deadStore: dead,
      keyLocker,
    });

    const v = await cache.get("k", fetcher);
    expect(v).toBe("stale-val");
    await flush();

    // No refresh happened because lock was not acquired
    expect(fetcher).not.toHaveBeenCalled();
    expect(fresh.has("k")).toBe(false);
  });

  test("lock: releaseKey is called on success", async () => {
    const fresh = new FakeStore();
    const stale = new FakeStore();
    const dead = new FakeStore();
    await stale.set("k", "stale-val");

    const releaseKey = jest.fn(async () => {});
    const keyLocker: KeyLocker = {
      async lockKey() {
        return true;
      },
      releaseKey,
    };

    const fetcher = jest.fn(async () => "refreshed-val");
    const cache = new CerberusCache({
      freshStore: fresh,
      staleStore: stale,
      deadStore: dead,
      keyLocker,
    });

    await cache.get("k", fetcher);
    await flush();

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(releaseKey).toHaveBeenCalledWith("k");
  });

  test("lock: releaseKey is called on failure", async () => {
    const fresh = new FakeStore();
    const stale = new FakeStore();
    const dead = new FakeStore();
    await stale.set("k", "stale-val");

    const releaseKey = jest.fn(async () => {});
    const keyLocker: KeyLocker = {
      async lockKey() {
        return true;
      },
      releaseKey,
    };

    const fetcher = jest.fn(async () => {
      throw new Error("boom");
    });

    const cache = new CerberusCache({
      freshStore: fresh,
      staleStore: stale,
      deadStore: dead,
      keyLocker,
    });

    await cache.get("k", fetcher);
    await flush();

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(releaseKey).toHaveBeenCalledWith("k");
  });

  test("copyToDeadCache failure: refresh fails, copying stale→dead throws, flow remains stable", async () => {
    // Fake store that can throw on set (to simulate dead.set() failure)
    class FaultySetStore extends FakeStore {
      constructor(private readonly failOnKey: Key) {
        super();
      }
      async set<T>(key: Key, value: T): Promise<void> {
        if (key === this.failOnKey) {
          throw new Error("dead-set-failure");
        }
        return super.set(key, value);
      }
    }

    const key = "k";
    const fresh = new FakeStore();
    const stale = new FakeStore();
    // Dead store fails when copyToDeadCache tries to write
    const dead = new FaultySetStore(key);

    // Prepare: stale has value, dead is empty
    await stale.set(key, "stale-val");

    // Fetcher fails → triggers copyToDeadCache, which will fail on dead.set()
    const fetcher = jest.fn(async () => {
      throw new Error("fetch-failure");
    });

    const cache = new CerberusCache({ freshStore: fresh, staleStore: stale, deadStore: dead });

    // Stale hit path: should return stale immediately (no throw)
    const v = await cache.get(key, fetcher);
    expect(v).toBe("stale-val");

    // Let the background flow (refresh→catch→copyToDeadCache→catch) settle
    await flush();

    // Despite dead.set() failure, the library should not crash and state remains consistent:
    // - fresh wasn't updated (refresh failed)
    // - stale remains as before
    // - dead remains empty (copy failed)
    expect(fresh.has(key)).toBe(false);
    expect(stale.getRaw(key)).toBe("stale-val");
    expect(dead.has(key)).toBe(false);

    // And fetcher was attempted exactly once in background
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test("uses MemoryStore for fresh/stale/dead when not provided", async () => {
    const cache = new CerberusCache();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const anyCache = cache as any;

    expect(anyCache.freshStore).toBeInstanceOf(MemoryStore);
    expect(anyCache.staleStore).toBeInstanceOf(MemoryStore);
    expect(anyCache.deadStore).toBeInstanceOf(MemoryStore);

    // Should be distinct instances
    expect(anyCache.freshStore).not.toBe(anyCache.staleStore);
    expect(anyCache.freshStore).not.toBe(anyCache.deadStore);
    expect(anyCache.staleStore).not.toBe(anyCache.deadStore);

    // Basic behavior still works with defaults
    const v = await cache.get("k", async () => "v");
    expect(v).toBe("v");
  });
});
