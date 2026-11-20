// The probe GI's layout and CPU references (T-464): the terrain-following grid's counts and heights (the spec's 12,288
// and 49,152 probes over a 512 m square), the sphere ray set, the SH projection (a uniform sky gives pi L at every
// normal; an upper-hemisphere sky lights up-facing surfaces and not down-facing ones), the sky radiance coefficients
// the probe rays read on a miss, the octahedral map, and the placement of a point between probes.
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
import { BLOCK_SIZE, HEIGHT_SCALE } from '@botzin/terrain-view/terrain-mesh';
import { describe, expect, test } from 'bun:test';

import {
  createProbeLayout,
  layerCoordinate,
  layerHeightsOf,
  octDecodeInto,
  octEncodeInto,
  type ProbeCell,
  probeCellInto,
  probeMemoryBytes,
  projectRaysInto,
  SH_VEC4,
  shTermsInto,
  skyRadianceCoefficientsInto,
  sphereRayInto
} from './probe-grid.ts';
import {
  classicSkySource,
  projectSkyInto,
  shIrradianceInto
} from './sky-ambient-sh.ts';

/** A flat block at `height` metres, 2 m squares, corner at Torque (-256, -256). */
const flatBlock = (height: number) => {
  const heights = new Uint16Array(BLOCK_SIZE * BLOCK_SIZE);

  heights.fill(Math.round(height / HEIGHT_SCALE));

  return {
    heights,
    origin: [-256, -256] as const,
    squareSize: 2
  };
};

describe('layout (global-illumination.md 3, "Probe layout")', () => {
  test('layer heights are geometric from bottom to top and their coordinate inverts them', () => {
    const heights = layerHeightsOf(3, 1, 12);

    expect(heights[0]).toBeCloseTo(1, 6);
    expect(heights[1]).toBeCloseTo(Math.sqrt(12), 6);
    expect(heights[2]).toBeCloseTo(12, 6);
    expect(layerCoordinate(1, heights)).toBeCloseTo(0, 6);
    expect(layerCoordinate(Math.sqrt(12), heights)).toBeCloseTo(1, 6);
    expect(layerCoordinate(12, heights)).toBeCloseTo(2, 6);
    expect(layerCoordinate(0.2, heights)).toBe(0);
    expect(layerCoordinate(40, heights)).toBe(2);
    expect(layerHeightsOf(1, 1, 12)).toEqual([1]);
  });

  test('a 512 m square holds 12,288 probes at 8 m and 49,152 at 4 m, at the layer heights over the ground', () => {
    const block = flatBlock(10);
    const heights = layerHeightsOf(3, 1, 12);
    const high = createProbeLayout(
      block,
      { centre: [0, 0], size: 512 },
      8,
      heights
    );
    const ultra = createProbeLayout(
      block,
      { centre: [0, 0], size: 512 },
      4,
      heights
    );

    expect(high.side).toBe(64);
    expect(high.count).toBe(12_288);
    expect(ultra.count).toBe(49_152);
    expect(high.origin).toEqual([-256, -256]);
    // Column (0, 0) at Torque (-252, -252), scene z = 252; layer 1 above the 10 m ground.
    expect(high.positions[0]).toBeCloseTo(-252, 4);
    expect(high.positions[1]).toBeCloseTo(11, 2);
    expect(high.positions[2]).toBeCloseTo(252, 4);
    expect(high.positions[3]).toBe(1);

    const top = (2 * 64 * 64 + 0) * 4;

    expect(high.positions[top + 1]).toBeCloseTo(22, 2);
    expect(high.columns[1]).toBeCloseTo(10, 2);
  });

  test('the grid stays on the block when its centre is near the edge', () => {
    const layout = createProbeLayout(
      flatBlock(0),
      { centre: [200, 200], size: 512 },
      8,
      [1]
    );

    expect(layout.origin).toEqual([-256, -256]);
  });
});

