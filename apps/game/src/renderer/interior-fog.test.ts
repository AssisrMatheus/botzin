// T-270: the interior fog texture is the original's `SceneGraph::buildFogTexture` (`bin:0x5cd890`), and the interior's per-vertex
// coordinates read it as `bin:0x579220` does. Values are worked by hand from the code's formulas (metalworld_2's sky:
// `visibleDistance` 1200, `fogDistance` 1000, volumes `100 0 20`, `200 20 40`, `100 40 60`).
import { describe, expect, test } from 'bun:test';
import { BoxGeometry, Mesh, Object3D } from 'three/webgpu';

import { createWorldFogModel } from '../render-kit/stack/world-fog.ts';
import {
  buildFogTexels,
  FOG_TEXTURE_SIZE,
  HAZE_LIVE_THRESHOLD,
  hazeIsLive,
  interiorBox,
  terrainHeightRange,
  vertexHaze
} from './interior-fog.ts';

const sky = {
  fogColor: [0.4, 0.7, 0.4] as const,
  fogDistance: 1000,
  fogVolumes: [
    { maxHeight: 20, minHeight: 0, percentage: 1, visibleDistance: 100 },
    { maxHeight: 40, minHeight: 20, percentage: 1, visibleDistance: 200 },
    { maxHeight: 60, minHeight: 40, percentage: 1, visibleDistance: 100 }
  ],
  visibleDistance: 1200
};

describe('buildFogTexels', () => {
  const model = createWorldFogModel(sky);
  const bytes = new Uint8Array(FOG_TEXTURE_SIZE * FOG_TEXTURE_SIZE);

  buildFogTexels(bytes, model, {
    cameraZ: 52.7396,
    heightOffset: 0,
    heightRange: 18.25
  });

  test('the far column of every row is the ramp saturated (distance 1196.1 is past the ramp)', () => {
    expect(bytes[0]).toBe(255);
    expect(bytes[63 * 64]).toBe(255);
  });

  test('the nearest column of the last row is the volume term scaled to the column distance', () => {
    // Row 63 is 34.72 m below the camera (0 + 18.25/64/2 + 63 * 18.25/64 - 52.7396). The first negative band is 12.7396 m
    // at 0.01 per metre, the second 20 m at 0.005; the ray at distance 1196.09 keeps 1196.09 * 12.7396/34.72 in the first,
    // 767.6 * 20/21.98 in the second, the rest (69.9) in the third at 0.01. Scaled by 9.375/1196.09 for column 63.
    const first = (1196.09375 * 12.7396) / 34.7208;
    const second = ((1196.09375 - first) * 20) / (34.7208 - 12.7396);
    const rest = 1196.09375 - first - second;
    const fog = first * 0.01 + second * 0.005 + rest * 0.01;
    const expected = Math.trunc(fog * (9.375 / 1196.09375) * 255);

    expect(bytes[63 * 64 + 63]).toBe(expected);
    expect(expected).toBeGreaterThan(15);
    expect(expected).toBeLessThan(25);
  });

  test('a row inside the first band rises by 0.01 per metre of column distance', () => {
    const inside = new Uint8Array(FOG_TEXTURE_SIZE * FOG_TEXTURE_SIZE);

    buildFogTexels(inside, createWorldFogModel({ ...sky, fogDistance: 1190 }), {
      cameraZ: 10,
      heightOffset: 0,
      heightRange: 64
    });

    // Row 10 is at height 10.5 (0.5 above the camera): inside every volume's first positive band, 0.01 per metre. Column 63
    // is 9.375 m from the camera: 0.09375, byte 23 (the camera height 10 is in the first volume, 0..20).
    expect(inside[10 * 64 + 63]).toBe(Math.trunc(0.09375 * 255));
  });
});

describe('terrainHeightRange', () => {
  test('is the raw minimum and range in world units, at least 5', () => {
    expect(terrainHeightRange(new Uint16Array([32, 64, 640]))).toEqual({
      heightOffset: 1,
      heightRange: 19
    });
    expect(terrainHeightRange(new Uint16Array([32, 64]))).toEqual({
      heightOffset: 1,
      heightRange: 5
    });
  });
});

