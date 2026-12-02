// Deterministic Space World (`world_2`) sky constants and pure geometry/scattering helpers: fixed celestial body
// directions, angular sizes, ring geometry, and Maxime Heckel's physical Rayleigh/Mie/Ozone atmosphere parameters
// from “On Rendering the Sky, Sunsets, and Planets”. Pure TypeScript with no three.js
// imports so Bun unit tests verify layout, occlusion, limb scattering, and determinism without a GPU.
// spec: docs/modern-rendering/clouds.md#space-world-sky

import type { CloudKind } from './clouds-params.ts';

/** Visual fidelity tier for the Space World sky, derived directly from the Clouds quality ladder. */
export type SpaceSkyQuality = Readonly<{
  /** Primary raymarch steps through Earth's concentric atmospheric shell. */
  atmosphereSteps: number;
  /** Whether Earth's tropospheric clouds cast a subtle offset shadow onto the surface beneath. */
  cloudShadow: boolean;
  /** Whether Saturn's rings include high-frequency fine ringlets and cast a shadow onto the globe. */
  fineRingsAndGlobeShadow: boolean;
  /** Whether Moon renders detailed procedural craters and micro-slope terminator relief. */
  moonCraters: boolean;
  /** Whether Earth's dark continents render faint golden night-side city lights. */
  nightCityLights: boolean;
  /** Number of 3D fBm noise octaves for Earth continents/clouds and lunar maria (2 to 4). */
  noiseOctaves: 2 | 3 | 4;
  /** Whether Earth's oceans render sunlit specular highlights. */
  oceanSpecular: boolean;
  /** Whether Saturn's globe casts its dark shadow across the back of the rings. */
  saturnRingShadow: boolean;
  /** Number of deterministic cube-face star layers (2 at Low, 3 at Medium/High/Ultra). */
  starLayers: 2 | 3;
  /** Human-readable quality tier matching the Clouds quality setting. */
  tier: 'high' | 'low' | 'medium' | 'ultra';
}>;

/** A 3D unit or position vector triple. */
export type Vec3Tuple = readonly [number, number, number];

/** Maps a non-Classic `CloudKind` (`layer`..`slab-march`) to its Space World sky fidelity tier. */
// spec: docs/modern-rendering/clouds.md#space-world-sky
export const spaceSkyQualityOf = (kind: CloudKind): SpaceSkyQuality => {
  switch (kind) {
    case 'layer':
      return {
        atmosphereSteps: 4,
        cloudShadow: false,
        fineRingsAndGlobeShadow: false,
        moonCraters: false,
        nightCityLights: false,
        noiseOctaves: 2,
        oceanSpecular: false,
        saturnRingShadow: false,
        starLayers: 2,
        tier: 'low'
      };
    case 'layer-march':
      return {
        atmosphereSteps: 6,
        cloudShadow: false,
        fineRingsAndGlobeShadow: false,
        moonCraters: true,
        nightCityLights: false,
        noiseOctaves: 3,
        oceanSpecular: true,
        saturnRingShadow: true,
        starLayers: 3,
        tier: 'medium'
      };
    case 'slab-map':
      return {
        atmosphereSteps: 8,
        cloudShadow: false,
        fineRingsAndGlobeShadow: true,
        moonCraters: true,
        nightCityLights: true,
        noiseOctaves: 4,
        oceanSpecular: true,
        saturnRingShadow: true,
        starLayers: 3,
        tier: 'high'
      };
    case 'slab-march':
      return {
        atmosphereSteps: 12,
        cloudShadow: true,
        fineRingsAndGlobeShadow: true,
        moonCraters: true,
        nightCityLights: true,
        noiseOctaves: 4,
        oceanSpecular: true,
        saturnRingShadow: true,
        starLayers: 3,
        tier: 'ultra'
      };
  }
};

/** Normalises a 3D vector triple at module load time (never on the frame path). */
export const normalizeVec3 = (v: Vec3Tuple): Vec3Tuple => {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;

  return [v[0] / len, v[1] / len, v[2] / len];
};

