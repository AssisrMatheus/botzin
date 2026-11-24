// The weather's screen-space stage (T-465, time-of-day-weather.md 4.3 and 4.4): one full-screen pass in the `scene`
// slot, after the scene stage, over the pre-pass depth and normal (drawn once a frame at the pipeline's top level; this
// stage only samples them). Per pixel it rebuilds the world point and normal, then:
//
// - **Wet ground** (rain maps, Medium up): a surface facing up (world normal y above 0.6) takes
//   `colour x mix( 1, wetAlbedo, wetness x up )`, Lagarde's darkening of a wet porous albedo (`lagarde-2013-rain`; the
//   page's `0.3` at full porosity read as 0.7 for the port's mixed materials, a look value).
// - **Puddles** (High, Ultra; `weather.puddles`): where the ground is flat (normal y above 0.95) a world-space value
//   noise over x and z (cells of `puddleScale` metres, so puddles stay put as the camera moves) above `1 - coverage`
//   becomes still water: Schlick's F0 0.02 over the reflection of the view ray in the up axis, sampled from the sky cube
//   (the clouds' `skyCube`) when the frame has one, else the horizon colour; `sky` is the same without a screen march
//   (the `puddles-need-screen-reflections` rule; no march is built here either, so both read the sky).
// - **Flash** (storm maps, a flash map built): the ground lit by `flashColour x F( x, z ) x gain` times its own colour,
//   and the sky lit where the view ray meets the cloud deck at `cloudBase` metres, `flashColour x F x skyGain`.
//
// The pre-pass is at half size, so a puddle's edge or a flash's light can be one pre-pass texel off at a silhouette.
// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
import {
  cameraPosition,
  cameraProjectionMatrixInverse,
  cameraWorldMatrix,
  float,
  floor,
  fract,
  getViewPosition,
  hash,
  mix,
  normalize,
  pow,
  reflect,
  screenUV,
  select,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import { Color, type Node, type TextureNode } from 'three/webgpu';

import type { FlashMap } from './flash-map.ts';

/** The live values the stage reads (written once a frame by the feature). */
export const weatherStageUniforms = {
  cloudBase: uniform(300),
  flashColour: uniform(new Color(0.78, 0.82, 1)),
  flashGain: uniform(1),
  horizon: uniform(new Color(0.6, 0.62, 0.66)),
  puddleCoverage: uniform(0.35),
  puddleScale: uniform(6),
  skyGain: uniform(0.6),
  wetAlbedo: uniform(0.7),
  wetness: uniform(1)
};

/** A smooth value noise of a 2D point (cells of 1). */
const valueNoise = (p: Node<'vec2'>) => {
  // Offset into positive cells: TSL's `hash` takes its seed as a `u32`, and a negative float converts to 0 in WGSL.
  const cell = floor(p).add(65_536);
  const f = fract(p);
  const u = f.mul(f).mul(f.mul(-2).add(3));
  /** The hash of a lattice corner. */
  const corner = (x: number, y: number) =>
    hash(cell.x.add(x).mul(127.1).add(cell.y.add(y).mul(311.7)));

  return mix(
    mix(corner(0, 0), corner(1, 0), u.x),
    mix(corner(0, 1), corner(1, 1), u.x),
    u.y
  );
};

/** What the stage draws. */
export type WeatherStageParts = {
  readonly depth: TextureNode;
  readonly flash?: FlashMap;
  readonly normal: TextureNode;
  readonly puddles: 'screen' | 'sky' | null;
  /** The clouds' sky cube (`skyCube`), when the frame has one. */
  readonly sky?: TextureNode;
  readonly wet: boolean;
};

/** Builds the stage's colour node over the previous stage's colour. */
export const weatherStageNode = (previous: Node, parts: WeatherStageParts) => {
  const u = weatherStageUniforms;
  const colour = previous as Node<'vec4'>;
  const depth = parts.depth.sample(screenUV).r;
  const view = getViewPosition(screenUV, depth, cameraProjectionMatrixInverse);
  const world = cameraWorldMatrix.mul(vec4(view, 1)).xyz;
  const normal = normalize(
    cameraWorldMatrix.mul(vec4(parts.normal.sample(screenUV).xyz, 0)).xyz
  );
  const surface = depth.lessThan(0.999_999);
  const up = select(surface, smoothstep(0.6, 0.8, normal.y), float(0));
  let rgb = colour.rgb;

  if (parts.wet) rgb = rgb.mul(mix(float(1), u.wetAlbedo, u.wetness.mul(up)));

  if (parts.puddles !== null) {
    const flat = select(surface, smoothstep(0.95, 0.99, normal.y), float(0));
    const noise = valueNoise(world.xz.div(u.puddleScale));
    const mask = smoothstep(
      float(1).sub(u.puddleCoverage),
      float(1.05).sub(u.puddleCoverage),
      noise
    ).mul(flat);
    const toEye = normalize(cameraPosition.sub(world));
    const cos = toEye.y.max(0);
    const fresnel = float(0.02).add(pow(float(1).sub(cos), 5).mul(0.98));
    const ray = reflect(toEye.negate(), vec3(0, 1, 0));
    const sky: Node<'vec3'> =
      parts.sky === undefined
        ? vec3(u.horizon as unknown as Node<'vec3'>)
        : (parts.sky.sample(ray) as unknown as Node<'vec4'>).rgb;
    // Still water over a dark wet bed: the bed darkens, the sky shows by Fresnel.
    // At least 8 % of the sky shows (a puddle's ripples and the overcast keep it from going black at a steep view).
    const shown = fresnel.max(0.08);
    const puddle = rgb.mul(0.3).mul(shown.oneMinus()).add(sky.mul(shown));

    rgb = mix(rgb, puddle, mask);
  }

  if (parts.flash !== undefined) {
    const { map, window } = parts.flash;
    const origin = uniform(window.origin);
    /** The map's value at a scene x and z (0 past the window's edge: the edge texel is the falloff's tail). */
    const at = (xz: Node<'vec2'>) =>
      texture(
        map,
        xz.sub(origin).div(window.span).add(0.5).clamp(vec2(0), vec2(1))
      ).r;
    const ground = at(world.xz);
    // The sky: where the view ray meets the cloud deck (none for a ray going down).
    const dir = normalize(world.sub(cameraPosition));
    const t = u.cloudBase.sub(cameraPosition.y).div(dir.y.max(1e-3));
    const deck = at(cameraPosition.xz.add(dir.xz.mul(t)));
    const flashColour = u.flashColour as unknown as Node<'vec3'>;
    const above = select(dir.y.greaterThan(0.02), float(1), float(0));
    const lit = select(
      surface,
      rgb.mul(flashColour).mul(ground).mul(u.flashGain),
      flashColour.mul(deck).mul(u.skyGain).mul(above)
    );

    rgb = rgb.add(lit);
  }

  return vec4(rgb, colour.a);
};
