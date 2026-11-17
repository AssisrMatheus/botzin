import { expect, test } from 'bun:test';
import { float } from 'three/tsl';
import { Group, type Node } from 'three/webgpu';

import { WORLD_1_SKY } from '../../renderer/world-environment.ts';
import {
  fogOriginOf,
  markFogOrigin,
  shadowFogAmount,
  SHAPE_FOG_CUTOFF,
  shapeFogAmount
} from './world-fog-shapes.ts';
import { waterBlockHaze, waterBlockTriangle } from './world-fog-water.ts';
import {
  blendFogEncoded,
  createWorldFogModel,
  parseDevFogStart,
  worldFogFactor,
  worldFogHaze
} from './world-fog.ts';

test('world_1 haze follows the binary quadratic and its zero storm volume', () => {
  expect([0, 300, 350, 400, 450, 500, 600].map(worldFogFactor)).toEqual([
    0, 0, 0.4375, 0.75, 0.9375, 1, 1
  ]);
});

test('the dev fog-off seam reads only a finite fogstart', () => {
  expect(parseDevFogStart('?debug&fogstart=500')).toBe(500);
  expect(parseDevFogStart('?debug&fogstart=')).toBeUndefined();
  expect(parseDevFogStart('?debug&fogstart=far')).toBeUndefined();
  expect(parseDevFogStart('?debug')).toBeUndefined();
});

test('fog blends the encoded values, as the original framebuffer does', () => {
  /** Linear to sRGB-encoded. */
  const encode = (value: number) => 1.055 * value ** (1 / 2.4) - 0.055;
  const lit = 0.127; // linear value of an encoded 100 / 255
  const fogEncoded = 210 / 255;

  expect(blendFogEncoded(lit, fogEncoded, 0)).toBeCloseTo(lit, 12);
  expect(encode(blendFogEncoded(lit, fogEncoded, 1))).toBeCloseTo(
    fogEncoded,
    12
  );
  // haze 0.3: the encoded result is the plain mix of the encoded numbers
  const mixed = encode(blendFogEncoded(lit, fogEncoded, 0.3));
  expect(mixed).toBeCloseTo(encode(lit) * 0.7 + fogEncoded * 0.3, 12);
});

test('T-105: a shape fogs by one amount from its origin, off at or below 1/64 (bin:0x644e40, bin:0x747f50)', () => {
  // 1/64 = 0x3c800000 (bin:0x747f50); the haze reaches it where 1 - (1 - (d - 300) / 200)^2 = 1/64.
  const edge = 300 + 200 * (1 - Math.sqrt(1 - 1 / 64));

  expect(SHAPE_FOG_CUTOFF).toBe(0.015625);
  expect(shapeFogAmount(250, 0, 80, worldFogHaze)).toBe(0);
  expect(shapeFogAmount(edge - 0.01, 0, 80, worldFogHaze)).toBe(0);
  expect(shapeFogAmount(edge + 0.01, 0, 80, worldFogHaze)).toBeCloseTo(
    1 / 64,
    3
  );
  expect(shapeFogAmount(350, 0, 80, worldFogHaze)).toBe(0.4375);
  expect(shapeFogAmount(500, 0, 80, worldFogHaze)).toBe(1);
});

test('T-105: a mounted weapon takes the fog origin of the bot it hangs from', () => {
  const bot = new Group();
  const weapon = new Group();
  const stray = new Group();

  markFogOrigin(bot);
  bot.add(weapon);

  expect(fogOriginOf(weapon)).toBe(bot);
  expect(fogOriginOf(bot)).toBe(bot);
  expect(fogOriginOf(stray)).toBeUndefined();
});

