// Unit tests for Space World (`world_2`) sky constants, ray-sphere/ring occlusion, and Maxime Heckel atmosphere math.
// spec: docs/modern-rendering/clouds.md#space-world-sky
import { describe, expect, test } from 'bun:test';

import {
  angularSeparationDeg,
  classifySaturnRay,
  dotVec3,
  evaluateEarthAtmosphere,
  isSpaceSkyMap,
  normalizeVec3,
  rayRingIntersect,
  raySphereIntersect,
  shouldRenderSpaceSky,
  SPACE_EARTH,
  SPACE_MOON,
  SPACE_SATURN,
  spaceSkyQualityOf,
  type Vec3Tuple
} from './space-sky-math.ts';

/** Default `world_2.mis` toward-sun direction in three.js scene axes (`direction = [0.57735, 0.57735, -0.57735]`). */
const WORLD_2_TO_SUN: Vec3Tuple = normalizeVec3([-0.57735, 0.57735, 0.57735]);

/** Cross product helper for constructing orthogonal tangent rays around a celestial body. */
const cross = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];

describe('Space World sky activation (space-sky-math.ts)', () => {
  test('activates only for world_2 and leaves all other maps unchanged', () => {
    expect(isSpaceSkyMap('world_2')).toBe(true);

    for (const map of [
      'world_1',
      'iceland',
      'Islands',
      'world_3',
      'world_4',
      'world_5',
      'swamp',
      'metalworld_2',
      'deadcolony',
      undefined
    ]) {
      expect(isSpaceSkyMap(map)).toBe(false);
    }
  });

  test('renders celestial backdrop only on world_2 with non-Classic clouds and native skybox off', () => {
    expect(shouldRenderSpaceSky('world_2', true, false)).toBe(true);
    expect(shouldRenderSpaceSky('world_2', true, true)).toBe(false);
    expect(shouldRenderSpaceSky('world_2', false, false)).toBe(false);
    expect(shouldRenderSpaceSky('world_2', false, true)).toBe(false);
    expect(shouldRenderSpaceSky('world_1', true, false)).toBe(false);
    expect(shouldRenderSpaceSky(undefined, true, false)).toBe(false);
  });
});

describe('Space World fixed celestial layout', () => {
  test('Earth, Moon, and Saturn are well-separated and never overlap', () => {
    const earthMoon = angularSeparationDeg(
      SPACE_EARTH.direction,
      SPACE_MOON.direction
    );
    const earthSaturn = angularSeparationDeg(
      SPACE_EARTH.direction,
      SPACE_SATURN.direction
    );
    const moonSaturn = angularSeparationDeg(
      SPACE_MOON.direction,
      SPACE_SATURN.direction
    );

    const earthOuterDeg =
      (Math.asin(SPACE_EARTH.atmosphereRadius) * 180) / Math.PI;
    const moonOuterDeg = (Math.asin(SPACE_MOON.radius) * 180) / Math.PI;
    const saturnOuterDeg =
      (Math.asin(SPACE_SATURN.radius * SPACE_SATURN.ringOuterRatio) * 180) /
      Math.PI;

    expect(earthMoon).toBeGreaterThan(earthOuterDeg + moonOuterDeg + 15);
    expect(earthSaturn).toBeGreaterThan(earthOuterDeg + saturnOuterDeg + 30);
    expect(moonSaturn).toBeGreaterThan(moonOuterDeg + saturnOuterDeg + 20);
  });

  test('all three celestial bodies are illuminated on their visible hemispheres by world_2 sun', () => {
    // Front normal facing the camera is `-direction`.
    for (const dir of [
      SPACE_EARTH.direction,
      SPACE_MOON.direction,
      SPACE_SATURN.direction
    ]) {
      const frontLit = -dotVec3(dir, WORLD_2_TO_SUN);

      expect(frontLit).toBeGreaterThan(0.15);
      expect(frontLit).toBeLessThan(0.95);
    }
  });
});

