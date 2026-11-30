// Debug look development for the Modern output (debug builds only): a comparison tone-curve switcher inside the
// `output` stage (`tone.enabled` + `tone.curve`), and `.cube` LUT loading (`match.loadLut`) handed to the shipped
// `display`-slot grade (`output-transform.ts`). Reached by `await import()` behind `DEBUG_BUILD` in
// `scenes/match/world.ts`; no production bundle carries it.
//
// Canned `warm`/`cool`/`sunset`/`teal-orange` grades were removed in T-517 (ADR 0051 Amendment 2): each map now ships
// a bounded, mission-anchored procedural 32^3 LUT owned by `pipeline.ts`.
// spec: docs/adr/0051-modern-output-transform.md
import { LUTCubeLoader } from 'three/addons/loaders/LUTCubeLoader.js';
import {
  acesFilmicToneMapping,
  agxToneMapping,
  clamp,
  dot,
  float,
  mix,
  neutralToneMapping,
  pow,
  reinhardToneMapping,
  uniform,
  vec3,
  vec4
} from 'three/tsl';
import { type Data3DTexture, type Node } from 'three/webgpu';

import type { Pipeline } from '../pipeline.ts';

import { activeLook } from '../modern-look.ts';
import {
  CONTRAST_PIVOT,
  gradeParams,
  lottesCoefficients,
  TONE_CURVES,
  toneParams
} from './tone-params.ts';

/** Rec. 709 luminance weights. */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** Floor for linear values entering `pow` in WGSL. */
const POW_FLOOR = 1e-7;

/** Builds the debug comparison tone transform: exposure, saturation, then the selected curve, all read live. */
const createToneTransform = () => {
  const exposure = uniform(toneParams.exposure).onFrameUpdate(
    () => toneParams.exposure * 2 ** activeLook.exposureBias
  );
  const saturation = uniform(toneParams.saturation).onFrameUpdate(
    () => toneParams.saturation * activeLook.outputSaturation
  );
  const contrast = uniform(toneParams.contrast).onFrameUpdate(
    () => toneParams.contrast * activeLook.contrast
  );
  const shoulder = uniform(toneParams.shoulder).onFrameUpdate(
    () => toneParams.shoulder
  );
  const whitePoint = uniform(toneParams.whitePoint).onFrameUpdate(
    () => toneParams.whitePoint
  );
  // One weight per curve, exactly one of them 1: a nested `select` chain over these vec3 branches drew black for
  // every branch but the first in r186 (checked in the browser, 2026-11-10), so the curves are blended by weights.
  const weights = TONE_CURVES.map((name) =>
    uniform(0).onFrameUpdate(() => (toneParams.curve === name ? 1 : 0))
  );
  const shape = { b: 0, c: 1, key: [Number.NaN, 0, 0, 0] };
  const scaled = { contrast: 1, midOut: 0, shoulder: 0, whitePoint: 1 };
  /** Refreshes the Lottes coefficients when any shape input changed. */
  const refresh = () => {
    const { key } = shape;
    const contrastNow = toneParams.contrast * activeLook.contrast;

    if (
      key[0] !== contrastNow ||
      key[1] !== toneParams.shoulder ||
      key[2] !== toneParams.midOut ||
      key[3] !== toneParams.whitePoint
    ) {
      scaled.contrast = contrastNow;
      scaled.midOut = toneParams.midOut;
      scaled.shoulder = toneParams.shoulder;
      scaled.whitePoint = toneParams.whitePoint;

      const next = lottesCoefficients(scaled);

      shape.b = next.b;
      shape.c = next.c;
      key[0] = contrastNow;
      key[1] = toneParams.shoulder;
      key[2] = toneParams.midOut;
      key[3] = toneParams.whitePoint;
    }
  };
  const coefficientB = uniform(0).onFrameUpdate(() => {
    refresh();

    return shape.b;
  });
  const coefficientC = uniform(1).onFrameUpdate(() => {
    refresh();

    return shape.c;
  });

  /** The comparison tone curve on one linear HDR colour; returns display-linear colour for the `output` stage to encode. */
  return (color: Node) => {
    const rgba = color as Node<'vec4'>;
    const linear = rgba.rgb.mul(exposure).max(0);
    const luma = dot(linear, vec3(...LUMA));
    const graded = mix(vec3(luma), linear, saturation).max(0);
    // Lottes (GDC 2016) with ADR 0051's white-point hold (the former shipped curve, kept for A/B comparison).
    const xa = pow(graded.min(whitePoint).max(POW_FLOOR), vec3(contrast));
    const painterly = clamp(
      xa.div(pow(xa, vec3(shoulder)).mul(coefficientB).add(coefficientC)),
      0,
      1
    );
    // Gentle 0.18-pivoted shadow-anchor contrast before Neutral so `tone.curve = 'neutral'` matches shipped output.
    const contrasted = pow(
      graded.div(CONTRAST_PIVOT).max(POW_FLOOR),
      vec3(contrast)
    ).mul(CONTRAST_PIVOT);
    const one = float(1);
    const curves: readonly Node<'vec3'>[] = [
      painterly,
      agxToneMapping(graded, one) as Node<'vec3'>,
      acesFilmicToneMapping(graded, one) as Node<'vec3'>,
      clamp(neutralToneMapping(contrasted, one) as Node<'vec3'>, 0, 1),
      reinhardToneMapping(graded, one) as Node<'vec3'>,
      clamp(graded, 0, 1)
    ];
    const toned = curves
      .map((node, index) => node.mul(weights[index] ?? 0))
      .reduce((sum, term) => sum.add(term));

    return vec4(toned, rgba.a);
  };
};

/** Creates the debug tone-comparison and `.cube` override controller over the match pipeline. */
export const createToneGrade = (pipeline: Pipeline) => {
  const tone = createToneTransform();
  let custom:
    undefined | { readonly size: number; readonly texture: Data3DTexture };
  let toneOn = false;

  return {
    /** Frees any loaded `.cube` texture and removes the debug tone override from the graph. */
    dispose: () => {
      if (toneOn) pipeline.setTone(undefined);
      toneOn = false;
      if (custom !== undefined) {
        pipeline.setCustomGrade(undefined);
        custom.texture.dispose();
        custom = undefined;
      }
    },
    /**
     * Loads a `.cube` LUT (Resolve, Photoshop, OCIO exports) as the `custom` grade override and selects it. The file's
     * domain is taken as 0-1, the usual case for display LUTs.
     */
    loadCube: async (url: string) => {
      try {
        const result = await new LUTCubeLoader().loadAsync(url);

        custom?.texture.dispose();
        custom = { size: result.size, texture: result.texture3D };
        gradeParams.lut = 'custom';
        pipeline.setCustomGrade(custom);

        return undefined;
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error));
      }
    },
    /** Adds or removes the debug comparison tone override to match `tone.enabled`, Modern only. */
    sync: (modern: boolean) => {
      const wantTone = modern && toneParams.enabled;

      if (wantTone !== toneOn) {
        pipeline.setTone(wantTone ? tone : undefined);
        toneOn = wantTone;
      }
    }
  };
};
