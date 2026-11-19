import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  createDetailScale,
  detailScale,
  detailScaleInto,
  detailScaleOf,
  PIXEL_DISTANCE,
  PIXEL_LARGEST_SCALE,
  PIXEL_PER_UNIT,
  PIXEL_SIZE,
  PIXEL_SLOTS,
  readShapeHeader,
  selectDetailSize,
  selectDetailSizeFrom,
  ShapeHeaderError,
  staticPixelSize,
  staticPixelSizeInto
} from './static-detail.ts';

const SHAPES = join(
  import.meta.dir,
  '../../../../..',
  'work/assets/data/shapes/scene'
);
const present = existsSync(join(SHAPES, 'ribon.dts'));

/** Radius and smallest visible size of each scene shape, read with `tooling/dts-to-gltf`'s parser (`work/t-097`). */
const HEADERS = {
  alientree: { radius: 3.8408532, smallestVisibleSize: 2 },
  moai: { radius: 4.7946739, smallestVisibleSize: 1 },
  ribon: { radius: 5.912702, smallestVisibleSize: 2 },
  skull: { radius: 25.808914, smallestVisibleSize: 2 },
  woodbridge: { radius: 8.805739, smallestVisibleSize: 2 },
  woodbridge2: { radius: 14.921329, smallestVisibleSize: 2 }
} as const;

describe('shape header', () => {
  test.skipIf(!present)(
    'the radius and smallest visible size of every scene shape are the header fields',
    () => {
      for (const [name, expected] of Object.entries(HEADERS)) {
        const bytes = new Uint8Array(readFileSync(join(SHAPES, `${name}.dts`)));

        const header = readShapeHeader(bytes);

        expect(header).not.toBeInstanceOf(Error);

        if (!(header instanceof Error)) {
          expect(header.radius).toBeCloseTo(expected.radius, 5);
          expect(header.smallestVisibleSize).toBe(expected.smallestVisibleSize);
        }
      }
    }
  );

  test('a short file and another version are refused', () => {
    expect(readShapeHeader(new Uint8Array(8))).toBeInstanceOf(ShapeHeaderError);
    expect(readShapeHeader(new Uint8Array(200))).toBeInstanceOf(
      ShapeHeaderError
    );
  });
});

describe('detail selection (tsShapeInstance.cc:1396)', () => {
  const sizes = [128, 64, 32, 2];

  test('the first level whose size the pixel size exceeds is chosen, strictly', () => {
    expect(selectDetailSize(sizes, 129)).toBe(128);
    expect(selectDetailSize(sizes, 128)).toBe(64);
    expect(selectDetailSize(sizes, 103)).toBe(64);
    expect(selectDetailSize(sizes, 64)).toBe(32);
    expect(selectDetailSize(sizes, 33)).toBe(32);
    expect(selectDetailSize(sizes, 3)).toBe(2);
  });

  test('a size below every level takes the last renderable one, and utility levels are skipped', () => {
    expect(selectDetailSize(sizes, 0.5)).toBe(2);
    expect(selectDetailSize([64, 32, -1], 1)).toBe(32);
  });

  test('a size at or below the smallest visible size is lifted so the last level still draws', () => {
    const header = { radius: 5.9, smallestVisibleSize: 2 };

    expect(staticPixelSize(header, 1e6, 1, 1)).toBeCloseTo(2.01, 6);
  });

  test('the projection scale is the stock `worldToScreenScale * width / 640`', () => {
    // 90 degree horizontal field of view at 1024x768 (the T-089 original camera) is 73.7398 degrees vertical:
    // worldToScreenScale = 512, pixel scale = 1.6.
    const vertical = 2 * Math.atan(Math.tan(Math.PI / 4) * (768 / 1024));

    expect(detailScale(1024, 768, (vertical * 180) / Math.PI)).toBeCloseTo(
      819.2,
      3
    );
  });
});

describe('the typed-cell forms (T-329)', () => {
  test('staticPixelSizeInto and selectDetailSizeFrom give the numbers of the written formulas', () => {
    const header = { radius: 1.7320508, smallestVisibleSize: 3 };
    const cells = new Float64Array(PIXEL_SLOTS);

    for (const distance of [0, 0.005, 1, 7.3, 55, 400, 1e6]) {
      for (const scale of [0.5, 1, 2.5]) {
        for (const pixels of [1, 120.7, 900]) {
          cells[PIXEL_DISTANCE] = distance;
          cells[PIXEL_LARGEST_SCALE] = scale;
          cells[PIXEL_PER_UNIT] = pixels;
          staticPixelSizeInto(header, cells);

          const size =
            (header.radius / (Math.max(distance, 0.01) / scale)) * pixels;
          const expected =
            size <= header.smallestVisibleSize
              ? header.smallestVisibleSize + 0.01
              : size;

          expect(cells[PIXEL_SIZE]).toBe(expected);
          expect(staticPixelSize(header, distance, scale, pixels)).toBe(
            expected
          );
          expect(
            selectDetailSizeFrom([128, 64, 32, -1], cells, PIXEL_SIZE)
          ).toBe(selectDetailSize([128, 64, 32, -1], expected));
        }
      }
    }
  });

  test('detailScaleOf writes, bit for bit, what detailScale returns for the same inputs (T-400)', () => {
    const record = createDetailScale();

    for (const [width, height, fov] of [
      [800, 600, 60],
      [800, 800 / 1.7777777777777777, 75.5],
      [1024, 768, 90],
      [800, 800 / 0.3, 12.25]
    ] as const) {
      record.width = width;
      record.height = height;
      record.fov = fov;
      detailScaleOf(record);
      expect(record.scale).toBe(detailScale(width, height, fov));
    }
  });

  test('detailScaleInto writes what detailScale returns', () => {
    const out = new Float64Array(2);

    detailScaleInto(out, 1, 800, 600, 60);
    expect(out[1]).toBe(detailScale(800, 600, 60));
  });
});
