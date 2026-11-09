// The camera filter of an eye under the water (T-184): `GameRenderFilters` (`vendor/tge14/$HWNDPARENT/engine/game/game.cc:803`,
// `USEOLDFILTERS 1`) draws a full-screen quad `glColor4f(.2, .6, .6, .3)` blended `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` over the
// finished 3D frame, in the 8-bit encoded framebuffer. `HYPOTHESIS` that the binary's colour equals stock (`player-water.md`).
// It is a pipeline stage in the `display` slot, which sees display-referred (encoded) values, so the blend is the original's
// own, and it is a screen-space pass, not a world material. The match adds the stage while the eye is submerged and removes it
// when it is not, so a frame above the water has no such stage.
import { mix, vec3, vec4 } from 'three/tsl';
import { type Node } from 'three/webgpu';

import type { PipelineStage } from './pipeline.ts';

import { UNDERWATER_FILTER } from './water-eye.ts';

/** The stage's id in the pipeline. */
export const UNDERWATER_FILTER_ID = 'underwaterFilter';

/** The display-slot stage: the frame mixed toward the filter colour by its alpha. */
export const underwaterFilterStage: PipelineStage = {
  /** `colour * (1 - alpha) + filter * alpha`, the colour channels only (the frame's alpha is left as it is). */
  build: (previous) => {
    const frame = previous as Node<'vec4'>;

    return vec4(
      mix(
        frame.rgb,
        vec3(UNDERWATER_FILTER[0], UNDERWATER_FILTER[1], UNDERWATER_FILTER[2]),
        UNDERWATER_FILTER[3]
      ),
      frame.a
    );
  },
  enabled: true,
  id: UNDERWATER_FILTER_ID,
  slot: 'display'
};

/** The part of the pipeline the sync touches. */
export type StageHost = {
  readonly addStage: (stage: PipelineStage) => Error | undefined;
  readonly removeStage: (id: string) => Error | undefined;
};

/**
 * Keeps the filter stage in step with the eye: `sync(submerged)` is called every frame, and touches the pipeline (which
 * rebuilds its output node) only when the state changes, so a frame with an unchanged eye costs a comparison and allocates nothing.
 */
export const createUnderwaterSync = (host: StageHost) => {
  let on = false;

  return {
    /** Whether the stage is in the pipeline. */
    isOn: () => on,
    /** Adds the stage on entering the water and drops it on leaving. */
    sync: (submerged: boolean) => {
      if (submerged === on) {
        return;
      }

      on = submerged;
      if (submerged) {
        host.addStage(underwaterFilterStage);
      } else {
        host.removeStage(UNDERWATER_FILTER_ID);
      }
    }
  };
};
