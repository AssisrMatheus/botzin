// When a running match re-establishes a lost link (the net session's recovery): first a grace period on the link it
// still has, since the other side may simply come back through it; then a fresh link, again and again, each attempt
// given longer to succeed (backoff), and at once when the browser reports the network is back. Timers only: what an
// attempt does is the caller's, and no game rule is here (INV-STRUCTURE-005).

// spec: docs/specs/game/scenes/match.md#reconnecting
/**
 * How long a lost link is given to come back by itself before the first fresh link, in milliseconds. The side that
 * still has a working transport usually only waits: the side that lost its network relinks at once (`offline`,
 * `online`), and a reloaded page joins the same room. Rebuilding a working transport early would drop the peer that
 * is just coming back, so the wait is long enough for a page to reload.
 */
export const RECONNECT_GRACE_MS = 6000;

/** How long each fresh link is given before the next one, in milliseconds; the last value repeats. */
export const RECONNECT_BACKOFF_MS: readonly number[] = [
  2000, 4000, 8000, 15_000
];

/** Starts a one-shot timer and returns its cancel (a test seam; `setTimeout`). */
export type SetTimer = (work: () => void, afterMs: number) => () => void;

/** Scales a delay by a random factor in [0.8, 1.2), so two peers that lost each other at once do not relink in step. */
export const jittered = (afterMs: number, random: () => number) =>
  Math.round(afterMs * (0.8 + 0.4 * random()));

/** The default timer: `setTimeout`. */
export const timeoutTimer: SetTimer = (work, afterMs) => {
  const timer = setTimeout(work, afterMs);

  return () => {
    clearTimeout(timer);
  };
};

/**
 * Creates the reconnect schedule. `rebuild` replaces the link with a fresh one. There is no deadline: a lost match
 * keeps trying until the peer is back, this device leaves on purpose or the match ends (owner rule, 2026-11-24: a
 * managed match is never forfeited by a time limit). Nothing runs until `lost`.
 */
export const createReconnect = ({
  random = Math.random,
  rebuild,
  setTimer = timeoutTimer
}: {
  /** A number in [0, 1) for the jitter (a test seam; `Math.random`); 0.5 keeps every delay exact. */
  readonly random?: () => number;
  /**
   * Replaces the link. `force`: the device's network went away or came back, so the link is replaced even if it still
   * seems to work (a connection the browser kept open across an offline spell has no join to come back with).
   */
  readonly rebuild: (force: boolean) => void;
  readonly setTimer?: SetTimer;
}) => {
  let active = false;
  /** Whether fresh links are being built (not only waiting on the old one). */
  let relinking = false;
  let attempts = 0;
  let cancelAttempt: (() => void) | undefined;

  /** Arms the next attempt after `afterMs`; `force` replaces even a link that seems to work. */
  const arm = (afterMs: number, force = false) => {
    cancelAttempt?.();
    cancelAttempt = setTimer(
      () => {
        attempt(force);
      },
      afterMs === 0 ? 0 : jittered(afterMs, random)
    );
  };

  /** Replaces the link, then gives the fresh one its window before the next. */
  function attempt(force: boolean) {
    cancelAttempt = undefined;

    if (!active) {
      return;
    }

    const window =
      RECONNECT_BACKOFF_MS[Math.min(attempts, RECONNECT_BACKOFF_MS.length - 1)];

    attempts += 1;
    rebuild(force);
    arm(window ?? RECONNECT_GRACE_MS);
  }

  /**
   * A link was lost. `wait`: other peers are still joined, so the link stays (the lost peer comes back through it);
   * `relink`: no peer is left, so fresh links follow the grace period; `now`: the device itself went offline, so the
   * old link is known dead and the first fresh link is built at once. A loss while recovering only escalates from
   * waiting to relinking.
   */
  const lost = (mode: 'now' | 'relink' | 'wait' = 'relink') => {
    if (!active) {
      active = true;
      attempts = 0;
    }

    if (mode === 'now') {
      relinking = true;
      arm(0, true);
    } else if (mode === 'relink' && !relinking) {
      relinking = true;
      arm(RECONNECT_GRACE_MS);
    }
  };

  /** The browser reports the network is back: try a fresh link now and start the backoff over. */
  const online = () => {
    if (!active || !relinking) {
      return;
    }

    attempts = 0;
    cancelAttempt?.();
    cancelAttempt = undefined;
    attempt(true);
  };

  /** The peer is back, or the match ended: cancels every timer. */
  function stop() {
    active = false;
    relinking = false;
    cancelAttempt?.();
    cancelAttempt = undefined;
  }

  return {
    /** How many fresh links this recovery built. */
    attempts: () => attempts,
    /** Whether a recovery is running. */
    isActive: () => active,
    lost,
    online,
    stop
  };
};
