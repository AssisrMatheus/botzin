import {
  abs,
  cameraPosition,
  float,
  Fn,
  mix,
  output,
  positionWorld,
  renderGroup,
  select,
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
  Vector2,
  Vector3
} from 'three/webgpu';

import type { SkyDesc } from '../world/map-environment.ts';

import { WORLD_1_SKY } from '../world/world-environment.ts';
import { createModernFog } from './world-fog-modern.ts';
import { createFogOriginNode, objectFogHaze } from './world-fog-shapes.ts';
import {
  buildFogBandsInto,
  createPackedFogBands,
  hazeAndFogPacked,
  MAX_FOG_BANDS,
  volumeHazeFixed
} from './world-fog-volumes.ts';

/**
 * The `Sky` fields the haze reads: the map's (`map-environment.ts`), world_1's by default. `fogVolumes` is optional: a
 * sky without it has no volume term.
 */
export type FogSky = Partial<Pick<SkyDesc, 'fogVolumes'>> &
  Pick<SkyDesc, 'fogColor' | 'fogDistance' | 'visibleDistance'> & {
    /** Dev only (T-089): the haze's start distance instead of `fogDistance`, as the scene parsed `?debug&fogstart=`. */
    readonly fogStart?: number;
  };

/**
 * The scene's distance ramp, `SceneState::getHaze` (`bin:0x5cd630`: 0 to the fog distance, 1 past the visible distance,
 * `1 - ((d - fogDistance) * fogScale - 1)^2` between). It excludes the volume term, which depends on height
 * (`world-fog-volumes.ts`, `bin:0x5df920`); with every volume at percentage 0 (world_1, iceland: `fogStorm1 = 1`) the
 * two are the same.
 */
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

/** world_1's whole haze in the {@link FogModel.hazeAt} shape: its volumes are all at percentage 0, so the ramp alone. */
export const worldFogHaze = (_cameraZ: number, distance: number) =>
  worldFogFactor(distance);

/** The distance ramp as a node: 0 to the fog distance, 1 past the visible distance, a parabola between. */
const rampNode = (
  distance: Node<'float'>,
  start: Node<'float'>,
  span: Node<'float'>
) => {
  const remaining = float(1).sub(distance.sub(start).div(span).clamp(0, 1));

  return float(1).sub(remaining.mul(remaining));
};

/**
 * The one fog model (ADR 0015, decision 6). The scene's `fogNode` and the water's last pass both build their haze
 * from `factor`, so a change to the fog lands here. The model owns the formula and the colour; each consumer keeps its
 * own blend domain (the scene blends in linear space, the water in the encoded domain, the sky bans have their own
 * alpha: `sky.ts` is the one consumer that doesn't call `factor` yet).
 */
