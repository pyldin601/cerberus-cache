export type Key = string;
export type Fetcher<T> = () => Promise<T>;
export type StoreEntry<T> =
  | { readonly hit: true; readonly value: T }
  | { readonly hit: false; readonly value?: undefined };
export enum StoreType {
  Fresh = "Fresh",
  Stale = "Stale",
  Dead = "Dead",
}
export type PeekResult<T> =
  | {
      readonly hit: true;
      readonly store: StoreType;
      readonly value: T;
    }
  | {
      readonly hit: false;
    };