/** Dot product of two 3D vectors. */
export const dotVec3 = (a: Vec3Tuple, b: Vec3Tuple): number =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Maps whose non-Classic Clouds setting builds the fixed orbital Space World sky instead of atmospheric clouds. */
// spec: docs/modern-rendering/clouds.md#space-world-sky
export const SPACE_SKY_MAPS: ReadonlySet<string> = new Set(['world_2']);

/** Whether `map` uses the Space World sky when a non-Classic Clouds quality level is active. */
// spec: docs/modern-rendering/clouds.md#space-world-sky
export const isSpaceSkyMap = (map: string | undefined): boolean =>
  map !== undefined && SPACE_SKY_MAPS.has(map);

/**
 * Full render gate for the Space World celestial backdrop (stars, Earth, Moon, Saturn): renders only on Space World
 * (`world_2`) when Clouds quality is non-Classic AND the native skybox is not rendering.
 */
// spec: docs/modern-rendering/clouds.md#space-world-sky
export const shouldRenderSpaceSky = (
  map: string | undefined,
  hasNonClassicClouds: boolean,
  nativeSkyboxRendering: boolean
): boolean =>
  isSpaceSkyMap(map) && hasNonClassicClouds && !nativeSkyboxRendering;

/**
 * Fixed Earth geometry in unit-direction sky space (origin = camera, center at unit distance along `direction`,
 * radius = sin(angularRadius)). Placed in the upper-front sky sector so players see a gibbous Earth with sunlit
 * oceans, continents, clouds, a sunset terminator, and a thin blue orbital atmosphere from the shared scene sun.
 */
export const SPACE_EARTH = {
  /** Outer atmospheric shell radius (~5 % above Earth's solid radius, modelling the thin orbital limb). */
  atmosphereRadius: 0.163,
  /** Axial tilt in radians (~23.4 degrees). */
  axialTiltRad: (23.4 * Math.PI) / 180,
  /** Fixed unit direction from camera toward Earth's centre in three.js scene axes. */
  direction: normalizeVec3([0.84, 0.22, -0.49]),
  /** Solid globe radius in unit-sphere space (~8.9 degree angular radius). */
  radius: 0.155
} as const;

/**
 * Fixed Moon geometry in unit-direction sky space: smaller bare rocky globe with no atmosphere, placed in the
 * adjacent upper sky sector and shaded by the same shared scene sun.
 */
export const SPACE_MOON = {
  /** Fixed unit direction from camera toward the Moon's centre in three.js scene axes. */
  direction: normalizeVec3([0.42, 0.46, -0.78]),
  /** Solid bare lunar radius (~2.1 degree angular radius). */
  radius: 0.037
} as const;

/**
 * Fixed Saturn geometry in unit-direction sky space: small distant ringed gas giant, well separated from Earth and
 * Moon, with tilted rings whose back half is occluded behind the globe and whose front half crosses in front.
 */
export const SPACE_SATURN = {
  /** Cassini Division inner radius in units of Saturn's globe radius. */
  cassiniInnerRatio: 1.9,
  /** Cassini Division outer radius in units of Saturn's globe radius. */
  cassiniOuterRatio: 2.02,
  /** Fixed unit direction from camera toward Saturn's centre in three.js scene axes. */
  direction: normalizeVec3([-0.18, 0.34, -0.92]),
  /** Solid globe radius (~1.26 degree angular radius: small and far away). */
  radius: 0.022,
  /** Inner edge of the rings in units of Saturn's globe radius. */
  ringInnerRatio: 1.35,
  /** Unit normal of Saturn's tilted ring plane (~24 deg toward camera: front ring crosses globe, back ring tucks behind). */
  ringNormal: normalizeVec3([0.16, 0.72, 0.67]),
  /** Outer edge of the rings in units of Saturn's globe radius. */
  ringOuterRatio: 2.38
} as const;

/**
 * Physical atmospheric scattering constants from Maxime Heckel's "On Rendering the Sky, Sunsets, and Planets"
 * (km units, mapped linearly across Earth's `[radius, atmosphereRadius]` shell).
 */
