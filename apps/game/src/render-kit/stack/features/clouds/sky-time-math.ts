// The sun's colour per altitude, anchored to the mission (T-460; time-of-day-weather.md 1.3, 2.1, 2.3). The atmosphere's
// transmittance toward the sun is the port's own copy of `@pmndrs/sky` 0.6.0 `transmittanceToSun` (MIT; ADR 0025 R1:
// the library does not export it; `core/sunTransmittance.ts:32-83` at `v0.6.0`, 40 steps, offset 0.3), over the
// library's Earth medium (`EARTH`, `core/atmosphere.ts` at `v0.6.0`). The atmosphere supplies ratios only; the mission's
// `Sun.color` and `Sun.ambient` supply the colours, so at the mission's own sun the clouds take exactly the mission's
// light. Pure: no three.js, run under Bun.
// spec: docs/modern-rendering/time-of-day-weather.md#13-sun-colour-per-altitude-anchored-to-the-missions-sun

/** The library's Earth medium (km and 1/km), the values `transmittanceToSun` reads. */
// spec: docs/modern-rendering/time-of-day-weather.md#13-sun-colour-per-altitude-anchored-to-the-missions-sun
export const EARTH_ATMOSPHERE = {
  absorption: [0.00065, 0.001881, 0.000085],
  absorptionLayerWidth: 25,
  bottomRadius: 6360,
  mieDensityExpScale: -1 / 1.2,
  mieExtinction: [0.00444, 0.00444, 0.00444],
  rayleigh: [0.005802, 0.013558, 0.0331],
  rayleighDensityExpScale: -1 / 8,
  topRadius: 6460
} as const;

/** The library's sample count and segment offset (`SAMPLE_COUNT`, `SEGMENT_T`). */
const SAMPLE_COUNT = 40;
const SEGMENT_T = 0.3;

/** cos of the zenith angle of the geometric horizon seen from radius `r` (0 on the ground, negative above). */
const horizonCosZenith = (r: number, bottom: number) => {
  const k = bottom / Math.max(r, bottom);

  return -Math.sqrt(Math.max(0, 1 - k * k));
};

/** Ozone's tent density (Bruneton): rises to 25 km, then falls. */
const ozoneDensity = (heightKm: number) =>
  Math.min(
    1,
    Math.max(
      0,
      heightKm < EARTH_ATMOSPHERE.absorptionLayerWidth
        ? heightKm / 15 - 2 / 3
        : 8 / 3 - heightKm / 15
    )
  );

/** RGB transmittance from altitude `altitudeKm` toward a sun at `sunSine` (sin of its elevation); 0 behind the planet. */
// spec: docs/modern-rendering/time-of-day-weather.md#13-sun-colour-per-altitude-anchored-to-the-missions-sun
export const transmittanceToSun = (
  altitudeKm: number,
  sunSine: number,
  out: [number, number, number] = [0, 0, 0]
) => {
  const bottom = EARTH_ATMOSPHERE.bottomRadius;
  const top = EARTH_ATMOSPHERE.topRadius;
  const r = Math.min(Math.max(bottom + altitudeKm, bottom), top);
  const mu = Math.min(Math.max(sunSine, -1), 1);

  if (mu < horizonCosZenith(r, bottom)) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;

    return out;
  }

  const tMax = Math.max(
    0,
    -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + top * top))
  );
  const sinZ = Math.sqrt(Math.max(0, 1 - mu * mu));
  const {
    absorption: ozo,
    mieExtinction: mie,
    rayleigh: ray
  } = EARTH_ATMOSPHERE;
  let odR = 0;
  let odG = 0;
  let odB = 0;
  let previous = 0;

  for (let s = 0; s < SAMPLE_COUNT; s += 1) {
    const t = (tMax * (s + SEGMENT_T)) / SAMPLE_COUNT;
    const dt = t - previous;

    previous = t;
    const height = Math.hypot(t * sinZ, r + t * mu) - bottom;
    const dm = Math.exp(EARTH_ATMOSPHERE.mieDensityExpScale * height);
    const dr = Math.exp(EARTH_ATMOSPHERE.rayleighDensityExpScale * height);
    const dz = ozoneDensity(height);

    odR += (mie[0] * dm + ray[0] * dr + ozo[0] * dz) * dt;
    odG += (mie[1] * dm + ray[1] * dr + ozo[1] * dz) * dt;
    odB += (mie[2] * dm + ray[2] * dr + ozo[2] * dz) * dt;
  }

  out[0] = Math.exp(-odR);
  out[1] = Math.exp(-odG);
  out[2] = Math.exp(-odB);

  return out;
};

