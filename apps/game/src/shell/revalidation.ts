// spec: docs/specs/networking/classic-directory.md#directory-and-room-membership

/** Observes one browser resource, coalescing timer, navigation, focus and reconnect reads over its lifetime. */
export function observeRefresh(options: {
  enabled: () => boolean;
  intervalMs: number;
  read: () => Promise<void>;
  signal: AbortSignal;
  staleMs?: number;
}) {
  let pending: Promise<void> | undefined;
  let settledAt = -Infinity;
  /** Keep the consumer's last result through short bursts of browser events. */
  const refresh = () => {
    if (options.signal.aborted || !options.enabled()) return;
    if (pending) return pending;
    if (Date.now() - settledAt < (options.staleMs ?? 2000)) return;
    pending = options.read().finally(() => {
      settledAt = Date.now();
      pending = undefined;
    });
    return pending;
  };
  /** Browser events can fire after a successful read or together in the same turn. */
  const revalidate = () => {
    void refresh();
  };
  /** Only a visible consumer needs a catch-up read after a browser event. */
  const onReturn = () => {
    if (document.visibilityState !== 'hidden') revalidate();
  };
  const { signal } = options;
  const timer = window.setInterval(revalidate, options.intervalMs);
  signal.addEventListener(
    'abort',
    () => {
      window.clearInterval(timer);
    },
    {
      once: true
    }
  );
  window.addEventListener('online', revalidate, { signal });
  window.addEventListener('focus', onReturn, { signal });
  document.addEventListener('visibilitychange', onReturn, { signal });
  return refresh;
}