// spec: docs/specs/game/engine/render-kit.md#rules
export const createWorldFogModel = (sky: FogSky = WORLD_1_SKY) => {
  const { fogColor, fogDistance, visibleDistance } = sky;
  const volumes = sky.fogVolumes ?? [];
  const linear = new Color().setRGB(...fogColor, SRGBColorSpace);
  // The distances and the encoded colour are uniforms so the dev inspector can move them without a recompile; the
  // values start as the mission's, and the shader result is the same as with constants.
  // Dev only (T-089): `sky.fogStart` is the page's `?debug&fogstart=<d>`, a match param: the haze starts at `d`
  // instead of the mission's fog distance. Setting it to the visible distance (500) is the original's fog-off switch in
  // `SceneGraph::mFogDistance`, so both renderers can be captured fogged and unfogged at one camera (`work/t-089/run3/`).
  // The kit reads no URL (render-kit.md, "Rules"): the scene parses it and passes the number.
  const startDistance = sky.fogStart ?? fogDistance;
  // WHY the render group (T-455 attempt 3, owner 2026-11-20): three's default object group skips the upload for a plain
  // node material whose own properties stop changing (r187 `NodeMaterialObserver.needsRefresh`), so a lever write after
  // the first frames never reached such a material (the `fog` feature scene's panels, T-455). The render group uploads
  // once per render: the same values, so the Classic frame is unchanged.
  const start = uniform(startDistance).setGroup(renderGroup);
  const span = uniform(
    Math.max(visibleDistance - startDistance, 1e-3)
  ).setGroup(renderGroup);
  // T-517 Part H: the same ramp, never held at 0. The Modern liquid surfaces fog themselves with the original's haze
  // (water.md "The liquid surface keeps the original's haze"), so their copy follows `setFog` but not `setClassicHaze`.
  const liquidStart = uniform(startDistance).setGroup(renderGroup);
  const liquidSpan = uniform(span.value).setGroup(renderGroup);
  // The ramp's own values, kept while the Modern fog holds the Classic haze at 0 (`setClassicHaze`, T-455).
  let rampStart = startDistance;
  let rampSpan = span.value;
  let classicHaze = true;
  // The Modern half of the model (T-455): the map's layer list and its uniforms, drawn only when a Volumetrics level
  // above `classic` asks for it (`features/fog.ts`).
  const modern = createModernFog(sky);
  const encodedNode = uniform(new Vector3(...fogColor)).setGroup(renderGroup);
  /** The distance ramp as a node: 0 to the fog distance, 1 past the visible distance, a parabola between. */
  const rampOf = (distance: Node<'float'>) => rampNode(distance, start, span);
  // The volume term. The bands depend on the camera's height and are rebuilt on the CPU once per render (the original
  // does it once per frame in `SceneState::setupFog`, `bin:0x5e00f0`); the shader walks them per fragment, vertex or
  // object. A map whose volumes are all at percentage 0 (world_1, iceland: `fogStorm1 = 1`; no script calls
  // `stormFog`) builds none of it, so its shaders are the distance ramp alone.
  const volumesLive = volumes.some(
    (volume) => volume.percentage > 0 && volume.visibleDistance > 0
  );
  const bandNodes = {
    negative: Array.from({ length: MAX_FOG_BANDS }, () =>
      uniform(new Vector2()).setGroup(renderGroup)
    ),
    positive: Array.from({ length: MAX_FOG_BANDS }, () =>
      uniform(new Vector2()).setGroup(renderGroup)
    )
  };
  /** The bands the liquid surfaces read (T-517 Part H): the same bands, never zeroed by `setClassicHaze`. */
  const liquidBandNodes = {
    negative: Array.from({ length: MAX_FOG_BANDS }, () =>
      uniform(new Vector2()).setGroup(renderGroup)
    ),
    positive: Array.from({ length: MAX_FOG_BANDS }, () =>
      uniform(new Vector2()).setGroup(renderGroup)
    )
  };
  /** The packed bands, rebuilt in place: the shader's uniforms and the CPU haze both read them. */
  const packed = createPackedFogBands();
  let builtAt = Number.NaN;
  /**
   * Rebuilds the band uniforms for a camera at Torque height `cameraZ`. Allocates nothing: `buildFogBandsInto` writes
   * the packed arrays in place and the uniforms' vectors are set, never replaced.
   */
  const setCameraHeight = (cameraZ: number) => {
    if (cameraZ === builtAt) {
      return;
    }

    builtAt = cameraZ;
    buildFogBandsInto(volumes, cameraZ, packed);
    // The liquid surfaces' copy is written before the hold zeroes the factors.
    for (let index = 0; index < MAX_FOG_BANDS; index += 1) {
      liquidBandNodes.positive[index]?.value.set(
        packed.positive[index * 2] ?? 0,
        packed.positive[index * 2 + 1] ?? 0
      );
      liquidBandNodes.negative[index]?.value.set(
        packed.negative[index * 2] ?? 0,
        packed.negative[index * 2 + 1] ?? 0
      );
    }
    if (!classicHaze) {
      // Every band's factor (the odd entries) to 0: the volume term adds nothing while the Modern fog draws the fog.
      for (let index = 1; index < packed.positive.length; index += 2)
        packed.positive[index] = 0;
      for (let index = 1; index < packed.negative.length; index += 2)
        packed.negative[index] = 0;
    }

    for (let index = 0; index < MAX_FOG_BANDS; index += 1) {
      bandNodes.positive[index]?.value.set(
        packed.positive[index * 2] ?? 0,
        packed.positive[index * 2 + 1] ?? 0
      );
      bandNodes.negative[index]?.value.set(
        packed.negative[index * 2] ?? 0,
        packed.negative[index * 2 + 1] ?? 0
      );
    }
  };
  /** The distance ramp on numbers, from the same start and span the shader reads (so `setFog` moves both). */
  const rampNumber = (distance: number) => {
    const remaining =
      1 - Math.max(0, Math.min(1, (distance - start.value) / span.value));

    return 1 - remaining * remaining;
  };

  if (volumesLive) {
    // Any one of the band uniforms drives the rebuild; the rest find the height unchanged and return at once. The
    // camera's scene Y is Torque's Z.
    for (const node of [
      ...bandNodes.positive,
      ...bandNodes.negative,
      ...liquidBandNodes.positive,
      ...liquidBandNodes.negative
    ]) {
      node.onRenderUpdate(({ camera }) => {
        if (camera !== null) {
          setCameraHeight(camera.matrixWorld.elements[13]);
        }
      });
    }
  }

  /** `SceneState::getHazeAndFog` (`bin:0x5df920`) of a distance node and a height-difference node (Torque Z). */
  const hazeNodeOf =
    (startNode: typeof start, spanNode: typeof span, bands: typeof bandNodes) =>
    (distance: Node<'float'>, deltaZ: Node<'float'>): Node<'float'> => {
      const base = rampNode(distance, startNode, spanNode);

      if (!volumesLive) {
        return base;
      }

      return Fn(() => {
        const below = deltaZ.lessThan(0);
        const height = abs(deltaZ).toVar();
        const remaining = distance.toVar();
        const live = float(1).toVar();
        const haze = float(0).toVar();

        for (let index = 0; index < MAX_FOG_BANDS; index += 1) {
          const positive = bands.positive[index];
          const negative = bands.negative[index];

          if (positive === undefined || negative === undefined) {
            continue;
          }

          const cap = select(below, negative.x, positive.x);
          const factor = select(below, negative.y, positive.y);
          const inside = height.lessThan(cap);
          const sub = select(inside, remaining, remaining.mul(cap).div(height));

          haze.addAssign(
            select(live.greaterThan(0.5), sub.mul(factor), float(0))
          );
          remaining.subAssign(sub);
          height.subAssign(cap);
          live.assign(select(inside, float(0), live));
        }

        // Past the visible distance the ramp is 1 before the volumes are read (`bin:0x5df920`).
        return select(
          base.greaterThanEqual(1),
          float(1),
          base.add(haze).min(1)
        );
      })();
    };

  const hazeAndFogNode = hazeNodeOf(start, span, bandNodes);
  /** The haze of the liquid surfaces (T-517 Part H): the same function on the never-held copies. */
  const liquidHazeAndFogNode = hazeNodeOf(
    liquidStart,
    liquidSpan,
    liquidBandNodes
  );

  return {
    /** The fog colour as the mission and `glColor3ub` give it: sRGB-encoded, for passes that blend encoded values. */
    colorEncoded: fogColor,
    /** The same colour as a uniform, so a pass that blends encoded values follows {@link setFog}. */
    colorEncodedNode: encodedNode,
    /** The fog colour in the working (linear) space, for materials that blend in it. */
    colorLinear: linear,
    /**
     * The distance ramp, 0 to 1, for a distance node (`SceneState::getHaze`, `bin:0x5cd630`), without the volume term:
     * what a consumer that has no height uses.
     */
    factor: (distance: Node<'float'>) => rampOf(distance),
    fogDistance,
    /**
     * The whole haze, `SceneState::getHazeAndFog(dist, deltaZ)` (`bin:0x5df920`): the ramp plus the fog volumes' term
     * for the point `distance` away and `deltaZ` above the camera (Torque Z, scene Y), clamped to 1. The terrain, the
     * shapes (by their origin), the foliage and the water (by its vertices) all call this.
     */
    hazeAndFog: hazeAndFogNode,
    /**
     * The whole haze on numbers, for the CPU consumers (the statics' cull, the projected shadows):
     * `SceneState::getHazeAndFog(dist, deltaZ)` (`bin:0x5df920`) with the bands of a camera at Torque height `cameraZ`
     * (scene Y; rebuilt in place when it changed). The ramp alone when no volume is live. Allocates nothing.
     */
    hazeAt: (cameraZ: number, distance: number, deltaZ: number) => {
      if (!volumesLive) {
        return rampNumber(distance);
      }

      setCameraHeight(cameraZ);

      return hazeAndFogPacked(rampNumber, packed, distance, deltaZ);
    },
    /**
     * {@link hazeAt} with cells in and out, so no double crosses the call (T-340): reads `cells[0]` the camera's Torque
     * height, `cells[1]` the distance and `cells[2]` the height difference, writes the haze into `cells[3]`. The ramp is
     * `rampNumber` written inline (the same operations, so the same bits).
     */
    hazeInto: (cells: Float64Array) => {
      if (volumesLive) {
        setCameraHeight(cells[0] ?? 0);
        cells[3] = hazeAndFogPacked(
          rampNumber,
          packed,
          cells[1] ?? 0,
          cells[2] ?? 0
        );

        return;
      }

      const remaining =
        1 -
        Math.max(0, Math.min(1, ((cells[1] ?? 0) - start.value) / span.value));

      cells[3] = 1 - remaining * remaining;
    },
    /**
     * {@link hazeAndFog} on copies of the ramp and bands that `setClassicHaze` never holds at 0 (T-517 Part H): the
     * original's own haze of a liquid surface, which the Modern liquids keep at every level.
     */
    liquidHazeAndFog: liquidHazeAndFogNode,
    /**
     * The Modern half (T-455): the seeded layer list, its tuning, the underwater switch and the uniforms the layer fog
     * node reads.
     */
    modern,
    /** The packed bands as built for the last camera height (read-only view, for tests and the Inspector). */
    packedBands: packed,
    /** `SceneState::getHaze(distance)` (`bin:0x5cd630`) alone: the ramp without the volume term, on numbers. */
    rampAt: rampNumber,
    /** Rebuilds the bands for a camera height now; the shader's own update does this once per render. */
    setCameraHeight,
    /**
     * Turns the Classic haze on or off without touching a Classic shader (T-455): off puts the ramp's start out of
     * reach and the bands' factors at 0, so every consumer that fogs itself in the encoded domain (interiors, water,
     * terrain detail, the CPU haze of the statics and the projected shadows) reads a haze of 0 while the Modern fog
     * draws the fog; on restores the values exactly, so Classic is the same frame.
     */
    setClassicHaze: (on: boolean) => {
      if (on === classicHaze) return;
      classicHaze = on;
      // 1e30 is finite in float32: the ramp's `( d - start ) / span` stays a number and clamps to 0.
      start.value = on ? rampStart : 1e30;
      span.value = rampSpan;
      // The bands rebuild (zeroed or not) at the next render or CPU haze query.
      builtAt = Number.NaN;
    },
    /**
     * Dev inspector only: moves the haze start, its end (the visible distance) and its sRGB-encoded colour. Every
     * consumer of {@link FogModel} follows, because they all read these uniforms.
     */
    setFog: (settings: {
      readonly color: readonly [number, number, number];
      readonly distance: number;
      readonly visibleDistance: number;
    }) => {
      rampStart = settings.distance;
      rampSpan = Math.max(settings.visibleDistance - settings.distance, 1e-3);
      liquidStart.value = rampStart;
      liquidSpan.value = rampSpan;
      if (classicHaze) {
        start.value = rampStart;
        span.value = rampSpan;
      }
      linear.setRGB(...settings.color, SRGBColorSpace);
      encodedNode.value.set(...settings.color);
      modern.setMission(settings);
    },
    visibleDistance,
    /**
     * `SceneState::getFog(distance, deltaZ)` (`bin:0x5df840`): the volume term alone, unclamped, for a camera at Torque
     * height `cameraZ`. The fog texture builder (`bin:0x5cd890`) sums it with {@link rampAt} per texel.
     */
    volumeAt: (cameraZ: number, distance: number, deltaZ: number) => {
      setCameraHeight(cameraZ);

      return volumeHazeFixed(packed, distance, deltaZ);
    },
    /** Whether any volume has a non-zero percentage, so {@link hazeAndFog} is more than the ramp. */
    volumesLive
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
    positionWorld.y.sub(cameraPosition.y),
    model.hazeAndFog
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
