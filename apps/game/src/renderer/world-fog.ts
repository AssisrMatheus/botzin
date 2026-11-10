import {
  cameraPosition,
  float,
  Fn,
  mix,
  output,
  positionWorld,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  uniform,
  vec3,
  vec4
} from 'three/tsl';
import {
  Color,
  type Node,
  type Scene,
  SRGBColorSpace,
  Vector3
} from 'three/webgpu';

import type { SkyDesc } from './map-environment.ts';

import { WORLD_1_SKY } from './world-environment.ts';
import { createFogOriginNode, objectFogHaze } from './world-fog-shapes.ts';

/** The `Sky` fields the haze reads: the map's (`map-environment.ts`), world_1's by default. */
export type FogSky = Pick<
  SkyDesc,
  'fogColor' | 'fogDistance' | 'visibleDistance'
>;

/** The haze of a map's sky as a function of distance; its storm volume contributes zero (bin: 0x5cd630, 0x5df840). */
export const fogFactorOf =
  ({ fogDistance, visibleDistance }: FogSky) =>
  (distance: number) => {
    const remaining =
      1 -
      Math.max(
        0,
        Math.min(1, (distance - fogDistance) / (visibleDistance - fogDistance))
      );
    return 1 - remaining * remaining;
  };

/** Evaluates world_1's haze. */
export const worldFogFactor = fogFactorOf(WORLD_1_SKY);

/** The `?debug&fogstart=<distance>` parameter's value, or `undefined` when it is absent or not a finite number. */
export const parseDevFogStart = (search: string) => {
  const raw = new URLSearchParams(search).get('fogstart');
  const value = raw === null || raw === '' ? Number.NaN : Number(raw);

  return Number.isFinite(value) ? value : undefined;
};

/**
 * Dev only (T-089): with `?debug&fogstart=<d>` the haze starts at `d` instead of the mission's fog distance. Setting it
 * to the visible distance (500) is the original's fog-off switch in `SceneGraph::mFogDistance` (haze 0 up to the fog
 * distance, 1 beyond the visible distance), so both renderers can be captured fogged and unfogged at one camera
 * (`work/t-089/run3/`). `import.meta.env.DEV` is false in production builds, so this never ships.
 */
const devFogStart = () =>
  import.meta.env.DEV &&
  typeof location !== 'undefined' &&
  new URLSearchParams(location.search).has('debug')
    ? parseDevFogStart(location.search)
    : undefined;

/**
 * The one fog model (ADR 0015, decision 6). The scene's `fogNode` and the water's last pass both build their haze
 * from `factor`, so a change to the fog lands here. The model owns the formula and the colour; each consumer keeps its
 * own blend domain (the scene blends in linear space, the water in the encoded domain, the sky bans have their own
 * alpha: `sky.ts` is the one consumer that doesn't call `factor` yet).
 */
export const createWorldFogModel = (sky: FogSky = WORLD_1_SKY) => {
  const { fogColor, fogDistance, visibleDistance } = sky;
  const linear = new Color().setRGB(...fogColor, SRGBColorSpace);
  // The distances and the encoded colour are uniforms so the dev inspector can move them without a recompile; the
  // values start as the mission's, and the shader result is the same as with constants.
  const override = devFogStart();
  const startDistance = override ?? fogDistance;
  const start = uniform(startDistance);
  const span = uniform(Math.max(visibleDistance - startDistance, 1e-3));
  const encodedNode = uniform(new Vector3(...fogColor));

  return {
    /** The fog colour as the mission and `glColor3ub` give it: sRGB-encoded, for passes that blend encoded values. */
    colorEncoded: fogColor,
    /** The same colour as a uniform, so a pass that blends encoded values follows {@link setFog}. */
    colorEncodedNode: encodedNode,
    /** The fog colour in the working (linear) space, for materials that blend in it. */
    colorLinear: linear,
    /** The haze, 0 to 1, for a distance node (`SceneState::getHazeAndFog`, `sceneState.cc:934`; storm volume 0). */
    factor: (distance: Node<'float'>) => {
      const remaining = float(1).sub(distance.sub(start).div(span).clamp(0, 1));

      return float(1).sub(remaining.mul(remaining));
    },
    fogDistance,
    /**
     * Dev inspector only: moves the haze start, its end (the visible distance) and its sRGB-encoded colour. Every
     * consumer of {@link FogModel} follows, because they all read these uniforms.
     */
    setFog: (settings: {
      readonly color: readonly [number, number, number];
      readonly distance: number;
      readonly visibleDistance: number;
    }) => {
      start.value = settings.distance;
      span.value = Math.max(settings.visibleDistance - settings.distance, 1e-3);
      linear.setRGB(...settings.color, SRGBColorSpace);
      encodedNode.value.set(...settings.color);
    },
    visibleDistance
  };
};

/** The fog model every consumer takes. */
export type FogModel = ReturnType<typeof createWorldFogModel>;

/**
 * Installs the model as the scene's fog: the haze of the distance from the camera to each fragment, blended in the
 * sRGB-encoded domain. The original draws fog as `glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA)` into an 8-bit
 * framebuffer that holds encoded values, so `result = lit * (1 - haze) + fogColour * haze` on the encoded numbers
 * (`docs/research/sky-water.md`, "Fog"). three.js composites in linear light, so the node encodes the lit colour, mixes,
 * and decodes; a plain linear mix measured about 10 % too much haze in the middle of the ramp
 * (`work/t-089/run3/blend-check.py`).
 */
export const installFog = (scene: Scene, model: FogModel) => {
  // A marked shape (`world-fog-shapes.ts`) fogs by the distance of its origin, as `TSShapeInstance::setupFog` is given
  // one amount per object; every other material keeps the per-fragment distance.
  const origin = createFogOriginNode();
  const haze = objectFogHaze(
    origin,
    positionWorld.sub(cameraPosition).length(),
    model.factor
  );

  scene.fogNode = Fn(() => {
    const lit = vec3(output.rgb);
    // The colour-space helpers are typed as a bare `Node`; both take and return a `vec3`.
    const encoded = sRGBTransferOETF(lit) as Node<'vec3'>;
    const mixed = mix(encoded, vec3(model.colorEncodedNode), haze);

    return vec4(sRGBTransferEOTF(mixed) as Node<'vec3'>, float(output.a));
  })();
};

/** The same blend on numbers, for the test: encode, mix by `haze`, decode (one channel, 0 to 1). */
export const blendFogEncoded = (
  lit: number,
  fogEncoded: number,
  haze: number
) => {
  /** Linear to sRGB-encoded. */
  const encode = (value: number) =>
    value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
  /** sRGB-encoded to linear. */
  const decode = (value: number) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

  return decode(encode(lit) * (1 - haze) + fogEncoded * haze);
};
