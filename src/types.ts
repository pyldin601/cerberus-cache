export type Key = string;
export type Fetcher<T> = () => Promise<T>;
export type StoreEntry<T> =
  | { readonly hit: true; readonly value: T }
  | { readonly hit: false; readonly value?: undefined };
