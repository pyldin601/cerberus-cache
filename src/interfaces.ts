import type { Fetcher, Key, StoreEntry } from "./types";
import { MemoryStore } from "./stores/MemoryStore";
import createDebug from "debug";

const debug = createDebug("cerberus-cache");

export interface Store {
  get<T>(key: Key): Promise<StoreEntry<T>>;
  set<T>(key: Key, value: T): Promise<void>;
  delete(key: Key): Promise<void>;
}

export interface KeyLocker {
  lockKey(key: Key): Promise<boolean>;
  releaseKey(key: Key): Promise<void>;
}

export interface CerberusOpts {
  readonly freshStore?: Store;
  readonly staleStore?: Store;
  readonly deadStore?: Store;
  readonly keyLocker?: KeyLocker;
}

export class CerberusCache {
  private readonly freshStore: Store;
  private readonly staleStore: Store;
  private readonly deadStore: Store;
  private readonly keyLocker?: KeyLocker;

  constructor(opts?: CerberusOpts) {
    this.freshStore = opts?.freshStore ?? new MemoryStore();
    this.staleStore = opts?.staleStore ?? new MemoryStore();
    this.deadStore = opts?.deadStore ?? new MemoryStore();
    this.keyLocker = opts?.keyLocker;
  }

  public async get<T>(key: Key, fetcher: Fetcher<T>): Promise<T> {
    const freshEntry = await this.freshStore.get<T>(key);
    if (freshEntry.hit) {
      debug("getting fresh value: %O", key);
      return freshEntry.value;
    }

    const staleEntry = await this.staleStore.get<T>(key);
    if (staleEntry.hit) {
      debug("getting stale value: %O", key);
      this.refreshInBackground(key, fetcher);
      return staleEntry.value;
    }

    const deadEntry = await this.deadStore.get<T>(key);
    if (deadEntry.hit) {
      debug("getting dead value: %O", key);
      this.refreshInBackground(key, fetcher);
      return deadEntry.value;
    }

    const freshValue = await fetcher();

    await this.set(key, freshValue);

    return freshValue;
  }

  public async set<T>(key: Key, value: T): Promise<void> {
    await Promise.all([
      this.freshStore.set(key, value),
      this.staleStore.set(key, value),
      this.deadStore.delete(key),
    ]);
  }

  public async delete(key: Key): Promise<void> {
    await Promise.all([
      this.freshStore.delete(key),
      this.staleStore.delete(key),
      this.deadStore.delete(key),
    ]);
  }

  private async copyToDeadCache<T>(key: Key): Promise<void> {
    const [staleEntry, deadEntry] = await Promise.all([
      this.staleStore.get<T>(key),
      this.deadStore.get<T>(key),
    ]);

    // copy value only if does not exist in dead cache to prevent ttl extending
    if (staleEntry.hit && !deadEntry.hit) {
      await this.deadStore.set(key, staleEntry.value);
      debug("copied stale value to dead cache: %O", key);
    }
  }

  private refreshInBackground<T>(key: Key, fetcher: Fetcher<T>) {
    const refresh = async () => {
      const gotLock = await this.keyLocker?.lockKey(key);

      if (gotLock === false) {
        return;
      }

      try {
        const freshValue = await fetcher();

        await this.set(key, freshValue);
      } finally {
        await this.keyLocker?.releaseKey(key);
      }
    };

    refresh()
      .catch(async (error) => {
        debug("error in fetcher: %O", error);
        await this.copyToDeadCache(key);
      })
      .catch((error) => {
        debug("error in cache: %O", error);
      });
  }
}
