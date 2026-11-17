// T-231: the cloud layers' rules, pinned to Botzin's `Cloud` code (`bin:0x60ffb0` setPoints, `0x60dec0` calcAlpha, `0x60dc50`
// updateCoord, `0x611790` render, `0x6108a0` initSkyData). The inputs are deadcolony's (`deadcolony.mis:16-45`: `sky_wz.dml`
// has 10 entries, `cloudHeightPer` .5 .2 .1, `cloudSpeed1-3` .011 .015 .004, `visibleDistance` 800, `windVelocity`
// -3.28942 -5.01794). Radius is `visibleDistance * 0.95` = 760.
import { describe, expect, test } from 'bun:test';

import {
  advanceCoordinate,
  cellVertices,
  cloudAlphas,
  cloudBlend,
  cloudHeights,
  cloudKeeps,
  cloudLayerCount,
  cloudOffset,
  cloudPoints,
  cloudRayHit,
  cloudSpeed,
  cloudTexCoord,
  createCloudScroll,
  packCloudLayer,
  stepCloudScroll,
  stepCloudScrollTo,
  windDirection
} from './sky-cloud-rules.ts';

const RADIUS = 800 * 0.95;
const points = cloudPoints(RADIUS, cloudHeights(0.5));
const alphas = cloudAlphas(points, RADIUS);

describe('which materials are cloud layers (`Sky::loadDml`)', () => {
  test('layers start at the eighth entry and there are at most three', () => {
    expect(cloudLayerCount(7)).toBe(0);
    expect(cloudLayerCount(6)).toBe(0);
    expect(cloudLayerCount(10)).toBe(3);
    expect(cloudLayerCount(12)).toBe(3);
  });
});

describe('Cloud::setPoints (bin:0x60ffb0)', () => {
  test('heights are the centre, the centre less 0.05 and 0.05 of the radius', () => {
    const heights = cloudHeights(0.5);

    expect(heights.centre).toBe(0.5);
    expect(heights.edge).toBe(0.05);
    expect(heights.ring).toBeCloseTo(0.45, 7);
    expect(cloudHeights(0.1).ring).toBeCloseTo(0.05, 6);
  });

  test('the grid spans [-R, R] and the z table puts the centre high and the edge low', () => {
    const [x, y, z] = points[12] ?? [];

    expect([x, y, z]).toEqual([0, 0, 380]);
    // row 1, column 1: x = -R + R/2, y = R - R/2, ring height
    // The ring height is a float32 (`h - 0.05` stored as a float, `bin:0x6108a0`), 0.45 to 1e-8.
    expect(points[6]?.slice(0, 2)).toEqual([-380, 380]);
    expect(points[6]?.[2]).toBeCloseTo(RADIUS * 0.45, 4);
    expect(points[2]).toEqual([0, 760, RADIUS * 0.05]);
    expect(points[22]).toEqual([0, -760, RADIUS * 0.05]);
  });

  test('the corners are pulled onto the plane of their neighbours', () => {
    // P0 = P6 + ((P5 + (P1 - P5) / 2) - P6) * 2: z = 342 + 2 * (38 - 342) = -266 by hand.
    const corner = points[0] ?? [];

    expect(corner[0]).toBeCloseTo(-760, 6);
    expect(corner[1]).toBeCloseTo(760, 6);
    expect(corner[2]).toBeCloseTo(342 + 2 * (38 - 342), 4);
    expect(points[4]?.[0]).toBeCloseTo(760, 6);
    expect(points[4]?.[1]).toBeCloseTo(760, 6);
    expect(points[4]?.[2]).toBeCloseTo(-266, 4);
    expect(points[20]?.[2]).toBeCloseTo(-266, 4);
    expect(points[24]?.[2]).toBeCloseTo(-266, 4);
  });
});

describe('Cloud::calcAlpha (bin:0x60dec0)', () => {
  test('1.3 less the distance over the radius, 0 under 0.4, 1 over 0.8', () => {
    expect(alphas[12]).toBe(1);
    expect(alphas[7]).toBeCloseTo(0.8, 6);
    // (-380, 380): 1.3 - 537.4 / 760
    expect(alphas[6]).toBeCloseTo(1.3 - Math.hypot(380, 380) / 760, 6);
    expect(alphas[2]).toBe(0);
    expect(alphas[0]).toBe(0);
  });
});

describe('scroll (Cloud::updateCoord bin:0x60dc50, Sky::initSkyData bin:0x6108a0)', () => {
  test('the wind is normalised and scales each layer speed', () => {
    const [x, y] = windDirection(-3.28942, -5.01794);

    expect(Math.hypot(x, y)).toBeCloseTo(1, 12);
    expect(x).toBeCloseTo(-0.54824, 4);
    const [sx, sy] = cloudSpeed([x, y], 0.011);

    expect(sx).toBeCloseTo(-0.011 * 0.54824, 6);
    expect(sy).toBeCloseTo(-0.011 * 0.83629, 6);
    expect(windDirection(0, 0)).toEqual([0, 0]);
  });

  test('the first draw advances one tick, later draws by the elapsed 32 ms ticks', () => {
    expect(cloudOffset(5000, undefined)).toBe(1);
    expect(cloudOffset(5064, 5000)).toBe(2);
    expect(cloudOffset(5016, 5000)).toBe(0.5);
  });

  test('a coordinate wraps into [0, 1) forward and toward (-1, 0] backward', () => {
    expect(advanceCoordinate(0.9, 0.05, 4)).toBeCloseTo(0.1, 12);
    expect(advanceCoordinate(0.1, -0.05, 4)).toBeCloseTo(-0.1, 12);
    expect(advanceCoordinate(0, 0.011, 1)).toBe(0.011);
  });

  test('stepping moves the scroll in place from its own last draw', () => {
    const scroll = createCloudScroll();

    stepCloudScroll(scroll, [0.1, -0.2], 1000);
    expect([scroll.x, scroll.y]).toEqual([0.1, -0.2]);
    expect(scroll.lastMs).toBe(1000);
    // 3 ticks later
    stepCloudScroll(scroll, [0.1, -0.2], 1000 + 3 * 32);
    expect(scroll.x).toBeCloseTo(0.4, 12);
    expect(scroll.y).toBeCloseTo(-0.8, 12);
  });

  test('texture coordinates add the scroll on both axes (the binary adds y, stock 1.4 subtracts it)', () => {
    expect(cloudTexCoord(3, 2, { x: 0.25, y: 0.5 })).toEqual([3.25, 2.5]);
  });
});

