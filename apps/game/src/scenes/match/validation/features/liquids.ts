// The `liquids` feature scene (T-461): a water body over a sloping sandy bed that rises out of it into a shore, a red
// pole standing in the water, a bot wading (its steps stamp ripples), and two small pools on the shore, acid (a green
// `OceanWater` block, as metalworld_2's) and lava. Everything is the Classic water material with the Modern liquid hook a
// Liquid quality level puts on it. The check reads: the GPU FFT height field against the CPU reference (`evolve` and
// `inverse2d` on the same `h0`) and its variance against the spectrum's band integral; the water moving between two
// frames; foam at the shore and none with its threshold raised out of reach; refraction (a frame without it differs) and
// absorption (red falls faster than blue with the water's depth); caustic contrast on the bed; the lava's crust and the
// acid's tint. Scene axes in the geometry (y up); Torque axes in the poses and probe points.
// spec: docs/specs/game/scenes/validation.md#feature-scenes
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
import {
  cameraPosition,
  mix,
  positionWorld,
  smoothstep,
  vec3
} from 'three/tsl';
import {
  BackSide,
  BoxGeometry,
  DataTexture,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  NoColorSpace,
  PlaneGeometry,
  RepeatWrapping,
  SphereGeometry,
  Vector3
} from 'three/webgpu';

import type { AcceptedBlocks } from '../../../../render-kit/world/water-mask.ts';
import type { FeatureDefinition } from './registry.ts';

import { loadBotModel } from '../../../../render-kit/shapes/shape-template.ts';
import {
  liquidLevers,
  liquidTuning
} from '../../../../render-kit/stack/features/liquids/liquid-params.ts';
import {
  evolve,
  inverse2d,
  inverseStockhamRow
} from '../../../../render-kit/stack/features/liquids/water-reference.ts';
import {
  createWater,
  type WaterParams
} from '../../../../render-kit/world/water.ts';
import { FLUID_SPACE_OFFSET } from '../../../../render-kit/world/world-environment.ts';
import { BOT_SHAPE_URL } from '../../world.ts';
import { applyPose } from '../apply-pose.ts';

/** The scene's poses: the lake from its south shore, the two pools from above the north shore. */
const POSES = {
  pools: { eye: [0, 22, 24], target: [0, 72, 1] },
  shore: { eye: [0, -14, 5], target: [0, 22, -1] }
} as const;

/** The caustic probe's pose (Torque axes): 10 m from the shallow bed at (-14, 10), looking down at it (T-461 fix). */
const CAUSTIC_POSE = { eye: [-14, 2, 5], target: [-14, 10, -1.5] } as const;

/** The check frame's width; its height follows the camera's aspect. */
const CHECK_WIDTH = 960;

/** The lake's still surface (Torque z) and where the bed crosses it (Torque y). */
const LAKE = { shoreY: 20, surface: 0 } as const;

/** The pools' surfaces and centres (Torque axes): acid left, lava right, on the shore. */
const POOLS = {
  acid: { x: -40, y: 72 },
  lava: { x: 40, y: 72 },
  radius: 8,
  surface: 2.5
} as const;

/** The pole: its centre (Torque x, y) and top (Torque z). */
const POLE = { top: 6, x: -4, y: 10 } as const;

/** The bot's wading line (Torque y) and its swing in x. */
const WADE = { swing: 6, x: 8, y: 15 } as const;

/** The lake bed and shore (Torque z at Torque x, y): a slope crossing the surface at `shoreY`, banks past |x| 80, two basins. */
export const groundAt = (x: number, y: number) => {
  const slope = Math.min(3, Math.max(-6, -6 + (y + 20) * 0.15));
  const bank = Math.max(slope, (Math.abs(x) - 80) * 0.3);
  /** A pool's basin: 2 m deep at its centre, meeting the shore at its radius. */
  const basin = (cx: number, cy: number) =>
    3 - 2.5 * Math.max(0, 1 - Math.hypot(x - cx, y - cy) / 10);

  return Math.min(
    bank,
    basin(POOLS.acid.x, POOLS.acid.y),
    basin(POOLS.lava.x, POOLS.lava.y)
  );
};

/** Torque `(x, y, z)` is scene `(x, z, -y)`. */
const scene3 = (torque: readonly [number, number, number]) =>
  new Vector3(torque[0], torque[2], -torque[1]);

