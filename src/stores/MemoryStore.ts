import type { Store } from "../interfaces";
import type { StoreEntry } from "../types";

export class MemoryStore implements Store {
  private readonly map = new Map<string, unknown>();

  public async delete(key: string): Promise<void> {
    this.map.delete(key);
  }

  public async get<T>(key: string): Promise<StoreEntry<T>> {
    const value = this.map.get(key) as T | undefined;

    return value !== undefined ? { hit: true, value: value } : { hit: false };
  }

  public async set<T>(key: string, value: T): Promise<void> {
    this.map.set(key, value);
  }
}
