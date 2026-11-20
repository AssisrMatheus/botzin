// Pins the Modern fog's layer maths and seeds (T-455).
// spec: docs/modern-rendering/fog.md#oracle-additions
import { expect, test } from 'bun:test';

import {
  CLASSIC_FOG,
  evaluateClosedForm,
  evaluateMarch,
  FAR_TRANSMITTANCE,
  type FogLayer,
  fogSetupOf,
  henyeyGreenstein,
  layerDepth,
  referenceDepth,
  seedFogLook,
  type Vec3
} from './world-fog-layers.ts';

/** A deterministic generator (mulberry32), so the 100 rays are the same every run. */
const random = (seed: number) => {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;

    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);

    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

/** A layer with every term on: a start, growth, a floor and a ceiling. */
const BAND: FogLayer = {
  ambient: [0.4, 0.45, 0.5],
  anisotropy: 0.6,
  ceiling: 60,
  ceilingFalloff: 0.05,
  density: 0.004,
  floor: 10,
  floorFalloff: 0.08,
  growth: 3,
  relativeToCamera: false,
  start: 20,
  sunTint: [1, 1, 1],
  sunWeight: 0.5
};

/** A unit vector. */
const unit = (x: number, y: number, z: number): Vec3 => {
  const length = Math.hypot(x, y, z);

  return [x / length, y / length, z / length];
};

/** world_1's, swamp's, world_4's and metalworld_2's `Sky` fog, as their missions write it (`<map>.mis:34-46`). */
const MISSIONS = {
  metalworld_2: {
    fogColor: [0.4, 0.7, 0.4],
    fogDistance: 1000,
    fogVolumes: [
      { maxHeight: 20, minHeight: 0, percentage: 1, visibleDistance: 100 }
    ],
    visibleDistance: 1200
  },
  swamp: {
    fogColor: [0.4, 0.4, 0.5],
    fogDistance: 200,
    fogVolumes: [
      { maxHeight: 41, minHeight: 10, percentage: 1, visibleDistance: 15 }
    ],
    visibleDistance: 500
  },
  world_1: {
    fogColor: [0.82, 0.82, 0.82],
    fogDistance: 300,
    fogVolumes: [
      { maxHeight: 71, minHeight: 0, percentage: 0, visibleDistance: 300 }
    ],
    visibleDistance: 500
  },
  world_4: {
    fogColor: [0.65, 0.337, 0],
    fogDistance: 300,
    fogVolumes: [
      { maxHeight: 197, minHeight: 190, percentage: 1, visibleDistance: 20 }
    ],
    visibleDistance: 500
  }
} as const;

// fog.md oracle 1: closed form against a 4,096-step march, within 0.1 % of transmittance.
test('the closed form matches a 4096-step numeric integral on 100 random rays (fog.md oracle 1)', () => {
  const next = random(455);
  let worst = 0;
  let crossing = 0;
  let horizontal = 0;

  for (let index = 0; index < 100; index += 1) {
    const o: Vec3 = [next() * 200 - 100, next() * 120 - 20, next() * 200 - 100];
    // A quarter of the rays are near-horizontal (|d.y| below 1e-3), the case the closed form's limit handles.
    const dy = index % 4 === 0 ? (next() - 0.5) * 2e-3 : next() * 2 - 1;
    const d = unit(next() * 2 - 1, dy, next() * 2 - 1);
    const t = 5 + next() * 600;
    const exact = Math.exp(-referenceDepth(BAND, o, d, t, 500));
    const closed = Math.exp(-layerDepth(BAND, o, d, t, 500));
    const end = o[1] + t * d[1];

    if ((o[1] - 60) * (end - 60) < 0 || (o[1] - 10) * (end - 10) < 0)
      crossing += 1;
    if (Math.abs(d[1]) < 1e-3) horizontal += 1;
    worst = Math.max(worst, Math.abs(closed - exact));
  }

  expect(crossing).toBeGreaterThan(10);
  expect(horizontal).toBeGreaterThanOrEqual(15);
  expect(worst).toBeLessThan(0.001);
});

