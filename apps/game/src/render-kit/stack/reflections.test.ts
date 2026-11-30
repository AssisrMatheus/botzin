// T-459: the water reflection's pure parts. The setups of the Reflection quality levels as the resolver gives them, what
// each builds, the Fresnel, and the two marches on the CPU over a ray-cast scene: a shore pole's reflection lands at the
// analytic mirror position (reflections.md oracle 1), rays leaving the screen fall back (oracle 2), and the pyramid walk
// agrees with a 128-step linear march (oracle 3).
// spec: docs/modern-rendering/reflections.md#oracle-additions
import { resolveSettings } from '@botzin/graphics-presets/resolve-settings';
import { SettingsError } from '@botzin/graphics-presets/settings';
import { describe, expect, test } from 'bun:test';

import {
  buildPyramid,
  type DepthBuffer,
  type MarchDepth,
  marchHiZ,
  marchLinear,
  mirrorPoint,
  reflectUp,
  type ScreenPoint,
  type Vec3
} from './features/reflection-march.ts';
import {
  albedoCavity,
  CLASSIC_REFLECTIONS,
  classTuning,
  reflectionLevers,
  reflectionPlan,
  reflectionSetupOf,
  reflectionsNeedRebuild,
  reflectionTuning,
  roughnessFresnel,
  sameReflections,
  schlickFresnel,
  specularOcclusion
} from './features/reflection-params.ts';
import {
  classCavityMasked,
  classMarchesScreen,
  MATERIAL_F0,
  NEVER_ENV_MAP,
  REFLECTIVE_CLASSES,
  REFLECTIVE_TABLE,
  reflectiveClassOf,
  SSR_MAX_ROUGHNESS
} from './features/reflective-materials.ts';

/** The resolver's parameters for one Reflection quality level, every other setting Classic. */
const paramsAt = (level: string) => {
  const resolved = resolveSettings({ reflectionQuality: level });

  if (resolved instanceof SettingsError) throw resolved;

  return resolved.params;
};

describe('the Reflection quality levels (quality-tiers.md, "Reflections")', () => {
  test('classic builds nothing', () => {
    expect(reflectionSetupOf(paramsAt('classic'))).toEqual(CLASSIC_REFLECTIONS);
    expect(reflectionPlan(CLASSIC_REFLECTIONS)).toEqual({
      march: null,
      materialsMarch: false,
      planar: false,
      sky: false
    });
  });

  test('each level gives its technique, scales and cube size', () => {
    expect(reflectionSetupOf(paramsAt('low'))).toEqual({
      maxSteps: null,
      planarScale: null,
      scale: null,
      skyCubeSize: 64,
      skySource: 'classic',
      technique: 'sky'
    });
    expect(reflectionSetupOf(paramsAt('medium'))).toEqual({
      maxSteps: 12,
      planarScale: null,
      scale: 0.5,
      skyCubeSize: 64,
      skySource: 'classic',
      technique: 'screen'
    });
    expect(reflectionSetupOf(paramsAt('high'))).toEqual({
      maxSteps: 64,
      planarScale: null,
      scale: 0.5,
      skyCubeSize: 128,
      skySource: 'classic',
      technique: 'screen-hiz'
    });
    expect(reflectionSetupOf(paramsAt('ultra'))).toEqual({
      maxSteps: 96,
      planarScale: 0.25,
      scale: 0.75,
      skyCubeSize: 128,
      skySource: 'classic',
      technique: 'screen+planar'
    });
  });

  test('what each level builds, and the frame inputs the resolver derives for it', () => {
    expect(reflectionPlan(reflectionSetupOf(paramsAt('low')))).toEqual({
      march: null,
      materialsMarch: false,
      planar: false,
      sky: true
    });
    expect(reflectionPlan(reflectionSetupOf(paramsAt('medium'))).march).toBe(
      'linear'
    );
    expect(reflectionPlan(reflectionSetupOf(paramsAt('high'))).march).toBe(
      'hiz'
    );
    expect(reflectionPlan(reflectionSetupOf(paramsAt('ultra')))).toEqual({
      march: 'hiz',
      materialsMarch: true,
      planar: true,
      sky: true
    });
    // The march reads the pre-pass at its scale; the pyramid only for the pyramid walk.
    expect(paramsAt('low')['prePass.scale']).toBeNull();
    expect(paramsAt('medium')['prePass.scale']).toBe(0.5);
    expect(paramsAt('medium').depthPyramid).toBe(false);
    expect(paramsAt('high').depthPyramid).toBe(true);
    expect(paramsAt('ultra')['prePass.scale']).toBe(0.75);
  });

  test('the sky source follows Clouds quality: the Modern sky cube above classic, the painted sky otherwise', () => {
    const resolved = resolveSettings({
      cloudsQuality: 'high',
      reflectionQuality: 'ultra'
    });

    if (resolved instanceof SettingsError) throw resolved;

    const modern = reflectionSetupOf(resolved.params);

    expect(modern.skySource).toBe('modern');
    expect(
      reflectionsNeedRebuild(reflectionSetupOf(paramsAt('ultra')), modern)
    ).toBe(true);
  });

  test('only the step cap is live', () => {
    const high = reflectionSetupOf(paramsAt('high'));

    expect(reflectionsNeedRebuild(high, { ...high, maxSteps: 200 })).toBe(
      false
    );
    expect(sameReflections(high, { ...high, maxSteps: 200 })).toBe(false);
    expect(reflectionsNeedRebuild(high, { ...high, scale: 1 })).toBe(true);
    expect(
      reflectionsNeedRebuild(high, reflectionSetupOf(paramsAt('ultra')))
    ).toBe(true);
  });

  test('the levers default to the page values', () => {
    expect(reflectionLevers.defaults.fresnelF0).toBe(0.02);
    expect(reflectionLevers.defaults.maxDistance).toBe(150);
    expect(reflectionLevers.defaults.edgeFade).toBe(0.1);
    expect(reflectionLevers.defaults.roughness).toBe(0);
  });
});

