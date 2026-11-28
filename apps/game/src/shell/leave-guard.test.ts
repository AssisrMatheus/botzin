// spec: docs/specs/ui/classic-menu.md#leaving-the-page
import { afterEach, beforeEach, expect, test } from 'bun:test';

import {
  allowLeave,
  endBypass,
  installLeaveGuard,
  leaveTab,
  replaceLocation
} from './leave-guard.ts';

/** A top-level window double: its own `top`, a real event target. */
const topWindow = () => {
  const events = new EventTarget();
  const win = {
    /** Forwards to the event target. */
    addEventListener: events.addEventListener.bind(events),
    /** Forwards to the event target. */
    dispatchEvent: events.dispatchEvent.bind(events),
    location: {
      /** Records the replacement. */
      replace: (url: string) => {
        win.replaced.push(url);
      }
    },
    /** Forwards to the event target. */
    removeEventListener: events.removeEventListener.bind(events),
    replaced: [] as string[],
    self: undefined as unknown,
    top: undefined as unknown
  };
  win.self = win;
  win.top = win;
  return win;
};

/** A `beforeunload` whose `returnValue` is a plain field, as in browsers that read the string. */
class Unload extends Event {
  /** A cancelable `beforeunload` with a plain `returnValue`. */
  constructor() {
    super('beforeunload', { cancelable: true });
    Object.defineProperty(this, 'returnValue', {
      value: 'unset',
      writable: true
    });
  }
}

/** Fires a cancelable `beforeunload` and returns it. */
const unload = (win: { dispatchEvent: (event: Event) => boolean }) => {
  const event = new Unload();
  win.dispatchEvent(event);
  return event;
};

const removers: (() => void)[] = [];
// Other test files in the process navigate through the bypass, which outlives them for a moment.
beforeEach(endBypass);
afterEach(() => {
  for (const remove of removers.splice(0)) remove();
});

test('the guard asks the browser to confirm leaving', () => {
  const win = topWindow();
  removers.push(installLeaveGuard(win as unknown as Window));
  const event = unload(win);
  expect(event.defaultPrevented).toBe(true);
  expect((event as { returnValue: unknown }).returnValue).toBe('');
});

test('removing the guard stops the prompt', () => {
  const win = topWindow();
  installLeaveGuard(win as unknown as Window)();
  expect(unload(win).defaultPrevented).toBe(false);
});

test('an intentional navigation is not prompted, and the prompt returns afterwards', async () => {
  const win = topWindow();
  removers.push(installLeaveGuard(win as unknown as Window));
  replaceLocation('/next', win as unknown as Window);
  expect(win.replaced).toEqual(['/next']);
  expect(unload(win).defaultPrevented).toBe(false);
  await new Promise((resolve) => setTimeout(resolve, 2100));
  expect(unload(win).defaultPrevented).toBe(true);
});

test('allowLeave returns what the navigation returns', () => {
  expect(allowLeave(() => 7)).toBe(7);
});

test('a framed page installs no guard', () => {
  const win = topWindow();
  win.top = {};
  removers.push(installLeaveGuard(win as unknown as Window));
  expect(unload(win).defaultPrevented).toBe(false);
});

test('leaveTab closes a script-opened tab and navigates a refusing one to about:blank', () => {
  const calls: string[] = [];
  const open = {
    /** Closing succeeds. */
    close: () => {
      calls.push('close');
      open.closed = true;
    },
    closed: false,
    location: {
      /** Must not be reached. */
      assign: (url: string) => calls.push(url)
    }
  };
  leaveTab(open as unknown as Window);
  expect(calls).toEqual(['close']);
  const refusing = {
    /** Closing is refused. */
    close: () => calls.push('close'),
    closed: false,
    location: {
      /** Records the fallback. */
      assign: (url: string) => calls.push(url)
    }
  };
  calls.length = 0;
  leaveTab(refusing as unknown as Window);
  expect(calls).toEqual(['close', 'about:blank']);
});
