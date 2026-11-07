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
  script
}: {
  readonly clientIds: readonly number[];
  /** The original's keyboard and mouse bindings (T-140); when set, they replace the bare trigger key. */
  readonly controls?: { readonly sample: () => ControlSample };
  /** Whether the keyboard trigger is down. */
  readonly fireHeld?: () => boolean;
  /** An optional scripted trigger. */
  readonly script?: { readonly next: (snapshot: RenderSnapshot) => boolean };
}): InputSource => {
  /** Inputs for the next tick. */
  const inputs: InputSource = (snapshot) => {
    // The script advances on every tick even when a key is held, so its hold count is not stalled by the keyboard.
    const scripted = script?.next(snapshot) ?? false;
    const sampled = controls?.sample();
    const fire = scripted || (sampled?.fire ?? fireHeld?.() ?? false);

    return clientIds.map((clientId) => ({
      ...(sampled ?? neutralInput(clientId)),
      clientId,
      fire
    }));
  };

  return inputs;
};
