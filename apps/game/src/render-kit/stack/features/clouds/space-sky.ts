// Space World (`world_2`) non-Classic sky: replaces the atmospheric sky and cloud dome with a fixed deterministic
// starfield, Earth with Maxime Heckel's concentric-sphere Rayleigh/Mie/Ozone atmospheric limb, a bare cratered Moon,
// and a small distant ringed Saturn with proper front/back globe-ring occlusion. All three bodies are lit by the
// shared scene sun (`sun.position`) and identical across all players and sessions. Zero per-frame allocation.
// spec: docs/modern-rendering/clouds.md#space-world-sky
import {
  abs,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  floor,
  Fn,
  fract,
  If,
  length,
  Loop,
  max,
  min,
  mix,
  normalize,
  positionWorld,
  pow,
  select,
  sin,
  smoothstep,
  sqrt,
  uniform,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  BackSide,
  CubeCamera,
  CubeRenderTarget,
  HalfFloatType,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  type PerspectiveCamera,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3
} from 'three/webgpu';

import type { LightingContribution } from '../../lighting-contributions.ts';
import type { CloudsParams } from './clouds-params.ts';
import type { CloudsContext } from './clouds.ts';

import { HORIZON_LAYER } from '../../horizon-layer.ts';
import { activeLook } from '../../modern-look.ts';
import { DOME_RADIUS } from './clouds-dome.ts';
import { createSkySh } from './sky-sh.ts';
import {
  HECKEL_ATMOSPHERE,
  shouldRenderSpaceSky,
  SPACE_EARTH,
  SPACE_MOON,
  SPACE_SATURN,
  type SpaceSkyQuality,
  spaceSkyQualityOf
} from './space-sky-math.ts';

/** Sky render order: drawn first before opaque world geometry, matching `sky.ts` (`SKY_RENDER_ORDER`). */
const SPACE_SKY_RENDER_ORDER = -1000;

/** The clouds' `lighting` contribution id (shared with `clouds.ts`). */
const SPACE_CLOUD_SHADOW_ID = 'cloud-shadows';

/** Writes a float uniform only when its value changes (avoids per-frame heap-number stores, T-340 / T-466). */
const setIfChanged = (node: { value: number }, value: number) => {
  if (node.value !== value) node.value = value;
};

/** Deterministic 3D hash returning a scalar in `[0, 1)`. */
const hash31 = Fn(([p]: [Node<'vec3'>]) => {
  const q = fract(p.mul(0.1031)).toVar();

  q.addAssign(dot(q, q.yzx.add(33.33)));

  return fract(q.x.add(q.y).mul(q.z));
});

/** Deterministic 3D hash returning a `vec3` in `[0, 1)^3`. */
const hash33 = Fn(([p]: [Node<'vec3'>]) => {
  const q = fract(p.mul(vec3(0.1031, 0.103, 0.0973))).toVar();

  q.addAssign(dot(q, q.yxz.add(33.33)));

  return fract(q.xxy.add(q.yxx).mul(q.zyx));
});

/** Smooth 3D value noise on `[0, 1]`. */
const noise3 = Fn(([p]: [Node<'vec3'>]) => {
  const i = floor(p).toConst();
  const f = fract(p).toConst();
  const u = f
    .mul(f)
    .mul(float(3).sub(f.mul(2)))
    .toConst();

  const n000 = hash31(i);
  const n100 = hash31(i.add(vec3(1, 0, 0)));
  const n010 = hash31(i.add(vec3(0, 1, 0)));
  const n110 = hash31(i.add(vec3(1, 1, 0)));
  const n001 = hash31(i.add(vec3(0, 0, 1)));
  const n101 = hash31(i.add(vec3(1, 0, 1)));
  const n011 = hash31(i.add(vec3(0, 1, 1)));
  const n111 = hash31(i.add(vec3(1, 1, 1)));

  const nx00 = mix(n000, n100, u.x);
  const nx10 = mix(n010, n110, u.x);
  const nx01 = mix(n001, n101, u.x);
  const nx11 = mix(n011, n111, u.x);

  const nxy0 = mix(nx00, nx10, u.y);
  const nxy1 = mix(nx01, nx11, u.y);

  return mix(nxy0, nxy1, u.z);
});

/** Configurable-octave deterministic 3D fBm (2 at Low, 3 at Medium, 4 at High/Ultra). */
const createFbm = (octaves: 2 | 3 | 4) =>
  Fn(([p]: [Node<'vec3'>]) => {
    const sum = float(0).toVar();
    const amp = float(0.5).toVar();
    const pos = p.toVar();

    sum.addAssign(noise3(pos).mul(amp));
    pos.assign(pos.mul(2.03).add(vec3(13.7, -7.3, 5.1)));
    amp.mulAssign(0.5);

    sum.addAssign(noise3(pos).mul(amp));

    if (octaves >= 3) {
      pos.assign(pos.mul(2.05).add(vec3(-9.2, 11.4, -4.6)));
      amp.mulAssign(0.5);
      sum.addAssign(noise3(pos).mul(amp));
    }

    if (octaves >= 4) {
      pos.assign(pos.mul(2.02).add(vec3(4.8, -12.1, 8.9)));
      amp.mulAssign(0.5);
      sum.addAssign(noise3(pos).mul(amp));
    }

    return sum;
  });