/** An RGB triple. */
export type Rgb = readonly [number, number, number];

/**
 * The anchored sun colour at `altitudeKm` for a sun at `sunSine`: `missionColour x T( h, mu ) / T( 0, mu0 )`, with
 * `mu0` the mission's sun (time-of-day-weather.md 1.3). Equals the mission's colour on the ground at the mission's sun.
 */
// spec: docs/modern-rendering/time-of-day-weather.md#13-sun-colour-per-altitude-anchored-to-the-missions-sun
export const anchoredSunColour = (
  missionColour: Rgb,
  missionSunSine: number,
  altitudeKm: number,
  sunSine: number
): Rgb => {
  const anchor = transmittanceToSun(0, missionSunSine);
  const here = transmittanceToSun(altitudeKm, sunSine);

  return [
    (missionColour[0] * here[0]) / Math.max(anchor[0], 1e-6),
    (missionColour[1] * here[1]) / Math.max(anchor[1], 1e-6),
    (missionColour[2] * here[2]) / Math.max(anchor[2], 1e-6)
  ];
};

/** Rec. 709 luminance. */
export const luminance = (rgb: Rgb) =>
  0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

/**
 * The sky light's relative level for a sun at `sunSine`: the ground sun's luminance through the atmosphere times its
 * height, plus a twilight floor. A stand-in for the sky SH's irradiance ratio of time-of-day-weather.md 2.3 until the
 * ambient phase reads the published sky SH (`HYPOTHESIS` look value).
 */
const skyLevel = (sunSine: number) =>
  luminance(transmittanceToSun(0, sunSine)) * Math.max(sunSine, 0) + 0.02;

/** The blue-above, warm-below split of the cloud's ambient before scaling (look values, `HYPOTHESIS`). */
const AMBIENT_SPLIT = {
  down: [1.05, 0.95, 0.8],
  side: [1, 1, 1],
  up: [0.85, 0.98, 1.25]
} as const;

/**
 * The cloud's ambient by direction (time-of-day-weather.md 2.3): `up`, `side`, `down`, scaled per channel so their mean
 * is the mission's `Sun.ambient` at the mission's sun, and following the sky's level when the sun moves.
 */
// spec: docs/modern-rendering/time-of-day-weather.md#23-ambient-by-height-in-the-cloud
export const anchoredAmbient = (
  missionAmbient: Rgb,
  missionSunSine: number,
  sunSine: number
) => {
  const ratio = skyLevel(sunSine) / skyLevel(missionSunSine);
  /** One direction's colour. */
  const of = (split: Rgb): Rgb => {
    /** The mean of the three directions' split, one channel. */
    const mean = (channel: 0 | 1 | 2) =>
      (AMBIENT_SPLIT.up[channel] +
        AMBIENT_SPLIT.side[channel] +
        AMBIENT_SPLIT.down[channel]) /
      3;

    return [
      ((missionAmbient[0] * split[0]) / mean(0)) * ratio,
      ((missionAmbient[1] * split[1]) / mean(1)) * ratio,
      ((missionAmbient[2] * split[2]) / mean(2)) * ratio
    ];
  };

  return {
    down: of(AMBIENT_SPLIT.down),
    side: of(AMBIENT_SPLIT.side),
    up: of(AMBIENT_SPLIT.up)
  };
};