test('Schlick Fresnel at F0 0.02: 0.02 head-on, 1 at grazing, monotonic', () => {
  expect(schlickFresnel(1, 0.02)).toBeCloseTo(0.02, 10);
  expect(schlickFresnel(0, 0.02)).toBe(1);
  expect(schlickFresnel(0.2, 0.02)).toBeGreaterThan(schlickFresnel(0.5, 0.02));
});

// A small ray-cast world: a camera over still water at y = 0, a lakebed at y = -2, a shore shelf at y = 0.5 past
// z = -25 and a pole standing on it. Scene axes, y up, the camera looking down -z.

const WIDTH = 192;
const HEIGHT = 108;
const NEAR = 0.1;
const FAR = 1000;
const TAN = Math.tan((50 * Math.PI) / 360);
const ASPECT = WIDTH / HEIGHT;

/** An axis-aligned box. */
type Box = { readonly max: Vec3; readonly min: Vec3 };

/** The camera: eye, and its basis from a pitch (down positive) and a yaw. */
const cameraOf = (eye: Vec3, pitch: number, yaw = 0) => {
  const forward: Vec3 = [
    -Math.sin(yaw) * Math.cos(pitch),
    -Math.sin(pitch),
    -Math.cos(yaw) * Math.cos(pitch)
  ];
  const right: Vec3 = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const up: Vec3 = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0]
  ];

  return { eye, forward, right, up };
};

type Camera = ReturnType<typeof cameraOf>;

/** Dot product. */
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Difference. */
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** `a + b * s`. */
const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [
  a[0] + b[0] * s,
  a[1] + b[1] * s,
  a[2] + b[2] * s
];

/** The raw WebGPU depth of a view distance. */
const rawDepth = (distance: number) =>
  (FAR * (distance - NEAR)) / (distance * (FAR - NEAR));
/** The view distance of a raw depth. */
const linearize = (depth: number) =>
  (FAR * NEAR) / (FAR - depth * (FAR - NEAR));