/** A 4x4 surface texture of one encoded colour (the water's texture is read raw, like the map's). */
const flatTexture = (rgb: readonly [number, number, number]) => {
  const data = new Uint8Array(4 * 4 * 4);

  for (let index = 0; index < 16; index += 1)
    data.set([rgb[0], rgb[1], rgb[2], 255], index * 4);

  const map = new DataTexture(data, 4, 4);

  map.colorSpace = NoColorSpace;
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.needsUpdate = true;

  return map;
};

/** One block of 8 squares at a world corner (Torque x, y; the corner is a multiple of 8). */
const blocksAt = (x: number, y: number, count: number): AcceptedBlocks => ({
  accepted: new Uint8Array(count * count).fill(1),
  blocksX: count,
  blocksY: count,
  squaresX: count * 8,
  squaresY: count * 8,
  squareX0: (x + FLUID_SPACE_OFFSET) / 8,
  squareY0: (y + FLUID_SPACE_OFFSET) / 8
});

/** A still single-texture block's parameters. */
const blockParams = (
  name: string,
  liquidType: string,
  position: readonly [number, number, number],
  size: number,
  depth: number
): WaterParams => ({
  depthGradient: 1,
  distortGridScale: 0,
  distortMagnitude: 0,
  distortTime: 1,
  envMapIntensity: 0,
  flowAngle: 0,
  flowRate: 0,
  liquidType,
  maxAlpha: 1,
  minAlpha: 0,
  name,
  position,
  scale: [size, size, depth],
  shoreDepth: 4,
  specularColor: [0, 0, 0, 0],
  specularPower: 1,
  surfaceOpacity: liquidType === 'Lava' ? 1 : 0.7,
  surfaceParallax: 0.5,
  tessellationShore: 1,
  tessellationSurface: 1,
  useDepthMap: false,
  waveMagnitude: 0
});

/** Resolves after `count` animation frames (the engine draws one each). */
const nextFrames = (count: number) =>
  new Promise<void>((resolve) => {
    let left = count;
    /** Counts one frame down. */
    const tick = () => {
      left -= 1;
      if (left <= 0) resolve();
      else requestAnimationFrame(tick);
    };

    requestAnimationFrame(tick);
  });

/** Pixel statistics over a box of a frame (row 0 at the top): mean of each channel and the luma deviation. */
const boxStats = (
  pixels: Uint8Array,
  width: number,
  box: readonly [number, number, number, number]
) => {
  const [x0, y0, x1, y1] = box.map(Math.round) as [
    number,
    number,
    number,
    number
  ];
  let count = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  let luma = 0;
  let lumaSquare = 0;

  for (let y = Math.max(0, y0); y < y1; y += 1) {
    for (let x = Math.max(0, x0); x < Math.min(width, x1); x += 1) {
      const at = (y * width + x) * 4;
      const pr = pixels[at] ?? 0;
      const pg = pixels[at + 1] ?? 0;
      const pb = pixels[at + 2] ?? 0;
      const l = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;

      count += 1;
      r += pr;
      g += pg;
      b += pb;
      luma += l;
      lumaSquare += l * l;
    }
  }

  const n = Math.max(count, 1);
  const mean = luma / n;

  return {
    b: b / n,
    deviation: Math.sqrt(Math.max(lumaSquare / n - mean * mean, 0)),
    g: g / n,
    luma: mean,
    r: r / n
  };
};

/** The mean absolute difference of two frames over a box, per channel level. */
const boxDifference = (
  left: Uint8Array,
  right: Uint8Array,
  width: number,
  box: readonly [number, number, number, number]
) => {
  const [x0, y0, x1, y1] = box.map(Math.round) as [
    number,
    number,
    number,
    number
  ];
  let sum = 0;
  let count = 0;

  for (let y = Math.max(0, y0); y < y1; y += 1) {
    for (let x = Math.max(0, x0); x < Math.min(width, x1); x += 1) {
      for (let c = 0; c < 3; c += 1) {
        const at = (y * width + x) * 4 + c;

        sum += Math.abs((left[at] ?? 0) - (right[at] ?? 0));
        count += 1;
      }
    }
  }

  return sum / Math.max(count, 1);
};

