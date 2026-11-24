import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  blurredTexel,
  createLightBasis,
  createPrepared,
  findDistanceDetail,
  findPixelSizeDetail,
  GENERIC_RADIUS_SKEW,
  genericShadowTexel,
  GLOBAL_SHADOW_DETAIL,
  globalShadowSettings,
  hypot2Cells,
  hypot3Cells,
  HYPOT_CELLS,
  lightBasisInto,
  type PrepareInput,
  prepareShadow,
  readShapeBounds,
  SHADOW_BIT_LEVEL,
  shadowCentreInto,
  shadowDepthValue,
  shadowRadiusOf,
  shadowTexCoord,
  SHAPE_BOUNDS,
  shapeBoundsOf
} from './projected-shadow.ts';

/**
 * The shadow draw of T-211's `snow-pink` frame (`work/t-211/original/snow-pink/calls.txt`): the light is the negated
 * `GL_LIGHT0` position of call 17514639, the matrix is the `glMultMatrixf` of call 17514745, and the bot's render transform
 * is call 17514659 (translation `62.01301, -278.6337, 74.73914`).
 */
const LIGHT = [-0.3303661, -0.9076734, -0.258819] as const;
const CAPTURED_BASIS = {
  x: [-0.943853, 0.3177026, 0.09059148],
  y: [-0.3303661, -0.9076735, -0.2588191],
  z: [0, -0.2742154, 0.9616683]
} as const;
const CAPTURED_CENTRE = [62.0192, -278.665, 75.73914] as const;
const BOT = [62.01301, -278.6337, 74.73914] as const;

/** The bot at T-108's camera: distance 4.694849, projection scale 500 (`research/bot-weapon-rendering.md`). */
const NEAR: PrepareInput = {
  detail: GLOBAL_SHADOW_DETAIL,
  dist: 4.694_849,
  fogAmount: 0,
  lightDir: LIGHT,
  pixelsPerUnit: 500,
  radius: 1.732_050_8,
  scale: 1,
  shadowRadius: 1.732_050_8,
  shapeSmallestVisible: 3
};

describe('shadow light matrices (T-216, shadow.cc setLightMatrices)', () => {
  test('the basis of the captured light equals the matrix the original drew with', () => {
    const basis = lightBasisInto(LIGHT, createLightBasis());

    for (const axis of ['x', 'y', 'z'] as const) {
      for (let index = 0; index < 3; index += 1) {
        expect(basis[axis][index]).toBeCloseTo(
          CAPTURED_BASIS[axis][index] ?? 0,
          5
        );
      }
    }
  });

  test('the shadow centre is the shape centre moved by the pelvis travel, then placed by the render transform', () => {
    const centre = shadowCentreInto([0, 0, 1], [0.00619, -0.0313], [0, 0, 0]);

    // Identity rotation in the capture: the world centre is the bot's origin plus the shape-space centre.
    for (let index = 0; index < 3; index += 1) {
      expect((BOT[index] ?? 0) + (centre[index] ?? 0)).toBeCloseTo(
        CAPTURED_CENTRE[index] ?? 0,
        3
      );
    }
  });

  test('a horizontal light takes the other branch (|L.z| <= 0.001)', () => {
    const basis = lightBasisInto([0, 1, 0], createLightBasis());

    expect(basis.x[0]).toBeCloseTo(1, 9);
    expect(basis.x[1]).toBeCloseTo(0, 9);
    expect(basis.z[2]).toBeCloseTo(1, 9);
  });
});

describe('shadow detail tables (T-216, shadow.cc)', () => {
  test('the pixel-size table picks the first row the size reaches', () => {
    expect(findPixelSizeDetail(184.46)).toMatchObject({
      blur: 1,
      bmpDim: 64,
      frameExpiration: 25
    });
    expect(findPixelSizeDetail(60)).toMatchObject({
      blur: 1,
      bmpDim: 64,
      frameExpiration: 100
    });
    expect(findPixelSizeDetail(15)).toMatchObject({ blur: 0, bmpDim: 32 });
    expect(findPixelSizeDetail(7)).toMatchObject({ genericShadowBmp: true });
  });

  test('the distance table blends between its rows', () => {
    const out = { directionSkew: 0, lengthSkew: 0 };

    expect(findDistanceDetail(4.7, out)).toEqual({
      directionSkew: 0,
      lengthSkew: 0
    });
    expect(findDistanceDetail(300, out)).toEqual({
      directionSkew: 0.5,
      lengthSkew: 0.25
    });
    expect(findDistanceDetail(5000, out)).toEqual({
      directionSkew: 1,
      lengthSkew: 0.7
    });
  });

  test('the global level 1 is the original`s values (smShapeDetailScale 1, smShapeDetailMin 2, smallest 6)', () => {
    expect(globalShadowSettings(1)).toEqual({
      lightDirSkew: 0,
      lightLenSkew: 0,
      shapeDetailMin: 2,
      shapeDetailScale: 1,
      smallestVisibleSize: 6
    });
  });
});