/** Ray-sphere intersection from camera origin `(0, 0, 0)` along unit `d` against `(center, radius)`. */
const raySphere = Fn(
  ([d, center, radius]: [Node<'vec3'>, Node<'vec3'>, Node<'float'>]) => {
    const b = dot(d, center).toConst();
    const c = dot(center, center).sub(radius.mul(radius)).toConst();
    const disc = b.mul(b).sub(c).toConst();
    const hit = disc.greaterThanEqual(0);
    const sqrtD = sqrt(max(disc, 0)).toConst();

    return vec2(
      select(hit, b.sub(sqrtD), float(-1)),
      select(hit, b.add(sqrtD), float(-1))
    );
  }
);

/**
 * One deterministic cube-face star layer: projects unit ray `d` onto its dominant cube face so stars have uniform
 * density without polar pinching, jitters each cell's star centre strictly inside `[0.24, 0.76]` so no dot crosses
 * a cell edge, and anti-aliases against `pixelAngle`.
 */
const starLayer = Fn(
  ([d, grid, density, dotScale, brightness, seed, pixelAngle]: [
    Node<'vec3'>,
    Node<'float'>,
    Node<'float'>,
    Node<'float'>,
    Node<'float'>,
    Node<'float'>,
    Node<'float'>
  ]) => {
    const ad = abs(d).toConst();
    const isX = ad.x.greaterThanEqual(ad.y).and(ad.x.greaterThanEqual(ad.z));
    const isY = isX.not().and(ad.y.greaterThanEqual(ad.z));

    const face = select(
      isX,
      select(d.x.greaterThan(0), float(0), float(1)),
      select(
        isY,
        select(d.y.greaterThan(0), float(2), float(3)),
        select(d.z.greaterThan(0), float(4), float(5))
      )
    ).toConst();

    const uv = select(
      isX,
      vec2(d.z.div(ad.x), d.y.div(ad.x)),
      select(
        isY,
        vec2(d.x.div(ad.y), d.z.div(ad.y)),
        vec2(d.x.div(ad.z), d.y.div(ad.z))
      )
    ).toConst();

    const scaled = uv.add(1).mul(0.5).mul(grid).toConst();
    const cell = floor(scaled).toConst();
    const local = fract(scaled).toConst();
    const rnd = hash33(
      vec3(cell.x, cell.y, face.mul(17.3).add(seed))
    ).toConst();
    const starPos = vec2(0.24).add(rnd.xy.mul(0.52)).toConst();
    const distCell = length(local.sub(starPos)).toConst();

    // Approximate angular radius per cell unit on a [-1, 1] cube face (~2 / grid radians).
    const cellAngle = float(2).div(grid).toConst();
    const distRad = distCell.mul(cellAngle).toConst();
    const minRadius = pixelAngle.mul(0.75).toConst();
    const baseRadius = cellAngle.mul(dotScale).toConst();
    const radius = max(baseRadius, minRadius).toConst();
    // Preserve energy when clamped to sub-pixel width so stars stay crisp without shimmering.
    const energy = clamp(baseRadius.div(max(radius, 1e-5)), 0.35, 1).toConst();

    const present = rnd.z.greaterThan(float(1).sub(density));
    // Steep power-law magnitude so most stars read as subtle dim distant specks rather than uniform bright noise.
    const mag = pow(
      clamp(rnd.z.sub(float(1).sub(density)).div(max(density, 1e-4)), 0, 1),
      4.2
    ).toConst();
    const disc = smoothstep(radius, radius.mul(0.22), distRad).toConst();

    // Subtle blackbody star tint with darker depth variance for distant stars.
    const temp = hash31(
      vec3(cell.x, cell.y, face.add(seed.mul(3.1)))
    ).toConst();
    const depthDim = mix(float(0.22), float(1.0), mag).toConst();
    const tint = mix(
      mix(
        vec3(0.74, 0.84, 1.0),
        vec3(1.0, 0.99, 0.96),
        smoothstep(0.0, 0.55, temp)
      ),
      vec3(1.0, 0.86, 0.7),
      smoothstep(0.55, 1.0, temp)
    )
      .mul(depthDim)
      .toConst();

    return select(
      present,
      tint.mul(disc.mul(mag.mul(0.92).add(0.08)).mul(brightness).mul(energy)),
      vec3(0)
    );
  }
);

/** Builds the uniforms the Space World sky shader reads; `createSpaceSky` updates them without allocating. */
const createSpaceSkyUniforms = () => ({
  pixelAngle: uniform(0.0018),
  sunColor: uniform(new Vector3(1, 0.98, 0.95)),
  toSun: uniform(new Vector3(-0.57735, 0.57735, 0.57735))
});

type SpaceSkyUniforms = ReturnType<typeof createSpaceSkyUniforms>;