describe('ray set and SH projection (global-illumination.md 3, "Bake")', () => {
  test('sphere rays are unit, centred and uniform', () => {
    const out = new Float64Array(3);
    const count = 128;
    let mean = [0, 0, 0];
    let ySquared = 0;

    for (let index = 0; index < count; index += 1) {
      sphereRayInto(out, index, count, 0.37);
      expect(Math.hypot(out[0] ?? 0, out[1] ?? 0, out[2] ?? 0)).toBeCloseTo(
        1,
        9
      );
      mean = [
        (mean[0] ?? 0) + (out[0] ?? 0),
        (mean[1] ?? 0) + (out[1] ?? 0),
        (mean[2] ?? 0) + (out[2] ?? 0)
      ];
      ySquared += (out[1] ?? 0) ** 2;
    }

    expect(Math.abs((mean[0] ?? 0) / count)).toBeLessThan(0.02);
    expect(Math.abs((mean[1] ?? 0) / count)).toBeLessThan(1e-9);
    expect(Math.abs((mean[2] ?? 0) / count)).toBeLessThan(0.02);
    expect(ySquared / count).toBeCloseTo(1 / 3, 2);
  });

  test('a uniform sky of radiance L gives irradiance pi L at every normal', () => {
    const count = 64;
    const radiance = new Float64Array(count * 3).fill(0.5);
    const sh = new Float64Array(27);
    const e = new Float64Array(3);

    projectRaysInto(sh, radiance, count, 0.2);

    for (const [x, y, z] of [
      [0, 1, 0],
      [0, -1, 0],
      [1, 0, 0],
      [0, 0.6, 0.8]
    ] as const) {
      shIrradianceInto(e, sh, x, y, z);
      expect(e[0]).toBeCloseTo(Math.PI * 0.5, 2);
    }
  });

  // spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
  test('back-face rays are left out and the rest renormalised: a uniform sky with 20 % back faces still gives pi L', () => {
    const count = 64;
    const radiance = new Float64Array(count * 3).fill(0.5);
    const backFace = Array.from({ length: count }, (_, ray) => ray % 5 === 0);

    for (let ray = 0; ray < count; ray += 1) {
      if (backFace[ray] === true) radiance.fill(0, ray * 3, ray * 3 + 3);
    }

    const sh = new Float64Array(27);
    const dark = new Float64Array(27);
    const e = new Float64Array(3);

    projectRaysInto(sh, radiance, count, 0.2, backFace);
    shIrradianceInto(e, sh, 0, 1, 0);
    expect(e[0]).toBeCloseTo(Math.PI * 0.5, 1);
    // Without the mask the zero rays darken the probe by about their share.
    projectRaysInto(dark, radiance, count, 0.2);
    shIrradianceInto(e, dark, 0, 1, 0);
    expect((e[0] ?? 0) / (Math.PI * 0.5)).toBeLessThan(0.85);
  });

  test('an upper-hemisphere sky lights up-facing surfaces and leaves down-facing ones near dark', () => {
    const count = 128;
    const radiance = new Float64Array(count * 3);
    const d = new Float64Array(3);

    for (let ray = 0; ray < count; ray += 1) {
      sphereRayInto(d, ray, count, 0);
      radiance.fill((d[1] ?? 0) > 0 ? 1 : 0, ray * 3, ray * 3 + 3);
    }

    const sh = new Float64Array(27);
    const e = new Float64Array(3);

    projectRaysInto(sh, radiance, count, 0);
    shIrradianceInto(e, sh, 0, 1, 0);
    expect((e[0] ?? 0) / Math.PI).toBeGreaterThan(0.9);
    expect((e[0] ?? 0) / Math.PI).toBeLessThan(1.1);
    shIrradianceInto(e, sh, 0, -1, 0);
    expect((e[0] ?? 0) / Math.PI).toBeLessThan(0.1);
  });

  test('a probe whose rays all miss sees the sky the ambient is anchored to (radiance coefficients, then projection)', () => {
    const source = classicSkySource({
      ambient: [0.3, 0.4, 0.6],
      groundAlbedo: 0.3,
      horizon: [0.6, 0.6, 0.6],
      sunColor: [1, 0.9, 0.8],
      toSun: [0.3, 0.8, 0.5]
    });
    const folded = new Float64Array(27);
    const coefficients = new Float64Array(27);
    const terms = new Float64Array(9);
    const d = new Float64Array(3);
    const count = 256;
    const radiance = new Float64Array(count * 3);

    projectSkyInto(folded, source);
    skyRadianceCoefficientsInto(coefficients, folded, 1);

    // The kernel's miss: radiance = sum_k R_k term_k( d ), clamped at zero.
    for (let ray = 0; ray < count; ray += 1) {
      sphereRayInto(d, ray, count, 0.4);
      shTermsInto(terms, d[0] ?? 0, d[1] ?? 0, d[2] ?? 0);
      for (let channel = 0; channel < 3; channel += 1) {
        let sum = 0;

        for (let k = 0; k < 9; k += 1)
          sum += (coefficients[k * 3 + channel] ?? 0) * (terms[k] ?? 0);
        radiance[ray * 3 + channel] = Math.max(0, sum);
      }
    }

    const probe = new Float64Array(27);
    const fromProbe = new Float64Array(3);
    const fromAmbient = new Float64Array(3);

    projectRaysInto(probe, radiance, count, 0.4);

    for (const [x, y, z] of [
      [0, 1, 0],
      [1, 0, 0],
      [0, -1, 0],
      [0.6, 0.64, 0.48]
    ] as const) {
      shIrradianceInto(fromProbe, probe, x, y, z);
      shIrradianceInto(fromAmbient, folded, x, y, z);
      for (let channel = 0; channel < 3; channel += 1) {
        expect(
          Math.abs((fromProbe[channel] ?? 0) - (fromAmbient[channel] ?? 0))
        ).toBeLessThan(0.03 * Math.max(1, fromAmbient[channel] ?? 0));
      }
    }
  });
});

