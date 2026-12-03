import type { Material, Node } from 'three/webgpu';

// The shading of generated material maps (`engine/textures/material-maps.ts`) on lit world materials: shapes,
// interiors and the terrain's blended layers. Nothing here runs while no map is bound: a material without maps builds
// exactly its authored shader.
//
// - Normal: a tangent-space map (XYZ in RGB, +Y toward the image's top row, linear) perturbs the view normal through the
//   screen-space cotangent frame of the map's UV (no tangent attribute: the converted shapes and interiors carry none,
//   and computing one would change the shared geometry).
// - Height: a bump on top of the (normal-mapped) normal from the height's screen-space gradient (Mikkelsen's surface
//   gradient, as three's `BumpMapNode`), so normal and bump both show when both are on.
// - Roughness: the gloss of a sun specular lobe (normalized Blinn-Phong over a dielectric F0) that the original's
//   shading has none of.
// The real-time model lights the mapped normal through three.js's lights. The baked model's light is per vertex
// (shapes) or baked (interiors, terrain), so the mapped normal shades it as a relief factor: how much more or less the
// sun faces the mapped normal than the geometric one, which is 1 on a flat map and keeps the authored light.
// Look values (`materialMapTuning`): HYPOTHESIS, set by eye for the in-game evaluation, not from the original.
import {
  dot,
  faceDirection,
  float,
  max,
  normalViewGeometry,
  positionView,
  positionViewDirection,
  renderGroup,
  uniform,
  vec2,
  vec3
} from 'three/tsl';

import type { MaterialMapChannel } from '../../engine/textures/material-maps.ts';

import { materialMapTuning } from '../../engine/textures/material-map-settings.ts';

/** The dielectric reflectance at normal incidence the specular lobe uses. */
const F0 = 0.04;

const NORMAL_STRENGTH = uniform(materialMapTuning.normalStrength)
  .setGroup(renderGroup)
  .onFrameUpdate(() => materialMapTuning.normalStrength);
const BUMP_SCALE = uniform(materialMapTuning.bumpScale)
  .setGroup(renderGroup)
  .onFrameUpdate(() => materialMapTuning.bumpScale);
const RELIEF = uniform(materialMapTuning.relief)
  .setGroup(renderGroup)
  .onFrameUpdate(() => materialMapTuning.relief);
const SPECULAR = uniform(materialMapTuning.specular)
  .setGroup(renderGroup)
  .onFrameUpdate(() => materialMapTuning.specular);

/** The geometric view normal facing the eye (a back face's turned, as three's basic materials do). */
export const geometricNormalView = (): Node<'vec3'> =>
  normalViewGeometry.mul(faceDirection);

/**
 * Perturbs `normal` by a tangent-space normal sample through the screen-space cotangent frame of `uvNode` (three's
 * `perturbNormal2Arb`). The map stores +Y toward the top row and the textures are top row first, so +Y runs against +V.
 * @param normal the view-space normal to perturb (unit)
 * @param uvNode the UV the map was sampled at
 * @param sample the map's RGB (0..1)
 * @returns the perturbed view-space normal
 */
export const perturbByNormalMap = (
  normal: Node<'vec3'>,
  uvNode: Node<'vec2'>,
  sample: Node<'vec3'>
): Node<'vec3'> => {
  const q0 = positionView.dFdx();
  const q1 = positionView.dFdy();
  const st0 = uvNode.dFdx();
  const st1 = uvNode.dFdy();
  const q1perp = q1.cross(normal);
  const q0perp = normal.cross(q0);
  const tangent = q1perp.mul(st0.x).add(q0perp.mul(st1.x));
  const bitangent = q1perp.mul(st0.y).add(q0perp.mul(st1.y));
  const det = max(dot(tangent, tangent), dot(bitangent, bitangent));
  const scale = det
    .equal(0)
    .select(float(0), det.inverseSqrt().mul(faceDirection));
  const unpacked = sample.mul(2).sub(1);
  const xy = vec2(unpacked.x, unpacked.y.negate())
    .mul(NORMAL_STRENGTH)
    .mul(scale);

  return tangent
    .mul(xy.x)
    .add(bitangent.mul(xy.y))
    .add(normal.mul(unpacked.z))
    .normalize();
};

