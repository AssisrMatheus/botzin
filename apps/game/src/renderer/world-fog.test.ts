import { expect, test } from 'bun:test';
import { float } from 'three/tsl';
import { Group, type Node } from 'three/webgpu';

import { WORLD_1_SKY } from './world-environment.ts';
import {
  fogOriginOf,
  markFogOrigin,
  SHAPE_FOG_CUTOFF,
  shapeFogAmount
} from './world-fog-shapes.ts';
import { waterBlockHaze } from './world-fog-water.ts';
import {
  blendFogEncoded,
  createWorldFogModel,
  parseDevFogStart,
  worldFogFactor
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
  expect(shapeFogAmount(250, worldFogFactor)).toBe(0);
  expect(shapeFogAmount(edge - 0.01, worldFogFactor)).toBe(0);
  expect(shapeFogAmount(edge + 0.01, worldFogFactor)).toBeCloseTo(1 / 64, 3);
  expect(shapeFogAmount(350, worldFogFactor)).toBe(0.4375);
  expect(shapeFogAmount(500, worldFogFactor)).toBe(1);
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