/** Projects a point: texture-axis uv and raw depth (the view distance along the forward axis). */
const project = (camera: Camera, point: Vec3): ScreenPoint => {
  const rel = sub(point, camera.eye);
  const z = dot(rel, camera.forward);
  const x = dot(rel, camera.right) / (z * TAN * ASPECT);
  const y = dot(rel, camera.up) / (z * TAN);

  return [x * 0.5 + 0.5, 0.5 - y * 0.5, rawDepth(z)];
};

/** The view ray through a texel centre. */
const rayOf = (camera: Camera, x: number, y: number): Vec3 => {
  const nx = ((x + 0.5) / WIDTH) * 2 - 1;
  const ny = 1 - ((y + 0.5) / HEIGHT) * 2;
  const d = add(
    add(camera.forward, camera.right, nx * TAN * ASPECT),
    camera.up,
    ny * TAN
  );
  const length = Math.hypot(...d);

  return [d[0] / length, d[1] / length, d[2] / length];
};

/** The ray's entry parameter into a box, or Infinity. */
const hitBox = (origin: Vec3, d: Vec3, box: Box) => {
  let near = -Infinity;
  let far = Infinity;

  for (let axis = 0; axis < 3; axis += 1) {
    const o = origin[axis] ?? 0;
    const dir = d[axis] ?? 0;
    const lo = box.min[axis] ?? 0;
    const hi = box.max[axis] ?? 0;

    if (Math.abs(dir) < 1e-12) {
      if (o < lo || o > hi) return Infinity;
      continue;
    }

    const a = (lo - o) / dir;
    const b = (hi - o) / dir;

    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }

  return near <= far && far > 0 ? Math.max(near, 0) : Infinity;
};

/** The world: the lakebed, the shelf and the boxes; returns the nearest hit parameter. */
const castOpaque = (origin: Vec3, d: Vec3, boxes: readonly Box[]) => {
  let best = Infinity;

  // The lakebed (y = -2) everywhere, and the shore shelf (y = 0.5) past z = -25.
  if (d[1] < 0) {
    const bed = (-2 - origin[1]) / d[1];

    best = Math.min(best, bed);

    const shelf = (0.5 - origin[1]) / d[1];
    const at = add(origin, d, shelf);

    if (shelf > 0 && at[2] < -25) best = Math.min(best, shelf);
  }

  for (const box of boxes) best = Math.min(best, hitBox(origin, d, box));

  return best;
};

/** The depth buffer of the world (the water is not in it, as it is not in the pre-pass). */
const renderDepth = (camera: Camera, boxes: readonly Box[]): DepthBuffer => {
  const data = new Float32Array(WIDTH * HEIGHT);

  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const d = rayOf(camera, x, y);
      const t = castOpaque(camera.eye, d, boxes);
      const distance = t * dot(d, camera.forward);

      data[y * WIDTH + x] =
        Number.isFinite(t) && distance < FAR ? rawDepth(distance) : 1;
    }
  }

  return { data, height: HEIGHT, width: WIDTH };
};

const MAX_DISTANCE = 150;

/** The reflected ray of a water texel as screen start and end (the end clipped to the near plane), or why there is none. */
const reflectedRay = (
  camera: Camera,
  x: number,
  y: number,
  boxes: readonly Box[]
) => {
  const d = rayOf(camera, x, y);

  if (d[1] >= 0) return undefined;

  const tWater = -camera.eye[1] / d[1];

  if (tWater >= castOpaque(camera.eye, d, boxes)) return undefined;

  const water = add(camera.eye, d, tWater);
  const r = reflectUp(d);
  let length = MAX_DISTANCE;
  const along = dot(r, camera.forward);
  const startDistance = dot(sub(water, camera.eye), camera.forward);

  // Clip at the near plane when the ray comes back toward the camera.
  if (along < 0)
    length = Math.min(length, (startDistance - NEAR * 1.01) / -along);

  return {
    end: project(camera, add(water, r, length)),
    start: project(camera, water),
    water
  };
};

const DEPTH: MarchDepth = { linearize, thickness: 0.4 };