test('T-205: water fog interpolates a block of 8 terrain squares (bin:0x6296c0, 0x60a7d0, 0x628d00, 0x60a410, 0x60a682..0x60a6ca)', () => {
  const base = { origin: [0, 0], squareSize: 8, surfaceZ: 0 } as const;
  const eye = [-400, 32, 0] as const;
  /** The interpolated fog alpha at (x, y). */
  const at = (x: number, y: number) =>
    waterBlockHaze({ ...base, eye, x, y }, worldFogFactor);
  /** The haze of the vertex at (x, y), flat on the surface. */
  const vertex = (x: number, y: number) =>
    worldFogFactor(Math.hypot(x - eye[0], y - eye[1]));

  // Mission squareSize 8 gives blockSize 64: corners and centre (bin:0x60a682..0x60a6ca, 0x606bd0).
  expect(at(0, 0)).toBeCloseTo(vertex(0, 0), 12);
  expect(at(64, 0)).toBeCloseTo(vertex(64, 0), 12);
  expect(at(0, 64)).toBeCloseTo(vertex(0, 64), 12);
  expect(at(64, 64)).toBeCloseTo(vertex(64, 64), 12);
  expect(at(32, 32)).toBeCloseTo(vertex(32, 32), 12);
  // Half way along an edge it is the mean of the two corners (the triangle's edge), not the haze of that point.
  expect(at(32, 0)).toBeCloseTo((vertex(0, 0) + vertex(64, 0)) / 2, 12);
  expect(at(32, 0)).not.toBeCloseTo(vertex(32, 0), 4);
  // Half way to the centre it is the mean of the corner and the centre.
  expect(at(16, 16)).toBeCloseTo((vertex(0, 0) + vertex(32, 32)) / 2, 12);
  // A different terrain square size changes the block edge to 32 (same binary setup path).
  expect(
    waterBlockHaze({ ...base, eye, squareSize: 4, x: 16, y: 0 }, worldFogFactor)
  ).toBeCloseTo((vertex(0, 0) + vertex(32, 0)) / 2, 12);
  // A block wholly inside the fog distance has no haze, whichever triangle the point is in.
  expect(
    waterBlockHaze({ ...base, eye: [0, 0, 100], x: 10, y: 20 }, worldFogFactor)
  ).toBe(0);
});

/** The number of nodes reachable from a node (a graph with a band walk is larger than the ramp alone). */
const nodeCount = (node: Node): number => {
  let count = 0;

  node.traverse(() => {
    count += 1;
  });

  return count;
};

// spec: docs/specs/game/engine/render-kit.md#rules
test('the dev fog start comes in on the sky the scene passes, not from the URL: at the visible distance the haze is off', () => {
  const plain = createWorldFogModel(WORLD_1_SKY);
  const off = createWorldFogModel({
    ...WORLD_1_SKY,
    fogStart: WORLD_1_SKY.visibleDistance
  });
  const between = (WORLD_1_SKY.fogDistance + WORLD_1_SKY.visibleDistance) / 2;

  expect(plain.hazeAt(0, between, 0)).toBeGreaterThan(0);
  expect(off.hazeAt(0, between, 0)).toBe(0);
});

test('a sky whose volumes are all at percentage 0 builds exactly the distance ramp (world_1 and iceland frames stay as they were)', () => {
  const model = createWorldFogModel(WORLD_1_SKY);
  const distance = float(120);
  const deltaZ = float(-30);

  expect(model.volumesLive).toBe(false);
  // The same expression tree: the ramp's nodes, no band walk around them.
  expect(nodeCount(model.hazeAndFog(distance, deltaZ))).toBe(
    nodeCount(model.factor(distance))
  );
});

test('a sky with a live volume builds the band walk', () => {
  const model = createWorldFogModel({
    ...WORLD_1_SKY,
    fogVolumes: [
      { maxHeight: 41, minHeight: 10, percentage: 1, visibleDistance: 15 }
    ]
  });
  const distance = float(120);
  const deltaZ = float(-30);

  expect(model.volumesLive).toBe(true);
  // A function call node (its body is built with the material), not the ramp's expression tree.
  expect(nodeCount(model.hazeAndFog(distance, deltaZ))).not.toBe(
    nodeCount(model.factor(distance))
  );
});

/** A sky with one live volume from height 10 to 41 and a visible distance of `distance` (swamp-like, T-204). */
const volumeSky = (distance: number) => ({
  ...WORLD_1_SKY,
  fogVolumes: [
    {
      maxHeight: 41,
      minHeight: 10,
      percentage: 1,
      visibleDistance: distance
    }
  ]
});

test('T-244: the CPU haze of a live volume is getHazeAndFog (bin:0x5df920), by hand', () => {
  const model = createWorldFogModel(volumeSky(15));

  // Camera 30, inside the volume: the up band has cap 41 - 30 = 11 and factor 1 / 15. A point 6 away and level with
  // the camera stays inside it: 6 / 15 = 0.4 (the ramp is 0 inside the fog distance 300).
  expect(model.hazeAt(30, 6, 0)).toBeCloseTo(0.4, 6);
  expect(model.hazeAt(30, 6, 5)).toBeCloseTo(0.4, 6);
  // 30 away: 2, clamped to 1.
  expect(model.hazeAt(30, 30, 0)).toBe(1);
  // Past the visible distance the ramp is 1 before the volumes are read.
  expect(model.hazeAt(30, 600, 0)).toBe(1);
  // A camera above the top (50) looking up sees no band: the ramp alone.
  expect(model.hazeAt(50, 6, 20)).toBe(0);
});