/**
 * The share of a box's pixels the foam term whitened: brighter by 20 or more in luma than the same frame with
 * `foamStrength` 0, and near white grey. A difference, so the sky's glare on wave faces is never counted as foam.
 */
const foamShare = (
  pixels: Uint8Array,
  without: Uint8Array,
  width: number,
  box: readonly [number, number, number, number]
) => {
  const [x0, y0, x1, y1] = box.map(Math.round) as [
    number,
    number,
    number,
    number
  ];
  let count = 0;
  let foam = 0;

  for (let y = Math.max(0, y0); y < y1; y += 1) {
    for (let x = Math.max(0, x0); x < Math.min(width, x1); x += 1) {
      const at = (y * width + x) * 4;
      const pr = pixels[at] ?? 0;
      const pg = pixels[at + 1] ?? 0;
      const pb = pixels[at + 2] ?? 0;
      const luma = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
      const before =
        0.2126 * (without[at] ?? 0) +
        0.7152 * (without[at + 1] ?? 0) +
        0.0722 * (without[at + 2] ?? 0);

      count += 1;
      if (
        luma - before >= 20 &&
        Math.max(pr, pg, pb) - Math.min(pr, pg, pb) <= 60
      )
        foam += 1;
    }
  }

  return foam / Math.max(count, 1);
};

/** Rounds for the record. */
const round = (value: number, digits = 3) => Number(value.toFixed(digits));

