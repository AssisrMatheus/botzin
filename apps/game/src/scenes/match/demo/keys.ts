import { getHotkeyManager, type Target } from '@tanstack/hotkeys';

import {
  type CommandId,
  DEMO_PLAYBACK_SCOPE,
  DEMO_RECORDING_SCOPE
} from '../../../shell/shortcuts/app-hotkeys.ts';
import { useHotkey } from '../../../shell/shortcuts/bindings.ts';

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
export const attachDemoKeys = (target: Target, keys: DemoKeys) => {
  const playback = 'playback' in keys;
  const actions: Partial<Record<CommandId, () => void>> = !playback
    ? { demoStart: keys.record.start, demoStop: keys.record.stop }
    : {
        demoExit: keys.playback.exit,
        /** Numerically increases the speed by one row. */
        demoFaster: () => {
          keys.playback.speed.step(1);
        },
        demoPause: keys.playback.speed.toggle,
        demoResetSpeed: keys.playback.speed.reset,
        /** Numerically decreases the speed by one row. */
        demoSlower: () => {
          keys.playback.speed.step(-1);
        }
      };
  const deactivate = getHotkeyManager().activateScope(
    playback ? DEMO_PLAYBACK_SCOPE : DEMO_RECORDING_SCOPE,
    { exclusive: playback }
  );
  const detach = Object.entries(actions).map(([id, action]) =>
    useHotkey(id as CommandId, action, target, playback ? 'keyup' : 'keydown')
  );

  return () => {
    for (const stop of detach) stop();
    deactivate();
  };
};