/** The fraction of the sun's disc above the horizon (the library's `sunDiscVisibleFraction`): 1 above, 0 set. */
export const sunDiscVisible = (
  elevationRadians: number,
  angularRadius = 0.00465
) => {
  const x = Math.min(Math.max(elevationRadians / angularRadius, -1), 1);

  return (Math.acos(-x) + x * Math.sqrt(1 - x * x)) / Math.PI;
};

/**
 * The library sun's raw angles for a toward-sun unit vector in scene axes (y up): `setSunDirection( { raw: true } )`
 * feeds `setFromSphericalCoords( 1, 90 - elevation, azimuth )`, so x = sin(az) cos(el), z = cos(az) cos(el).
 */
// spec: docs/modern-rendering/time-of-day-weather.md#14-the-sky-adr-0025-with-its-reviews-conditions
export const librarySunAngles = (toSun: readonly [number, number, number]) => {
  const length = Math.hypot(toSun[0], toSun[1], toSun[2]) || 1;
  const y = toSun[1] / length;

  return {
    azimuth: (Math.atan2(toSun[0], toSun[2]) * 180) / Math.PI,
    elevation: (Math.asin(Math.min(1, Math.max(-1, y))) * 180) / Math.PI
  };
};

/**
 * The sky-to-fog tint (T-460): the horizon now over the horizon at the mission's sun, per channel, clamped to [0, 4].
 * The fog's base colour times it follows the sky at a lever-moved sun; at the mission's sun it is exactly 1.
 */
// spec: docs/modern-rendering/time-of-day-weather.md#15-fog-follows-the-sky-anchored-to-the-mission
export const horizonTint = (
  now: readonly [number, number, number],
  mission: readonly [number, number, number]
): [number, number, number] => [
  Math.min(4, Math.max(0, now[0] / Math.max(mission[0], 1e-6))),
  Math.min(4, Math.max(0, now[1] / Math.max(mission[1], 1e-6))),
  Math.min(4, Math.max(0, now[2] / Math.max(mission[2], 1e-6)))
];

/**
 * Whether two unit toward-sun vectors are the same sun (T-460 fix): every component within 1e-6. The scene's sun is
 * normalised again each frame, so it can differ from the mission's by an ulp; the sky-to-fog tint at the mission's sun
 * must be exactly 1, never a readback.
 */
// spec: docs/modern-rendering/time-of-day-weather.md#15-fog-follows-the-sky-anchored-to-the-mission
export const sameDirection = (
  a: readonly [number, number, number],
  b: readonly [number, number, number]
) =>
  Math.abs(a[0] - b[0]) <= 1e-6 &&
  Math.abs(a[1] - b[1]) <= 1e-6 &&
  Math.abs(a[2] - b[2]) <= 1e-6;

/**
 * The hue of the sky-to-fog tint (T-460 fix): the tint over its own luminance, so a cloud ambient times it takes the
 * horizon's colour shift and keeps its level (`anchoredAmbient` sets the level). Exactly 1 at the mission's sun.
 * time-of-day-weather.md 2.3: `side` is the horizon's colour and `down` its bounce, so at a low sun the bases warm
 * with the horizon while `up` keeps the zenith's blue.
 */
// spec: docs/modern-rendering/time-of-day-weather.md#23-ambient-by-height-in-the-cloud
export const tintHue = (
  tint: Rgb,
  out: [number, number, number] = [1, 1, 1]
): [number, number, number] => {
  const level = luminance(tint);

  if (level <= 1e-6) {
    out[0] = 1;
    out[1] = 1;
    out[2] = 1;

    return out;
  }

  out[0] = tint[0] / level;
  out[1] = tint[1] / level;
  out[2] = tint[2] / level;

  return out;
};