/** Builds the Space World sky dome material and geometry for one quality tier (shared by main scene and sky cube). */
// spec: docs/modern-rendering/clouds.md#space-world-sky
const createSpaceSkyDome = (u: SpaceSkyUniforms, quality: SpaceSkyQuality) => {
  const fbm = createFbm(quality.noiseOctaves);
  const earthDir = vec3(
    SPACE_EARTH.direction[0],
    SPACE_EARTH.direction[1],
    SPACE_EARTH.direction[2]
  );
  const earthR = float(SPACE_EARTH.radius);
  const earthAtmoR = float(SPACE_EARTH.atmosphereRadius);
  const earthShell = float(SPACE_EARTH.atmosphereRadius - SPACE_EARTH.radius);
  const earthKmPerUnit = float(HECKEL_ATMOSPHERE.atmosphereHeightKm).div(
    earthShell
  );
  const tiltCos = float(Math.cos(SPACE_EARTH.axialTiltRad));
  const tiltSin = float(Math.sin(SPACE_EARTH.axialTiltRad));

  const betaR = vec3(
    HECKEL_ATMOSPHERE.betaRayleigh[0],
    HECKEL_ATMOSPHERE.betaRayleigh[1],
    HECKEL_ATMOSPHERE.betaRayleigh[2]
  );
  const betaMScatter = vec3(HECKEL_ATMOSPHERE.betaMieScatter);
  const betaMExt = vec3(HECKEL_ATMOSPHERE.betaMieExt);
  const betaOzone = vec3(
    HECKEL_ATMOSPHERE.betaOzoneAbs[0],
    HECKEL_ATMOSPHERE.betaOzoneAbs[1],
    HECKEL_ATMOSPHERE.betaOzoneAbs[2]
  );
  const mieG = float(HECKEL_ATMOSPHERE.mieG);
  const mieGG = float(HECKEL_ATMOSPHERE.mieG * HECKEL_ATMOSPHERE.mieG);

  const moonDir = vec3(
    SPACE_MOON.direction[0],
    SPACE_MOON.direction[1],
    SPACE_MOON.direction[2]
  );
  const moonR = float(SPACE_MOON.radius);

  const saturnDir = vec3(
    SPACE_SATURN.direction[0],
    SPACE_SATURN.direction[1],
    SPACE_SATURN.direction[2]
  );
  const saturnR = float(SPACE_SATURN.radius);
  const saturnRingInner = float(
    SPACE_SATURN.radius * SPACE_SATURN.ringInnerRatio
  );
  const saturnRingOuter = float(
    SPACE_SATURN.radius * SPACE_SATURN.ringOuterRatio
  );
  const saturnRingNormal = vec3(
    SPACE_SATURN.ringNormal[0],
    SPACE_SATURN.ringNormal[1],
    SPACE_SATURN.ringNormal[2]
  );
  const cassiniInner = float(SPACE_SATURN.cassiniInnerRatio);
  const cassiniOuter = float(SPACE_SATURN.cassiniOuterRatio);

  const skyColor = Fn(() => {
    const d = normalize(positionWorld.sub(cameraPosition)).toConst();
    const sun = normalize(u.toSun).toConst();

    // 1. Deep space backdrop + 3 deterministic fixed star layers (small crisp pinpoint dots with depth falloff).
    const color = vec3(0.00015, 0.0002, 0.00035).toVar();

    color.addAssign(
      starLayer(
        d,
        float(74),
        float(0.048),
        float(0.058),
        float(1.25),
        float(1.0),
        u.pixelAngle
      )
    );
    color.addAssign(
      starLayer(
        d,
        float(134),
        float(0.068),
        float(0.068),
        float(0.55),
        float(19.7),
        u.pixelAngle
      )
    );
    if (quality.starLayers >= 3) {
      color.addAssign(
        starLayer(
          d,
          float(210),
          float(0.088),
          float(0.08),
          float(0.24),
          float(53.3),
          u.pixelAngle
        )
      );
    }

    // 2. Saturn (far away, small recognizable ringed gas giant with back-ring occlusion behind globe).
    const saturnGlobeHit = raySphere(d, saturnDir, saturnR).toConst();
    const hitSaturnGlobe = saturnGlobeHit.x.greaterThan(0);

    const ringDenom = dot(d, saturnRingNormal).toConst();
    const ringValid = abs(ringDenom).greaterThan(1e-5);
    const tRing = select(
      ringValid,
      dot(saturnDir, saturnRingNormal).div(
        select(ringValid, ringDenom, float(1))
      ),
      float(-1)
    ).toConst();
    const ringPos = d.mul(tRing).sub(saturnDir).toConst();
    const ringRadius = length(ringPos).toConst();
    const inRing = tRing
      .greaterThan(0)
      .and(ringRadius.greaterThanEqual(saturnRingInner))
      .and(ringRadius.lessThanEqual(saturnRingOuter));

    If(hitSaturnGlobe, () => {
      const pGlobe = d.mul(saturnGlobeHit.x).toConst();
      const nGlobe = normalize(pGlobe.sub(saturnDir)).toConst();
      const lat = dot(nGlobe, saturnRingNormal).toConst();
      const bandNoise = noise3(nGlobe.mul(5.5)).toConst();
      const bandPattern = sin(lat.mul(22.0).add(bandNoise.mul(1.8)))
        .mul(0.5)
        .add(0.5)
        .toConst();
      const eqBand = sin(lat.mul(9.0)).mul(0.5).add(0.5).toConst();
      const baseAlbedo = mix(
        vec3(0.66, 0.56, 0.41),
        vec3(0.88, 0.81, 0.65),
        bandPattern.mul(0.6).add(eqBand.mul(0.4))
      )
        .mul(mix(float(0.76), float(1.0), smoothstep(0.95, 0.25, abs(lat))))
        .toConst();

      let ringShadow: Node<'float'> = float(1.0);

      if (quality.fineRingsAndGlobeShadow) {
        // Subtle shadow cast by Saturn's rings onto Saturn's globe (High and Ultra).
        const sunDenom = dot(sun, saturnRingNormal).toConst();
        const sunRingValid = abs(sunDenom).greaterThan(1e-5);
        const tSunRing = select(
          sunRingValid,
          dot(saturnDir.sub(pGlobe), saturnRingNormal).div(
            select(sunRingValid, sunDenom, float(1))
          ),
          float(-1)
        ).toConst();
        const sunRingR = length(
          pGlobe.add(sun.mul(tSunRing)).sub(saturnDir)
        ).toConst();
        const ringShadowHit = tSunRing
          .greaterThan(0)
          .and(sunRingR.greaterThanEqual(saturnRingInner))
          .and(sunRingR.lessThanEqual(saturnRingOuter));

        ringShadow = select(ringShadowHit, float(0.45), float(1.0)).toConst();
      }

      const ndl = max(dot(nGlobe, sun), 0).toConst();
      const ndv = max(dot(nGlobe, d.negate()), 0).toConst();
      const limbDark = pow(clamp(ndv, 0.05, 1.0), 0.32).toConst();
      const lit = baseAlbedo
        .mul(u.sunColor)
        .mul(ndl.mul(ringShadow).mul(1.15).add(0.012))
        .mul(limbDark);

      color.assign(lit);
    });

    // Draw ring only when not occluded behind Saturn's globe (`tRing < globeDepth`).
    const globeDepth = select(
      hitSaturnGlobe,
      saturnGlobeHit.x,
      float(1e6)
    ).toConst();
    const ringInFront = inRing.and(tRing.lessThan(globeDepth));

    If(ringInFront, () => {
      const ratio = ringRadius.div(saturnR).toConst();
      const innerFade = smoothstep(
        float(SPACE_SATURN.ringInnerRatio),
        float(SPACE_SATURN.ringInnerRatio + 0.14),
        ratio
      ).toConst();
      const outerFade = smoothstep(
        float(SPACE_SATURN.ringOuterRatio),
        float(SPACE_SATURN.ringOuterRatio - 0.08),
        ratio
      ).toConst();
      const cassiniGap = float(1)
        .sub(
          smoothstep(cassiniInner.sub(0.03), cassiniInner.add(0.02), ratio).mul(
            float(1).sub(
              smoothstep(cassiniOuter.sub(0.02), cassiniOuter.add(0.03), ratio)
            )
          )
        )
        .toConst();
      const fineBands = (
        quality.fineRingsAndGlobeShadow
          ? sin(ratio.mul(48.0))
              .mul(0.18)
              .add(sin(ratio.mul(110.0)).mul(0.08))
              .add(0.84)
          : sin(ratio.mul(28.0)).mul(0.1).add(0.88)
      ).toConst();
      // Inner C ring is fainter; B ring (1.52..1.90) is brightest; A ring (2.02..2.38) is medium.
      const ringDensity = mix(
        float(0.32),
        float(0.88),
        smoothstep(1.45, 1.58, ratio)
      )
        .mul(mix(float(1.0), float(0.72), smoothstep(1.96, 2.08, ratio)))
        .mul(innerFade)
        .mul(outerFade)
        .mul(cassiniGap)
        .mul(clamp(fineBands, 0.35, 1.0))
        .toConst();

      let shadowSoft: Node<'float'> = float(1.0);

      if (quality.saturnRingShadow) {
        // Saturn's globe casts its dark shadow onto the back side of the rings (Medium, High, Ultra).
        const pRingWorld = d.mul(tRing).toConst();
        const oc = pRingWorld.sub(saturnDir).toConst();
        const bSh = dot(oc, sun).toConst();
        const cSh = dot(oc, oc).sub(saturnR.mul(saturnR)).toConst();
        const discSh = bSh.mul(bSh).sub(cSh).toConst();
        const inGlobeShadow = discSh.greaterThan(0).and(bSh.lessThan(0));

        shadowSoft = select(
          inGlobeShadow,
          smoothstep(float(0.000_04), float(0.0), discSh),
          float(1.0)
        ).toConst();
      }

      const ringTiltLight = abs(dot(saturnRingNormal, sun))
        .mul(0.55)
        .add(0.45)
        .toConst();
      const ringAlbedo = mix(
        vec3(0.74, 0.67, 0.56),
        vec3(0.92, 0.87, 0.76),
        smoothstep(1.45, 1.85, ratio)
      ).toConst();
      const ringLit = ringAlbedo
        .mul(u.sunColor)
        .mul(ringTiltLight.mul(shadowSoft).mul(1.1).add(0.015));

      color.assign(mix(color, ringLit, clamp(ringDensity, 0, 0.94)));
    });

    // 3. Moon (bare lunar limb, zero atmosphere, cratered highlands & maria, lit by shared scene sun).
    const moonHit = raySphere(d, moonDir, moonR).toConst();

    If(moonHit.x.greaterThan(0), () => {
      const pMoon = d.mul(moonHit.x).toConst();
      const nMoon = normalize(pMoon.sub(moonDir)).toConst();
      const mariaNoise = fbm(
        nMoon.mul(3.1).add(vec3(2.4, -1.7, 4.1))
      ).toConst();
      const detailNoise = fbm(
        nMoon.mul(14.5).add(vec3(-6.2, 3.8, 1.9))
      ).toConst();
      const mariaMask = smoothstep(0.44, 0.62, mariaNoise).toConst();
      const baseAlbedo = mix(
        vec3(0.24, 0.25, 0.27),
        vec3(0.62, 0.61, 0.58),
        mariaMask
      )
        .mul(float(0.84).add(detailNoise.mul(0.32)))
        .toConst();

      let albedo: Node<'vec3'> = baseAlbedo;
      let ndlRaw: Node<'float'> = dot(nMoon, sun);

      if (quality.moonCraters) {
        const craterField = noise3(
          nMoon.mul(22.0).add(vec3(5.3, 1.2, -3.4))
        ).toConst();
        const craterRim = smoothstep(0.68, 0.76, craterField)
          .mul(float(1).sub(smoothstep(0.76, 0.84, craterField)))
          .toConst();
        const craterFloor = smoothstep(0.78, 0.9, craterField).toConst();
        const microGrad = detailNoise.sub(0.5).mul(0.22).toConst();

        albedo = baseAlbedo
          .add(vec3(0.1).mul(craterRim))
          .sub(vec3(0.08).mul(craterFloor))
          .toConst();
        ndlRaw = dot(nMoon, sun).add(microGrad.mul(0.35)).toConst();
      }

      const ndl = max(ndlRaw, 0).toConst();
      const ndv = max(dot(nMoon, d.negate()), 0.08).toConst();
      // Lommel-Seeliger dusty regolith reflectance blended with Lambert.
      const regolith = ndl
        .div(ndl.add(ndv.mul(0.45)).max(0.001))
        .mul(0.65)
        .add(ndl.mul(0.65))
        .toConst();
      const lunarLit = albedo
        .mul(u.sunColor)
        .mul(regolith.mul(1.15).add(0.008));

      // Crisp 1-pixel anti-aliased bare lunar edge (no atmosphere).
      const edgeDist = length(d.sub(moonDir.mul(dot(d, moonDir)))).toConst();
      const edgeMask = smoothstep(
        moonR,
        max(moonR.sub(u.pixelAngle.mul(1.2)), 0),
        edgeDist
      ).toConst();

      color.assign(mix(color, lunarLit, edgeMask));
    });

    // 4. Earth + Maxime Heckel concentric-sphere atmospheric scattering (Rayleigh + Mie + Ozone).
    const atmoHit = raySphere(d, earthDir, earthAtmoR).toConst();

    If(atmoHit.y.greaterThan(0), () => {
      const earthHit = raySphere(d, earthDir, earthR).toConst();
      const hitEarth = earthHit.x.greaterThan(0);
      const near = max(atmoHit.x, 0).toConst();
      const far = select(
        hitEarth,
        min(atmoHit.y, earthHit.x),
        atmoHit.y
      ).toConst();

      const baseColor = color.toVar();

      If(hitEarth, () => {
        const pEarth = d.mul(earthHit.x).toConst();
        const nEarth = normalize(pEarth.sub(earthDir)).toConst();

        // Apply axial tilt so continents and polar caps orient naturally.
        const tilted = vec3(
          nEarth.x.mul(tiltCos).sub(nEarth.y.mul(tiltSin)),
          nEarth.x.mul(tiltSin).add(nEarth.y.mul(tiltCos)),
          nEarth.z
        ).toConst();

        const contWarp = fbm(
          tilted.mul(2.1).add(vec3(1.2, 4.7, -2.3))
        ).toConst();
        const cont = fbm(
          tilted.mul(2.65).add(vec3(contWarp.mul(0.55), -1.4, 2.8))
        ).toConst();
        const detail = fbm(tilted.mul(9.5).add(vec3(-3.1, 2.2, 5.4))).toConst();
        const landMask = smoothstep(0.49, 0.54, cont).toConst();
        const coastMask = smoothstep(0.44, 0.5, cont)
          .mul(float(1).sub(landMask))
          .toConst();
        const polarLat = abs(tilted.y).add(detail.sub(0.5).mul(0.14)).toConst();
        const iceMask = smoothstep(0.77, 0.85, polarLat).toConst();

        const ocean = mix(
          vec3(0.022, 0.085, 0.24),
          vec3(0.045, 0.22, 0.36),
          coastMask
        ).toConst();
        const land = mix(
          vec3(0.1, 0.26, 0.095),
          vec3(0.42, 0.36, 0.21),
          smoothstep(0.38, 0.72, detail)
        ).toConst();
        const surfaceAlbedo = mix(
          mix(ocean, land, landMask),
          vec3(0.84, 0.89, 0.94),
          iceMask
        ).toConst();

        // Swirling tropospheric cloud cover over the globe.
        const cloudWarp = fbm(
          tilted.mul(3.4).add(vec3(7.1, -2.6, 3.3))
        ).toConst();
        const cloudField = fbm(
          tilted.mul(4.8).add(vec3(cloudWarp.mul(0.75), 3.1, -4.2))
        ).toConst();
        const clouds = smoothstep(0.53, 0.74, cloudField).mul(0.88).toConst();

        let cloudShadowShade: Node<'float'> = float(1.0);

        if (quality.cloudShadow) {
          // Ultra: offset cloud sample along sun direction casts soft cloud shadow onto Earth's surface.
          const shadowField = fbm(
            tilted
              .add(sun.mul(0.025))
              .mul(4.8)
              .add(vec3(cloudWarp.mul(0.75), 3.1, -4.2))
          ).toConst();

          cloudShadowShade = float(1)
            .sub(smoothstep(0.53, 0.74, shadowField).mul(0.38))
            .toConst();
        }

        const ndlRaw = dot(nEarth, sun).toConst();
        const ndl = max(ndlRaw, 0).toConst();
        // Slight warm twilight wrap right at the terminator.
        const twilight = smoothstep(-0.14, 0.12, ndlRaw).toConst();
        let oceanSpec: Node<'float'> = float(0);

        if (quality.oceanSpecular) {
          const halfVec = normalize(sun.sub(d)).toConst();

          oceanSpec = pow(max(dot(nEarth, halfVec), 0), 42.0)
            .mul(float(1).sub(landMask))
            .mul(float(1).sub(iceMask))
            .mul(float(1).sub(clouds))
            .mul(ndl)
            .mul(0.42)
            .toConst();
        }

        const litSurface = surfaceAlbedo
          .mul(u.sunColor)
          .mul(ndl.mul(cloudShadowShade).mul(1.15).add(0.008))
          .add(u.sunColor.mul(oceanSpec))
          .toConst();
        const litClouds = vec3(0.95, 0.97, 1.0)
          .mul(u.sunColor)
          .mul(ndl.mul(1.12).add(twilight.mul(0.04)).add(0.005))
          .toConst();

        let earthBase: Node<'vec3'> = mix(litSurface, litClouds, clouds);

        if (quality.nightCityLights) {
          // Faint warm city lights on dark night-side continents (High and Ultra).
          const cityNoise = noise3(tilted.mul(38.0)).toConst();
          const nightMask = smoothstep(-0.04, -0.22, ndlRaw).toConst();
          const cities = smoothstep(0.76, 0.88, cityNoise)
            .mul(landMask)
            .mul(float(1).sub(iceMask))
            .mul(float(1).sub(clouds))
            .mul(nightMask)
            .mul(0.16)
            .toConst();

          earthBase = earthBase.add(vec3(1.0, 0.78, 0.42).mul(cities));
        }

        baseColor.assign(earthBase);
      });

      // Concentric-sphere atmosphere integration (Maxime Heckel: Rayleigh + Mie + Ozone).
      If(far.greaterThan(near), () => {
        const steps = quality.atmosphereSteps;
        const ds = far.sub(near).div(float(steps)).toConst();
        const dsKm = ds.mul(earthKmPerUnit).toConst();

        const viewODR = float(0).toVar();
        const viewODM = float(0).toVar();
        const viewODO = float(0).toVar();
        const sumR = vec3(0).toVar();
        const sumM = vec3(0).toVar();

        Loop(steps, ({ i }) => {
          const t = near.add(float(i).add(0.5).mul(ds)).toConst();
          const rel = d.mul(t).sub(earthDir).toConst();
          const dist = length(rel).toConst();
          const hKm = clamp(
            dist.sub(earthR).mul(earthKmPerUnit),
            0,
            HECKEL_ATMOSPHERE.atmosphereHeightKm
          ).toConst();

          const dR = exp(
            hKm.negate().div(HECKEL_ATMOSPHERE.rayleighScaleHeightKm)
          ).toConst();
          const dM = exp(
            hKm.negate().div(HECKEL_ATMOSPHERE.mieScaleHeightKm)
          ).toConst();
          const dO = max(
            float(0),
            float(1).sub(
              abs(hKm.sub(HECKEL_ATMOSPHERE.ozoneHeightKm)).div(
                HECKEL_ATMOSPHERE.ozoneWidthKm
              )
            )
          ).toConst();

          viewODR.addAssign(dR.mul(dsKm));
          viewODM.addAssign(dM.mul(dsKm));
          viewODO.addAssign(dO.mul(dsKm));

          const cosZenith = dot(rel, sun).div(max(dist, 1e-5)).toConst();
          const sunVis = smoothstep(-0.22, 0.12, cosZenith).toConst();
          const pathFactor = float(1)
            .div(max(cosZenith.add(0.18), 0.08))
            .toConst();
          const sunODR = dR
            .mul(HECKEL_ATMOSPHERE.rayleighScaleHeightKm)
            .mul(pathFactor)
            .toConst();
          const sunODM = dM
            .mul(HECKEL_ATMOSPHERE.mieScaleHeightKm)
            .mul(pathFactor)
            .toConst();
          const sunODO = dO
            .mul(HECKEL_ATMOSPHERE.ozoneWidthKm * 0.5)
            .mul(pathFactor)
            .toConst();

          const tau = betaR
            .mul(viewODR.add(sunODR))
            .add(betaMExt.mul(viewODM.add(sunODM)))
            .add(betaOzone.mul(viewODO.add(sunODO)))
            .toConst();
          const trans = exp(tau.negate()).mul(sunVis).toConst();

          sumR.addAssign(trans.mul(dR.mul(dsKm)));
          sumM.addAssign(trans.mul(dM.mul(dsKm)));
        });

        const mu = dot(d, sun).toConst();
        const phaseR = float(3 / (16 * Math.PI))
          .mul(float(1).add(mu.mul(mu)))
          .toConst();
        const phaseM = float(
          3 * (1 - HECKEL_ATMOSPHERE.mieG * HECKEL_ATMOSPHERE.mieG)
        )
          .mul(float(1).add(mu.mul(mu)))
          .div(
            float(
              8 *
                Math.PI *
                (2 + HECKEL_ATMOSPHERE.mieG * HECKEL_ATMOSPHERE.mieG)
            ).mul(
              pow(max(float(1).add(mieGG).sub(mieG.mul(2).mul(mu)), 1e-4), 1.5)
            )
          )
          .toConst();

        const viewTau = betaR
          .mul(viewODR)
          .add(betaMExt.mul(viewODM))
          .add(betaOzone.mul(viewODO))
          .toConst();
        const viewTrans = exp(viewTau.negate()).toConst();
        const scatter = u.sunColor
          .mul(25.0)
          .mul(
            betaR.mul(phaseR).mul(sumR).add(betaMScatter.mul(phaseM).mul(sumM))
          )
          .toConst();

        baseColor.assign(baseColor.mul(viewTrans).add(scatter));
      });

      color.assign(baseColor);
    });

    return vec4(color, 1);
  })();

  const material = new MeshBasicNodeMaterial({
    depthTest: false,
    depthWrite: false,
    fog: false,
    side: BackSide
  });

  material.colorNode = skyColor.rgb;
  material.name = 'space-sky';

  const geometry = new SphereGeometry(DOME_RADIUS, 32, 24);
  const mesh = new Mesh(geometry, material);

  mesh.name = 'space-sky';
  mesh.renderOrder = SPACE_SKY_RENDER_ORDER;
  mesh.frustumCulled = false;

  const cubeMesh = new Mesh(geometry, material);

  cubeMesh.name = 'space-sky:cube';
  cubeMesh.renderOrder = SPACE_SKY_RENDER_ORDER;
  cubeMesh.frustumCulled = false;

  return {
    cubeMesh,
    /** Frees the shared geometry and node material. */
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
    mesh
  };
};