// spec: docs/modern-rendering/clouds.md#space-world-sky
export const HECKEL_ATMOSPHERE = {
  /** Nominal atmosphere shell thickness in km (6360 km to 6460 km). */
  atmosphereHeightKm: 100,
  /** Mie extinction coefficient (km^-1). */
  betaMieExt: 0.0033,
  /** Mie scattering coefficient (km^-1). */
  betaMieScatter: 0.003,
  /** Ozone absorption coefficients RGB (km^-1; Chappuis band). */
  betaOzoneAbs: [0.000_65, 0.001_88, 0.000_08] as const,
  /** Rayleigh scattering coefficients RGB (km^-1; blue scatters ~5.7x more than red). */
  betaRayleigh: [0.0058, 0.0135, 0.0331] as const,
  /** Mie anisotropy parameter g for the Cornette-Shanks phase function. */
  mieG: 0.76,
  /** Aerosol scale height in km. */
  mieScaleHeightKm: 1.2,
  /** Ozone layer centre altitude in km. */
  ozoneHeightKm: 25,
  /** Ozone layer half-width in km. */
  ozoneWidthKm: 15,
  /** Molecular air scale height in km. */
  rayleighScaleHeightKm: 8
} as const;

/** Ray-sphere intersection from `origin` along unit `dir` against `(center, radius)`; `null` on miss. */
export const raySphereIntersect = (
  origin: Vec3Tuple,
  dir: Vec3Tuple,
  center: Vec3Tuple,
  radius: number
): null | readonly [number, number] => {
  const ocX = origin[0] - center[0];
  const ocY = origin[1] - center[1];
  const ocZ = origin[2] - center[2];
  const b = ocX * dir[0] + ocY * dir[1] + ocZ * dir[2];
  const c = ocX * ocX + ocY * ocY + ocZ * ocZ - radius * radius;
  const disc = b * b - c;

  if (disc < 0) return null;

  const sqrtD = Math.sqrt(disc);

  return [-b - sqrtD, -b + sqrtD];
};

/** Ray-ring intersection against Saturn's tilted equatorial ring plane; `null` on miss. */
export const rayRingIntersect = (
  origin: Vec3Tuple,
  dir: Vec3Tuple,
  center: Vec3Tuple,
  ringNormal: Vec3Tuple,
  innerRadius: number,
  outerRadius: number
): null | { readonly radius: number; readonly t: number } => {
  const denom = dotVec3(dir, ringNormal);

  if (Math.abs(denom) < 1e-6) return null;

  const toCenter: Vec3Tuple = [
    center[0] - origin[0],
    center[1] - origin[1],
    center[2] - origin[2]
  ];
  const t = dotVec3(toCenter, ringNormal) / denom;

  if (t <= 0) return null;

  const dx = origin[0] + dir[0] * t - center[0];
  const dy = origin[1] + dir[1] * t - center[1];
  const dz = origin[2] + dir[2] * t - center[2];
  const radius = Math.hypot(dx, dy, dz);

  if (radius < innerRadius || radius > outerRadius) return null;

  return { radius, t };
};

/**
 * Classifies a view ray `dir` against Saturn's globe and tilted rings: `'ring-front'` when the ring crosses in front
 * of the globe (or clears the globe), `'globe'` when the globe hits (occluding any back ring behind it), or `'miss'`.
 */
export const classifySaturnRay = (
  dir: Vec3Tuple
): 'globe' | 'miss' | 'ring-front' => {
  const d = normalizeVec3(dir);
  const origin: Vec3Tuple = [0, 0, 0];
  const globe = raySphereIntersect(
    origin,
    d,
    SPACE_SATURN.direction,
    SPACE_SATURN.radius
  );
  const ring = rayRingIntersect(
    origin,
    d,
    SPACE_SATURN.direction,
    SPACE_SATURN.ringNormal,
    SPACE_SATURN.radius * SPACE_SATURN.ringInnerRatio,
    SPACE_SATURN.radius * SPACE_SATURN.ringOuterRatio
  );
  const hitGlobe = globe !== null && globe[0] > 0;

  if (ring !== null && (!hitGlobe || ring.t < globe[0])) return 'ring-front';
  if (hitGlobe) return 'globe';

  return 'miss';
};

