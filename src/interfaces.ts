import type { Key, StoreEntry } from "./types";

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