/**
 * Tracks the live Space Sky instance owning a `classicSky.layers` object and its original switches so a retired
 * instance's deferred dispose never clobbers a replacement, and returning to Classic restores the original state.
 */
const activeSpaceSkyOwner = new WeakMap<
  object,
  { box: boolean; clouds: boolean; owner: symbol }
>();

/**
 * Builds the Space World (`world_2`) non-Classic sky: fixed deterministic stars, Earth with illuminated atmosphere,
 * bare Moon, and distant ringed Saturn, all lit by the shared scene sun, plus the sky cube and SH projection.
 */
// spec: docs/modern-rendering/clouds.md#space-world-sky
export const createSpaceSky = (
  context: CloudsContext,
  params: CloudsParams
) => {
  const { camera, host, renderer, scene, sun } = context;
  const perspective = camera as Partial<PerspectiveCamera>;
  const quality = spaceSkyQualityOf(params.kind);
  const u = createSpaceSkyUniforms();
  const dome = createSpaceSkyDome(u, quality);

  const cube = new CubeRenderTarget(params.cubeSize, {
    generateMipmaps: true,
    type: HalfFloatType
  });
  const cubeCamera = new CubeCamera(1, 1e7, cube);
  const cubeScene = new Scene();
  const sh = createSkySh(cube.texture);

  const toSun = new Vector3();
  const lastSun = new Vector3(Number.NaN, Number.NaN, Number.NaN);
  const size = new Vector2();

  const classic = host.classicSky?.layers;
  const previousOwner =
    classic === undefined ? undefined : activeSpaceSkyOwner.get(classic);
  const classicBox = previousOwner?.box ?? classic?.box ?? true;
  const classicClouds = previousOwner?.clouds ?? classic?.clouds ?? true;
  const owner = Symbol('space-sky');
  let lastLookClassicSkyBox = activeLook.classicSkyBox;

  let current = params;
  let cubeDirty = true;
  let bakes = 0;
  let shRuns = 0;

  cubeCamera.coordinateSystem = renderer.coordinateSystem;
  cubeCamera.updateCoordinateSystem();
  cubeCamera.position.set(0, host.groundHeight + 2, 0);
  cubeCamera.updateMatrixWorld();
  dome.cubeMesh.position.copy(cubeCamera.position);
  cubeScene.add(dome.cubeMesh);
  scene.add(dome.mesh);

  if (classic !== undefined) {
    activeSpaceSkyOwner.set(classic, {
      box: classicBox,
      clouds: classicClouds,
      owner
    });
    classic.box = lastLookClassicSkyBox;
    classic.clouds = false;
  }

  /** Whether the native skybox is currently selected or visible through the renderer's skybox path. */
  const isNativeSkyboxRendering = () =>
    activeLook.classicSkyBox || (classic?.box ?? false);

  dome.mesh.visible = shouldRenderSpaceSky(
    host.map,
    true,
    isNativeSkyboxRendering()
  );

  HORIZON_LAYER.tint.value.set(1, 1, 1);
  host.fogTint?.([1, 1, 1]);

  /** Renders all 6 faces of the sky cube and projects SH once whenever the sun direction changes. */
  const renderCube = () => {
    const previous = renderer.getRenderTarget();
    const previousFace = renderer.getActiveCubeFace();
    const previousLevel = renderer.getActiveMipmapLevel();
    const previousPixelAngle = u.pixelAngle.value;

    setIfChanged(u.pixelAngle, Math.PI / 2 / Math.max(current.cubeSize, 1));

    for (let face = 0; face < 6; face += 1) {
      const faceCamera = cubeCamera.children[face] as PerspectiveCamera;

      renderer.setRenderTarget(cube, face);
      renderer.render(cubeScene, faceCamera);
    }

    setIfChanged(u.pixelAngle, previousPixelAngle);
    renderer.setRenderTarget(previous, previousFace, previousLevel);
    sh.run(renderer);
    bakes += 1;
    shRuns += 1;
    cubeDirty = false;
  };

  return {
    /** Space has no clouds, so the `lighting` shadow slot leaves the sun term untouched. */
    contribution: {
      context: {
        /** Leaves direct sunlight unattenuated (no cloud shadows in space). */
        getSunTerm: (colour: Node<'vec3'>) => colour
      },
      id: SPACE_CLOUD_SHADOW_ID,
      slot: 'shadow'
    } satisfies LightingContribution,
    /** The sky cube texture published as the `skyCube` frame input. */
    cubeTexture: cube.texture,
    /** Diagnostic snapshot for tests and validation. */
    describe: () => ({
      atmosphereSteps: quality.atmosphereSteps,
      bakes,
      bodies: ['earth', 'moon', 'saturn'] as const,
      celestialVisible: dome.mesh.visible,
      cubeSize: current.cubeSize,
      drift: { angle: 0, speed: 0 },
      kind: 'space' as const,
      mapSize: 0,
      nativeSkyboxRendering: isNativeSkyboxRendering(),
      noiseOctaves: quality.noiseOctaves,
      offset: [0, 0] as [number, number],
      shRuns,
      sky: {
        anchor: [1, 1, 1] as readonly [number, number, number],
        backgroundMode: 'space-dome',
        bakes,
        cubeSize: current.cubeSize,
        library: 'procedural-space-sky',
        sun: [lastSun.x, lastSun.y, lastSun.z]
      },
      starLayers: quality.starLayers,
      tier: quality.tier
    }),
    /** Frees GPU resources and restores the Classic sky box switches. */
    dispose: () => {
      dome.mesh.removeFromParent();
      cubeScene.clear();
      dome.dispose();
      sh.dispose();
      cube.dispose();
      host.fogTint?.([1, 1, 1]);
      HORIZON_LAYER.tint.value.set(1, 1, 1);

      if (
        classic !== undefined &&
        activeSpaceSkyOwner.get(classic)?.owner === owner
      ) {
        activeSpaceSkyOwner.delete(classic);
        classic.box = classicBox;
        classic.clouds = classicClouds;
      }
    },
    /** Per-frame sync: tracks native skybox visibility, shared scene sun, camera dome, and sky cube. */
    frame: () => {
      if (activeLook.classicSkyBox !== lastLookClassicSkyBox) {
        lastLookClassicSkyBox = activeLook.classicSkyBox;
        if (classic !== undefined) classic.box = lastLookClassicSkyBox;
      }

      if (classic !== undefined) {
        classic.clouds = false;
      }

      dome.mesh.visible = shouldRenderSpaceSky(
        host.map,
        true,
        isNativeSkyboxRendering()
      );

      toSun.copy(sun.position);
      if (toSun.lengthSq() > 0) toSun.normalize();
      else toSun.set(-0.57735, 0.57735, 0.57735);

      if (!toSun.equals(lastSun)) {
        lastSun.copy(toSun);
        u.toSun.value.copy(toSun);
        cubeDirty = true;
      }

      dome.mesh.position.copy(camera.position);
      dome.mesh.scale.setScalar(
        (0.9 * (perspective.far ?? DOME_RADIUS)) / DOME_RADIUS
      );
      renderer.getDrawingBufferSize(size);
      const fov = perspective.fov ?? 55;

      setIfChanged(
        u.pixelAngle,
        (2 * Math.tan((fov * Math.PI) / 360)) / Math.max(size.y, 1)
      );

      if (cubeDirty) renderCube();
    },
    /** Live GPU resources owned: geometry, material, cube target, SH buffer. */
    ownedResources: () => 4,
    /** The active CloudsParams level. */
    params: () => current,
    /** Resolves immediately: pure procedural TSL with no async lookup-table warm-up. */
    ready: Promise.resolve(),
    /** No cloud shadows in space for volumetric fog cells. */
    shadowAt: () => float(1),
    /** The sky's nine SH coefficients projected from the Space World sky cube. */
    skySh: sh.coefficients,
    /** Keeps the same level live; a technique change replaces the instance cleanly. */
    update: (next: CloudsParams): Error | undefined => {
      if (next.kind !== current.kind)
        return new Error('a technique change replaces the clouds');

      current = next;

      return undefined;
    }
  };
};

/** The built Space World sky: the success value of {@link createSpaceSky}. */
export type SpaceSky = ReturnType<typeof createSpaceSky>;
