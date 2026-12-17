export type StoreListener = () => void;

export interface ReadonlyStore<T> {
  getState(): T;
  subscribe(listener: StoreListener): () => void;
}

export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (
    typeof a !== "object" ||
    a === null ||
    typeof b !== "object" ||
    b === null
  ) {
    return false;
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i += 1) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }

  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;

  const recordA = a as Record<string, unknown>;
  const recordB = b as Record<string, unknown>;
  for (const key of keysA) {
    if (
      !Object.prototype.hasOwnProperty.call(recordB, key) ||
      !Object.is(recordA[key], recordB[key])
    ) {
      return false;
    }
  }
  return true;
}

export abstract class ExternalStore<
  T extends object,
> implements ReadonlyStore<T> {
  #state: T;
  #listeners = new Set<StoreListener>();

  protected constructor(initialState: T) {
    this.#state = initialState;
  }

  getState = (): T => this.#state;

  subscribe = (listener: StoreListener): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  protected setState(updater: Partial<T> | ((prev: T) => T)): void {
    const next =
      typeof updater === "function"
        ? updater(this.#state)
        : { ...this.#state, ...updater };
    if (shallowEqual(this.#state, next)) return;
    this.#state = next;
    for (const listener of this.#listeners) {
      listener();
    }
  }

  protected clearListeners(): void {
    this.#listeners.clear();
  }
}