const POLE: Box = { max: [0.5, 6, -29.5], min: [-0.5, 0.5, -30.5] };

describe('the marches on a ray-cast scene', () => {
  const camera = cameraOf([0, 2, 0], 0.08);
  const depth = renderDepth(camera, [POLE]);
  const pyramid = buildPyramid(depth);

  test('oracle 1: the pole point 3 m up is hit from its analytic mirror pixel, by both marches', () => {
    const point: Vec3 = [0, 3.5, -29.5];
    const [mu, mv] = project(camera, mirrorPoint(point, 0));
    const [pu, pv] = project(camera, point);
    const x = Math.floor(mu * WIDTH);
    const y = Math.floor(mv * HEIGHT);
    const ray = reflectedRay(camera, x, y, [POLE]);

    expect(ray).toBeDefined();
    if (ray === undefined) return;

    const linear = marchLinear(depth, ray.start, ray.end, 256, 0.5, DEPTH);
    const hiz = marchHiZ(pyramid, ray.start, ray.end, 256, DEPTH);

    // The `medium` march: 12 steps still find the pole (the stride widens the hit window), placed within 4 texels.
    const coarse = marchLinear(depth, ray.start, ray.end, 12, 0.5, DEPTH);

    expect(coarse.hit).toBe(true);
    expect(Math.abs(coarse.u - pu) * WIDTH).toBeLessThan(2);
    expect(Math.abs(coarse.v - pv) * HEIGHT).toBeLessThan(4);

    for (const result of [linear, hiz]) {
      expect(result.hit).toBe(true);
      // Within 1.5 texels of the point itself (the start is a texel centre, not the exact mirror).
      expect(Math.abs(result.u - pu) * WIDTH).toBeLessThan(1.5);
      expect(Math.abs(result.v - pv) * HEIGHT).toBeLessThan(1.5);
    }
  });

  test('oracle 1 at `medium`: the 12-step march finds the pole up to its top for every jitter (the run ends at the mirror of the top)', () => {
    // The feature check reads the last water row whose reflection is still the pole; the analytic one is the mirror of
    // the pole top. Every water texel of the pole's column whose reflected ray truly enters the pole is a true hit;
    // the march must find it whatever the per-pixel jitter, or the run ends short of the top (T-459 wave-B defect 2).
    const [px] = project(camera, [0, 3, -29.5]);
    const column = Math.floor(px * WIDTH);
    let lastTrue = -1;
    const lastFound = [-1, -1, -1, -1, -1, -1, -1, -1];

    for (let y = 0; y < HEIGHT; y += 1) {
      const ray = reflectedRay(camera, column, y, [POLE]);

      if (ray === undefined) continue;

      const d = reflectUp(rayOf(camera, column, y));

      if (!Number.isFinite(hitBox(ray.water, d, POLE))) continue;
      lastTrue = Math.max(lastTrue, y);
      for (let j = 0; j < lastFound.length; j += 1) {
        const result = marchLinear(
          depth,
          ray.start,
          ray.end,
          12,
          j / lastFound.length,
          DEPTH
        );

        if (result.hit && Math.abs(result.u - px) * WIDTH < 3) {
          lastFound[j] = Math.max(lastFound[j] ?? -1, y);
        }
      }
    }

    expect(lastTrue).toBeGreaterThan(0);
    for (const found of lastFound) {
      expect(lastTrue - found).toBeLessThanOrEqual(1);
    }
  });

  test('oracle 1: no false hit: a water texel whose ray passes over the pole top does not hit the pole', () => {
    const [px] = project(camera, [0, 3, -29.5]);
    const column = Math.floor(px * WIDTH);
    let checked = 0;

    for (let y = 0; y < HEIGHT; y += 1) {
      const ray = reflectedRay(camera, column, y, [POLE]);

      if (ray === undefined) continue;

      const d = reflectUp(rayOf(camera, column, y));
      const along = (-29.5 - ray.water[2]) / d[2];
      const heightAtPole = ray.water[1] + d[1] * along;

      if (heightAtPole < POLE.max[1] + 1) continue;
      checked += 1;

      for (const result of [
        marchLinear(depth, ray.start, ray.end, 256, 0.5, DEPTH),
        marchHiZ(pyramid, ray.start, ray.end, 256, DEPTH)
      ]) {
        const onPole =
          result.hit &&
          Math.abs(result.u - px) * WIDTH < 3 &&
          (depth.data[
            Math.floor(result.v * HEIGHT) * WIDTH + Math.floor(result.u * WIDTH)
          ] ?? 1) < 1;

        expect(onPole).toBe(false);
      }
    }

    expect(checked).toBeGreaterThan(5);
  });

  test('oracle 2: looking straight down, every reflected ray leaves the screen and falls back', () => {
    const steep = cameraOf([0, 6, 0], 1.45);
    const steepDepth = renderDepth(steep, [POLE]);
    const steepPyramid = buildPyramid(steepDepth);
    let water = 0;

    for (let y = 0; y < HEIGHT; y += 4) {
      for (let x = 0; x < WIDTH; x += 4) {
        const ray = reflectedRay(steep, x, y, [POLE]);

        if (ray === undefined) continue;
        water += 1;
        expect(
          marchLinear(steepDepth, ray.start, ray.end, 64, 0.5, DEPTH).hit
        ).toBe(false);
        expect(marchHiZ(steepPyramid, ray.start, ray.end, 256, DEPTH).hit).toBe(
          false
        );
      }
    }

    expect(water).toBeGreaterThan(500);
  });

  test('oracle 3: the pyramid walk and a 128-step linear march agree on hit or miss for 95 % of the water texels', () => {
    // Seeded boxes on the shelf and in the water, of several sizes.
    let seed = 459;
    /** A seeded linear congruential draw in 0..1. */
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;

      return seed / 2_147_483_648;
    };
    const boxes: Box[] = [POLE];

    for (let index = 0; index < 14; index += 1) {
      const x = (random() - 0.5) * 60;
      const z = -10 - random() * 80;
      const w = 0.6 + random() * 3;
      const h = 0.5 + random() * 8;

      boxes.push({ max: [x + w, -2 + h + 2, z + w], min: [x - w, -2, z - w] });
    }

    const scene = renderDepth(camera, boxes);
    const scenePyramid = buildPyramid(scene);
    let water = 0;
    let agree = 0;
    let hitsFound = 0;

    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        const ray = reflectedRay(camera, x, y, boxes);

        if (ray === undefined) continue;
        water += 1;

        const linear = marchLinear(scene, ray.start, ray.end, 128, 0.5, DEPTH);
        const hiz = marchHiZ(scenePyramid, ray.start, ray.end, 512, DEPTH);

        if (linear.hit) hitsFound += 1;
        if (linear.hit === hiz.hit) agree += 1;
      }
    }

    expect(water).toBeGreaterThan(3000);
    expect(hitsFound).toBeGreaterThan(water * 0.05);
    expect(agree / water).toBeGreaterThanOrEqual(0.95);
  });

  test('the pyramid is conservative: each level bounds the depths below it', () => {
    for (let level = 1; level < pyramid.length; level += 1) {
      const cells = pyramid[level];
      const base = pyramid[0];

      if (cells === undefined || base === undefined) continue;
      for (let y = 0; y < HEIGHT; y += 7) {
        for (let x = 0; x < WIDTH; x += 7) {
          const cx = Math.min(cells.width - 1, Math.floor(x / 2 ** level));
          const cy = Math.min(cells.height - 1, Math.floor(y / 2 ** level));
          const value = base.data[y * WIDTH + x] ?? 0;

          expect(cells.data[cy * cells.width + cx] ?? 2).toBeLessThanOrEqual(
            value
          );
          expect(cells.max[cy * cells.width + cx] ?? -1).toBeGreaterThanOrEqual(
            value
          );
        }
      }
    }
  });
});

