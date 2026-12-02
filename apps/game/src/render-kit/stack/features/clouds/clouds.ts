// The Modern sky and clouds feature (T-460; clouds.md, time-of-day-weather.md, ADR 0025): what a Clouds quality level
// above `classic` builds. The `@pmndrs/sky` sky under the clouds (`modern-sky.ts`) replaces the painted sky box (the fog
// bans stay); the cloud map is baked at creation (`clouds-bake.ts`); one dome draws the level's technique
// (`clouds-dome.ts`); the cloud shadow multiplies the real-time sun term through the `lighting` seam's `getSunTerm`
// (read by `realtime-lambert.ts`); and a 64 to 128 per face sky cube of sky and clouds is kept current one face per
// frame and published as the `skyCube` frame input for reflections and ambient (the wave B ambient and reflection phases). Per frame it reads the
// frame's clock and gameplay wind (`SkyFrame`, written by the scene from what the frame already carries; the
// simulation is never written), eases the drift, scrolls and evolves the layer, re-fogs it with the bans, and re-bakes
// only when the sun or a shape lever changed. Nothing is allocated per frame.
// spec: docs/modern-rendering/clouds.md#wiring-into-the-match
import { positionWorld } from 'three/tsl';
import {
  type Camera,
  CubeCamera,
  CubeRenderTarget,
  type DirectionalLight,
  HalfFloatType,
  type Node,
  type PerspectiveCamera,
  Scene,
  Vector2,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import type { LightingContribution } from '../../lighting-contributions.ts';
import type { LightingDesc } from '../../scene-lighting.ts';

import { HORIZON_LAYER, setHorizonBans } from '../../horizon-layer.ts';
import { activeLook, saturatedInto } from '../../modern-look.ts';
import { skyLookParams } from '../../sky-look.ts';
import {
  type MutableSkyBans,
  skyBansInto,
  skyBox,
  type SkyParams
} from '../../sky-state.ts';
import { createCloudBake } from './clouds-bake.ts';
import {
  cloudShadowNode,
  createCloudDome,
  createCloudUniforms,
  DOME_RADIUS
} from './clouds-dome.ts';
import {
  type Drift,
  easeWindInto,
  jumpOffset,
  smoothstep,
  type TwoPhase,
  twoPhaseInto,
  windTargetInto,
  wrap
} from './clouds-math.ts';
import {
  type CloudsParams,
  cloudsTuning,
  groundShadowBand,
  type GroundShadowBand,
  mapCoverage,
  TILE_METRES
} from './clouds-params.ts';
import {
  createNoiseVolume,
  createPixelMarch,
  createSkyMaps,
  slabShadowNode
} from './clouds-volume.ts';
import { createModernSky } from './modern-sky.ts';
import { createSkySh } from './sky-sh.ts';
import {
  anchoredAmbient,
  anchoredSunColour,
  tintHue
} from './sky-time-math.ts';
import { isSpaceSkyMap } from './space-sky-math.ts';
import { createSpaceSky } from './space-sky.ts';

/** The clouds' `lighting` contribution id. */
export const CLOUD_SHADOW_ID = 'cloud-shadows';

/**
 * What the scene writes each frame before the render, from what the frame already carries: the render clock and the
 * gameplay wind (`snapshot.hud.windDirection`, Torque axes, and `windSpeed`). Read only; nothing feeds the simulation.
 */
export type SkyFrame = {
  seconds: number;
  windSpeed: number;
  windX: number;
  windY: number;
};

/** Creates the record a scene writes per frame. */
export const createSkyFrame = (): SkyFrame => ({
  seconds: 0,
  windSpeed: 0,
  windX: 0,
  windY: 0
});

/** What the scene tells the sky about its map once (the facts of its mission). */
export type SkyHost = {
  /** The Classic sky's switches: the Modern sky hides its box and cloud layers while built, and its bans while it is on screen (it draws their profile). */
  readonly classicSky?: { readonly layers: { box: boolean; clouds: boolean } };
  /**
   * The sky-to-fog hook (T-460, time-of-day-weather.md 1.5): the Modern fog's base colour times the sky's horizon tint
   * after a lever moved the sun; `[1, 1, 1]` at the mission's own sun and when the clouds are disposed.
   */
  readonly fogTint?: (tint: readonly [number, number, number]) => void;
  /** The map's mean ground height, metres: the sky's fixed bake height (ADR 0025 R6). */
  readonly groundHeight: number;
  /** The mission's `Sky.fogColor`, linear (the horizon anchor and the clouds' fog colour). */
  readonly horizon: readonly [number, number, number];
  readonly map?: string;
  /** The mission's `Sun` (colours anchor the clouds' light; its direction anchors the sky). */
  readonly missionSun: LightingDesc;
  /** The sky box and fog volumes the bans are computed from (`sky-state.ts`). */
  readonly sky: SkyParams;
};

/** world_1's host, for a scene that sets none. */
export const DEFAULT_SKY_HOST: SkyHost = {
  groundHeight: 0,
  horizon: [0.64, 0.64, 0.64],
  missionSun: {
    ambient: [0.3, 0.3, 0.25],
    color: [0.7, 0.7, 0.6],
    direction: [0.39, 0.68, -0.42]
  },
  sky: { fogVolumes: [], visibleDistance: 500 }
};

/** Writes a float uniform only when its value changes (T-466: a store is a heap number per frame, T-340). */
const setIfChanged = (node: { value: number }, value: number) => {
  if (node.value !== value) node.value = value;
};

/** The toward-sun vector of a Torque travel direction (scene-lighting.ts: `sun.position = (-x, -z, y)`). */
const towardSun = (
  direction: readonly [number, number, number]
): [number, number, number] => {
  const [x, y, z] = direction;
  const length = Math.hypot(x, y, z) || 1;

  return [-x / length, -z / length, y / length];
};

/** What the clouds are built over. */
export type CloudsContext = {
  readonly camera: Camera;
  readonly host: SkyHost;
  readonly renderer: WebGPURenderer;
  readonly scene: Scene;
  readonly sun: DirectionalLight;
};

/** Builds the sky, the bake, the level's dome, the shadow contribution and the sky cube. */
// spec: docs/modern-rendering/clouds.md#wiring-into-the-match
export const createClouds = (context: CloudsContext, params: CloudsParams) => {
  // Space World (`world_2`) replaces the atmospheric sky and clouds with the fixed orbital space sky.
  // spec: docs/modern-rendering/clouds.md#space-world-sky
  if (isSpaceSkyMap(context.host.map)) {
    return createSpaceSky(context, params);
  }

  const { camera, host, renderer, scene, sun } = context;
  // The match and feature cameras are perspective; another camera keeps the dome's own radius and a 55 degree FOV.
  const perspective = camera as Partial<PerspectiveCamera>;
  const missionToSun = towardSun(host.missionSun.direction);
  const missionSine = missionToSun[1];
  const u = createCloudUniforms();
  const bake = createCloudBake(params.mapSize, TILE_METRES);
  const kind = params.kind === 'layer' ? 'layer' : 'layer-march';
  // High and Ultra: the noise volume, baked once, and the slab's sky maps or per-pixel march (clouds-volume.ts).
  const slab = params.kind === 'slab-map' || params.kind === 'slab-march';
  const noise = slab ? createNoiseVolume() : undefined;
  const skyMaps =
    noise !== undefined && params.kind === 'slab-map'
      ? createSkyMaps(bake.cloudMap, noise.volume, u, params.marchSteps)
      : undefined;
  const pixelMarch =
    noise !== undefined && params.kind === 'slab-march'
      ? createPixelMarch(bake.cloudMap, noise.volume, u, {
          scale: params.volumeSize,
          steps: params.marchSteps,
          temporal: params.temporal
        })
      : undefined;
  const dome = createCloudDome(
    bake.cloudMap,
    kind,
    u,
    skyMaps === undefined
      ? pixelMarch === undefined
        ? undefined
        : () => pixelMarch.composite()
      : skyMaps.composite
  );
  // The cube draws Low's layer at every level (clouds.md section 9: stable, never Ultra's per-pixel output).
  const cubeLayer = createCloudDome(bake.cloudMap, 'layer', u);
  const sky = createModernSky({
    groundHeight: host.groundHeight,
    horizon: host.horizon,
    missionToSun,
    /** The sky-to-fog hook, also the clouds' ambient hue (T-460 fix). */
    onHorizonTint: (tint) => {
      tintHue(tint, horizonHue);
      writeLight();
      writeFogColour(tint);
      host.fogTint?.(tint);
    },
    renderer
  });
  /** The cloud shadow at a world point (section 8): the ground's, and the fog volume's cells (T-462). */
  const shadowAt = (point: Node<'vec3'>) =>
    noise === undefined
      ? cloudShadowNode(bake.cloudMap, u, point)
      : slabShadowNode(bake.cloudMap, noise.volume, u, point);
  // T-467: the ground takes the layer map's light-function mask at every level (the slab's at Ultra too), so the ground
  // looks alike across levels; the fog volume's cells keep `shadowAt`.
  const shadow = cloudShadowNode(bake.cloudMap, u, positionWorld);
  // The sky cube (clouds.md section 9): the sky and the clouds, one face a frame; no PMREM, a box-filtered mip chain.
  const cube = new CubeRenderTarget(params.cubeSize, {
    generateMipmaps: true,
    type: HalfFloatType
  });
  const cubeCamera = new CubeCamera(1, 1e7, cube);
  const cubeScene = new Scene();
  const cubeSky = sky.secondMesh();
  const cubeDome = cubeLayer.mesh;
  const sh = createSkySh(cube.texture);
  // Faces rendered since the last bake: the SH runs once the six are current again.
  let facesSinceBake = 0;
  let shRuns = 0;
  const toSun = new Vector3();
  const size = new Vector2();
  const shadowBand: GroundShadowBand = { lower: 2, upper: 2.001 };
  const drift: Drift = { angle: 0, speed: 0 };
  const target: Drift = { angle: 0, speed: 0 };
  const offset = [0, 0];
  const faceOffset = new Float32Array(12).fill(Number.NaN);
  const bans: MutableSkyBans = {
    alphaLower: 0,
    alphaUpper: 0,
    depthInFog: 0,
    drawBans: false,
    drawBox: false,
    lower: 0,
    upper: 0
  };
  const classic = host.classicSky?.layers;
  const classicBox = classic?.box ?? true;
  const classicClouds = classic?.clouds ?? true;
  let current = params;
  // The last frame's clock (NaN: none yet) in a typed-array cell: a double stored in a closure variable is a new heap
  // number per frame (T-466, `docs/research/hud-allocation.md`).
  const clockCell = new Float64Array([Number.NaN]);
  /** The evolution's two phases, written in place each frame. */
  const phases: TwoPhase = { cycleA: 0, cycleB: 0, weightA: 0, weightB: 0 };
  let frame = 0;
  let bakes = 0;
  let cycleA = Number.NaN;
  let cycleB = Number.NaN;
  // The last baked shape and sun, so a bake runs only on a change.
  let bakedCoverage = Number.NaN;
  let bakedDensity = Number.NaN;
  let bakedThickness = Number.NaN;
  const bakedSun = new Vector3(Number.NaN, Number.NaN, Number.NaN);

  noise?.run(renderer);
  cubeCamera.coordinateSystem = renderer.coordinateSystem;
  cubeCamera.updateCoordinateSystem();
  cubeCamera.position.set(0, host.groundHeight + 2, 0);
  cubeCamera.updateMatrixWorld();
  cubeDome.renderOrder = dome.mesh.renderOrder;
  cubeDome.frustumCulled = false;
  cubeDome.position.copy(cubeCamera.position);
  cubeScene.add(cubeSky, cubeDome);
  scene.add(sky.mesh, dome.mesh);

  if (classic !== undefined) {
    classic.box = false;
    classic.clouds = false;
  }

  // The horizon's hue (`tintHue` of the sky-to-fog tint), 1 until the sky measures a lever-moved sun's horizon.
  const horizonHue: [number, number, number] = [1, 1, 1];
  const hueVector = new Vector3();

  /**
   * The horizon layer's sky-to-fog tint (T-460 fix, T-517 Part I): the layer paints the map's horizon (`Sky.fogColor`)
   * times this tint, so dusk clouds at the horizon warm with a lever-moved sun's sky; 1 at the mission's own sun.
   */
  const writeFogColour = (tint: readonly [number, number, number]) => {
    HORIZON_LAYER.tint.value.set(tint[0], tint[1], tint[2]);
  };

  writeFogColour([1, 1, 1]);

  /** The mission's sun colour with the look's saturation, written in place by `writeLight`. */
  const lookSun: [number, number, number] = [1, 1, 1];
  /** The `activeLook.version` the cloud light was last written for (-1: never). */
  let lookVersion = -1;

  /** Writes the anchored sun colours and ambient for the current sun (load and lighting changes only). */
  const writeLight = () => {
    // T-517 Part I: the clouds take the Modern look's sun (its saturation, `activeLook.sunSaturation`), as the ground
    // does (`scene-lighting.ts` `applySunColour`); the gain stays the clouds' own (`cloudLight`). With the mission's raw
    // colour swamp's blue moon (0.45, 0.4, 1) lit the clouds violet while its ground took the look's greyed sun.
    // spec: docs/modern-rendering/clouds.md#the-clouds-take-the-looks-sun-t-517-part-i
    saturatedInto(lookSun, host.missionSun.color, activeLook.sunSaturation, 1);
    lookVersion = activeLook.version;
    const base = anchoredSunColour(
      lookSun,
      missionSine,
      u.base.value / 1000,
      toSun.y
    );
    const top = anchoredSunColour(
      lookSun,
      missionSine,
      (u.base.value + u.thickness.value) / 1000,
      toSun.y
    );
    const ambient = anchoredAmbient(
      host.missionSun.ambient,
      missionSine,
      toSun.y
    );

    u.sunBase.value.set(...base);
    u.sunTop.value.set(...top);
    u.ambUp.value.set(...ambient.up);
    // T-460 fix: the side and down ambient take the horizon's hue (time-of-day-weather.md 2.3), so at a low sun the
    // bases warm with the horizon; exactly the mission's at its own sun (the hue is 1 there).
    u.ambSide.value.set(...ambient.side).multiply(hueVector.set(...horizonHue));
    u.ambDown.value.set(...ambient.down).multiply(hueVector.set(...horizonHue));
  };

  /** Re-bakes when the sun or a shape lever changed; re-renders every cube face after. */
  const bakeIfChanged = () => {
    const coverage =
      cloudsTuning.coverage < 0
        ? mapCoverage(host.map, 0.5)
        : cloudsTuning.coverage;
    const shapeChanged =
      coverage !== bakedCoverage ||
      cloudsTuning.density !== bakedDensity ||
      cloudsTuning.thickness !== bakedThickness;
    const sunChanged = !toSun.equals(bakedSun);

    if (!shapeChanged && !sunChanged) return;

    bakedCoverage = coverage;
    bakedDensity = cloudsTuning.density;
    bakedThickness = cloudsTuning.thickness;
    bakedSun.copy(toSun);
    bake.run(
      renderer,
      {
        coverage,
        density: cloudsTuning.density,
        thickness: cloudsTuning.thickness,
        toSun: [toSun.x, toSun.y, toSun.z]
      },
      shapeChanged
    );
    bakes += 1;
    writeLight();
    faceOffset.fill(Number.NaN);
    facesSinceBake = 0;
    skyMaps?.restart();
  };

  /** Reads the live levers into the uniforms (field stores; a changed value only). */
  const writeLevers = () => {
    // T-467: the map look's cloud light (a storm's dark undersides) scales both gains.
    u.ambientGain.value = cloudsTuning.ambientGain * activeLook.cloudLight;
    u.base.value = cloudsTuning.base;
    u.flash.value = cloudsTuning.flash;
    u.g0.value = cloudsTuning.phaseG0;
    u.g1.value = cloudsTuning.phaseG1;
    u.phaseMix.value = cloudsTuning.phaseMix;
    u.shadowStrength.value = cloudsTuning.shadowStrength;
    // The band from the bake's own density spread (`groundShadowBand`): its centre and half-width.
    groundShadowBand(bakedCoverage, cloudsTuning, shadowBand);
    setIfChanged(u.shadowEdge, (shadowBand.lower + shadowBand.upper) / 2);
    setIfChanged(u.shadowSoftness, (shadowBand.upper - shadowBand.lower) / 2);
    u.sigma.value = cloudsTuning.density * 0.01;
    u.skyAffect.value = cloudsTuning.skyAffect;
    u.steps.value =
      current.kind === 'layer-march'
        ? cloudsTuning.steps
        : cloudsTuning.steps * 2;
    u.sunGain.value = cloudsTuning.sunGain * activeLook.cloudLight;
    u.thickness.value = cloudsTuning.thickness;
  };

  /** Renders one cube face when the drift moved it by a texel since its last render (clouds.md section 9). */
  const renderCubeFace = () => {
    const face = frame % 6;
    // A cube texel is about 90 / size degrees; at 1.5 km that is this many tile units.
    const texel =
      (cloudsTuning.base * (Math.PI / 2 / current.cubeSize)) / TILE_METRES;
    const lastX = faceOffset[face * 2] ?? Number.NaN;
    const lastY = faceOffset[face * 2 + 1] ?? Number.NaN;

    if (
      !Number.isNaN(lastX) &&
      Math.abs(wrap((offset[0] ?? 0) - lastX + 0.5, 1) - 0.5) < texel &&
      Math.abs(wrap((offset[1] ?? 0) - lastY + 0.5, 1) - 0.5) < texel
    ) {
      return;
    }

    faceOffset[face * 2] = offset[0] ?? 0;
    faceOffset[face * 2 + 1] = offset[1] ?? 0;

    const previous = renderer.getRenderTarget();
    const previousFace = renderer.getActiveCubeFace();
    const previousLevel = renderer.getActiveMipmapLevel();
    const faceCamera = cubeCamera.children[face] as PerspectiveCamera;

    renderer.setRenderTarget(cube, face);
    renderer.render(cubeScene, faceCamera);
    renderer.setRenderTarget(previous, previousFace, previousLevel);
    facesSinceBake += 1;

    // The sky SH once the cube is whole after a bake (time-of-day-weather.md 1.4: per lighting change, not per frame).
    if (facesSinceBake === 6) {
      sh.run(renderer);
      shRuns += 1;
    }
  };

  return {
    /** The clouds' `lighting` contribution: the cloud shadow on the real-time sun term (clouds.md section 8). */
    contribution: {
      context: {
        /** The sun's colour times the cloud shadow at the fragment; any other light keeps its own. */
        getSunTerm: (
          colour: Node<'vec3'>,
          lightNode: { readonly light?: unknown }
        ) => (lightNode.light === sun ? colour.mul(shadow) : colour)
      },
      id: CLOUD_SHADOW_ID,
      slot: 'shadow'
    } satisfies LightingContribution,
    /** The sky cube texture (published as the `skyCube` frame input). */
    cubeTexture: cube.texture,
    /** What a test reads. */
    describe: () => ({
      bakes,
      cubeSize: current.cubeSize,
      drift: { angle: drift.angle, speed: drift.speed },
      kind: current.kind,
      mapSize: current.mapSize,
      offset: [offset[0], offset[1]],
      shRuns,
      sky: sky.describe(),
      ...(pixelMarch === undefined
        ? {}
        : { pixelMarch: pixelMarch.describe() }),
      ...(skyMaps === undefined
        ? {}
        : { skyMap: { rows: 16, size: 512, steps: current.marchSteps } })
    }),
    /** Frees everything, gives the Classic sky its box and layers back. */
    dispose: () => {
      dome.mesh.removeFromParent();
      cubeScene.clear();
      dome.dispose();
      cubeLayer.dispose();
      sh.dispose();
      skyMaps?.dispose();
      pixelMarch?.dispose();
      noise?.dispose();
      bake.dispose();
      host.fogTint?.([1, 1, 1]);
      writeFogColour([1, 1, 1]);
      sky.dispose();
      cube.dispose();

      if (classic !== undefined) {
        classic.box = classicBox;
        classic.clouds = classicClouds;
      }
    },
    /** Once per frame, before the render: sun, bake, wind, evolution, bans, the dome at the camera, one cube face. */
    frame: (state: Readonly<SkyFrame>) => {
      const lastSeconds = clockCell[0] ?? Number.NaN;
      const dt = Number.isNaN(lastSeconds)
        ? 0
        : Math.min(Math.max(state.seconds - lastSeconds, 0), 0.25);

      clockCell[0] = state.seconds;
      frame += 1;
      toSun.copy(sun.position).normalize();
      // T-517 Part G: a map whose look keeps the Classic painted sky box shows it under the clouds instead of the
      // atmosphere (the atmosphere still lights the clouds and fills the sky cube).
      if (classic !== undefined) classic.box = activeLook.classicSkyBox;
      sky.setOnScreen(!activeLook.classicSkyBox);
      sky.frame(toSun, skyLookParams.turbidity);
      writeLevers();
      bakeIfChanged();
      if (activeLook.version !== lookVersion) writeLight();
      u.toSun.value.copy(toSun);
      setIfChanged(u.shadowFade, smoothstep(0, 0.087, toSun.y));

      // The drift eases toward the gameplay wind and is integrated, never recomputed (clouds.md section 5).
      windTargetInto(
        state.windX,
        state.windY,
        state.windSpeed,
        cloudsTuning.speed,
        target
      );
      easeWindInto(drift, target, cloudsTuning.windEase, dt, drift);
      offset[0] = wrap(
        (offset[0] ?? 0) +
          (Math.cos(drift.angle) * drift.speed * dt) / TILE_METRES,
        1
      );
      offset[1] = wrap(
        (offset[1] ?? 0) +
          (Math.sin(drift.angle) * drift.speed * dt) / TILE_METRES,
        1
      );
      // The maps are read at `xz / tile + wind`, so a feature at map point `c` stands at `(c - wind) x tile`: the sampled
      // offset is the drift's negative, so clouds and their ground shadows move with the wind (T-450 final validator:
      // with `+offset` they moved upwind, measured by `modern-match.ts --mode drift`).
      u.wind.value.set(-offset[0], -offset[1]);

      twoPhaseInto(state.seconds, cloudsTuning.evolvePeriod, phases);

      u.weightA.value = phases.weightA;

      if (phases.cycleA !== cycleA) {
        cycleA = phases.cycleA;
        const [x, y] = jumpOffset(cycleA, 0);

        u.jumpA.value.set(x, y);
      }

      if (phases.cycleB !== cycleB) {
        cycleB = phases.cycleB;
        const [x, y] = jumpOffset(cycleB, 1);

        u.jumpB.value.set(x, y);
      }

      // The bans' profile at the camera's height (sky-state.ts `skyBansInto`, after `sky.cc:682-740`).
      skyBansInto(host.sky, camera.position, bans);
      const box = skyBox(host.sky.visibleDistance);

      // The horizon layer's profile (T-517 Part I): the same values the Classic sky writes, on a change only, so a
      // scene with no Classic sky still fades its clouds into the band.
      setHorizonBans(bans, box.half, box.sphereHeight);

      dome.mesh.position.copy(camera.position);
      // Inside the far plane (the maps' is the sky's visible distance, 500 m on world_1): the depth test still lets
      // only sky pixels pay, and the shell intersection does not depend on the dome's radius.
      dome.mesh.scale.setScalar(
        (0.9 * (perspective.far ?? DOME_RADIUS)) / DOME_RADIUS
      );
      renderer.getDrawingBufferSize(size);
      const fov = perspective.fov ?? 55;

      setIfChanged(
        u.pixelAngle,
        (2 * Math.tan((fov * Math.PI) / 360)) / Math.max(size.y, 1)
      );
      setIfChanged(u.texelMetres, TILE_METRES / current.mapSize);
      setIfChanged(u.tile, TILE_METRES);

      skyMaps?.frame(renderer, camera.position);
      pixelMarch?.frame(renderer, camera, size);
      renderCubeFace();
    },
    /** Live resources: maps, the cube, the dome, the sky. */
    ownedResources: () => 6,
    /** The level now. */
    params: () => current,
    /** Resolves once the sky compiled and anchored. */
    ready: sky.ready,
    shadowAt,
    /** The sky's nine SH coefficients, a storage buffer of `vec4` (published as the `skySH` frame input). */
    skySh: sh.coefficients,
    /** A level change within the same technique (none today: every level is its own technique). */
    update: (next: CloudsParams): Error | undefined => {
      if (next.kind !== current.kind)
        return new Error('a technique change replaces the clouds');

      current = next;

      return undefined;
    }
  };
};

/** The built clouds: the success value of {@link createClouds}. */
export type Clouds = ReturnType<typeof createClouds>;
