// Helpers for the registry tests: bindings over a plain state object, and a message collector.
import type { Binding } from './registry.ts';

/** A binding over one key of a state object, logging each write's key into `writes`. */
export const cell = <T extends object, K extends keyof T>(
  state: T,
  key: K,
  writes: string[] = []
) => {
  /** Reads the key. */
  const read = () => state[key];
  /** Writes the key and logs it. */
  const write = (value: T[K]) => {
    state[key] = value;
    writes.push(String(key));
  };

  return { read, write } satisfies Binding<T[K]>;
};

/** A collector: `push` for a callback, `items` for the assertions. */
export const collector = <T>() => {
  const items: T[] = [];

  /** Records one item. */
  const push = (item: T) => {
    items.push(item);
  };

  return { items, push };
};