describe('the clip planes of Sky::render (bin:0x611d90)', () => {
  test('with the lower ban at 0 a point is kept above the horizon', () => {
    expect(cloudKeeps(0, 274, [100, 0, 1])).toBe(true);
    expect(cloudKeeps(0, 274, [100, 0, -1])).toBe(false);
  });

  test('with a lower ban the cone is z >= lower / half * max(|x|, |y|)', () => {
    const half = 400;
    const lower = 200;

    expect(cloudKeeps(lower, half, [100, 0, 51])).toBe(true);
    expect(cloudKeeps(lower, half, [100, 0, 49])).toBe(false);
    expect(cloudKeeps(lower, half, [0, -100, 51])).toBe(true);
    expect(cloudKeeps(lower, half, [30, -100, 49])).toBe(false);
  });
});

describe('the fan of a cell (Cloud::setRenderPoints offsets 0, 5, 6, 1)', () => {
  test('cell 0 is points 0, 5, 6, 1 and cell 5 is points 6, 11, 12, 7', () => {
    expect(cellVertices(0)).toEqual([0, 5, 6, 1]);
    expect(cellVertices(5)).toEqual([6, 11, 12, 7]);
    expect(cellVertices(15)).toEqual([18, 23, 24, 19]);
  });
});

describe('the ray cast the shader performs', () => {
  const data = packCloudLayer(points, alphas);

  test('a ray straight up meets the centre', () => {
    const hit = cloudRayHit(data, [0, 0, 1]);

    expect(hit?.t).toBeCloseTo(380, 4);
    expect(hit?.alpha).toBeCloseTo(1, 6);
    expect(hit?.grid[0]).toBeCloseTo(2, 6);
    expect(hit?.grid[1]).toBeCloseTo(2, 6);
  });

  test('a ray at a surface point interpolates the vertex alpha and the grid coordinate', () => {
    // 0.2 P0 + 0.3 P5 + 0.5 P6 lies inside the first triangle (a, b, c) of cell 0.
    const [p0, p5, p6] = [points[0], points[5], points[6]] as [
      [number, number, number],
      [number, number, number],
      [number, number, number]
    ];
    const target: [number, number, number] = [
      0.2 * p0[0] + 0.3 * p5[0] + 0.5 * p6[0],
      0.2 * p0[1] + 0.3 * p5[1] + 0.5 * p6[1],
      0.2 * p0[2] + 0.3 * p5[2] + 0.5 * p6[2]
    ];
    const hit = cloudRayHit(data, target);

    expect(hit?.t).toBeCloseTo(1, 6);
    expect(hit?.alpha).toBeCloseTo(
      0.2 * (alphas[0] ?? 0) + 0.3 * (alphas[5] ?? 0) + 0.5 * (alphas[6] ?? 0),
      6
    );
    expect(hit?.grid[0]).toBeCloseTo(0.5, 6);
    expect(hit?.grid[1]).toBeCloseTo(0.8, 6);
  });

  test('rays under the layer or below the horizon miss', () => {
    expect(cloudRayHit(data, [1, 0, 0.01])).toBeUndefined();
    expect(cloudRayHit(data, [0, 0, -1])).toBeUndefined();
  });
});

describe('the layer blend on encoded bytes (GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA)', () => {
  test('the vertex alpha times the texel alpha mixes the texel over the destination', () => {
    expect(cloudBlend(200, 100, 0.5, 0.8)).toBeCloseTo(160, 9);
    expect(cloudBlend(200, 100, 0, 1)).toBe(200);
    expect(cloudBlend(200, 100, 1, 1)).toBe(100);
  });
});

test('T-340: stepCloudScrollTo moves the scroll exactly as stepCloudScroll at seconds * 1000', () => {
  const byValue = createCloudScroll();
  const byTime = createCloudScroll();
  const time = { seconds: 0 };

  for (const [speed, seconds] of [
    [[0.1, -0.2], 1.25],
    [[0.1, -0.2], 1.7],
    [[-0.35, 0.05], 9.123_456],
    [[0.3, 0.3], 9.2]
  ] as const) {
    time.seconds = seconds;
    stepCloudScroll(byValue, speed, seconds * 1000);
    stepCloudScrollTo(byTime, speed, time);
    expect(Object.is(byTime.x, byValue.x)).toBe(true);
    expect(Object.is(byTime.y, byValue.y)).toBe(true);
    expect(byTime.lastMs).toBe(byValue.lastMs);
  }
});
