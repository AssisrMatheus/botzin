/** What the Classic source reads: the mission's colours, the sun, and the ground's look values. */
export type ClassicSkyInputs = {
  /** The mission `Sun.ambient`: the zenith's colour. */
  ambient: Rgb;
  /** Mean albedo of the ground (a look value until the terrain's mean albedo is measured). */
  groundAlbedo: number;
  /** The mission's fog colour: the horizon's colour (`Sky.fogColor`). */
  horizon: Rgb;
  /** The sun's colour (`Sun.color`). */
  sunColor: Rgb;
  /** Unit scene direction toward the sun. */
  toSun: Rgb;
};

// The sky ambient as data (T-458; global-illumination.md "1. Sky ambient"): a sky radiance source, its second-order
// spherical harmonics of irradiance (nine RGB coefficients, folded with the cosine lobe's convolution constants so a
// shader evaluates a polynomial in the normal), and the two colours of the hemisphere model read from the same
// coefficients. The level is the mission's: the coefficients are scaled per channel so that the irradiance of an
// upward-facing surface is the mission's `Sun.ambient` (times pi, the real-time lights' intensity, `realtime-lambert.ts`)
// at the mission's sun, and that scale is kept when the sun moves. The shape is the source's. Until the Modern sky phase
// publishes its cube, the source is the Classic sky's colours (`classicSkySource`); that phase replaces it through
// `SkyRadianceSource`. Pure: no three.js; nothing allocated per call.
// spec: docs/modern-rendering/global-illumination.md#1-sky-ambient
/** Linear RGB. */
export type Rgb = readonly [number, number, number];

/** Where the ambient's directional shape comes from: the radiance arriving from a scene direction (y up). */
export type SkyRadianceSource = {
  /** Which source it is, for `describe()`. */
  readonly id: string;
  /** Writes the linear radiance from unit scene direction (x, y, z) into `out[0..2]`. */
  readonly radianceInto: (
    out: Float64Array,
    x: number,
    y: number,
    z: number
  ) => void;
};

/**
 * The Classic sky as a radiance source: the upper hemisphere from the horizon colour to the mission ambient at the
 * zenith (square-root falloff), the lower one a ground of `groundAlbedo x sun colour x sun elevation sine`
 * (global-illumination.md, "1. Sky ambient", the ground colour). The inputs object is read on every call, so the owner
 * writes it in place on a change.
 */
// spec: docs/modern-rendering/global-illumination.md#1-sky-ambient
export const classicSkySource = (
  inputs: ClassicSkyInputs
): SkyRadianceSource => ({
  id: 'classic-mission-colours',
  /** The radiance from a direction. */
  radianceInto: (out, _x, y) => {
    if (y >= 0) {
      const w = Math.sqrt(y);

      for (let channel = 0; channel < 3; channel += 1) {
        const horizon = inputs.horizon[channel] ?? 0;

        out[channel] = horizon + ((inputs.ambient[channel] ?? 0) - horizon) * w;
      }

      return;
    }

    const elevation = Math.max(0, inputs.toSun[1]);

    for (let channel = 0; channel < 3; channel += 1) {
      out[channel] =
        inputs.groundAlbedo * (inputs.sunColor[channel] ?? 0) * elevation;
    }
  }
});

/** The folded coefficients: 9 x RGB, the convolution constants and the basis constants already multiplied in. */
export type ShCoefficients = Float64Array;

/** Directions of the projection grid: `THETA` bands of `PHI` steps, equal-area in `cos(theta)`. */
const THETA = 32;
const PHI = 64;
const SOLID_ANGLE = (4 * Math.PI) / (THETA * PHI);

/** Real SH basis constants, bands 0 to 2. */
const Y0 = 0.282_095;
const Y1 = 0.488_603;
const Y2 = 1.092_548;
const Y20 = 0.315_392;
const Y22 = 0.546_274;
/** The clamped cosine's convolution per band (Ramamoorthi and Hanrahan 2001): pi, 2 pi / 3, pi / 4. */
const A0 = Math.PI;
const A1 = (2 * Math.PI) / 3;
const A2 = Math.PI / 4;

const radiance = new Float64Array(3);
/** The nine basis values of one direction (reused). */
const basis = new Float64Array(9);
/** The nine polynomial terms of one normal (reused). */
const terms = new Float64Array(9);
/** Convolution constant times basis constant per coefficient (shared with the shader's `skySH` path). */
export const FOLD = [
  A0 * Y0,
  A1 * Y1,
  A1 * Y1,
  A1 * Y1,
  A2 * Y2,
  A2 * Y2,
  A2 * Y20,
  A2 * Y2,
  A2 * Y22
] as const;