// fog.md oracle 2: monotonic in distance, and falling as the camera rises above a ceiling.
test('fog grows with distance and falls as the camera rises above the ceiling (fog.md oracle 2)', () => {
  const ceilingLayer: FogLayer = { ...BAND, floorFalloff: 0, start: 0 };
  const d = unit(1, -0.05, 0.3);
  const byDistance = [10, 50, 100, 200, 400, 800].map(
    (t) => 1 - Math.exp(-layerDepth(ceilingLayer, [0, 70, 0], d, t, 500))
  );
  const level = unit(1, 0, 0);
  const byHeight = [60, 80, 100, 140, 200].map(
    (y) => 1 - Math.exp(-layerDepth(ceilingLayer, [0, y, 0], level, 300, 500))
  );

  for (let index = 1; index < byDistance.length; index += 1) {
    expect(byDistance[index] ?? 0).toBeGreaterThan(byDistance[index - 1] ?? 0);
  }

  for (let index = 1; index < byHeight.length; index += 1) {
    expect(byHeight[index] ?? 1).toBeLessThan(byHeight[index - 1] ?? 0);
  }
});

test('the march agrees with the closed form for one layer, and converges with steps', () => {
  const sun = { color: [1, 0.9, 0.8], direction: unit(0.3, 0.5, 0.8) } as const;
  const next = random(7);
  let worst16 = 0;

  for (let index = 0; index < 50; index += 1) {
    const o: Vec3 = [0, 20 + next() * 60, 0];
    const d = unit(next() * 2 - 1, (next() - 0.6) * 0.4, next() * 2 - 1);
    const t = 50 + next() * 450;
    const closed = evaluateClosedForm([BAND], o, d, t, 500, sun);
    const marched = evaluateMarch([BAND], o, d, t, 500, sun, 16);

    worst16 = Math.max(
      worst16,
      Math.abs(closed.transmittance - marched.transmittance),
      Math.abs(closed.inscatter[0] - marched.inscatter[0])
    );
  }

  expect(worst16).toBeLessThan(0.03);
});

test('the in-scatter of one layer is its colour times 1 - T, and the sun lobe brightens toward the sun (fog.md oracle 4)', () => {
  const layer: FogLayer = {
    ...BAND,
    ceilingFalloff: 0,
    floorFalloff: 0,
    growth: 0,
    start: 0
  };
  const sun = { color: [1, 0.6, 0.35], direction: unit(1, 0.05, 0) } as const;
  const toward = evaluateClosedForm(
    [layer],
    [0, 30, 0],
    unit(1, 0.05, 0),
    300,
    500,
    sun
  );
  const away = evaluateClosedForm(
    [layer],
    [0, 30, 0],
    unit(-1, 0.05, 0),
    300,
    500,
    sun
  );
  const fraction = 1 - toward.transmittance;
  const awayDirection = unit(-1, 0.05, 0);
  const mu =
    awayDirection[0] * sun.direction[0] +
    awayDirection[1] * sun.direction[1] +
    awayDirection[2] * sun.direction[2];

  expect(toward.transmittance).toBeCloseTo(away.transmittance, 12);
  expect(away.inscatter[0]).toBeCloseTo(
    (0.4 + 0.5 * henyeyGreenstein(mu, 0.6)) * fraction,
    9
  );
  expect(toward.inscatter[0] - away.inscatter[0]).toBeGreaterThan(
    0.3 * fraction
  );
});

test('Henyey-Greenstein integrates to 1 over the sphere', () => {
  const steps = 20_000;
  let sum = 0;

  for (let index = 0; index < steps; index += 1) {
    const mu = -1 + (2 * (index + 0.5)) / steps;

    sum += henyeyGreenstein(mu, 0.6) * 2 * Math.PI * (2 / steps);
  }

  expect(sum).toBeCloseTo(1, 4);
});

