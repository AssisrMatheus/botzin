// spec: docs/specs/game/scenes/match.md#recording-and-demo-playback
/** The original's playback speed table, ordered by its playback index. */
const SPEEDS = [0, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8, 16] as const;
const NORMAL = 5;

/** Plans playback time from the numpad controls (script:base/client/recordings.cs:208-257). */
export const createDemoSpeed = () => {
  let index = NORMAL;
  let last = NORMAL;

  return {
    /** Restores 1× playback, including from paused. */
    reset: () => {
      index = NORMAL;
    },
    /** The multiplier applied to the playback clock only. */
    speed: () => SPEEDS[index] ?? 1,
    /** Moves by one row, clamped at each end of the table. */
    step: (delta: -1 | 1) => {
      index = Math.max(0, Math.min(SPEEDS.length - 1, index + delta));
    },
    /** Remembers and restores the prior nonzero speed across a pause. */
    toggle: () => {
      if (index === 0) index = last;
      else {
        last = index;
        index = 0;
      }
    }
  };
};

/** A set of actions that belongs to one active match or demo. */
type DemoKeys =
  | {
      readonly playback: {
        readonly exit: () => void;
        readonly speed: ReturnType<typeof createDemoSpeed>;
      };
    }
  | {
      readonly record: {
        readonly start: () => void;
        readonly stop: () => void;
      };
    };

/** Attaches only the bindings for this scene, and removes them when its activation ends. */
// script:base/client/default.bind.cs:630-631 and script:base/client/recordings.cs:56-60
export const attachDemoKeys = (target: EventTarget, keys: DemoKeys) => {
  const actions: Readonly<Record<string, () => void>> =
    'record' in keys
      ? { F3: keys.record.start, F4: keys.record.stop }
      : {
          Escape: keys.playback.exit,
          /** Numerically increases the speed by one row. */
          NumpadAdd: () => {
            keys.playback.speed.step(1);
          },
          NumpadEnter: keys.playback.speed.toggle,
          NumpadMultiply: keys.playback.speed.reset,
          /** Numerically decreases the speed by one row. */
          NumpadSubtract: () => {
            keys.playback.speed.step(-1);
          }
        };
  const trigger = 'record' in keys ? 'keydown' : 'keyup';

  /** Consumes browser defaults only for the current scene's unmodified demo keys. */
  const handle = (input: Event) => {
    // Only keydown and keyup are registered below.
    const event = input as KeyboardEvent;
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !Object.hasOwn(actions, event.code)
    )
      return;

    event.preventDefault();
    if (!event.repeat && event.type === trigger) actions[event.code]?.();
  };

  target.addEventListener('keydown', handle);
  target.addEventListener('keyup', handle);

  return () => {
    target.removeEventListener('keydown', handle);
    target.removeEventListener('keyup', handle);
  };
};