describe('Shadow::prepare (T-216)', () => {
  test('the bot at 4.69 units gets the 64 by 64 blurred bitmap the capture uploaded, an unskewed light and a 10 radius long volume', () => {
    const out = createPrepared();

    expect(prepareShadow(NEAR, out)).toBe(true);
    expect(out.pixelSize).toBeCloseTo(184.46, 1);
    // `glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, 64, 64, GL_LUMINANCE, ...)`, call 17514741.
    expect([out.bmpDim, out.blur, out.generic]).toEqual([64, 1, false]);
    expect(out.light[2]).toBeCloseTo(LIGHT[2], 6);
    expect(out.length).toBeCloseTo(17.320_508, 4);
    expect(out.radius).toBeCloseTo(1.732_050_8, 6);
    expect(out.fog).toBe(0);
  });

  test('a shape under 6 pixels draws no shadow and one near the limit fades', () => {
    const out = createPrepared();

    expect(prepareShadow({ ...NEAR, dist: 400 }, out)).toBe(false);

    // 8 pixels: pseudo fog = 2 * (6 / 8 - 0.5) = 0.5, above the shape's own fog of 0.
    expect(prepareShadow({ ...NEAR, dist: 108.253_175 }, out)).toBe(true);
    expect(out.pixelSize).toBeCloseTo(8, 3);
    expect(out.fog).toBeCloseTo(0.5, 4);
    // Between 6 and 10 pixels the generic disk, at 0.4 of the radius.
    expect(out.generic).toBe(true);
    expect(out.radius).toBeCloseTo(1.732_050_8 * GENERIC_RADIUS_SKEW, 6);
  });

  test('a far shape skews its light towards straight down and shortens its volume', () => {
    const out = createPrepared();

    // 300 units: pixel size 2.9, so lower the pixel scale to keep it drawn and test only the skew.
    expect(
      prepareShadow({ ...NEAR, dist: 300, pixelsPerUnit: 20_000 }, out)
    ).toBe(true);
    // dirMult 0.5: z = -0.258819 * 0.5 - 0.5, then normalised.
    const z = -0.258_819 * 0.5 - 0.5;
    const norm = Math.hypot(LIGHT[0], LIGHT[1], z);

    expect(out.light[2]).toBeCloseTo(z / norm, 5);
    expect(out.length).toBeCloseTo(17.320_508 * 0.75, 4);
  });

  test('a lower global detail skews the light and the length even at the camera', () => {
    const out = createPrepared();

    prepareShadow({ ...NEAR, detail: 0.5 }, out);
    // dirMult = 1 * (1 - 0.425).
    expect(out.light[2]).toBeLessThan(LIGHT[2]);
    expect(out.length).toBeCloseTo(17.320_508 * 0.75, 4);
  });
});

