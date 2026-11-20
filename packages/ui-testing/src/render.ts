// spec: docs/specs/ui/testing.md#rendering-tests
// A `render` that waits for Solid: Testing Library for Solid mounts the tree, then `flush()` applies the writes Solid
// 2 stages until the microtask, so a test asserts on the settled DOM. Events go through `user-event` (`setupUser`) and are
// followed by `flush()` the same way.
import type { TestingLibraryMatchers } from '@testing-library/jest-dom/matchers';

import { render as mount, screen } from '@solidjs/testing-library';
import userEvent from '@testing-library/user-event';
import { flush } from 'solid-js';

export { flush, screen };

// The jest-dom matchers the DOM preload adds to Bun's `expect`, typed for every test that imports this module.
declare module 'bun:test' {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions, @typescript-eslint/no-empty-object-type -- only an interface merges into Bun's `Matchers`; its members come from the interface it extends
  interface Matchers<T> extends TestingLibraryMatchers<unknown, T> {}
}

/** What `render` takes: a function returning the tree, and Testing Library's options. */
type RenderArgs = Parameters<typeof mount>;

/**
 * Mounts a tree into the document and flushes Solid, so effects, refs and `onSettled` have run.
 * @param ui a function returning the tree
 * @param options Testing Library's options (`wrapper`, `container`)
 * @returns Testing Library's result: queries bound to the container, `container`, `unmount`
 */
export const render = (ui: RenderArgs[0], options?: RenderArgs[1]) => {
  const result = mount(ui, options);
  flush();
  return result;
};

/** A user-event session whose every action is followed by `flush()`. */
export type User = ReturnType<typeof userEvent.setup>;

/**
 * A user-event session; each action resolves after Solid has flushed what the events wrote.
 * @param options user-event's options
 * @returns the session
 */
export const setupUser = (
  options?: Parameters<typeof userEvent.setup>[0]
): User => {
  const session = userEvent.setup(options);
  return new Proxy(session, {
    /**
     * Wraps each action so it flushes Solid after the events.
     * @param target the session
     * @param key the member
     * @returns the member, flushing after it when it is an action
     */
    get(target, key: keyof User) {
      const member: unknown = target[key];
      if (typeof member !== 'function') return member;
      return async (...args: unknown[]) => {
        const result: unknown = await (
          member as (...a: unknown[]) => unknown
        ).apply(target, args);
        flush();
        return result;
      };
    }
  });
};