describe('octahedral map and placement', () => {
  test('octahedral encode and decode are inverse over the sphere', () => {
    const d = new Float64Array(3);
    const uv = new Float64Array(2);
    const back = new Float64Array(3);

    for (let index = 0; index < 200; index += 1) {
      sphereRayInto(d, index, 200, 0.1);
      octEncodeInto(uv, d[0] ?? 0, d[1] ?? 0, d[2] ?? 0);
      expect(uv[0]).toBeGreaterThanOrEqual(0);
      expect(uv[0]).toBeLessThanOrEqual(1);
      expect(uv[1]).toBeGreaterThanOrEqual(0);
      expect(uv[1]).toBeLessThanOrEqual(1);
      octDecodeInto(back, uv[0] ?? 0, uv[1] ?? 0);
      expect(back[0]).toBeCloseTo(d[0] ?? 0, 6);
      expect(back[1]).toBeCloseTo(d[1] ?? 0, 6);
      expect(back[2]).toBeCloseTo(d[2] ?? 0, 6);
    }
  });

  test('a point at a probe weighs that probe; the grid fades out beside it and above the top layer', () => {
    const heights = layerHeightsOf(3, 1, 12);
    const layout = createProbeLayout(
      flatBlock(10),
      { centre: [0, 0], size: 512 },
      8,
      heights
    );
    const cell: ProbeCell = {
      i: 0,
      inside: 0,
      j: 0,
      layer: 0,
      wl: 0,
      wx: 0,
      wz: 0
    };
    // Column (10, 20), layer 1.
    const probe = (1 * 64 + 20) * 64 + 10;

    probeCellInto(
      cell,
      layout,
      layout.positions[probe * 4] ?? 0,
      layout.positions[probe * 4 + 1] ?? 0,
      layout.positions[probe * 4 + 2] ?? 0
    );
    expect(cell.i + cell.wx).toBeCloseTo(10, 5);
    expect(cell.j + cell.wz).toBeCloseTo(20, 5);
    expect(cell.layer + cell.wl).toBeCloseTo(1, 5);
    expect(cell.inside).toBe(1);

    probeCellInto(cell, layout, 400, 11, 0);
    expect(cell.inside).toBe(0);
    probeCellInto(cell, layout, 0, 10 + 24, 0);
    expect(cell.inside).toBe(0);
    probeCellInto(cell, layout, 0, 10 + 18, 0);
    expect(cell.inside).toBeCloseTo(0.5, 5);
  });

  test('memory of the High layout: three SH9 copies of 12,288 probes', () => {
    const bytes = probeMemoryBytes(12_288, {
      bounces: 2,
      columns: 64 * 64,
      rays: 64,
      visibility: false
    });

    expect(bytes.irradiance).toBe(12_288 * SH_VEC4 * 16 * 3);
    expect(bytes.scratch).toBe(12_288 * SH_VEC4 * 16);
    expect(bytes.visibility).toBe(0);
  });
});
