// The liquid surfaces through the Modern output (T-517 Part G; owner 2026-11-29: "water surfaces the same as the
// original at every level, the Modern difference in the waves only").
//
// A Modern liquid's colour starts from the Classic surface (`liquid-surface-nodes.ts`), but the Modern output curve and
// the per-map grade then darkened and tinted it (measured, `work/look-pass/g/attrib/`: with the grade off and the curve
// near identity the gaps fell by half). The colour hooks therefore hand the curve and the grade the surface colour they
// turn back into the Classic surface's display: the surface (unpremultiplied) is encoded as Classic displays it, passed
// through the mounted grade's inverse table and the curve's exact inverse, and premultiplied again. A fully covering
// surface then displays as Classic shows it; a translucent one does for its own share (the blend with what lies behind
// happens before the curve, which is linear below its shoulder). While no Modern grade is mounted (Classic output),
// `LIQUID_COMPENSATION` is 0 and the colour is the Classic one unchanged.
// spec: docs/modern-rendering/water.md#surface-colour-through-the-modern-output-t-517-part-g
import type { Node } from 'three/webgpu';

import { max, mix, sRGBTransferEOTF, sRGBTransferOETF } from 'three/tsl';

import {
  invertGrade,
  LIQUID_COMPENSATION,
  modernOutputInverse
} from './output-transform.ts';

/**
 * The premultiplied linear surface colour that the Modern curve and grade show as the Classic surface
 * (`premultiplied`, `coverage`: the Classic composed colour and its coverage, `world/water.ts`).
 */
// spec: docs/modern-rendering/water.md#surface-colour-through-the-modern-output-t-517-part-g
export const classicSurfaceThroughOutput = (
  premultiplied: Node<'vec3'>,
  coverage: Node<'float'>
): Node<'vec3'> => {
  const surface = premultiplied.div(max(coverage, 1e-4));
  const display = sRGBTransferOETF(surface.clamp(0, 1)) as Node<'vec3'>;
  const beforeGrade = sRGBTransferEOTF(invertGrade(display)) as Node<'vec3'>;
  const compensated = modernOutputInverse(beforeGrade);

  return mix(surface, compensated, LIQUID_COMPENSATION).mul(coverage);
};
