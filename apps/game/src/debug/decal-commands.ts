// Decal debug command (T-219, INV-LEVERS-001 and INV-LEVERS-002): `window.botzin.decals.place(...)` on a `?match&debug` page of a
// dev or debug build. An agent puts a footprint print at a world position, yaw and age by console call, so a frame can be compared
// with the original's where a bot walked (T-209, T-185). Decals are presentation, not simulation state: the call goes through
// the match seam to the same `createFootprints` path a live step uses (the terrain ray, `decalCorners`, the pool's blend and
// fade), so the placed print looks like a live one. `Game.tsx` imports this module behind the debug gate, so a production
// bundle has none of it. The marker below is what the production bundle grep (`e2e/levers.ts`) looks for.
import type { DECAL_BLOCKS } from '../render-kit/effects/footprints.ts';

import { DECAL_TIMEOUT_MS } from '../render-kit/effects/decal-queue.ts';

/** Present only in this module: the production bundle check (`e2e/levers.ts`) finds it in a debug build and never in a production one. */
export const DECAL_COMMANDS_MARKER = 'botzin-decal-commands';

/** What `window.botzin.decals` offers. */
export type DecalCommands = {
  /**
   * Places one footprint print under the world point `position` (`[x, y, z]`, Torque coordinates; the terrain ray runs from
   * 0.01 above `z` to 2 below it) for a bot heading `yaw` (radians; the forward axis is `(-sin yaw, cos yaw, 0)`). `ageMs`
   * (default 0, up to the 5000 ms timeout) is how far into its life it is: the fade starts at 3750. `decal` defaults to
   * `LightMaleFootprint`. Returns `'placed'` or the refusal message.
   */
  readonly place: (
    position: readonly number[],
    yaw: number,
    ageMs?: number,
    decal?: string
  ) => string;
};

/** What the command needs of the match seam. */
export type DecalDebugSeam = {
  /** Places the print; returns the refusal message, or undefined when placed. */
  readonly placeFootprint?: (
    decal: DecalName,
    position: readonly [number, number, number],
    yaw: number,
    ageMs: number
  ) => string | undefined;
};

/** A `DecalData` name of `render-kit/effects/footprints.ts`. */
export type DecalName = keyof typeof DECAL_BLOCKS;

/** Every decal name, for the check of `decal`. */
const NAMES: readonly DecalName[] = [
  'FootPrint_g2_01',
  'FootPrint_g2_02',
  'LightMaleFootprint'
];

/** Builds the command over the match seam. */
export const createDecalCommands = (match: DecalDebugSeam): DecalCommands => ({
  /** `place`. */
  place: (position, yaw, ageMs = 0, decal = 'LightMaleFootprint') => {
    const [x, y, z] = position;
    const name = NAMES.find((candidate) => candidate === decal);

    if (
      position.length !== 3 ||
      x === undefined ||
      y === undefined ||
      z === undefined ||
      !position.every((number) => Number.isFinite(number))
    ) {
      return 'position must be [x, y, z] of finite numbers';
    }

    if (!Number.isFinite(yaw)) {
      return 'yaw must be a finite number of radians';
    }

    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > DECAL_TIMEOUT_MS) {
      return `ageMs must be between 0 and ${String(DECAL_TIMEOUT_MS)}`;
    }

    if (name === undefined) {
      return `decal must be one of ${NAMES.join(', ')}`;
    }

    if (match.placeFootprint === undefined) {
      return `${DECAL_COMMANDS_MARKER}: this build has no decal placement`;
    }

    return match.placeFootprint(name, [x, y, z], yaw, ageMs) ?? 'placed';
  }
});