describe('Earth Maxime Heckel concentric-sphere atmosphere', () => {
  test('concentrates thin blue Rayleigh limb on the sunlit edge and fades on the night edge', () => {
    const c = SPACE_EARTH.direction;
    // Project `toSun` into the plane tangent to `c` to step toward the sunlit limb vs the night limb.
    const dotCS = dotVec3(c, WORLD_2_TO_SUN);
    const sunTangent = normalizeVec3([
      WORLD_2_TO_SUN[0] - c[0] * dotCS,
      WORLD_2_TO_SUN[1] - c[1] * dotCS,
      WORLD_2_TO_SUN[2] - c[2] * dotCS
    ]);
    const limbOffset =
      (SPACE_EARTH.radius + SPACE_EARTH.atmosphereRadius) * 0.5;
    const sunlitLimbRay = normalizeVec3([
      c[0] + sunTangent[0] * limbOffset,
      c[1] + sunTangent[1] * limbOffset,
      c[2] + sunTangent[2] * limbOffset
    ]);
    const nightLimbRay = normalizeVec3([
      c[0] - sunTangent[0] * limbOffset,
      c[1] - sunTangent[1] * limbOffset,
      c[2] - sunTangent[2] * limbOffset
    ]);

    const lit = evaluateEarthAtmosphere(sunlitLimbRay, WORLD_2_TO_SUN);
    const dark = evaluateEarthAtmosphere(nightLimbRay, WORLD_2_TO_SUN);

    expect(lit.hitEarth).toBe(false);
    expect(dark.hitEarth).toBe(false);
    // Blue scatters strongly on the sunlit orbital limb.
    expect(lit.scatter[2]).toBeGreaterThan(lit.scatter[1]);
    expect(lit.scatter[1]).toBeGreaterThan(lit.scatter[0]);
    expect(lit.scatter[2]).toBeGreaterThan(0.05);
    // Night limb is dramatically darker than sunlit limb.
    expect(dark.scatter[2]).toBeLessThan(lit.scatter[2] * 0.1);
  });

  test('stops integration at the solid Earth surface and misses outside the atmosphere shell', () => {
    const center = evaluateEarthAtmosphere(
      SPACE_EARTH.direction,
      WORLD_2_TO_SUN
    );
    const miss = evaluateEarthAtmosphere(SPACE_MOON.direction, WORLD_2_TO_SUN);

    expect(center.hitEarth).toBe(true);
    expect(center.scatter[2]).toBeGreaterThan(0);
    expect(center.transmittance[2]).toBeLessThan(1);

    expect(miss.hitEarth).toBe(false);
    expect(miss.scatter).toEqual([0, 0, 0]);
    expect(miss.transmittance).toEqual([1, 1, 1]);
  });
});

