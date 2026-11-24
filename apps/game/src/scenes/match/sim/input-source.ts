// The hot-seat input source: both clients share one keyboard, and the trigger goes to every client. Which client's
// trigger counts is decided by the simulation (only the active client's does, `packages/sim/src/image.rs`), so this
// module holds no turn rule.
import type { RenderSnapshot } from '@botzin/snapshot/types';

import type { ControlSample } from '../controls.ts';
import type { InputSource } from './tick-driver.ts';

import {
  createInputImage,
  INPUT_FLAG_FIRE,
  INPUT_FLAG_FIRST_PERSON,
  INPUT_FLAG_FREE_LOOK,
  INPUT_FLAG_JUMP,
  INPUT_NO_SLOT
} from './input-block.ts';

/** Creates the input source for the given client ids: neutral inputs, with the trigger when the script or key says. */
export const createInputSource = ({
  clientIds,
  controls,
  fireHeld,
  look,
  script
}: {
  readonly clientIds: readonly number[];
  /** The original's keyboard and mouse bindings (T-140); when set, they replace the bare trigger key. */
  readonly controls?: { readonly sample: () => ControlSample };
  /** Whether the keyboard trigger is down. */
  readonly fireHeld?: () => boolean;
  /**
   * Routes the mouse look of one tick (T-151): returns the heading and elevation deltas the simulation gets, in its
   * own signs, or zeros when the look turns the head or the orbit camera instead of the bot.
   */
  readonly look?: (
    snapshot: RenderSnapshot,
    sample: ControlSample
  ) => { readonly pitch: number; readonly yaw: number };
  /** An optional scripted trigger. */
  readonly script?: {
    /** The tray slot the script presses this tick, if any. */
    readonly equip?: (snapshot: RenderSnapshot) => null | number;
    /** The scripted Move yaw and pitch of this tick (`aim=enemy`, T-153), added to the mouse's. */
    readonly look?: (snapshot: RenderSnapshot) => {
      readonly pitch: number;
      readonly yaw: number;
    };
    readonly next: (snapshot: RenderSnapshot) => boolean;
  };
}): InputSource => {
  /**
   * The inputs of the latest call, as records in the session block's layout (`input-block.ts`, ADR 0029): one image per
   * source, rewritten in place by every call and copied into the module by the session, so a tick allocates none and no
   * double travels through an object field (T-335). The `ClientInput` entries of the batch are views of the image.
   */
  const { batch, floats, words } = createInputImage(clientIds.length);

  /** Inputs for the next tick. */
  const inputs: InputSource = (snapshot) => {
    // The script advances on every tick even when a key is held, so its hold count is not stalled by the keyboard.
    const scripted = script?.next(snapshot) ?? false;
    const scriptedEquip = script?.equip?.(snapshot) ?? null;
    const sampled = controls?.sample();
    const equip = sampled?.equipSlot ?? scriptedEquip;
    const fire = scripted || (sampled?.fire ?? fireHeld?.() ?? false);
    const routed =
      sampled === undefined ? undefined : look?.(snapshot, sampled);
    const aimed = script?.look?.(snapshot);

    for (let index = 0; index < clientIds.length; index += 1) {
      const base = index * 8;

      // The mouse turns the bot whose turn it is; the other client of a hot-seat keyboard keeps its heading.
      const turn =
        !(
          routed !== undefined ||
          aimed !== undefined ||
          equip !== null ||
          sampled?.freeLook
        ) ||
        clientIds.length === 1 ||
        snapshot.hud.turnClient === clientIds[index];

      // One store per branch, never a `??` that merges `undefined` with a double: the merge is tagged and boxes.
      if (sampled === undefined) {
        floats[base + 3] = 0;
        floats[base + 4] = 0;
        floats[base + 5] = 0;
        floats[base + 6] = 0;
        floats[base + 7] = 0;
      } else {
        floats[base + 3] = sampled.axes[0];
        floats[base + 4] = sampled.axes[1];
        floats[base + 5] = sampled.axes[2];
        floats[base + 6] = sampled.yaw;
        floats[base + 7] = sampled.pitch;
      }

      if (routed !== undefined && !sampled?.freeLook) {
        floats[base + 7] = turn ? routed.pitch : 0;
        floats[base + 6] = turn ? routed.yaw : 0;
      }
      if (sampled?.freeLook && !turn) {
        floats[base + 7] = 0;
        floats[base + 6] = 0;
      }
      if (aimed !== undefined && turn) {
        const lookInput = sampled?.freeLook ? sampled : routed;
        floats[base + 7] = (lookInput?.pitch ?? 0) + aimed.pitch;
        floats[base + 6] = (lookInput?.yaw ?? 0) + aimed.yaw;
      }

      words[base] = clientIds[index] ?? 0;
      // A hot-seat keyboard serves the client whose turn it is: `TabPlayers` runs for any client that sends it
      // (`game.cs:1200`), so it must not reach the others. A page that plays one client always sends its own.
      words[base + 1] = equip !== null && turn ? equip : INPUT_NO_SLOT;
      words[base + 2] =
        (fire ? INPUT_FLAG_FIRE : 0) |
        ((sampled?.jump ?? false) ? INPUT_FLAG_JUMP : 0) |
        (sampled?.firstPerson ? INPUT_FLAG_FIRST_PERSON : 0) |
        (sampled?.freeLook ? INPUT_FLAG_FREE_LOOK : 0);
    }

    return batch;
  };

  return inputs;
};