/**
 * Projects `source` onto 9 SH coefficients of irradiance into `out` (length 27), folded so that irradiance at a unit
 * normal (x, y, z) is `c0 + c1 y + c2 z + c3 x + c4 xy + c5 yz + c6 (3z^2 - 1) + c7 xz + c8 (x^2 - y^2)` per channel
 * ({@link shIrradianceInto}, and the shader's twin in `sky-ambient.ts`).
 */
// spec: docs/modern-rendering/global-illumination.md#1-sky-ambient
export const projectSkyInto = (
  out: ShCoefficients,
  source: SkyRadianceSource
) => {
  out.fill(0);

  for (let band = 0; band < THETA; band += 1) {
    const cosTheta = 1 - (2 * (band + 0.5)) / THETA;
    const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));

    for (let step = 0; step < PHI; step += 1) {
      const phi = (2 * Math.PI * (step + 0.5)) / PHI;
      // Scene direction: y up.
      const x = sinTheta * Math.cos(phi);
      const z = sinTheta * Math.sin(phi);
      const y = cosTheta;

      source.radianceInto(radiance, x, y, z);
      basis[0] = Y0;
      basis[1] = Y1 * y;
      basis[2] = Y1 * z;
      basis[3] = Y1 * x;
      basis[4] = Y2 * x * y;
      basis[5] = Y2 * y * z;
      basis[6] = Y20 * (3 * z * z - 1);
      basis[7] = Y2 * x * z;
      basis[8] = Y22 * (x * x - y * y);

      for (let channel = 0; channel < 3; channel += 1) {
        const l = (radiance[channel] ?? 0) * SOLID_ANGLE;

        for (let index = 0; index < 9; index += 1) {
          out[index * 3 + channel] =
            (out[index * 3 + channel] ?? 0) + l * (basis[index] ?? 0);
        }
      }
    }
  }

  // Fold: convolution constant times the basis constant of the evaluation.
  for (let index = 0; index < 9; index += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      out[index * 3 + channel] =
        (out[index * 3 + channel] ?? 0) * (FOLD[index] ?? 0);
    }
  }
};

/** Irradiance of the folded coefficients at unit normal (x, y, z), into `out[0..2]`. */
export const shIrradianceInto = (
  out: Float64Array,
  sh: ShCoefficients,
  x: number,
  y: number,
  z: number
) => {
  terms[0] = 1;
  terms[1] = y;
  terms[2] = z;
  terms[3] = x;
  terms[4] = x * y;
  terms[5] = y * z;
  terms[6] = 3 * z * z - 1;
  terms[7] = x * z;
  terms[8] = x * x - y * y;

  for (let channel = 0; channel < 3; channel += 1) {
    let sum = 0;

    for (let index = 0; index < 9; index += 1) {
      sum += (sh[index * 3 + channel] ?? 0) * (terms[index] ?? 0);
    }

    out[channel] = Math.max(0, sum);
  }
};

const irradiance = new Float64Array(3);

/**
 * The per-channel scale that anchors the coefficients to the mission: irradiance at the up normal becomes
 * `pi x ambient` (the real-time lights' pi, `REALTIME_LIGHT_INTENSITY`). Written into `out` (length 3).
 */
// spec: docs/modern-rendering/global-illumination.md#1-sky-ambient
export const anchorScaleInto = (
  out: Float64Array,
  sh: ShCoefficients,
  ambient: Rgb
) => {
  shIrradianceInto(irradiance, sh, 0, 1, 0);
  for (let channel = 0; channel < 3; channel += 1) {
    const at = irradiance[channel] ?? 0;

    out[channel] = at > 1e-9 ? (Math.PI * (ambient[channel] ?? 0)) / at : 0;
  }
};

/** Multiplies each channel of the coefficients by `scale[channel]`. */
export const scaleSh = (sh: ShCoefficients, scale: Float64Array) => {
  for (let index = 0; index < 9; index += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      sh[index * 3 + channel] =
        (sh[index * 3 + channel] ?? 0) * (scale[channel] ?? 0);
    }
  }
};

/**
 * The hemisphere model's two colours from the coefficients (the `hemisphere` level): the irradiance of an up- and a
 * down-facing surface. Writes sky then ground into `out` (length 6), as irradiance (pi already in).
 */
// spec: docs/modern-rendering/global-illumination.md#1-sky-ambient
export const hemisphereInto = (out: Float64Array, sh: ShCoefficients) => {
  shIrradianceInto(irradiance, sh, 0, 1, 0);
  out[0] = irradiance[0] ?? 0;
  out[1] = irradiance[1] ?? 0;
  out[2] = irradiance[2] ?? 0;
  shIrradianceInto(irradiance, sh, 0, -1, 0);
  out[3] = irradiance[0] ?? 0;
  out[4] = irradiance[1] ?? 0;
  out[5] = irradiance[2] ?? 0;
};
