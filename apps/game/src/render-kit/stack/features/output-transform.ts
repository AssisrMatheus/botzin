// The Modern output transform (ADR 0051): exposure, saturation and the Lottes curve shaped like the reference's, run on
// the linear HDR colour inside the `output` stage before the sRGB encode. Built only while the frame is lit by the
// real-time model (`lens-setup.ts`); the Classic frame keeps the identity output. The values are the `tone` levers'
// (`tone-params.ts`), read live by uniforms, so tuning them never rebuilds the graph. The debug `tone.enabled` lever
// replaces this transform with a comparison curve (`tone-grade.ts`, debug builds only).
// spec: docs/adr/0051-modern-output-transform.md
import { clamp, dot, mix, pow, uniform, vec3, vec4 } from 'three/tsl';
import { type Node } from 'three/webgpu';

import { activeLook } from '../modern-look.ts';
import { lottesCoefficients, toneParams } from './tone-params.ts';

/** Rec. 709 luminance weights (the saturation's grey). */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** Builds the Modern transform: one function over the `output` stage's colour, with its uniforms made once. */
// spec: docs/adr/0051-modern-output-transform.md#decision
export const createModernOutput = () => {
  // T-467: the map look's exposure bias in stops over the shared exposure (one exposure per place, as the reference).
  const exposure = uniform(toneParams.exposure).onFrameUpdate(
    () => toneParams.exposure * 2 ** activeLook.exposureBias
  );
  // T-467 round 4: the map look's output saturation and contrast scales over the shared values.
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
  // The two derived coefficients, recomputed only when a shape lever changed (no object per frame).
  const shape = { b: 0, c: 1, key: [Number.NaN, 0, 0, 0] };
  /** The curve's shape inputs with the map's contrast scale (rewritten in place, no object per frame). */
  const scaled = { contrast: 1, midOut: 0, shoulder: 0, whitePoint: 1 };
  /** Refreshes `shape` when the curve's inputs changed. */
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

  /** The curve on one linear HDR colour; returns display-linear colour for the encode. */
  return (color: Node) => {
    const rgba = color as Node<'vec4'>;
    const linear = rgba.rgb.mul(exposure);
    const grey = dot(linear, vec3(...LUMA));
    const saturated = mix(vec3(grey), linear, saturation).max(0);
    // Lottes (GDC 2016), per channel as the reference applies its curve: x^a / ((x^a)^d b + c). The curve reaches 1 at
    // the white point and falls past it, so a channel is held at the white point first: highlights burn to white, as the
    // reference's do, instead of darkening and turning hue (T-457 attempt 2; `modernTone` is the CPU twin the tests pin).
    const xa = pow(saturated.min(whitePoint), vec3(contrast));
    const toned = clamp(
      xa.div(pow(xa, vec3(shoulder)).mul(coefficientB).add(coefficientC)),
      0,
      1
    );

    return vec4(toned, rgba.a);
  };
};
