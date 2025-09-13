import createDebug from "debug";
import { MemoryStore } from "./stores/MemoryStore";
import { CerberusOpts, KeyLocker, Store } from "./interfaces";
import { Fetcher, Key, PeekResult, StoreType } from "./types";

const debug = createDebug("cerberus-cache");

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

  public async peek<T>(key: Key): Promise<PeekResult<T>> {
    const storeTypes = [StoreType.Fresh, StoreType.Stale, StoreType.Dead];

    for (const storeType of storeTypes) {
      const storeEntry = await this.peekStore<T>(key, storeType);

      if (storeEntry.hit) {
        return storeEntry;
      }
    }

    return { hit: false };
  }

  public async peekStore<T>(key: Key, storeType: StoreType): Promise<PeekResult<T>> {
    const store = this.getStore(storeType);

    const storeEntry = await store.get<T>(key);

    if (storeEntry.hit) {
      debug("peek found value: %O store: %O", key, storeType);
      return { hit: true, store: storeType, value: storeEntry.value };
    }

    return { hit: false };
  }

  public async get<T>(key: Key, fetcher: Fetcher<T>): Promise<T> {
    const peekResult = await this.peek<T>(key);

    if (peekResult.hit) {
      switch (peekResult.store) {
        case StoreType.Fresh:
          debug("getting fresh value: %O", key);
          return peekResult.value;

        case StoreType.Stale:
          debug("getting stale value: %O", key);
          this.refreshInBackground(key, fetcher);
          return peekResult.value;

        case StoreType.Dead:
          debug("getting dead value: %O", key);
          this.refreshInBackground(key, fetcher);
          return peekResult.value;
      }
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

  private getStore(store: StoreType): Store {
    const map = {
      [StoreType.Fresh]: this.freshStore,
      [StoreType.Stale]: this.staleStore,
      [StoreType.Dead]: this.deadStore,
    };

    return map[store];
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
