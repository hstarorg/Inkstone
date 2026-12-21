import { useRef, useSyncExternalStore } from "react";
import { shallowEqual, type ReadonlyStore } from "@/lib/store";

const identity = <T>(state: T): T => state;

export function useStore<T>(store: ReadonlyStore<T>): T;
export function useStore<T, S>(
  store: ReadonlyStore<T>,
  selector: (state: T) => S,
  isEqual?: (a: S, b: S) => boolean,
): S;
export function useStore<T, S = T>(
  store: ReadonlyStore<T>,
  selector: (state: T) => S = identity as unknown as (state: T) => S,
  isEqual: (a: S, b: S) => boolean = shallowEqual,
): S {
  const cacheRef = useRef<{
    hasValue: boolean;
    store: ReadonlyStore<T> | undefined;
    selector: ((state: T) => S) | undefined;
    state: T | undefined;
    selected: S | undefined;
  }>({
    hasValue: false,
    store: undefined,
    selector: undefined,
    state: undefined,
    selected: undefined,
  });

  const getSnapshot = (): S => {
    const nextState = store.getState();
    const cache = cacheRef.current;

    if (
      cache.hasValue &&
      cache.store === store &&
      cache.selector === selector &&
      Object.is(cache.state, nextState)
    ) {
      return cache.selected as S;
    }

    const nextSelected = selector(nextState);
    if (
      cache.hasValue &&
      cache.store === store &&
      isEqual(cache.selected as S, nextSelected)
    ) {
      cache.selector = selector;
      cache.state = nextState;
      return cache.selected as S;
    }

    cache.hasValue = true;
    cache.store = store;
    cache.selector = selector;
    cache.state = nextState;
    cache.selected = nextSelected;
    return nextSelected;
  };

  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}
