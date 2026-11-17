// The camera filter of an eye under a liquid (T-184, corrected by T-246): `GameRenderFilters` is `bin:0x4841d0`. It draws one
// full-screen quad over the finished 3D frame through `bin:0x513620`: water (liquid types 0 to 3) colour (0.2, 0.6, 0.6) at alpha 0.6
// (`bin:0x484819..0x48483a`), lava (4 to 6) colour (1, 0, 0) at alpha 0.6 (`bin:0x484854..0x484873`), `GL_SRC_ALPHA,
// GL_ONE_MINUS_SRC_ALPHA` on the 8-bit encoded framebuffer; stock draws 0.3 and a lava texture instead (`game.cc:803-840`).
// It is a pipeline stage in the `display` slot, which sees display-referred (encoded) values, so the blend is the original's
// own, and it is a screen-space pass, not a world material. The match adds the stage while the eye is submerged and removes it
// when it is not (or swaps it when the liquid changes), so a frame above the water has no such stage.
import { mix, vec3, vec4 } from 'three/tsl';
import { type Node } from 'three/webgpu';

import type { PipelineStage } from '../render-kit/stack/pipeline.ts';
import type { SubmergedFilter } from './water-liquid.ts';

import {
  type FilterQuad,
  LAVA_FILTER,
  UNDERWATER_FILTER
} from './water-eye.ts';

/** The stage's id in the pipeline. */
export const UNDERWATER_FILTER_ID = 'underwaterFilter';

/** The display-slot stage of one filter quad: the frame mixed toward its colour by its alpha. */
const stageOf = (quad: FilterQuad): PipelineStage => ({
  /** `colour * (1 - alpha) + filter * alpha`, the colour channels only (the frame's alpha is left as it is). */
  build: (previous) => {
    const frame = previous as Node<'vec4'>;

    return vec4(
      mix(frame.rgb, vec3(quad[0], quad[1], quad[2]), quad[3]),
      frame.a
    );
  },
  enabled: true,
  id: UNDERWATER_FILTER_ID,
  slot: 'display'
});

/** The water stage. */
export const underwaterFilterStage: PipelineStage = stageOf(UNDERWATER_FILTER);
/** The lava stage. */
export const lavaFilterStage: PipelineStage = stageOf(LAVA_FILTER);

/** The part of the pipeline the sync touches. */
export type StageHost = {
  readonly addStage: (stage: PipelineStage) => Error | undefined;
  readonly removeStage: (id: string) => Error | undefined;
};

/**
 * Keeps the filter stage in step with the eye: `sync(filter)` is called every frame with the liquid the eye is in, and touches the
 * pipeline (which rebuilds its output node) only when that changes, so a frame with an unchanged eye costs a comparison and
 * allocates nothing. Quicksand and no liquid (`'none'`) draw nothing (`bin:0x408913`).
 */
export const createUnderwaterSync = (host: StageHost) => {
  let current: SubmergedFilter = 'none';

  return {
    /** Whether a stage is in the pipeline. */
    isOn: () => current !== 'none',
    /** Adds the stage on entering a liquid, drops it on leaving, swaps it when the liquid changes. */
    sync: (filter: SubmergedFilter) => {
      if (filter === current) {
        return;
      }

      if (current !== 'none') {
        host.removeStage(UNDERWATER_FILTER_ID);
      }
      current = filter;
      if (filter === 'water') {
        host.addStage(underwaterFilterStage);
      } else if (filter === 'lava') {
        host.addStage(lavaFilterStage);
      }
    }
  };
};