// fog.md oracle 7 and time-of-day-weather.md 4.6: every map's layers come from its own mission.
test('each map seeds its layers from its mission fog (fog.md oracle 7)', () => {
  const swamp = seedFogLook(MISSIONS.swamp);
  const world1 = seedFogLook(MISSIONS.world_1);
  const world4 = seedFogLook(MISSIONS.world_4);
  const metal = seedFogLook(MISSIONS.metalworld_2);

  expect(swamp.layers).toHaveLength(2);
  expect(swamp.layers[1]?.floor).toBe(10);
  expect(swamp.layers[1]?.ceiling).toBe(41);
  expect(swamp.layers[1]?.density).toBeCloseTo(1 / 15, 12);
  // world_1's storm volume is at percentage 0: the distance layer only.
  expect(world1.layers).toHaveLength(1);
  expect(world4.layers.map((layer) => [layer.floor, layer.ceiling])).toEqual([
    [0, 0],
    [190, 197]
  ]);
  expect(metal.layers[1]?.ceiling).toBe(20);

  for (const [name, mission] of Object.entries(MISSIONS)) {
    const look = seedFogLook(mission);
    const distance = look.layers[0];

    if (distance === undefined) throw new Error(`${name}: no distance layer`);

    expect(distance.start, name).toBe(mission.fogDistance);
    // The far plane sits in the fog: 1 % transmittance at the visible distance along a level ray.
    expect(
      Math.exp(
        -layerDepth(
          distance,
          [0, 50, 0],
          [1, 0, 0],
          mission.visibleDistance,
          look.range
        )
      ),
      name
    ).toBeCloseTo(FAR_TRANSMITTANCE, 9);
    expect(look.range, name).toBe(mission.visibleDistance);
    // The ambient is the mission's encoded fog colour, decoded.
    expect(distance.ambient[0], name).toBeCloseTo(
      mission.fogColor[0] <= 0.04045
        ? mission.fogColor[0] / 12.92
        : ((mission.fogColor[0] + 0.055) / 1.055) ** 2.4,
      12
    );
  }
});

test('a fog start before the mission distance moves the distance layer', () => {
  expect(
    seedFogLook(MISSIONS.world_1, { fogStart: 100 }).layers[0]?.start
  ).toBe(100);
});

test('the underwater medium is one dense camera-relative layer, the reference frame14486 values', () => {
  const look = seedFogLook(MISSIONS.world_1);
  const [water] = look.underwater;

  expect(look.underwater).toHaveLength(1);
  expect(water?.density).toBe(0.015);
  expect(water?.relativeToCamera).toBe(true);
  expect(water?.ambient).toEqual([0.014, 0.134, 0.231]);
  // About 14 times the park's 1.1e-3 (capture-fog-volumetrics-underwater.md section 5).
  expect((water?.density ?? 0) / 1.1e-3).toBeCloseTo(13.6, 1);
});

test('the levels resolve to the evaluators; the fog volume falls back to the march until it is built', () => {
  expect(fogSetupOf({ 'fog.model': 'original' })).toEqual(CLASSIC_FOG);
  expect(
    fogSetupOf({
      'fog.evaluator': 'closed-form',
      'fog.maxLayers': 2,
      'fog.model': 'layers'
    })
  ).toEqual({
    evaluator: 'closed-form',
    maxLayers: 2,
    model: 'layers',
    requested: 'closed-form'
  });
  expect(
    fogSetupOf({
      'fog.evaluator': 'march',
      'fog.maxLayers': 3,
      'fog.model': 'layers'
    }).evaluator
  ).toBe('march');
  expect(
    fogSetupOf({
      'fog.evaluator': 'volume',
      'fog.maxLayers': 6,
      'fog.model': 'layers'
    })
  ).toEqual({
    evaluator: 'march',
    maxLayers: 6,
    model: 'layers',
    requested: 'volume'
  });
});
