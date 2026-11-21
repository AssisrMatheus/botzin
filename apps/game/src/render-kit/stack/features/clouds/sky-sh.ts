// The sky's nine spherical-harmonic coefficients (T-460; time-of-day-weather.md 1.4, clouds.md section 9): one compute
// invocation reads the sky cube (sky and clouds) at 256 Fibonacci directions on a coarse mip and projects them on the
// real SH basis up to band 2, into a storage buffer of nine `vec4` (RGB, A unused) the ambient phase reads as the
// `skySH` frame input. It runs once after the cube is whole following a bake (a sun, sky or shape change), never per
// frame and with no readback. Pure CPU twin in `shBasis` for the test.
// spec: docs/modern-rendering/time-of-day-weather.md#14-the-sky-adr-0025-with-its-reviews-conditions
import type { CubeTexture, Node, WebGPURenderer } from 'three/webgpu';

import {
  cubeTexture,
  float,
  Fn,
  instancedArray,
  Loop,
  vec3,
  vec4
} from 'three/tsl';

/** The directions the projection samples. */
export const SH_SAMPLES = 256;

/** The real SH basis up to band 2 at a unit direction (the standard constants, as three's `SphericalHarmonics3`). */
export const shBasis = (x: number, y: number, z: number) => [
  0.282_095,
  0.488_603 * y,
  0.488_603 * z,
  0.488_603 * x,
  1.092_548 * x * y,
  1.092_548 * y * z,
  0.315_392 * (3 * z * z - 1),
  1.092_548 * x * z,
  0.546_274 * (x * x - y * y)
];

/** The `index`-th of `count` Fibonacci directions on the sphere. */
export const fibonacciDirection = (index: number, count: number) => {
  const y = 1 - (2 * (index + 0.5)) / count;
  const radius = Math.sqrt(Math.max(0, 1 - y * y));
  const phi = index * Math.PI * (3 - Math.sqrt(5));

  return [Math.cos(phi) * radius, y, Math.sin(phi) * radius] as const;
};

/** Projects a radiance function over the sphere on the SH basis (the CPU twin of the compute). */
export const projectSh = (
  radiance: (x: number, y: number, z: number) => number,
  count = SH_SAMPLES
) => {
  const out = Array.from({ length: 9 }, () => 0);

  for (let index = 0; index < count; index += 1) {
    const [x, y, z] = fibonacciDirection(index, count);
    const value = radiance(x, y, z);
    const basis = shBasis(x, y, z);

    for (let k = 0; k < 9; k += 1)
      out[k] = (out[k] ?? 0) + (value * (basis[k] ?? 0) * 4 * Math.PI) / count;
  }

  return out;
};

/** T-467 look value: the sky SH's ground (below the horizon) as a share of the horizon's radiance. */
// spec: docs/modern-rendering/time-of-day-weather.md#14-the-sky-adr-0025-with-its-reviews-conditions
export const SKY_GROUND_SHARE = 0.25;

/** Creates the coefficient buffer and the projection over a cube texture. */
// spec: docs/modern-rendering/time-of-day-weather.md#14-the-sky-adr-0025-with-its-reviews-conditions
export const createSkySh = (cube: CubeTexture) => {
  const coefficients = instancedArray(9, 'vec4');
  const weight = (4 * Math.PI) / SH_SAMPLES;
  const golden = Math.PI * (3 - Math.sqrt(5));
  const project = Fn(() => {
    const sums = Array.from({ length: 9 }, () => vec3(0).toVar());

    Loop(SH_SAMPLES, ({ i }) => {
      const k = float(i);
      const y = float(1).sub(k.add(0.5).mul(2 / SH_SAMPLES));
      const radius = float(1).sub(y.mul(y)).max(0).sqrt();
      const phi = k.mul(golden);
      const x = phi.cos().mul(radius);
      const z = phi.sin().mul(radius);
      // A coarse mip: the SH keeps only the low frequencies anyway.
      // T-467 (the shadows agent's finding): the cube's lower half is the atmosphere's bright ground haze, and through
      // the SH it lit down-facing and side surfaces like a second sky, washing out the sun's shadows. Below the horizon
      // the projection takes a ground instead: the horizon's radiance at that bearing times `SKY_GROUND_SHARE` (the
      // reference's shaded ground is a quarter to two fifths of its lit ground). The traced bounce is the probes' (GI),
      // not this. The cube draws no sun disc (`secondMesh`), so the SH carries no second sun.
      const sky = cubeTexture(cube, vec3(x, y, z)).level(float(3)).rgb;
      const ground = cubeTexture(cube, vec3(x, float(0.05), z))
        .level(float(3))
        .rgb.mul(SKY_GROUND_SHARE);
      const colour = y.lessThan(0).select(ground, sky).mul(weight);
      const basis: Node<'float'>[] = [
        float(0.282_095),
        y.mul(0.488_603),
        z.mul(0.488_603),
        x.mul(0.488_603),
        x.mul(y).mul(1.092_548),
        y.mul(z).mul(1.092_548),
        z.mul(z).mul(3).sub(1).mul(0.315_392),
        x.mul(z).mul(1.092_548),
        x.mul(x).sub(y.mul(y)).mul(0.546_274)
      ];

      for (let index = 0; index < 9; index += 1)
        sums[index]?.addAssign(colour.mul(basis[index] ?? 0));
    });

    for (let index = 0; index < 9; index += 1)
      coefficients.element(index).assign(vec4(sums[index] ?? vec3(0), 1));
  })()
    .compute(1)
    .setName('sky: sh');

  return {
    /** The nine coefficients as a storage buffer node (`skySH`). */
    coefficients,
    /** Frees the compute and the coefficient buffer. */
    dispose: () => {
      project.dispose();
      // r187 frees a storage buffer only on its attribute's own `dispose`: one buffer per Clouds rebuild stayed (T-466).
      coefficients.value.dispose();
    },
    /** Projects the cube now. */
    run: (renderer: WebGPURenderer) => {
      void renderer.compute(project);
    }
  };
};