describe('the reflective materials (reflections.md, "Reflective materials")', () => {
  test('named surfaces take their class; effects never reflect; the original env-map flag is the fallback hint', () => {
    expect(reflectiveClassOf('player', 67)).toBe('painted-metal');
    expect(reflectiveClassOf('BOT_G202', 67)).toBe('painted-metal');
    expect(reflectiveClassOf('teleport_g2.png', 67)).toBe('painted-metal');
    expect(reflectiveClassOf('metalplate4', 67)).toBe('plated-metal');
    expect(reflectiveClassOf('MRC_METWALL02A', undefined)).toBe('plated-metal');
    expect(reflectiveClassOf('ironbridge', 67)).toBe('worn-metal');
    expect(reflectiveClassOf('WIND-OWA', undefined)).toBe('glass');
    expect(reflectiveClassOf('wale', 3)).toBe('env-mapped');
    expect(reflectiveClassOf('skins\\base.lmale', 3)).toBe('env-mapped');
    expect(reflectiveClassOf('rock1', 67)).toBe('matte');
    expect(reflectiveClassOf('BROCK2AGR', undefined)).toBe('matte');
    // Translucent (4) and self-illuminated (32) effect materials stay matte even without NeverEnvMap.
    expect(reflectiveClassOf('lenz', 79)).toBe('matte');
    expect(reflectiveClassOf('blue', 99 & ~NEVER_ENV_MAP)).toBe('matte');
  });

  test('every class amount keeps a grazing-angle Fresnel term under a third: nothing reads as chrome', () => {
    for (const cls of REFLECTIVE_CLASSES) {
      const { amount } = classTuning(reflectionTuning, cls);

      expect(amount).toBe(REFLECTIVE_TABLE[cls].amount);
      expect(amount * schlickFresnel(0.3, MATERIAL_F0)).toBeLessThan(0.33);
    }

    expect(
      classTuning({ ...reflectionTuning, materialAmount: 0 }, 'glass').amount
    ).toBe(0);
  });

  test('T-517: roughness-attenuated Fresnel, albedo cavity mask, specular AO and glass-only SSR march', () => {
    // Roughness-attenuated Fresnel caps grazing reflectance at max(1 - roughness, F0).
    expect(roughnessFresnel(0, MATERIAL_F0, 0.8)).toBeCloseTo(0.2, 6);
    expect(roughnessFresnel(0, MATERIAL_F0, 0.95)).toBeCloseTo(0.05, 6);
    expect(roughnessFresnel(0, MATERIAL_F0, 0.99)).toBeCloseTo(MATERIAL_F0, 6);
    expect(roughnessFresnel(1, MATERIAL_F0, 0.5)).toBeCloseTo(MATERIAL_F0, 6);
    expect(roughnessFresnel(0, MATERIAL_F0, 0)).toBeCloseTo(1, 6);

    // Albedo cavity mask kills dark painted seams/rivets and rises smoothly across midtones.
    expect(albedoCavity(0.03)).toBe(0);
    expect(albedoCavity(0.06)).toBe(0);
    expect(albedoCavity(0.35)).toBe(1);
    expect(albedoCavity(0.2)).toBeGreaterThan(0.3);
    expect(albedoCavity(0.2)).toBeLessThan(0.7);

    // Lagarde specular AO preserves unoccluded surfaces and darkens occluded crevices.
    expect(specularOcclusion(0.5, 1, 0.5)).toBeCloseTo(1, 6);
    expect(specularOcclusion(0.5, 0, 0.5)).toBeCloseTo(0, 4);
    expect(specularOcclusion(0.2, 0.4, 0.75)).toBeLessThan(0.5);

    // Only classes at or below SSR_MAX_ROUGHNESS (0.20) take screen-space reflections at ultra: glass only.
    expect(SSR_MAX_ROUGHNESS).toBe(0.2);
    expect(REFLECTIVE_CLASSES.filter(classMarchesScreen)).toEqual(['glass']);
    expect(classCavityMasked('glass')).toBe(false);
    expect(classCavityMasked('plated-metal')).toBe(true);
    expect(classCavityMasked('painted-metal')).toBe(true);
  });
});