test('T-244: a projected shadow fades by the full haze, as ShapeBase::renderObject hands it on (bin:0x4ce0a0, shapeBase.cc:2493,2520)', () => {
  const live = createWorldFogModel(volumeSky(15));
  const plain = createWorldFogModel(WORLD_1_SKY);

  // A bot 6 away inside the volume: fogAmount 0.4, where the distance ramp alone gives 0 (no fade at all).
  expect(shadowFogAmount(6, 0, 30, live.hazeAt)).toBeCloseTo(0.4, 6);
  expect(shadowFogAmount(6, 0, 30, plain.hazeAt)).toBe(0);
  // A bot level with the camera's own height, 0.5 away: 0.5 / 15 = 0.0333, above the 1/64 cutoff.
  expect(shadowFogAmount(0.5, 0, 30, live.hazeAt)).toBeCloseTo(0.5 / 15, 6);
});

test('T-244: the shadow gets the raw haze, no 1/64 cut-off, where the shape itself is unfogged (bin:0x4ce3e9 -> bin:0x4ce51a)', () => {
  const live = createWorldFogModel(volumeSky(15));
  // 0.1 away, level: 0.1 / 15 = 0.00667, under 1/64 = 0.015625.
  const haze = live.hazeAt(30, 0.1, 0);

  expect(haze).toBeCloseTo(0.1 / 15, 6);
  expect(shapeFogAmount(0.1, 0, 30, live.hazeAt)).toBe(0);
  expect(shadowFogAmount(0.1, 0, 30, live.hazeAt)).toBe(haze);
});

test('T-244: the camera height rebuilds the bands in place and moves the shader uniforms, with no new array', () => {
  const model = createWorldFogModel(volumeSky(15));
  const { negative, positive } = model.packedBands;

  model.setCameraHeight(30);
  expect(positive[0]).toBeCloseTo(11, 6);
  expect(positive[1]).toBeCloseTo(1 / 15, 6);
  expect(negative[0]).toBeCloseTo(20, 6);

  // Above the volume: nothing above, one band below (cap 50 - 41 gap, then 31 of fog).
  model.setCameraHeight(50);
  expect(positive[0]).toBeGreaterThan(1e29);
  expect(negative[0]).toBeCloseTo(9, 6);
  expect(negative[2]).toBeCloseTo(31, 6);
  expect(model.packedBands.positive).toBe(positive);
  expect(model.packedBands.negative).toBe(negative);
});

test('T-244: the water fogs by the volume: the haze of a vertex is getHazeAndFog(distance, surfaceZ - eyeZ)', () => {
  const model = createWorldFogModel(volumeSky(200));
  const base = { origin: [0, 0], squareSize: 8, surfaceZ: 0 } as const;
  const eye = [3, 4, 30] as const;
  /** The water's call: the whole haze at the camera's height. */
  const haze = (distance: number, deltaZ: number) =>
    model.hazeAt(eye[2], distance, deltaZ);
  const corner = Math.hypot(3, 4, 30);
  // Camera 30 inside the volume (10 to 41); the water is 30 below: the down band is 30 - 10 = 20 high, so a ray of
  // height 30 takes 20 / 30 of the distance in fog: haze = d * (2 / 3) / 200.
  const expected = (corner * (2 / 3)) / 200;

  expect(waterBlockHaze({ ...base, eye, x: 0, y: 0 }, haze)).toBeCloseTo(
    expected,
    6
  );
  // The distance ramp alone (what the water did before the volume term) is 0 at this range.
  expect(waterBlockHaze({ ...base, eye, x: 0, y: 0 }, worldFogHaze)).toBe(0);
  // The eye is within 150 of the corners, so the block has the 25-vertex layout (T-272): a point is interpolated between
  // the vertices of its own quarter cell.
  const other = (Math.hypot(64 - 3, 0 - 4, 30) * (2 / 3)) / 200;

  // The eye is inside 150 of the block's corners, so the block has 25 vertices (T-272): (32, 0) is one of them, so it
  // holds the haze of its own distance, not the mean of its two corners.
  expect(waterBlockHaze({ ...base, eye, x: 32, y: 0 }, haze)).toBeCloseTo(
    (Math.hypot(32 - 3, 0 - 4, 30) * (2 / 3)) / 200,
    6
  );
  expect(other).toBeGreaterThan(0);
});

