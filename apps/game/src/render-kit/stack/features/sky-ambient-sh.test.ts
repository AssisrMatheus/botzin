// The sky ambient's spherical harmonics: a uniform sky gives pi x radiance at every normal, the anchor puts the up
// irradiance at pi x the mission ambient, the hemisphere colours read the same coefficients, and the Classic source
// lights a ledge's underside less than its top.
// spec: docs/modern-rendering/global-illumination.md#1-sky-ambient
import { describe, expect, test } from 'bun:test';

import {
  anchorScaleInto,
  classicSkySource,
  hemisphereInto,
  projectSkyInto,
  scaleSh,
  shIrradianceInto,
  type SkyRadianceSource
} from './sky-ambient-sh.ts';

const sh = new Float64Array(27);
const out = new Float64Array(3);

describe('sky ambient spherical harmonics', () => {
  test('a uniform sky of radiance L gives irradiance pi L at every normal', () => {
    const uniform: SkyRadianceSource = {
      id: 'uniform',
      /** A uniform sky. */
      radianceInto: (target) => {
        target[0] = 0.2;
        target[1] = 0.4;
        target[2] = 0.6;
      }
    };

    projectSkyInto(sh, uniform);
    for (const [x, y, z] of [
      [0, 1, 0],
      [0, -1, 0],
      [1, 0, 0],
      [0, 0.6, 0.8]
    ] as const) {
      shIrradianceInto(out, sh, x, y, z);
      expect(out[0] ?? 0).toBeCloseTo(0.2 * Math.PI, 2);
      expect(out[2] ?? 0).toBeCloseTo(0.6 * Math.PI, 2);
    }
  });

  test('the anchor puts the up irradiance at pi x the mission ambient; the ground side is darker', () => {
    const inputs = {
      ambient: [0.35, 0.4, 0.45] as const,
      groundAlbedo: 0.3,
      horizon: [0.7, 0.75, 0.8] as const,
      sunColor: [0.9, 0.85, 0.7] as const,
      toSun: [0, 0.5, 0.866] as const
    };
    const scale = new Float64Array(3);
    const hemisphere = new Float64Array(6);

    projectSkyInto(sh, classicSkySource(inputs));
    anchorScaleInto(scale, sh, inputs.ambient);
    scaleSh(sh, scale);
    shIrradianceInto(out, sh, 0, 1, 0);
    expect(out[0] ?? 0).toBeCloseTo(Math.PI * 0.35, 6);
    expect(out[2] ?? 0).toBeCloseTo(Math.PI * 0.45, 6);

    const top = out[1] ?? 0;

    shIrradianceInto(out, sh, 0, -1, 0);
    expect(out[1] ?? 0).toBeLessThan(top * 0.6);

    hemisphereInto(hemisphere, sh);
    expect(hemisphere[1]).toBeCloseTo(top, 6);
    expect(hemisphere[4]).toBeCloseTo(out[1] ?? 0, 6);
  });
});
