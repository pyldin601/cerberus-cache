import type { Fetcher, Key, StoreEntry } from "./types";
import { MemoryStore } from "./stores/MemoryStore";

export interface Store {
  get<T>(key: Key): Promise<StoreEntry<T>>;
  set<T>(key: Key, value: T): Promise<void>;
  delete(key: Key): Promise<void>;
}

export interface CerberusOpts {
  readonly freshStore?: Store;
  readonly staleStore?: Store;
  readonly deadStore?: Store;
}

export class CerberusCache {
  private readonly freshStore: Store;
  private readonly staleStore: Store;
  private readonly deadStore: Store;

  constructor(opts?: CerberusOpts) {
    this.freshStore = opts?.freshStore ?? new MemoryStore();
    this.staleStore = opts?.staleStore ?? new MemoryStore();
    this.deadStore = opts?.deadStore ?? new MemoryStore();
  }

  public async get<T>(key: Key, fetcher: Fetcher<T>): Promise<T> {}

  public async put<T>(key: Key, value: T): Promise<void> {}

  public async delete(key: Key): Promise<void> {}
}