test('T-272: a block near the eye has the 25-vertex layout and a block edge half near the transition layout (bin:0x604cd0, 0x606d80)', () => {
  const all = [true, true, true, true] as const;

  // 25 vertices: a point on a vertex is that vertex; (0.25, 0.25) is a vertex of the quarter grid.
  expect(waterBlockTriangle(0.25, 0.25, all)).toContainEqual([0.25, 0.25]);
  // The checkerboard: cell (0,0) has its diagonal (0,0)-(1,1) (HighLODIndices 0,1,6 / 6,5,0), cell (1,0) the other (2,7,6 / 6,1,2).
  expect(waterBlockTriangle(0.2, 0.05, all)).toEqual([
    [0, 0],
    [0.25, 0],
    [0.25, 0.25]
  ]);
  expect(waterBlockTriangle(0.3, 0.05, all)).toEqual([
    [0.25, 0],
    [0.5, 0],
    [0.25, 0.25]
  ]);
  // No corner near: the five-vertex layout, whole edges.
  expect(waterBlockTriangle(0.5, 0.1, [false, false, false, false])).toEqual([
    [0.5, 0.5],
    [0, 0],
    [1, 0]
  ]);
  // Transition: the bottom edge has quarter vertices only when both its corners (0 and 1) are near.
  expect(waterBlockTriangle(0.5, 0.1, [true, true, false, false])).toEqual([
    [0.5, 0.5],
    [0.5, 0],
    [0.75, 0]
  ]);
  expect(waterBlockTriangle(0.5, 0.1, [true, false, false, false])).toEqual([
    [0.5, 0.5],
    [0, 0],
    [1, 0]
  ]);
});

test('T-272: swamp smoke-water, eye 0.28 above the volume top: the water 4 units from a vertex is not saturated', () => {
  // swamp: volume 15 10 41 at percentage 1, eye z 41.2829, surface 40.3313 (work/t-235/frames cameras.md).
  const model = createWorldFogModel({
    ...WORLD_1_SKY,
    fogVolumes: [
      { maxHeight: 41, minHeight: 10, percentage: 1, visibleDistance: 15 }
    ]
  });
  const eyeZ = 41.28;
  const surfaceZ = 40.33;

  model.setCameraHeight(eyeZ);
  /** The water's call: the whole haze at the camera's height. */
  const haze = (distance: number, deltaZ: number) =>
    model.hazeAt(eyeZ, distance, deltaZ);
  /** The band rule by hand: a 0.28 gap, then the fog band of factor 1/15 for the rest of the 0.95 drop. */
  const byHand = (distance: number) =>
    Math.min(1, ((distance * 0.67) / 0.95) * (1 / 15));
  const eye = [64 + 2, 0, eyeZ] as const;
  const base = { eye, origin: [0, 0], squareSize: 8, surfaceZ } as const;

  // On a vertex of the 25-vertex layout: 2 units out in x, 0.95 down, so about 0.1 (the old five-vertex block gave 1).
  expect(waterBlockHaze({ ...base, x: 64, y: 0 }, haze)).toBeCloseTo(
    byHand(Math.hypot(2, 0, 0.95)),
    5
  );
  expect(byHand(Math.hypot(2, 0, 0.95))).toBeLessThan(0.11);
  // 4 units along the block edge: 3/4 of the vertex at (64, 0) and 1/4 of the vertex at (64, 16) (the cell's triangle
  // (0,0) (1,1) (0,1) in quarter-cell coordinates).
  expect(waterBlockHaze({ ...base, x: 64, y: 4 }, haze)).toBeCloseTo(
    0.75 * byHand(Math.hypot(2, 0, 0.95)) +
      0.25 * byHand(Math.hypot(2, 16, 0.95)),
    5
  );
});

test('T-340: hazeInto writes exactly the bits of hazeAt, with and without live volumes', () => {
  const cells = new Float64Array(4);

  for (const sky of [WORLD_1_SKY, volumeSky(15)]) {
    const model = createWorldFogModel(sky);

    for (const camera of [30, 50, 0.37]) {
      for (const distance of [0, 6, 299.9, 301.25, 450.5, 600, 12_345.678]) {
        for (const delta of [-4.5, 0, 5, 20.125]) {
          cells[0] = camera;
          cells[1] = distance;
          cells[2] = delta;
          model.hazeInto(cells);
          expect(
            Object.is(cells[3], model.hazeAt(camera, distance, delta))
          ).toBe(true);
        }
      }
    }
  }
});