/** Angular separation in degrees between two unit sky directions. */
export const angularSeparationDeg = (a: Vec3Tuple, b: Vec3Tuple): number => {
  const cosAngle = Math.max(-1, Math.min(1, dotVec3(a, b)));

  return (Math.acos(cosAngle) * 180) / Math.PI;
};

/**
 * Evaluates Maxime Heckel's Rayleigh + Mie + Ozone atmospheric scattering along a view ray `dir` through Earth's
 * concentric `[radius, atmosphereRadius]` shell toward `toSun` (CPU twin of the TSL Earth atmosphere integrator).
 */
export const evaluateEarthAtmosphere = (
  dir: Vec3Tuple,
  toSun: Vec3Tuple
): {
  readonly hitEarth: boolean;
  readonly scatter: Vec3Tuple;
  readonly transmittance: Vec3Tuple;
} => {
  const d = normalizeVec3(dir);
  const sun = normalizeVec3(toSun);
  const origin: Vec3Tuple = [0, 0, 0];
  const atmoHit = raySphereIntersect(
    origin,
    d,
    SPACE_EARTH.direction,
    SPACE_EARTH.atmosphereRadius
  );

  if (atmoHit === null || atmoHit[1] <= 0) {
    return {
      hitEarth: false,
      scatter: [0, 0, 0],
      transmittance: [1, 1, 1]
    };
  }

  const earthHit = raySphereIntersect(
    origin,
    d,
    SPACE_EARTH.direction,
    SPACE_EARTH.radius
  );
  const hitEarth = earthHit !== null && earthHit[0] > 0;
  const near = Math.max(atmoHit[0], 0);
  const far = hitEarth ? Math.min(atmoHit[1], earthHit[0]) : atmoHit[1];

  if (far <= near) {
    return {
      hitEarth,
      scatter: [0, 0, 0],
      transmittance: [1, 1, 1]
    };
  }

  const shellThickness = SPACE_EARTH.atmosphereRadius - SPACE_EARTH.radius;
  const kmPerUnit = HECKEL_ATMOSPHERE.atmosphereHeightKm / shellThickness;
  const steps = 6;
  const ds = (far - near) / steps;
  const dsKm = ds * kmPerUnit;

  let viewODR = 0;
  let viewODM = 0;
  let viewODO = 0;
  let sumRR = 0;
  let sumRG = 0;
  let sumRB = 0;
  let sumMR = 0;
  let sumMG = 0;
  let sumMB = 0;

  for (let i = 0; i < steps; i += 1) {
    const t = near + (i + 0.5) * ds;
    const px = d[0] * t - SPACE_EARTH.direction[0];
    const py = d[1] * t - SPACE_EARTH.direction[1];
    const pz = d[2] * t - SPACE_EARTH.direction[2];
    const dist = Math.hypot(px, py, pz);
    const hKm = Math.max(
      0,
      Math.min(
        HECKEL_ATMOSPHERE.atmosphereHeightKm,
        (dist - SPACE_EARTH.radius) * kmPerUnit
      )
    );
    const dR = Math.exp(-hKm / HECKEL_ATMOSPHERE.rayleighScaleHeightKm);
    const dM = Math.exp(-hKm / HECKEL_ATMOSPHERE.mieScaleHeightKm);
    const dO = Math.max(
      0,
      1 -
        Math.abs(hKm - HECKEL_ATMOSPHERE.ozoneHeightKm) /
          HECKEL_ATMOSPHERE.ozoneWidthKm
    );

    viewODR += dR * dsKm;
    viewODM += dM * dsKm;
    viewODO += dO * dsKm;

    const invDist = dist > 1e-6 ? 1 / dist : 1;
    const cosZenith = (px * sun[0] + py * sun[1] + pz * sun[2]) * invDist;
    // Smooth horizon fade around the planet's geometric terminator so sunset rays scatter warm orange/red
    // while the night hemisphere behind the planet drops smoothly to dark space.
    const sunVis = Math.max(0, Math.min(1, (cosZenith + 0.22) / 0.34));
    const pathFactor = 1 / Math.max(cosZenith + 0.18, 0.08);
    const sunODR = dR * HECKEL_ATMOSPHERE.rayleighScaleHeightKm * pathFactor;
    const sunODM = dM * HECKEL_ATMOSPHERE.mieScaleHeightKm * pathFactor;
    const sunODO = dO * HECKEL_ATMOSPHERE.ozoneWidthKm * 0.5 * pathFactor;

    const tauR =
      HECKEL_ATMOSPHERE.betaRayleigh[0] * (viewODR + sunODR) +
      HECKEL_ATMOSPHERE.betaMieExt * (viewODM + sunODM) +
      HECKEL_ATMOSPHERE.betaOzoneAbs[0] * (viewODO + sunODO);
    const tauG =
      HECKEL_ATMOSPHERE.betaRayleigh[1] * (viewODR + sunODR) +
      HECKEL_ATMOSPHERE.betaMieExt * (viewODM + sunODM) +
      HECKEL_ATMOSPHERE.betaOzoneAbs[1] * (viewODO + sunODO);
    const tauB =
      HECKEL_ATMOSPHERE.betaRayleigh[2] * (viewODR + sunODR) +
      HECKEL_ATMOSPHERE.betaMieExt * (viewODM + sunODM) +
      HECKEL_ATMOSPHERE.betaOzoneAbs[2] * (viewODO + sunODO);

    const trR = Math.exp(-tauR) * sunVis;
    const trG = Math.exp(-tauG) * sunVis;
    const trB = Math.exp(-tauB) * sunVis;

    sumRR += dR * trR * dsKm;
    sumRG += dR * trG * dsKm;
    sumRB += dR * trB * dsKm;
    sumMR += dM * trR * dsKm;
    sumMG += dM * trG * dsKm;
    sumMB += dM * trB * dsKm;
  }

  const mu = dotVec3(d, sun);
  const phaseR = (3 / (16 * Math.PI)) * (1 + mu * mu);
  const g = HECKEL_ATMOSPHERE.mieG;
  const gg = g * g;
  const phaseM =
    (3 * (1 - gg) * (1 + mu * mu)) /
    (8 *
      Math.PI *
      (2 + gg) *
      Math.pow(Math.max(1 + gg - 2 * g * mu, 1e-4), 1.5));
  const sunIntensity = 18;

  const scatter: Vec3Tuple = [
    sunIntensity *
      (phaseR * HECKEL_ATMOSPHERE.betaRayleigh[0] * sumRR +
        phaseM * HECKEL_ATMOSPHERE.betaMieScatter * sumMR),
    sunIntensity *
      (phaseR * HECKEL_ATMOSPHERE.betaRayleigh[1] * sumRG +
        phaseM * HECKEL_ATMOSPHERE.betaMieScatter * sumMG),
    sunIntensity *
      (phaseR * HECKEL_ATMOSPHERE.betaRayleigh[2] * sumRB +
        phaseM * HECKEL_ATMOSPHERE.betaMieScatter * sumMB)
  ];

  const transmittance: Vec3Tuple = [
    Math.exp(
      -(
        HECKEL_ATMOSPHERE.betaRayleigh[0] * viewODR +
        HECKEL_ATMOSPHERE.betaMieExt * viewODM +
        HECKEL_ATMOSPHERE.betaOzoneAbs[0] * viewODO
      )
    ),
    Math.exp(
      -(
        HECKEL_ATMOSPHERE.betaRayleigh[1] * viewODR +
        HECKEL_ATMOSPHERE.betaMieExt * viewODM +
        HECKEL_ATMOSPHERE.betaOzoneAbs[1] * viewODO
      )
    ),
    Math.exp(
      -(
        HECKEL_ATMOSPHERE.betaRayleigh[2] * viewODR +
        HECKEL_ATMOSPHERE.betaMieExt * viewODM +
        HECKEL_ATMOSPHERE.betaOzoneAbs[2] * viewODO
      )
    )
  ];

  return { hitEarth, scatter, transmittance };
};
