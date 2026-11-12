// T-263: world_4's sky is not darker than the original's; the original adds a smoke layer over it. Named inputs, each
// measured by `work/t-263/texel.py` (7x7 pixel means; the texel is the bilinear sample of `redsky_0N.png` at the box face
// the camera ray leaves through, `Sky::renderSkyBox` `sky.cc:861-1203`, clamp border `0.5 / 256`), on the `bridges-lava`
// and `crater-rim` camera records of `work/t-229/world_4/frames/cameras.md` (1024x768, 90 degrees horizontal). `port` is
// `work/t-234/frames/*.png` (the port before and after T-263: no render change), `original` the captured pixel.
//
// Smoke: `VolcanoSmoke` and `MagmaSmoke` (`script:base/server/chimneyfire.cs:3-60`) are additive (`useInvAlpha 0`, so
// `ParticleEmitter::renderObject` `bin:0x509a40` keeps `glBlendFunc(GL_SRC_ALPHA, GL_ONE)` `0x509bad`, depth write off,
// no fog call), colour `(1, 0.2, 0.2)` at alpha 0.26, so each additive step is red : green : blue = 5 : 1 : 1.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The additive smoke's colour step, from the particle datablocks the original loads (`script:base/server/chimneyfire.cs`,
 * `VolcanoSmoke` and `MagmaSmoke`: `colors[0..1] = "1 0.2 0.2 a"`, `useInvAlpha 0`). A draw of `GL_SRC_ALPHA, GL_ONE`
 * (`ParticleEmitter::renderObject` `bin:0x509a40`, call `0x509bad`) adds `255 * alpha * colour * texel`, so red : green is
 * `1 / 0.2`. Measurement constants for this test only (T-263); the smoke itself is the particle layer's (T-261).
 */
const SMOKE_COLOUR = [1, 0.2, 0.2] as const;
const ADDITIVE_SMOKE = {
  redOverGreen: SMOKE_COLOUR[0] / SMOKE_COLOUR[1]
} as const;

/** The original's particle datablocks; the test that reads them skips where `work/` has no copy (T-265). */
const CHIMNEYFIRE = join(
  import.meta.dir,
  '../../../../work/scripts/embedded/base/server/chimneyfire.cs'
);

type Rgb = readonly [number, number, number];
type Row = {
  readonly camera: 'bridges-lava' | 'crater-rim';
  readonly original: Rgb;
  readonly pixel: string;
  readonly port: Rgb;
  readonly texel: Rgb;
};

/** Sky pixels the original shows as the plain box texel (no smoke in front). */
const clean: readonly Row[] = [
  {
    camera: 'bridges-lava',
    original: [254, 131, 11],
    pixel: '400,100',
    port: [255, 130, 10],
    texel: [255, 130, 10]
  },
  {
    camera: 'bridges-lava',
    original: [180.9, 96.1, 33],
    pixel: '300,200',
    port: [180.2, 94.6, 32],
    texel: [181, 95.2, 32]
  },
  {
    camera: 'bridges-lava',
    original: [222.7, 115.1, 33.6],
    pixel: '330,250',
    port: [219.4, 113.5, 31.4],
    texel: [220.9, 113.5, 32.9]
  },
  {
    camera: 'crater-rim',
    original: [184.4, 98.7, 44.8],
    pixel: '650,120',
    port: [183.1, 96.9, 43.1],
    texel: [183.7, 96.9, 42.9]
  }
];

/** Sky pixels under the smoke layer: the original is the texel plus a red-heavy add; the port has the texel only. */
const smoke: readonly Row[] = [
  {
    camera: 'bridges-lava',
    original: [224.1, 90.7, 28.5],
    pixel: '780,70',
    port: [184.8, 82.3, 19.7],
    texel: [185.1, 82.5, 20.6]
  },
  {
    camera: 'bridges-lava',
    original: [176.6, 84.7, 34],
    pixel: '840,100',
    port: [136.1, 75.7, 25],
    texel: [136.5, 75.8, 25]
  },
  {
    camera: 'bridges-lava',
    original: [209.7, 98.4, 37.4],
    pixel: '700,200',
    port: [169, 89.1, 28],
    texel: [168.2, 89.5, 28.6]
  }
];

describe('the port draws world_4 sky box texels exactly', () => {
  test.each([...clean, ...smoke])(
    'port equals the texel at $camera $pixel',
    (row) => {
      row.port.forEach((value, channel) => {
        expect(Math.abs(value - (row.texel[channel] ?? 0))).toBeLessThan(1.6);
      });
    }
  );

  test.each(clean)(
    'the original shows the same texel where no smoke covers it ($camera $pixel)',
    (row) => {
      row.original.forEach((value, channel) => {
        expect(Math.abs(value - (row.texel[channel] ?? 0))).toBeLessThan(2);
      });
    }
  );
});

describe('what the original adds over the sky is the smoke layer', () => {
  test.each(smoke)(
    'the excess at $camera $pixel is red : green : blue = 5 : 1 : 1',
    (row) => {
      const [r, g, b] = row.original.map(
        (value, channel) => value - (row.texel[channel] ?? 0)
      );

      expect(g).toBeGreaterThan(7);
      expect(Math.abs((g ?? 0) - (b ?? 0))).toBeLessThan(1.5);
      expect(
        Math.abs((r ?? 0) / (g ?? 1) - ADDITIVE_SMOKE.redOverGreen)
      ).toBeLessThan(0.7);
    }
  );

  test('the port is darker than the original by the add, not by the sky: port - original = -(excess)', () => {
    for (const row of smoke) {
      expect(row.port[0]).toBeLessThan(row.original[0] - 30);
    }
  });

  test.skipIf(!existsSync(CHIMNEYFIRE))(
    'the smoke datablocks read from the original scripts carry (1, 0.2, 0.2) and additive blending',
    () => {
      const text = readFileSync(CHIMNEYFIRE, 'utf8');

      for (const name of ['VolcanoSmoke', 'MagmaSmoke']) {
        const block =
          text
            .slice(text.indexOf(`datablock ParticleData(${name})`))
            .split('};')[0] ?? '';

        expect(block).toContain('useInvAlpha = "0"');
        expect(block).toContain('colors["0"] = "1 0.2 0.2 0.26"');
      }
    }
  );
});