describe('Saturn tilted ring and globe occlusion', () => {
  test('ring plane is tilted into a clear ellipse and occludes back ring behind the globe', () => {
    const c = SPACE_SATURN.direction;
    const n = SPACE_SATURN.ringNormal;
    const tiltDot = Math.abs(dotVec3(c, n));

    // Tilted enough to show a recognizable ring ellipse (not edge-on, not flat face-on).
    expect(tiltDot).toBeGreaterThan(0.2);
    expect(tiltDot).toBeLessThan(0.8);

    // Sideways tangent in the ring plane: rays outside the globe at mid-ring radius hit the ring cleanly.
    const ringSide = normalizeVec3(cross(c, n));
    const midRing =
      SPACE_SATURN.radius *
      ((SPACE_SATURN.ringInnerRatio + SPACE_SATURN.ringOuterRatio) * 0.5);
    const leftRingRay = normalizeVec3([
      c[0] + ringSide[0] * midRing,
      c[1] + ringSide[1] * midRing,
      c[2] + ringSide[2] * midRing
    ]);
    const rightRingRay = normalizeVec3([
      c[0] - ringSide[0] * midRing,
      c[1] - ringSide[1] * midRing,
      c[2] - ringSide[2] * midRing
    ]);

    expect(classifySaturnRay(leftRingRay)).toBe('ring-front');
    expect(classifySaturnRay(rightRingRay)).toBe('ring-front');

    // Step along the ring plane's front vs back direction (projected normal) inside the globe silhouette:
    // the back half of the ring has tRing > tGlobe and must be occluded by the globe; the front half crosses in front.
    const ringForward = normalizeVec3(cross(n, ringSide));
    const frontSign = dotVec3(ringForward, c) < 0 ? 1 : -1;
    const frontOffset = midRing * 0.85 * frontSign;
    const backOffset = -frontOffset;

    const frontPoint: Vec3Tuple = normalizeVec3([
      c[0] + ringForward[0] * frontOffset,
      c[1] + ringForward[1] * frontOffset,
      c[2] + ringForward[2] * frontOffset
    ]);
    const backPoint: Vec3Tuple = normalizeVec3([
      c[0] + ringForward[0] * backOffset,
      c[1] + ringForward[1] * backOffset,
      c[2] + ringForward[2] * backOffset
    ]);

    const backGlobe = raySphereIntersect(
      [0, 0, 0],
      backPoint,
      c,
      SPACE_SATURN.radius
    );
    const backRing = rayRingIntersect(
      [0, 0, 0],
      backPoint,
      c,
      n,
      SPACE_SATURN.radius * SPACE_SATURN.ringInnerRatio,
      SPACE_SATURN.radius * SPACE_SATURN.ringOuterRatio
    );
    const frontGlobe = raySphereIntersect(
      [0, 0, 0],
      frontPoint,
      c,
      SPACE_SATURN.radius
    );
    const frontRing = rayRingIntersect(
      [0, 0, 0],
      frontPoint,
      c,
      n,
      SPACE_SATURN.radius * SPACE_SATURN.ringInnerRatio,
      SPACE_SATURN.radius * SPACE_SATURN.ringOuterRatio
    );

    expect(backGlobe).not.toBeNull();
    expect(backRing).not.toBeNull();
    if (backRing === null || backGlobe === null)
      throw new Error('expected back hit');
    expect(backRing.t).toBeGreaterThan(backGlobe[0]);
    expect(classifySaturnRay(backPoint)).toBe('globe');

    expect(frontGlobe).not.toBeNull();
    expect(frontRing).not.toBeNull();
    if (frontRing === null || frontGlobe === null)
      throw new Error('expected front hit');
    expect(frontRing.t).toBeLessThan(frontGlobe[0]);
    expect(classifySaturnRay(frontPoint)).toBe('ring-front');
  });
});

describe('Space World sky quality ladder (low -> medium -> high -> ultra)', () => {
  test('monotonically increases visual fidelity across the Clouds quality levels', () => {
    const low = spaceSkyQualityOf('layer');
    const medium = spaceSkyQualityOf('layer-march');
    const high = spaceSkyQualityOf('slab-map');
    const ultra = spaceSkyQualityOf('slab-march');

    expect([low.tier, medium.tier, high.tier, ultra.tier]).toEqual([
      'low',
      'medium',
      'high',
      'ultra'
    ]);
    expect(low.atmosphereSteps).toBeLessThan(medium.atmosphereSteps);
    expect(medium.atmosphereSteps).toBeLessThan(high.atmosphereSteps);
    expect(high.atmosphereSteps).toBeLessThan(ultra.atmosphereSteps);
    expect(low.starLayers).toBeLessThan(medium.starLayers);
    expect(low.noiseOctaves).toBeLessThan(medium.noiseOctaves);
    expect(medium.noiseOctaves).toBeLessThan(high.noiseOctaves);
    expect(low.oceanSpecular).toBe(false);
    expect(medium.oceanSpecular).toBe(true);
    expect(high.nightCityLights).toBe(true);
    expect(ultra.cloudShadow).toBe(true);
  });
});