describe('interiorBox (T-287)', () => {
  test('is the box in the root frame, whatever sits above the root or turns it', () => {
    // A cube spanning x 1..3, y 0..2, z 4..6 in the root's frame, under a root turned half a turn about Y (as
    // `match-interiors.ts` does) inside a holder at (100, 0, 0) with scale 0.5: `Box3.setFromObject` would give x 98.5..99.5.
    const holder = new Object3D();
    const root = new Object3D();
    const mesh = new Mesh(new BoxGeometry(2, 2, 2));

    mesh.position.set(2, 1, 5);
    root.rotation.y = Math.PI;
    root.add(mesh);
    holder.position.set(100, 0, 0);
    holder.scale.setScalar(0.5);
    holder.add(root);

    const box = interiorBox(root);

    expect(box.min.toArray().map((v) => Math.round(v * 1e4) / 1e4)).toEqual([
      1, 0, 4
    ]);
    expect(box.max.toArray().map((v) => Math.round(v * 1e4) / 1e4)).toEqual([
      3, 2, 6
    ]);
  });
});

describe('vertexHaze (T-287)', () => {
  // Read from the running original at deadcolony's bda-spawn (`work/t-287/original/run/probe.json`, `points0.bin`): the bda instance
  // (scale 0.5, position z 130.175) with the camera inside its box, `rPoint` (-33.49917, 5.475494, 26.5738), `osCamVector`
  // (-0.997495, 0.0707372, 0), camera z 143.4619, `osZVec` (0, 0, 0.5); `bin:0x579220` wrote these `w` into the points. Sky: visible 800,
  // fog distance 55, one volume `700 0 700` at percentage 1 (`deadcolony.mis`, T-238).
  const model = createWorldFogModel({
    fogColor: [0.43, 0.43, 0.35] as const,
    fogDistance: 55,
    fogVolumes: [
      { maxHeight: 700, minHeight: 0, percentage: 1, visibleDistance: 700 }
    ],
    visibleDistance: 800
  });
  const n = [-0.9974949955940247, 0.07073719799518585, 0] as const;
  const closest = [
    -33.499168395996094, 5.475494384765625, 26.57379150390625
  ] as const;
  const inputs = {
    boxDistance: 0,
    cameraZ: 143.4619,
    normalOverScale: [n[0] / 0.5, n[1] / 0.5, n[2] / 0.5] as const,
    offset: -(n[0] * closest[0] + n[1] * closest[1] + n[2] * closest[2])
  };
  /**
   *
   */
  /** The haze of a vertex at `(x, y, z)` in the interior's own frame, its world height from the instance placement. */
  const atPoint = (x: number, y: number, z: number) =>
    vertexHaze(model, [x, y, z], z * 0.5 + 130.175, inputs);

  test.each([
    [-39.5, 24, -4.5, 0.06959117949008942],
    [-46.5, 24, 1.75, 0.10874588042497635],
    [-46.75, 24, 1.5, 0.1107836663722992],
    [-39.75, 24, 1.75, 0.06984809041023254]
  ])(
    'point (%f, %f, %f) has the haze the original stored (%f)',
    (x, y, z, w) => {
      expect(atPoint(x, y, z)).toBeCloseTo(w, 3);
    }
  );
});

describe('hazeIsLive (T-287)', () => {
  // `Interior::setupActivePolyList` (`interior.cc:1118`): `if (maxFog < 1.0/255.0f)` skips the fog; `bin:0x728100` holds the
  // double 1/255 (bytes `10 10 10 10 10 10 70 3f`, `work/bin/botzin.patch.exe` file offset 0x327500).
  test('the threshold is 1/255', () => {
    expect(HAZE_LIVE_THRESHOLD).toBe(1 / 255);
  });

  test('a corner exactly at the threshold keeps the pass; below it, and zero, skip it', () => {
    expect(hazeIsLive(1 / 255)).toBe(true);
    expect(hazeIsLive(0.5)).toBe(true);
    expect(hazeIsLive(0.0039)).toBe(false);
    expect(hazeIsLive(0)).toBe(false);
  });
});
