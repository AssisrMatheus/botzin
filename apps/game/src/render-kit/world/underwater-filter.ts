// The camera filter of an eye under a liquid (T-184, corrected by T-246): `GameRenderFilters` is `bin:0x4841d0`. It draws one
// full-screen quad over the finished 3D frame through `bin:0x513620`: water (liquid types 0 to 3) colour (0.2, 0.6, 0.6) at alpha 0.6
// (`bin:0x484819..0x48483a`), lava (4 to 6) colour (1, 0, 0) at alpha 0.6 (`bin:0x484854..0x484873`), `GL_SRC_ALPHA,
// GL_ONE_MINUS_SRC_ALPHA` on the 8-bit encoded framebuffer; stock draws 0.3 and a lava texture instead (`game.cc:803-840`).
// It is a pipeline stage in the `display` slot, which sees display-referred (encoded) values, so the blend is the original's
// own. One match-owned uniform switches the quad between clear, water and lava.
import { mix, uniform, vec4 } from 'three/tsl';
import { type Node, Vector4 } from 'three/webgpu';

import type { PipelineStage } from '../stack/pipeline.ts';
import type { SubmergedFilter } from './water-liquid.ts';

import { LAVA_FILTER, UNDERWATER_FILTER } from './water-eye.ts';

/** The stage's id in the pipeline. */
export const UNDERWATER_FILTER_ID = 'underwaterFilter';

/** The part of the pipeline the sync touches during world construction. */
export type StageHost = {
  readonly addStage: (stage: PipelineStage) => Error | undefined;
};

/**
 * The Modern underwater medium (T-455, fog.md "Underwater"): while the Modern fog draws the layers, an eye under water
 * switches the fog to the underwater layer list instead of the flat filter; Classic keeps the filter.
 */
export type UnderwaterMedium = {
  /** Whether the Modern fog is drawn now (a Volumetrics level above `classic`). */
  readonly active: () => boolean;
  /** Switches the fog's layer list to the underwater medium, or back. */
  readonly setSubmerged: (submerged: boolean) => void;
};

/** Installs one display stage before warm-up and updates its RGBA uniform when the eye changes medium. */
// spec: docs/modern-rendering/fog.md#underwater
export const createUnderwaterSync = (
  host: StageHost,
  medium?: UnderwaterMedium
) => {
  const tint = uniform(new Vector4(0, 0, 0, 0));
  const failure = host.addStage({
    /** Blends encoded RGB and preserves the frame alpha. */
    build: (previous) => {
      const frame = previous as Node<'vec4'>;

      return vec4(mix(frame.rgb, tint.rgb, tint.a), frame.a);
    },
    enabled: true,
    id: UNDERWATER_FILTER_ID,
    // Originally appended after the Modern grade (order 0), before lens distortion (order 10).
    order: 1,
    slot: 'display'
  });

  if (failure !== undefined) throw failure;

  let current: SubmergedFilter = 'none';
  let modern = false;

  return {
    /** Whether the flat filter contributes to the frame. */
    isOn: () => tint.value.w !== 0,
    /** Switches the flat filter and the Modern underwater fog together. */
    sync: (filter: SubmergedFilter) => {
      const nextModern = medium?.active() === true;

      if (filter === current && nextModern === modern) return;
      current = filter;
      modern = nextModern;
      medium?.setSubmerged(modern && filter === 'water');
      if (filter === 'water' && !modern) tint.value.set(...UNDERWATER_FILTER);
      else if (filter === 'lava') tint.value.set(...LAVA_FILTER);
      else tint.value.w = 0;
    }
  };
};
