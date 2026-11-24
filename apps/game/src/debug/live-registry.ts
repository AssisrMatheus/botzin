// T-220: counts the timers, animation-frame requests and event listeners the page holds, for the restart check (MVP step 7).
// It wraps `setTimeout`, `setInterval`, `requestAnimationFrame` and `EventTarget#addEventListener` on one window and keeps
// the live ones: a registration adds, a clear, a fired timeout or frame, or a `removeEventListener` removes. Debug and dev
// builds only: `Game.tsx` imports this behind `DEBUG_BUILD && ?debug`, so no production bundle carries it (INV-LEVERS-001,
// INV-LEVERS-002). A listener added with `once` or a `signal` removes itself and is not tracked.

/** Present only in this module: the production bundle check (`e2e/levers.ts`) finds it in a debug build and never in a production one. */
export const LIVE_REGISTRY_MARKER = 'botzin-live-registry';

/** The live counts one registry reports. */
export type LiveCounts = {
  /** Animation-frame requests not yet fired or cancelled. */
  readonly frames: number;
  /** Intervals not yet cleared. */
  readonly intervals: number;
  /** Event listeners added and not yet removed. */
  readonly listeners: number;
  /** Timeouts not yet fired or cleared. */
  readonly timeouts: number;
};

/** What `installLiveRegistry` reads and patches: a window, or a test double with the same members. */
export type LiveHost = Pick<
  typeof globalThis,
  | 'cancelAnimationFrame'
  | 'clearInterval'
  | 'clearTimeout'
  | 'EventTarget'
  | 'requestAnimationFrame'
  | 'setInterval'
  | 'setTimeout'
>;

/** The registry `installLiveRegistry` returns. */
export type LiveRegistry = {
  /** The live counts now. */
  readonly counts: () => LiveCounts;
  /** The bundle check's marker (`e2e/levers.ts`). */
  readonly marker: string;
  /** Puts the original functions back. */
  readonly uninstall: () => void;
};

/** The registry each host already has, so a second install returns it instead of wrapping the wrappers. */
const installed = new WeakMap<object, LiveRegistry>();

/** Wraps the host's timer and listener functions and returns the counts plus the way back (idempotent per host). */
export const installLiveRegistry = (host: LiveHost = globalThis) => {
  const existing = installed.get(host);

  if (existing !== undefined) {
    return existing;
  }

  const original = {
    add: Reflect.get(host.EventTarget.prototype, 'addEventListener'),
    cancelFrame: host.cancelAnimationFrame,
    clearInterval: host.clearInterval,
    clearTimeout: host.clearTimeout,
    frame: host.requestAnimationFrame,
    interval: host.setInterval,
    remove: Reflect.get(host.EventTarget.prototype, 'removeEventListener'),
    timeout: host.setTimeout
  };
  const timeouts = new Set<unknown>();
  const intervals = new Set<unknown>();
  const frames = new Set<number>();
  /** Per target: `type` plus capture flag, then the listeners registered under it. */
  const listeners = new WeakMap<object, Map<string, Set<unknown>>>();
  let listenerCount = 0;

  /** The key a listener is registered under: the type and whether it captures. */
  const keyOf = (
    type: string,
    options: AddEventListenerOptions | boolean | undefined
  ) =>
    `${type}|${String(typeof options === 'object' ? (options.capture ?? false) : (options ?? false))}`;

  /** Whether the listener leaves by itself, so the registry does not track it. */
  const selfRemoving = (
    options: AddEventListenerOptions | boolean | undefined
  ) =>
    typeof options === 'object' &&
    (options.once === true || options.signal !== undefined);

  host.setTimeout = ((
    callback: unknown,
    delay?: number,
    ...args: unknown[]
  ) => {
    if (typeof callback !== 'function') {
      return original.timeout.call(host, callback as never, delay);
    }

    const handle: unknown = original.timeout.call(
      host,
      () => {
        timeouts.delete(handle);
        (callback as (...rest: unknown[]) => void)(...args);
      },
      delay
    );

    timeouts.add(handle);

    return handle;
  }) as typeof host.setTimeout;
  /** Wraps `clearTimeout` so a cleared timeout leaves the live set. */
  host.clearTimeout = (handle?: unknown) => {
    timeouts.delete(handle);
    original.clearTimeout.call(host, handle as never);
  };
  host.setInterval = ((
    callback: unknown,
    delay?: number,
    ...args: unknown[]
  ) => {
    const handle: unknown = original.interval.call(
      host,
      callback as never,
      delay,
      ...args
    );

    intervals.add(handle);

    return handle;
  }) as typeof host.setInterval;
  /** Wraps `clearInterval` so a cleared interval leaves the live set. */
  host.clearInterval = (handle?: unknown) => {
    intervals.delete(handle);
    original.clearInterval.call(host, handle as never);
  };
  /** Wraps `requestAnimationFrame` so a pending frame request is counted until it fires or is cancelled. */
  host.requestAnimationFrame = (callback: FrameRequestCallback) => {
    const handle: number = original.frame.call(host, (time) => {
      frames.delete(handle);
      callback(time);
    });

    frames.add(handle);

    return handle;
  };
  /** Wraps `cancelAnimationFrame` so a cancelled request leaves the live set. */
  host.cancelAnimationFrame = (handle: number) => {
    frames.delete(handle);
    original.cancelFrame.call(host, handle);
  };
  /** Wraps `addEventListener` so a listener that stays registered is counted once per target, type and capture flag. */
  host.EventTarget.prototype.addEventListener = function (
    this: EventTarget | null | undefined,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean
  ) {
    // Web IDL uses the window for an unqualified global addEventListener call.
    const target = this ?? host;
    original.add.call(target, type, listener, options);
    if (listener !== null && !selfRemoving(options)) {
      const byKey = listeners.get(target) ?? new Map<string, Set<unknown>>();
      const key = keyOf(type, options);
      const set = byKey.get(key) ?? new Set<unknown>();

      if (!set.has(listener)) {
        set.add(listener);
        byKey.set(key, set);
        listeners.set(target, byKey);
        listenerCount += 1;
      }
    }
  };
  /** Wraps `removeEventListener` so a removed listener is no longer counted. */
  host.EventTarget.prototype.removeEventListener = function (
    this: EventTarget | null | undefined,
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions
  ) {
    const target = this ?? host;
    original.remove.call(target, type, listener, options);
    if (
      listener !== null &&
      listeners.get(target)?.get(keyOf(type, options))?.delete(listener) ===
        true
    ) {
      listenerCount -= 1;
    }
  };

  const registry = {
    /** The live counts now. */
    counts: (): LiveCounts => ({
      frames: frames.size,
      intervals: intervals.size,
      listeners: listenerCount,
      timeouts: timeouts.size
    }),
    /** The bundle check's marker (`e2e/levers.ts`). */
    marker: LIVE_REGISTRY_MARKER,
    /** Puts the original functions back. */
    uninstall: () => {
      host.setTimeout = original.timeout;
      host.clearTimeout = original.clearTimeout;
      host.setInterval = original.interval;
      host.clearInterval = original.clearInterval;
      host.requestAnimationFrame = original.frame;
      host.cancelAnimationFrame = original.cancelFrame;
      host.EventTarget.prototype.addEventListener = original.add;
      host.EventTarget.prototype.removeEventListener = original.remove;
      installed.delete(host);
    }
  };

  installed.set(host, registry);

  return registry;
};
