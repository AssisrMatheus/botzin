// The hot-seat input source: both clients share one keyboard, and the trigger goes to every client. Which client's
// trigger counts is decided by the simulation (only the active client's does, `packages/sim/src/image.rs`), so this
// module holds no turn rule.
import type { RenderSnapshot } from '@botzin/snapshot/types';

import type { ControlSample } from './controls.ts';
import type { InputSource } from './match-driver.ts';

import { neutralInput } from './tick-inputs.ts';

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

    return clientIds.map((clientId) => ({
      ...(sampled ?? neutralInput(clientId)),
      // The mouse turns the bot whose turn it is; the other client of a hot-seat keyboard keeps its heading.
      ...(routed === undefined
        ? {}
        : clientIds.length === 1 || snapshot.hud.turnClient === clientId
          ? routed
          : { pitch: 0, yaw: 0 }),
      ...(aimed === undefined ||
      !(clientIds.length === 1 || snapshot.hud.turnClient === clientId)
        ? {}
        : {
            pitch: (routed?.pitch ?? 0) + aimed.pitch,
            yaw: (routed?.yaw ?? 0) + aimed.yaw
          }),
      clientId,
      // A hot-seat keyboard serves the client whose turn it is: `TabPlayers` runs for any client that sends it
      // (`game.cs:1200`), so it must not reach the others. A page that plays one client always sends its own.
      equipSlot:
        equip !== null &&
        (clientIds.length === 1 || snapshot.hud.turnClient === clientId)
          ? equip
          : null,
      fire
    }));
  };

  return inputs;
};