/** The `liquids` scene. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const feature: FeatureDefinition = {
  /** Adds the sky dome, the bed, the lake, the pools, the pole and the bot; all released with the scene. */
  build: async ({
    camera,
    disposer,
    gpu,
    renderer,
    scene,
    stack,
    textures
  }) => {
    const botModel = await loadBotModel(
      BOT_SHAPE_URL,
      textures,
      stack.lighting,
      gpu
    ).catch((error: unknown) =>
      error instanceof Error ? error : new Error(String(error))
    );

    if (botModel instanceof Error) return botModel;

    // The sky: a camera-centred dome, blue overhead to a pale horizon (the reflect scene's).
    const domeGeometry = new SphereGeometry(1, 48, 24);
    const domeMaterial = new MeshBasicNodeMaterial();
    const up = positionWorld.sub(cameraPosition).normalize();

    domeMaterial.colorNode = mix(
      vec3(0.82, 0.86, 0.92),
      vec3(0.22, 0.42, 0.85),
      smoothstep(0, 0.6, up.y)
    );
    domeMaterial.side = BackSide;
    domeMaterial.depthWrite = false;
    domeMaterial.fog = false;
    domeMaterial.transparent = true;

    const dome = new Mesh(domeGeometry, domeMaterial);

    dome.name = 'liquids: sky';
    dome.renderOrder = -1;
    dome.frustumCulled = false;

    // The bed and shore: a displaced grid with a sand checker (contrast for the refraction and caustic probes).
    const groundGeometry = new PlaneGeometry(320, 320, 160, 160);
    const position = groundGeometry.getAttribute('position');

    groundGeometry.rotateX(-Math.PI / 2);
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const z = position.getZ(index);

      // Scene (x, z) is Torque (x, -y); the grid is centred at Torque y 0.
      position.setY(index, groundAt(x, -z));
    }

    groundGeometry.computeVertexNormals();

    const groundMaterial = new MeshBasicNodeMaterial();
    const cell = positionWorld.xz.div(1.5).floor();
    const checker = cell.x.add(cell.y).mod(2).abs();

    groundMaterial.colorNode = mix(
      vec3(0.62, 0.52, 0.34),
      vec3(0.78, 0.68, 0.46),
      checker
    );

    const ground = new Mesh(groundGeometry, groundMaterial);

    ground.name = 'liquids: bed';

    /** The bed under a fluid-space point (the water's metric depth texture reads it). */
    const bedHeight = (fx: number, fy: number) =>
      groundAt(fx - FLUID_SPACE_OFFSET, fy - FLUID_SPACE_OFFSET);
    const waterSurface = flatTexture([38, 66, 84]);
    const acidSurface = flatTexture([70, 150, 40]);
    const lavaSurface = flatTexture([210, 86, 24]);
    const lake = createWater({
      bedHeight,
      blocks: blocksAt(-96, -160, 3),
      depthMaps: undefined,
      params: blockParams(
        'liquids: lake',
        'OceanWater',
        [-96, -160, -10],
        192,
        10
      ),
      reach: 40,
      scene: { fog: stack.fog, sunDirection: stack.lighting.sunDirection },
      shore: undefined,
      specularMask: undefined,
      squareSize: 8,
      surface: waterSurface
    });
    const acid = createWater({
      bedHeight,
      blocks: blocksAt(POOLS.acid.x - 32, POOLS.acid.y - 32, 1),
      depthMaps: undefined,
      kind: 'acid',
      params: blockParams(
        'liquids: acid',
        'OceanWater',
        [POOLS.acid.x - 32, POOLS.acid.y - 32, POOLS.surface - 2],
        64,
        2
      ),
      reach: 40,
      scene: { fog: stack.fog, sunDirection: stack.lighting.sunDirection },
      shore: undefined,
      specularMask: undefined,
      squareSize: 8,
      surface: acidSurface
    });
    const lava = createWater({
      bedHeight,
      blocks: blocksAt(POOLS.lava.x - 32, POOLS.lava.y - 32, 1),
      depthMaps: undefined,
      params: blockParams(
        'liquids: lava',
        'Lava',
        [POOLS.lava.x - 32, POOLS.lava.y - 32, POOLS.surface - 2],
        64,
        2
      ),
      reach: 40,
      scene: { fog: stack.fog, sunDirection: stack.lighting.sunDirection },
      shore: undefined,
      specularMask: undefined,
      squareSize: 8,
      surface: lavaSurface
    });
    const red = new MeshBasicNodeMaterial({ color: 0xd02020 });
    const poleBase = groundAt(POLE.x, POLE.y);
    const poleGeometry = new BoxGeometry(0.8, POLE.top - poleBase, 0.8);
    const pole = new Mesh(poleGeometry, red);

    pole.position.copy(scene3([POLE.x, POLE.y, (POLE.top + poleBase) / 2]));

    const bot = botModel.create();

    bot.holder.rotation.y = Math.PI / 2;

    const world = new Group();

    world.name = 'liquids';
    world.add(dome, ground, lake.mesh, acid.mesh, lava.mesh, pole, bot.holder);
    scene.add(world);

    const waters = [lake, acid, lava];
    const detachLiquids = stack.pipeline.liquids.attach({
      surfaces: waters.map((water) => water.liquid)
    });
    const detachReflections = stack.pipeline.reflections.attach({
      sky: [dome],
      surfaces: waters.map((water) => water.reflection)
    });

    disposer.add(() => {
      detachLiquids();
      detachReflections();
      world.removeFromParent();
      botModel.dispose();
      for (const water of waters) water.dispose();
      for (const texture of [waterSurface, acidSurface, lavaSurface])
        texture.dispose();
      for (const geometry of [domeGeometry, groundGeometry, poleGeometry])
        geometry.dispose();
      for (const material of [domeMaterial, groundMaterial, red])
        material.dispose();
      Object.assign(liquidTuning, liquidLevers.defaults);
    });

    const clock = { seconds: 0 };
    const projected = new Vector3();
    let wading = true;
    // The wading clock: the scene's seconds while wading, held while the check has stopped it.
    let wadeSeconds = 0;
    let lastStamp = 0;
    /** A Torque point's pixel in a `width` x `height` frame of the current camera. */
    const pixelOf = (
      torque: readonly [number, number, number],
      width: number,
      height: number
    ) => {
      projected.copy(scene3(torque)).project(camera);

      return [
        ((projected.x + 1) / 2) * width,
        ((1 - projected.y) / 2) * height
      ] as const;
    };
    /** A square box of `half` pixels around a Torque point. */
    const boxAround = (
      torque: readonly [number, number, number],
      half: number,
      width: number,
      height: number
    ) => {
      const [x, y] = pixelOf(torque, width, height);

      return [x - half, y - half, x + half, y + half] as const;
    };
    /** Takes a settled frame (two reads: the first flushes the queue). */
    const frame = async (width: number, height: number, settle = 4) => {
      await nextFrames(settle);
      await stack.readFrame(width, height);

      return stack.readFrame(width, height);
    };

    /** The GPU height field of the cascades against the CPU reference on the same `h0` (water.md oracle 1, 2). */
    const fftCheck = async () => {
      const cascades = stack.pipeline.liquids.cascades();

      if (cascades === undefined) return null;

      const { n } = cascades;
      const texels = n * n;
      const count = cascades.cascades;
      const times = [...cascades.lastSeconds];
      const buffer = await renderer.getArrayBufferAsync(cascades.fft.value);
      const gpu = new Float32Array(buffer);
      const results = [];

      for (let c = 0; c < count; c += 1) {
        // Pair 1 (height in Re), cascade c.
        const base = (count + c) * texels;
        let mean = 0;
        let square = 0;

        for (let i = 0; i < texels; i += 1) {
          const h = gpu[2 * (base + i)] ?? 0;

          mean += h;
          square += h * h;
        }

        mean /= texels;

        const variance = square / texels - mean * mean;
        const integral = cascades.integrals[c] ?? 0;
        let worst = Number.NaN;
        let peak = Number.NaN;
        const spectrum = cascades.spectra[c];

        // The CPU reference for every cascade (each a 2D transform in Float64): the shortest one carries the Nyquist
        // modes, where a packing fault shows first.
        if (spectrum !== undefined) {
          const cpu = inverse2d(
            evolve(
              spectrum.h0,
              n,
              spectrum.dk,
              liquidTuning.spectrumDepth,
              times[c] ?? 0
            ),
            n,
            inverseStockhamRow
          );

          worst = 0;
          peak = 0;
          for (let i = 0; i < texels; i += 1) {
            const value = cpu[2 * i] ?? 0;

            peak = Math.max(peak, Math.abs(value));
            worst = Math.max(
              worst,
              Math.abs(value - (gpu[2 * (base + i)] ?? 0))
            );
          }
        }

        results.push({
          cascade: c,
          length: cascades.lengths[c],
          maxError: Number.isNaN(worst) ? null : worst,
          maxHeight: Number.isNaN(peak) ? null : round(peak, 4),
          relativeError: Number.isNaN(worst)
            ? null
            : worst / Math.max(peak, 1e-9),
          seconds: round(times[c] ?? 0, 4),
          varianceRatio: integral > 0 ? round(variance / integral) : null
        });
      }

      const matches = results
        .filter((entry) => entry.relativeError !== null)
        .every((entry) => (entry.relativeError ?? 1) <= 2e-3);
      // One seed is not a 5 % oracle (water.md: single seeds 0.916 to 1.078 at 64^2); every cascade within 30 %.
      const variance = results.every(
        (entry) =>
          entry.varianceRatio !== null &&
          Math.abs(entry.varianceRatio - 1) <= 0.3
      );

      return {
        cascades: results,
        matches,
        n,
        ok: matches && variance,
        variance
      };
    };

    return {
      /**
       * The frame check: the FFT against the CPU, motion, foam, refraction and absorption, caustics, lava and acid. At
       * `classic` nothing is built and only "nothing changed" is recorded.
       */
      check: async () => {
        const drawn = stack.pipeline.liquids.describe() as {
          cascades?: unknown;
          caustics?: boolean;
          foam?: string;
          level?: string;
          refraction?: boolean;
        };
        const level = drawn.level ?? 'classic';
        const width = CHECK_WIDTH;
        const height = Math.round(width / camera.aspect);

        camera.updateMatrixWorld();

        if (level === 'classic')
          return {
            level,
            pass: drawn.cascades === undefined && drawn.refraction === undefined
          };

        // The probes read fixed poses whatever pose the harness left active: the lake from `shore`, the pools from
        // `pools`; the camera is restored at the end.
        const saved = {
          position: camera.position.clone(),
          quaternion: camera.quaternion.clone()
        };

        applyPose(camera, POSES.shore);
        camera.updateMatrixWorld();

        const fft = await fftCheck();
        // Motion: the lake between two frames 0.5 s apart.
        const lakeBox = boxAround([0, 4, LAKE.surface], 60, width, height);
        const first = await frame(width, height);

        await new Promise((resolve) => setTimeout(resolve, 500));

        const later = await frame(width, height);
        const motion = {
          difference: round(boxDifference(first, later, width, lakeBox))
        };

        // Freeze the clock and stop wading, so the comparisons below see the same waves.
        wading = false;
        liquidTuning.timeScale = 0;

        const base = await frame(width, height, 8);
        const shallow = boxStats(
          base,
          width,
          boxAround([-12, LAKE.shoreY - 3, 0], 6, width, height)
        );
        const deep = boxStats(
          base,
          width,
          boxAround([-12, 0, 0], 6, width, height)
        );
        // The shoreline's band: 12 rows either side of where the bed crosses the surface (below, `foamShare`).
        const [bandLeft, bandRow] = pixelOf(
          [-30, LAKE.shoreY, 0],
          width,
          height
        );
        const [bandRight] = pixelOf([30, LAKE.shoreY, 0], width, height);
        // Absorption: red falls faster than blue with depth.
        const absorption = {
          deepRedOverBlue: round(deep.r / Math.max(deep.b, 1)),
          ok:
            !drawn.refraction ||
            deep.r / Math.max(deep.b, 1) <
              shallow.r / Math.max(shallow.b, 1) - 0.05,
          shallowRedOverBlue: round(shallow.r / Math.max(shallow.b, 1))
        };
        // Refraction: a frame without the slope offset differs in the lake.
        const refractionScale = liquidTuning.refractionScale;

        liquidTuning.refractionScale = 0;

        const unrefracted = await frame(width, height);

        liquidTuning.refractionScale = refractionScale;

        const refraction = {
          difference: round(boxDifference(base, unrefracted, width, lakeBox)),
          ok:
            !drawn.refraction ||
            boxDifference(base, unrefracted, width, lakeBox) >= 0.3
        };
        // Caustics: the bed's contrast with and without them on the shallow bed the oracle names (T-461 fix): 1.5 m deep
        // at Torque (-14, 10), seen from 10 m (`CAUSTIC_POSE`) so the frame resolves the short cascades that focus them,
        // clear of the pole and the bot. Attempt 1 had moved the box to the mid-depth bed 10 m from the shore pose
        // (3.6 m deep); from the shore pose the shallow bed is 24 m out, where the footprint fade smooths them away.
        applyPose(camera, CAUSTIC_POSE);
        camera.updateMatrixWorld();

        const causticBox = boxAround([-14, 10, 0], 40, width, height);
        const strength = liquidTuning.causticStrength;
        const lit = await frame(width, height);

        liquidTuning.causticStrength = 0;

        const plain = await frame(width, height);

        liquidTuning.causticStrength = strength;
        applyPose(camera, POSES.shore);
        camera.updateMatrixWorld();

        const withCaustics = boxStats(lit, width, causticBox);
        const withoutCaustics = boxStats(plain, width, causticBox);
        const caustics = {
          contrast: round(
            withCaustics.deviation / Math.max(withoutCaustics.deviation, 1e-3)
          ),
          difference: round(boxDifference(lit, plain, width, causticBox)),
          ok:
            drawn.caustics !== true ||
            (boxDifference(lit, plain, width, causticBox) >= 1 &&
              withCaustics.deviation >= withoutCaustics.deviation * 1.05)
        };

        // Foam: what the foam term adds over the same frame without it (`foamStrength` 0). Present along the shore
        // at the levels that draw it; none anywhere in the lake with its threshold out of reach.
        const tuned = {
          decay: liquidTuning.foamDecay,
          edge: liquidTuning.foamEdge,
          shallowDepth: liquidTuning.foamShallowDepth,
          strength: liquidTuning.foamStrength,
          whitecap: liquidTuning.foamWhitecap
        };
        /** The current frame without the foam term (`foamStrength` 0), at the same frozen instant. */
        const withoutFoam = async () => {
          liquidTuning.foamStrength = 0;

          const pixels = await frame(width, height);

          liquidTuning.foamStrength = tuned.strength;

          return pixels;
        };
        const foamNone = await withoutFoam();

        // Out of reach: no growth, the shore threshold at 0 and the edge at its top. The persistent foam buffer only
        // decays while the clock runs (a frozen clock keeps it), so it is cleared first: 0.3 s at a fast decay.
        liquidTuning.foamEdge = 0.95;
        liquidTuning.foamShallowDepth = 0;
        liquidTuning.foamWhitecap = -1;
        liquidTuning.foamDecay = 50;
        liquidTuning.timeScale = 1;
        await new Promise((resolve) => setTimeout(resolve, 300));
        liquidTuning.timeScale = 0;

        const foamless = await frame(width, height);
        const foamlessNone = await withoutFoam();

        liquidTuning.foamDecay = tuned.decay;
        liquidTuning.foamEdge = tuned.edge;
        liquidTuning.foamShallowDepth = tuned.shallowDepth;
        liquidTuning.foamWhitecap = tuned.whitecap;

        const shoreBox = [
          bandLeft,
          bandRow - 12,
          bandRight,
          bandRow + 12
        ] as const;
        const foams = drawn.foam !== undefined && drawn.foam !== 'none';
        const foamShore = foamShare(base, foamNone, width, shoreBox);
        const foamOff = foamShare(foamless, foamlessNone, width, lakeBox);
        const foam = {
          off: round(foamOff, 4),
          ok: !foams || (foamShore >= 0.02 && foamOff <= 0.002),
          open: round(foamShare(base, foamNone, width, lakeBox), 4),
          shore: round(foamShore, 4)
        };
        // The pools: lava shows its crust (a flat Classic texture has no deviation), acid stays green.
        applyPose(camera, POSES.pools);
        camera.updateMatrixWorld();

        const poolFrame = await frame(width, height, 8);

        const poolHalf = 14;
        const lavaStats = boxStats(
          poolFrame,
          width,
          boxAround(
            [POOLS.lava.x, POOLS.lava.y, POOLS.surface],
            poolHalf,
            width,
            height
          )
        );
        const acidStats = boxStats(
          poolFrame,
          width,
          boxAround(
            [POOLS.acid.x, POOLS.acid.y, POOLS.surface],
            poolHalf,
            width,
            height
          )
        );

        liquidTuning.timeScale = 1;
        wading = true;
        camera.position.copy(saved.position);
        camera.quaternion.copy(saved.quaternion);
        camera.updateMatrixWorld();
        const pools = {
          acid: {
            b: round(acidStats.b, 1),
            g: round(acidStats.g, 1),
            r: round(acidStats.r, 1)
          },
          lava: {
            deviation: round(lavaStats.deviation, 2),
            luma: round(lavaStats.luma, 1)
          },
          ok:
            lavaStats.deviation >= 4 &&
            acidStats.g > acidStats.r &&
            acidStats.g > acidStats.b
        };
        const moving = motion.difference >= 0.3;

        return {
          absorption,
          caustics,
          fft,
          foam,
          level,
          motion: { ...motion, ok: moving },
          pass:
            (fft === null || fft.ok) &&
            moving &&
            absorption.ok &&
            refraction.ok &&
            foam.ok &&
            caustics.ok &&
            pools.ok,
          pools,
          refraction,
          size: [width, height]
        };
      },
      /** The feature read-outs. */
      describe: () => ({
        liquids: stack.pipeline.liquids.describe(),
        pole: POLE,
        pools: POOLS
      }),
      poses: POSES,
      /** The blocks' clocks and eye, the bot's wading and its ripple stamps; the dome follows the camera. */
      update: (seconds: number) => {
        clock.seconds = seconds;
        for (const water of waters) {
          water.update(clock);
          water.setEye(camera.position);
        }

        // T-461 fix: the bot holds still while the check has stopped the wading. It kept walking, so the check's frozen
        // frame pairs differed around it and its moving refraction and reflection read as foam with the threshold out
        // of reach (0.22 to 0.41 % of the lake at Ultra, in pixels whose foam-free pair differed too).
        if (wading) wadeSeconds = seconds;

        const x = WADE.x + Math.sin(wadeSeconds * 0.6) * WADE.swing;
        const floor = groundAt(x, WADE.y);

        bot.holder.position.copy(scene3([x, WADE.y, floor]));
        bot.holder.rotation.y =
          Math.cos(wadeSeconds * 0.6) >= 0 ? Math.PI / 2 : -Math.PI / 2;
        // A step stamp every 0.25 s while wading (water.md section 11: radius 0.6 m, strength by speed).
        if (wading && seconds - lastStamp >= 0.25) {
          lastStamp = seconds;
          stack.pipeline.liquids.stamp(x, -WADE.y, 0.6, 0.04);
        }

        dome.visible = stack.pipeline.frameInputs.get('skyCube') === undefined;
        dome.position.copy(camera.position);
        dome.scale.setScalar(camera.far * 0.9);
      }
    };
  },
  description:
    'a lake over a sloping sandy bed with a pole and a wading bot, and acid and lava pools on the shore (the Modern liquids phase, T-461)'
};