describe('shadow values (T-216)', () => {
  test('the vertex value is the capture`s 1.3 - y / length, clamped (call 17514759 colours at call 17514760 depths)', () => {
    const length = 17.320_508;

    // Light-space y of the captured vertices and the colour each got.
    for (const [depth, colour] of [
      [6.740_2, 0.910_9],
      [9.386_1, 0.758_1],
      [10.488_2, 0.694_5],
      [14.997_1, 0.434_2],
      [13.422_3, 0.525_1],
      [5.051_1, 1],
      [0, 1]
    ] as const) {
      expect(shadowDepthValue(depth, length)).toBeCloseTo(colour, 3);
    }

    expect(shadowDepthValue(length, length)).toBeCloseTo(0.3, 9);
    expect(shadowDepthValue(30, length)).toBe(0);
  });

  test('texture coordinates are 0.5 + 0.5 x / r of the captured light-space vertices (calls 17514760 and 17514758)', () => {
    // [x, y, z] of the vertex, then the (s, t) the original gave it.
    for (const [x, z, s, t] of [
      [-1.732, -1.138, 0, 0.171],
      [-1.732, -0.527, 0, 0.348],
      [1.732, -0.376, 1, 0.392],
      [-1.732, 0.346, 0, 0.6],
      [1.732, 0.061, 1, 0.518],
      [1.679, 1.732, 0.985, 1]
    ] as const) {
      const [u, v] = shadowTexCoord(x, z, 1.732_050_8);

      // The vertices are printed to three decimals, so the match is to two.
      expect(u).toBeCloseTo(s, 2);
      expect(v).toBeCloseTo(t, 2);
    }
  });

  test('the generic disk is 180 at its centre and 0 outside 0.99 of its radius', () => {
    expect(genericShadowTexel(16, 16)).toBe(180);
    expect(genericShadowTexel(0, 0)).toBe(0);
    expect(genericShadowTexel(16, 0)).toBe(0);
    expect(genericShadowTexel(17, 16)).toBe(179);
  });

  test('a set bit is worth 63 and the Windows kernel leaves the captured bitmap`s edge values', () => {
    expect(SHADOW_BIT_LEVEL).toBe(63);
    // Full coverage (4 corners, 4 sides, centre) is the peak 63 of the uploaded bitmap; nothing is covered at 0.
    expect(blurredTexel(4, 4, 1)).toBe(63);
    expect(blurredTexel(0, 0, 0)).toBe(0);
    // A straight vertical edge: the pixel just outside, on, and just inside it. The captured bitmap holds 16, 46 and 63.
    expect(blurredTexel(2, 1, 0)).toBe(16);
    expect(blurredTexel(2, 3, 1)).toBe(46);
    expect(blurredTexel(4, 4, 1)).toBe(63);
  });

  test('the bot`s box radius is half the bounds` diagonal', () => {
    expect(shadowRadiusOf(SHAPE_BOUNDS.bot01)).toBeCloseTo(1.732_050_8, 6);
    expect(shapeBoundsOf('/__dev/bot01.ktx2.glb')).toBe(SHAPE_BOUNDS.bot01);
    expect(shapeBoundsOf('/__dev/toString.ktx2.glb')).toBeUndefined();
  });
});

const SHAPES = join(
  import.meta.dir,
  '../../../../../..',
  'originals/game/base/data/shapes/player'
);

describe('shape bounds (T-216, T-486)', () => {
  test.skipIf(!existsSync(join(SHAPES, 'bot01/player.dts')))(
    'each player template uses the bounds of its original DTS',
    () => {
      for (const [name, expected] of Object.entries(SHAPE_BOUNDS)) {
        const bounds = readShapeBounds(
          new Uint8Array(readFileSync(join(SHAPES, name, 'player.dts')))
        );
        expect(bounds).toEqual(expected);
        expect(shapeBoundsOf(`/__dev/player/${name}/player.ktx2.glb`)).toBe(
          expected
        );
      }
    }
  );
});

/**
 * `Math.hypot` as V8 returns it (node 24; `work/t-330/hypot-v8.mjs` compared 3 million random inputs of each form: 0 differences).
 * Bun's `Math.hypot` differs in the last bit, so the test holds V8's values.
 */
const hypot2Of = (x: number, y: number) => {
  HYPOT_CELLS[0] = x;
  HYPOT_CELLS[1] = y;
  hypot2Cells();

  return HYPOT_CELLS[0];
};
/** {@link hypot3Cells} through its cells. */
const hypot3Of = (x: number, y: number, z: number) => {
  HYPOT_CELLS[0] = x;
  HYPOT_CELLS[1] = y;
  HYPOT_CELLS[2] = z;
  hypot3Cells();

  return HYPOT_CELLS[0];
};

test('hypot2Cells and hypot3Cells return the values V8 gives Math.hypot (T-330)', () => {
  expect(hypot2Of(3, 4)).toBe(5);
  expect(hypot2Of(0.1, 0.2)).toBe(0.223_606_797_749_979);
  expect(hypot2Of(0.3, 0.7)).toBe(0.761_577_310_586_390_8);
  expect(hypot2Of(0, 0)).toBe(0);
  expect(hypot2Of(Infinity, Number.NaN)).toBe(Infinity);
  expect(hypot2Of(Number.NaN, 1)).toBeNaN();
  expect(hypot3Of(1, 2, 3)).toBe(3.741_657_386_773_941);
  expect(hypot3Of(0.3, 0.7, 0.11)).toBe(0.769_480_344_128_425_4);
  expect(hypot3Of(123.456, -78.9, 0.001)).toBe(146.514_824_973_447_67);
  expect(hypot3Of(0, 0, 0)).toBe(0);
});