/**
 * Bumps `normal` by a height's screen-space gradient (Mikkelsen, "Bump Mapping Unparametrized Surfaces on the GPU";
 * three's `BumpMapNode` with the gradient from the height's own derivatives, so a blended height works too).
 * @param normal the view-space normal to bump (unit; already normal-mapped when a normal map is bound)
 * @param height the height (0..1)
 * @returns the bumped view-space normal
 */
export const bumpByHeight = (
  normal: Node<'vec3'>,
  height: Node<'float'>
): Node<'vec3'> => {
  const sigmaX = positionView.dFdx().normalize();
  const sigmaY = positionView.dFdy().normalize();
  const r1 = sigmaY.cross(normal);
  const r2 = normal.cross(sigmaX);
  const det = dot(sigmaX, r1).mul(faceDirection);
  const dHdx = height.dFdx().mul(BUMP_SCALE);
  const dHdy = height.dFdy().mul(BUMP_SCALE);
  const gradient = det.sign().mul(r1.mul(dHdx).add(r2.mul(dHdy)));

  return det.abs().mul(normal).sub(gradient).normalize();
};

/**
 * The relief factor that lets a mapped normal re-shade baked light: 1 plus how much more the sun faces the mapped
 * normal than the geometric one, clamped to [0, 2]. A flat map gives 1 (the authored light).
 * @param mapped the mapped view normal
 * @param geometric the geometric view normal
 * @param sunView the unit direction toward the sun, view space
 * @returns the factor
 */
export const reliefFactor = (
  mapped: Node<'vec3'>,
  geometric: Node<'vec3'>,
  sunView: Node<'vec3'>
): Node<'float'> =>
  float(1)
    .add(
      max(dot(mapped, sunView), 0)
        .sub(max(dot(geometric, sunView), 0))
        .mul(RELIEF)
    )
    .clamp(0, 2);

/**
 * The sun's specular lobe at a roughness: normalized Blinn-Phong (`(s + 8) / 8pi * (N.H)^s`, `s = 2 / a^2 - 2` with
 * `a = roughness^2`), times F0, N.L and the sun's radiance.
 * @param normal the (mapped) view normal
 * @param roughness the perceptual roughness (0..1)
 * @param sunView the unit direction toward the sun, view space
 * @param radiance the sun's radiance
 * @returns the reflected light
 */
export const sunSpecular = (
  normal: Node<'vec3'>,
  roughness: Node<'float'>,
  sunView: Node<'vec3'>,
  radiance: Node<'vec3'>
): Node<'vec3'> => {
  const alpha = roughness.clamp(0.05, 1).pow(2);
  const shininess = float(2).div(alpha.mul(alpha)).sub(2).clamp(1, 2048);
  const half = sunView.add(positionViewDirection).normalize();
  const nDotH = max(dot(normal, half), 0);
  const nDotL = max(dot(normal, sunView), 0);
  const lobe = shininess
    .add(8)
    .div(8 * Math.PI)
    .mul(nDotH.pow(shininess));

  return radiance.mul(lobe.mul(nDotL).mul(F0).mul(SPECULAR)).max(vec3(0));
};

/**
 * The channels a material already has as maps or node inputs (never replaced by generated maps). A normal map, normal
 * node or bump map owns the shading normal, which both the generated normal and the generated bump would replace, so it
 * claims both; a displacement map claims the height.
 */
export const authoredChannelsOf = (material: Material) => {
  const fields = material as unknown as Partial<
    Record<
      | 'bumpMap'
      | 'displacementMap'
      | 'normalMap'
      | 'normalNode'
      | 'roughnessMap'
      | 'roughnessNode',
      unknown
    >
  >;
  /** Whether a field holds a map or a node. */
  const present = (value: unknown) => value !== undefined && value !== null;
  const authored = new Set<MaterialMapChannel>();
  if (
    present(fields.normalMap) ||
    present(fields.normalNode) ||
    present(fields.bumpMap)
  ) {
    authored.add('normal');
    authored.add('height');
  }
  if (present(fields.displacementMap)) authored.add('height');
  if (present(fields.roughnessMap) || present(fields.roughnessNode))
    authored.add('roughness');
  return authored;
};
