// The Modern particle path and the map's weather at a Particle quality level (T-465, quality-tiers.md "Particles and
// weather", time-of-day-weather.md section 4). `classic` builds nothing and touches no material: every particle layer
// draws as the original's (`particle-layer.ts`), the map's `Precipitation` as T-196 ported it, the strikes as T-203.
// Above it:
//
// - **Marked particle layers** (`particle-mark.ts`) are re-dressed once per level change (and swept for new layers every
//   60 frames): inverse-alpha particles (smoke, dust) lit by the scene's ambient and sun colours relative to the
//   mission's (so the mission's own frame keeps the original's look and a moved sun darkens or tints them); every
//   particle soft against the pre-pass depth (Medium up: `alpha x clamp( ( scene z - particle z ) / d )`). They stay
//   fogged by T-455's mark; which particles feed bloom is the local lights phase's emissive output (`emits`).
// - **Extra GPU particles** (`embers.ts`): sparks over each additive layer, a share of the pool per level.
// - **Snow** uses the mission pool with the flake shader and soft contact where depth is available.
// - **Liquid rain**: Low the composite (`rain.ts`), Medium and High the map's rule as streaks
//   at the level's count in a 40 m box (built by the scene through `RainHost`), High the splashes, Ultra both and the
//   far composite sheet; ripple stamps into the water's ripple field (`pipeline.liquids.stamp`), uniform over the box,
//   as rain falls uniformly.
// - **Lightning flashes** on a storm map: each strike (`flash-events.ts`, noted by `renderer/lightning.ts`) starts the
//   flash envelope of time-of-day-weather.md 4.4; option (d), the uniform lift, at every level: the ambient light, the
//   lit particles and the rain brighten by `flashGain x envelope`. The flash map and the flash lights are not built
//   (quality-tiers.md "As built").
// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
import {
  cameraFar,
  cameraNear,
  float,
  perspectiveDepthToViewZ,
  positionView,
  screenUV,
  uniform,
  vec3,
  vec4
} from 'three/tsl';
import {
  type Color,
  type Material,
  type Node,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
  type TextureNode,
  Vector3,
  Vector4,
  type WebGPURenderer
} from 'three/webgpu';

import type { PipelineStage } from '../../pipeline.ts';
import type { EmissionClass } from '../emissive/emissive-decisions.ts';
import type { LocalLightSink } from '../local-lights/pool.ts';

import {
  createEmbers,
  type Embers,
  EMBERS_PER_LAYER,
  emberUniforms
} from './embers.ts';
import { flashEvents } from './flash-events.ts';
import { createFlashMap, FLASH_SLOTS, type FlashMap } from './flash-map.ts';
import { modernParticleMarkOf, type ParticleMark } from './particle-mark.ts';
import {
  CLASSIC_PARTICLES,
  emberCount,
  flashEnvelope,
  type ParticleSetup,
  particleTuning,
  RAIN_BOX
} from './particle-params.ts';
import { playerSprayColour } from './player-spray.ts';
import { createRainComposite, createRainSplashes } from './rain.ts';
import { weatherStageNode, weatherStageUniforms } from './weather-stage.ts';

/** What the feature reads from the pipeline. */
export type ParticlesContext = {
  /** Adds the weather's screen stage (`scene` slot, after the scene stage). */
  readonly addStage: (stage: PipelineStage) => Error | undefined;
  /** The scene's ambient light (the flash lifts its intensity; its colour lights the particles). */
  readonly ambient: { readonly color: Color; intensity: number };
  readonly camera: PerspectiveCamera;
  readonly inputs: {
    readonly get: (
      name: 'prePassDepth' | 'prePassNormal' | 'skyCube'
    ) => unknown;
  };
  /** The local lights' submissions (T-463): the flash lights go in as `lightning` (its reserved slots). */
  readonly localLights?: LocalLightSink;
  /** Removes the weather's stage. */
  readonly removeStage: (id: string) => Error | undefined;
  readonly renderer: WebGPURenderer;
  readonly scene: Scene;
  /** Adds a ripple stamp to the water's ripple field (scene metres); false when it has none or is full. */
  readonly stamp: (
    x: number,
    z: number,
    radius: number,
    strength: number
  ) => boolean;
  /** The sun light's colour. */
  readonly sunColour: Color;
};

/** A map's rain as the scene hands it over. */
export type RainHost = {
  /** `HeavyRain`'s fall speed in metres a second (`maxSpeed` per 32 ms tick). */
  readonly fallSpeed: number;
  /** Draws the map's rain in a mode: the original's, none (the composite replaces it), or Modern streaks. */
  readonly setMode: (mode: RainMode) => Error | undefined;
};

/** How the scene's own rain is drawn at a level (the scene owns the `Precipitation` objects, T-196). */
export type RainMode =
  | {
      readonly colour: Node<'vec3'>;
      readonly drops: number;
      readonly kind: 'streaks';
      readonly opacity: Node<'float'>;
      /** The view angle of one pixel's height, so a streak stays about a pixel wide at any distance. */
      readonly pixelAngle: Node<'float'>;
      readonly width: Node<'float'>;
    }
  | { readonly kind: 'classic' }
  | { readonly kind: 'hidden' };

/** Modern flake presentation over the original atlas. Classic restores the recovered quad. */
export type SnowLook = {
  readonly contact: Node<'float'>;
  readonly powderGrainSize: Node<'float'>;
  readonly powderLifetime: Node<'float'>;
  readonly powderLift: Node<'float'>;
  readonly powderOpacity: Node<'float'>;
  readonly powderSpread: Node<'float'>;
  readonly powderWindResponse: Node<'float'>;
  readonly sizeSpread: Node<'float'>;
  readonly sway: Node<'float'>;
};

/** The weather stage's id. */
export const WEATHER_STAGE = 'weather';

/** A flash light's height over the strike point (the cloud base it comes from) and its reach, metres (4.4: `r1` 2 km). */
const FLASH_LIGHT = { cutoff: 2000, height: 150 } as const;

/** "Reduce flashing" (D10): the lift's cap and the smooth pulse's length in seconds. */
const REDUCED = { cap: 0.08, pulse: 0.4 } as const;

/** Frames between two sweeps for new particle layers while a Modern level is on. */
const SWEEP_FRAMES = 60;

/** Writes a float uniform only when its value changes (T-466: a store is a heap number per frame, T-340). */
const setIfChanged = (node: { value: number }, value: number) => {
  if (node.value !== value) node.value = value;
};
/** One re-dressed material's own nodes, put back at `classic`. */
type Kept = {
  readonly colorNode: Node | null;
  readonly positionNode: Node | null;
};

/** The ripple a raindrop stamps: radius and strength (look values, T-465). */
const DROP_RIPPLE = { radius: 0.35, strength: 0.25 } as const;

/** A small counter-based generator for the CPU-side stamps (the same frames give the same stamps). */
const stampRandom = (state: { value: number }) => {
  state.value =
    (Math.imul(state.value ^ (state.value >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>>
    0;

  return state.value / 4_294_967_296;
};

/** Creates the feature; it builds nothing until a Modern level is set. */
// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
export const createParticles = (context: ParticlesContext) => {
  const { ambient, camera, inputs, renderer, scene, sunColour } = context;
  let setup: ParticleSetup = CLASSIC_PARTICLES;
  let rain: RainHost | undefined;
  const snow = new Set<(look?: SnowLook) => void>();
  const powderGrainSize = uniform(particleTuning.snowPowderGrainSize);
  const powderLifetime = uniform(particleTuning.snowPowderLifetime);
  const powderLift = uniform(particleTuning.snowPowderLift);
  const powderOpacity = uniform(particleTuning.snowPowderOpacity);
  const powderSpread = uniform(particleTuning.snowPowderSpread);
  const powderWindResponse = uniform(particleTuning.snowPowderWindResponse);
  const sizeSpread = uniform(particleTuning.snowSizeSpread);
  const sway = uniform(particleTuning.snowSway);
  let depth: TextureNode | undefined;
  const kept = new Map<Material, Kept>();
  let seen = new WeakSet<Material>();
  const embers = new Map<ParticleMark, Embers>();
  const emberClasses = new Map<ParticleMark, 'none' | EmissionClass>();
  /** Runs one ember layer's frame (made once: a `for...of` over the map made an iterator per frame, T-466). */
  const frameEmber = (made: { frame: (renderer: WebGPURenderer) => void }) => {
    made.frame(renderer);
  };
  let composite: ReturnType<typeof createRainComposite> | undefined;
  let splashes: ReturnType<typeof createRainSplashes> | undefined;
  let frames = 0;
  // The last frame's clock (`[0]`, -1 before the first) and the flashes' reduction this frame (`[1]`: the lift's over the
  // raw envelope, 0 without a flash, for `flashes()`) in typed-array cells: a double
  // stored in a closure variable is a new heap number per frame (T-466, `docs/research/hud-allocation.md`).
  const frameCells = new Float64Array([-1, 0]);
  /** The map has a `Lightning` (`attachStorm`). */
  let storm = false;
  let flashMap: FlashMap | undefined;
  let stageBuilt = false;
  /** The fog gain last handed to the fog (`setFogGain`). */
  let fogGain = 0;
  /** The hook the stack sets: the rain's near-ground fog gain into the Modern fog. */
  let setFogGain: ((gain: number) => void) | undefined;
  /** Per strike slot, the envelope this frame (the lift, the lights and the map read it). */
  const envelopes = new Float32Array(flashEvents.recent.length);
  const stampState = { value: 0x1965 };
  const eye = new Vector3();

  // The live look values, written each frame from the levers and the flash.
  // The clock (`x`) and the flash lift (`y`) live in a `Vector4` field: a double stored into a node's tagged `value`
  // property is a new heap number per frame (T-340, T-466).
  const frameValues = new Vector4();
  const frameUniform = uniform(frameValues);
  const seconds = frameUniform.x;
  const impactLift = uniform(particleTuning.playerImpactLift);
  const playerSprayScale = uniform(particleTuning.playerSprayScale);
  const softDistance = uniform(1);
  const flashLift = frameUniform.y;
  const sunShare = uniform(particleTuning.litSunShare);
  const rainOpacity = uniform(particleTuning.rainOpacity);
  const rainWidth = uniform(particleTuning.rainWidth);
  const pixelAngle = uniform(0.001);
  // The mission's light (ambient + sun share), captured when a level is built: the lit particles are relative to it.
  const reference = uniform(new Vector3(1, 1, 1));
  // The lights' colours, read each frame (the `sky` levers move them); `Color` uniforms are vec3 in TSL.
  const ambientNode = uniform(ambient.color) as unknown as Node<'vec3'>;
  const sunNode = uniform(sunColour) as unknown as Node<'vec3'>;
  const light = ambientNode.add(sunNode.mul(sunShare));
  const relativeLight = light
    .div(vec3(reference).max(1e-3))
    .mul(flashLift.add(1))
    .clamp(0, 3);
  // The rain's colour: a light grey (`HeavyRain`'s white texel at the original's opacity) lit the same way.
  const rainColour = vec3(0.62, 0.65, 0.7).mul(relativeLight);
  let baseAmbient = ambient.intensity;

  /** The soft fade of a fragment against the pre-pass depth. */
  const softFade = (sceneDepth: TextureNode) => {
    const sceneZ = perspectiveDepthToViewZ(
      sceneDepth.sample(screenUV).r,
      cameraNear,
      cameraFar
    ).negate();

    return sceneZ
      .sub(positionView.z.negate())
      .div(softDistance.max(1e-3))
      .clamp(0, 1);
  };

  /** Supplies the shared shader inputs when a snowfall attaches or the pre-pass changes. */
  const snowLook = (): SnowLook | undefined =>
    setup.level === 'classic'
      ? undefined
      : {
          contact:
            depth === undefined || setup.soft === 0
              ? float(1)
              : softFade(depth),
          powderGrainSize,
          powderLifetime,
          powderLift,
          powderOpacity,
          powderSpread,
          powderWindResponse,
          sizeSpread,
          sway
        };

  /** Re-dresses one marked material for the current level. */
  const dress = (material: Material, mark: ParticleMark) => {
    const nodeMaterial = material as Material & {
      colorNode: Node | null;
      positionNode: Node | null;
    };

    if (nodeMaterial.colorNode === null) return;
    if (!kept.has(material))
      kept.set(material, {
        colorNode: nodeMaterial.colorNode,
        positionNode: nodeMaterial.positionNode
      });

    const own = kept.get(material)?.colorNode as Node<'vec4'>;
    if (mark.spray !== undefined) {
      if (mark.spray.lift !== undefined && nodeMaterial.positionNode !== null) {
        nodeMaterial.positionNode = (
          nodeMaterial.positionNode as Node<'vec3'>
        ).add(vec3(0, mark.spray.lift.mul(impactLift), 0));
      }
      const ink = playerSprayColour(
        mark.spray.shape,
        mark.spray.tint,
        playerSprayScale,
        relativeLight
      );
      // Shallow contact needs a centimetre-scale fade, including when the generic smoke fade spans metres.
      nodeMaterial.colorNode =
        depth !== undefined && setup.soft > 0
          ? vec4(ink.rgb, ink.a.mul(softFade(depth).mul(16).min(1)))
          : ink;
      material.needsUpdate = true;
      return;
    }
    const rgb =
      setup.lit && mark.blend === 'inverse-alpha'
        ? own.rgb.mul(relativeLight)
        : own.rgb;
    const alpha =
      depth !== undefined && setup.soft > 0
        ? own.a.mul(softFade(depth))
        : own.a;

    nodeMaterial.colorNode = vec4(rgb, alpha);
    material.needsUpdate = true;

    const emission = mark.emission;

    // Embers attach strictly to additive `fire` layers, never smoke, mist, bubbles, plumes or trails (T-517).
    if (
      setup.gpuExtra > 0 &&
      mark.blend === 'additive' &&
      emission === 'fire' &&
      !embers.has(mark)
    ) {
      const count = Math.max(
        64,
        ((emberCount(setup.gpuExtra) / 16 / 64) | 0) * 64
      );
      const emberSoft =
        depth !== undefined && setup.soft > 0
          ? softFade(depth).mul(4).min(1)
          : undefined;
      const made = createEmbers(
        mark,
        Math.min(EMBERS_PER_LAYER, count),
        emberSoft
      );

      embers.set(mark, made);
      emberClasses.set(mark, emission);
      scene.add(made.mesh);
    }
  };

  /** Dresses one material not yet seen at this level. */
  const visitMaterial = (material: Material) => {
    if (seen.has(material)) return;
    seen.add(material);

    const mark = modernParticleMarkOf(material);

    if (mark !== undefined) dress(material, mark);
  };

  /**
   * The sweep's visitor, made once: the sweep runs every {@link SWEEP_FRAMES} frames, and a closure and a one-element
   * array per object per sweep were its allocation (T-465 unverified, T-466).
   */
  const visitObject = (object: Object3D) => {
    const owned = (object as { material?: Material | Material[] }).material;

    if (owned === undefined) return;
    if (!Array.isArray(owned)) {
      visitMaterial(owned);

      return;
    }

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop makes no iterator on the frame path (T-466)
    for (let index = 0; index < owned.length; index += 1) {
      const material = owned[index];

      if (material !== undefined) visitMaterial(material);
    }
  };

  /** Walks the scene for marked materials not yet dressed at this level. */
  const sweep = () => {
    scene.traverse(visitObject);
  };

  /** Puts every material back, frees the sparks and the rain parts, and gives the scene its own rain. */
  const undress = () => {
    for (const [material, own] of kept) {
      const nodeMaterial = material as Material & {
        colorNode: Node | null;
        positionNode: Node | null;
      };

      nodeMaterial.colorNode = own.colorNode;
      nodeMaterial.positionNode = own.positionNode;
      material.needsUpdate = true;
    }

    kept.clear();
    seen = new WeakSet();
    for (const made of embers.values()) {
      made.mesh.removeFromParent();
      made.dispose();
    }

    embers.clear();
    emberClasses.clear();
    for (const part of [composite, splashes]) {
      if (part === undefined) continue;
      for (const mesh of 'meshes' in part ? part.meshes : [part.mesh])
        mesh.removeFromParent();
      part.dispose();
    }

    composite = undefined;
    splashes = undefined;
    ambient.intensity = baseAmbient;
    if (stageBuilt) context.removeStage(WEATHER_STAGE);
    stageBuilt = false;
    flashMap?.dispose();
    flashMap = undefined;
    if (fogGain !== 0) setFogGain?.(0);
    fogGain = 0;
  };

  /**
   * Builds the weather's screen stage over the pre-pass, when the level asks for something it draws: wet ground and
   * puddles on a rain map, the flash map's light on a storm map.
   */
  const buildStage = () => {
    const normal = inputs.get('prePassNormal') as TextureNode | undefined;
    const wet = setup.wet && rain !== undefined;
    const puddles = rain === undefined ? null : setup.puddles;

    if (storm && setup.flashMap > 0) flashMap = createFlashMap(setup.flashMap);
    if (depth === undefined || normal === undefined) return undefined;
    if (!wet && puddles === null && flashMap === undefined) return undefined;

    const sky = inputs.get('skyCube') as TextureNode | undefined;
    const parts = {
      depth,
      normal,
      puddles,
      wet,
      ...(flashMap === undefined ? {} : { flash: flashMap }),
      ...(sky === undefined ? {} : { sky })
    };
    const failure = context.addStage({
      /** The weather over the scene's colour. */
      build: (previous: Node) => weatherStageNode(previous, parts),
      enabled: true,
      id: WEATHER_STAGE,
      order: 10,
      slot: 'scene'
    });

    stageBuilt = failure === undefined;

    return failure;
  };

  /** Builds the rain parts of the level over the attached host. */
  const buildRain = () => {
    if (rain === undefined) return undefined;

    const look = { colour: rainColour, opacity: rainOpacity, seconds };

    if (setup.rain === 'classic') return rain.setMode({ kind: 'classic' });
    if (setup.rain === 'composite' || setup.rain === 'streaks+far') {
      composite = createRainComposite(
        look,
        rain.fallSpeed,
        setup.rain === 'composite' ? 'all' : 'far'
      );
      scene.add(...composite.meshes);
    }

    if (setup.splashes > 0 && depth !== undefined) {
      splashes = createRainSplashes(
        look,
        depth,
        inputs.get('prePassNormal') as TextureNode | undefined,
        setup.splashes
      );
      scene.add(splashes.mesh);
    }

    return setup.drops > 0
      ? rain.setMode({
          colour: rainColour,
          drops: setup.drops,
          kind: 'streaks',
          opacity: rainOpacity,
          pixelAngle,
          width: rainWidth
        })
      : rain.setMode({ kind: 'hidden' });
  };

  /** Builds `next` over the scene (Classic: puts everything back). */
  const build = (next: ParticleSetup) => {
    undress();
    setup = next;
    if (next.level === 'classic') {
      rain?.setMode({ kind: 'classic' });
      for (const setLook of snow) setLook();

      return undefined;
    }

    depth = inputs.get('prePassDepth') as TextureNode | undefined;
    for (const setLook of snow) setLook(snowLook());
    baseAmbient = ambient.intensity;
    reference.value.set(
      ambient.color.r + sunColour.r * particleTuning.litSunShare,
      ambient.color.g + sunColour.g * particleTuning.litSunShare,
      ambient.color.b + sunColour.b * particleTuning.litSunShare
    );
    sweep();

    return buildRain() ?? buildStage();
  };

  /**
   * Each strike's envelope now into {@link envelopes}, and their sum (capped at 1.5). `holdStrike` holds the latest
   * strike at its peak (30 ms after it began); "Reduce flashing" makes each strike one smooth pulse (D10).
   */
  const flashNow = (now: number) => {
    let latest = -1;

    for (let index = 0; index < flashEvents.recent.length; index += 1) {
      const begun = flashEvents.recent[index]?.begun ?? -1;

      if (
        begun >= 0 &&
        (latest < 0 || begun > (flashEvents.recent[latest]?.begun ?? -1))
      )
        latest = index;
    }

    let sum = 0;

    for (let index = 0; index < flashEvents.recent.length; index += 1) {
      const strike = flashEvents.recent[index];
      let value = 0;

      if (strike !== undefined && strike.begun >= 0) {
        const held = particleTuning.holdStrike;
        const t = held ? 0.03 : now - strike.begun;

        if (held && index !== latest) value = 0;
        else if (particleTuning.reduceFlashing)
          value =
            t >= 0 && t < REDUCED.pulse
              ? Math.sin((Math.PI * t) / REDUCED.pulse)
              : 0;
        else value = flashEnvelope(strike.renderTimes, t);
      }

      envelopes[index] = value;
      sum += value;
    }

    return Math.min(sum, 1.5);
  };

  return {
    /** Hands the feature the map's rain; returns the detach (which gives the scene its own rain back). */
    attachRain: (host: RainHost) => {
      rain = host;
      if (setup.level !== 'classic') build(setup);

      return () => {
        if (rain === host) {
          host.setMode({ kind: 'classic' });
          rain = undefined;
        }
      };
    },
    /** Attaches one flake pool independently of liquid weather objects in the same mission. */
    attachSnow: (setLook: (look?: SnowLook) => void) => {
      snow.add(setLook);
      setLook(snowLook());
      return () => {
        snow.delete(setLook);
        setLook();
      };
    },
    /** Tells the feature the map has a `Lightning` (a storm map); returns the detach. */
    attachStorm: () => {
      storm = true;
      if (setup.level !== 'classic') build(setup);

      return () => {
        storm = false;
      };
    },
    /** What the level built now. */
    describe: () => {
      const embersByClass = { fire: 0, none: 0, plume: 0, smoke: 0, trail: 0 };

      for (const [mark, made] of embers) {
        embersByClass[emberClasses.get(mark) ?? 'none'] += made.count;
      }

      return {
        dressed: kept.size,
        embers: [...embers.values()].reduce((sum, made) => sum + made.count, 0),
        embersByClass,
        flash: frameValues.y,
        flashMap: flashMap?.size ?? 0,
        level: setup.level,
        // A map without `Precipitation` attaches no host: its weather builds no rain at any level.
        rain: rain === undefined ? 'none' : setup.rain,
        snow: snow.size,
        softDepth: depth !== undefined && setup.soft > 0,
        splashes: splashes === undefined ? 0 : setup.splashes,
        storm,
        weatherStage: stageBuilt
      };
    },
    /** Frees what this part created. */
    dispose: () => {
      undress();
      rain?.setMode({ kind: 'classic' });
      rain = undefined;
      for (const setLook of snow) setLook();
      snow.clear();
      flashEvents.reset();
    },
    /**
     * Dresses the marked layers the scene holds now, at once instead of at the next sweep (every {@link SWEEP_FRAMES}
     * frames): the match calls it once its combat effects are in the scene and before its warm-up draws, so the warm-up
     * compiles the dressed programs play draws, not the undressed ones a later sweep replaces (T-552, measured: five
     * weapon particle layers compiled at the first shot and explosion after the first sweep in play). Classic: nothing.
     */
    // spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
    dressNow: () => {
      if (setup.level !== 'classic') sweep();
    },
    /**
     * The live strike flashes this frame for the fog volume (T-462, `weather.flashInFogVolume`): calls `visit` per
     * recent strike with its end point (scene axes), its envelope times the reduction, and the flash colour. Reads the
     * feature's own rings; allocates nothing.
     */
    flashes: (
      visit: (
        index: number,
        x: number,
        y: number,
        z: number,
        value: number,
        colour: Color
      ) => void
    ) => {
      for (let index = 0; index < flashEvents.recent.length; index += 1) {
        const strike = flashEvents.recent[index];

        visit(
          index,
          strike?.point[0] ?? 0,
          strike?.point[1] ?? 0,
          strike?.point[2] ?? 0,
          (envelopes[index] ?? 0) * (frameCells[1] ?? 0),
          weatherStageUniforms.flashColour.value
        );
      }
    },
    /** Once a frame, before the scene pass: the levers, the flash lift, the sparks, the rain's sheets and stamps. */
    frame: () => {
      if (setup.level === 'classic') return;

      const now = performance.now() / 1000;
      const lastNow = frameCells[0] ?? -1;
      const dt = lastNow < 0 ? 0 : Math.min(now - lastNow, 0.1);

      frameCells[0] = now;
      frameValues.x = now % 3600;
      if (particleTuning.strikeNow) {
        particleTuning.strikeNow = false;
        flashEvents.note(now, flashEvents.count);
      }

      const envelope = flashNow(now);
      const lift = particleTuning.reduceFlashing
        ? Math.min(envelope * particleTuning.flashGain, REDUCED.cap)
        : envelope * particleTuning.flashGain;
      // The map and the lights take the same reduction as the lift.
      const scale =
        envelope > 0 ? lift / (envelope * particleTuning.flashGain || 1) : 0;

      frameCells[1] = storm ? scale : 0;

      frameValues.y = lift;
      ambient.intensity = baseAmbient * (1 + lift);

      if (storm) {
        camera.getWorldPosition(eye);
        let lights = 0;

        for (let index = 0; index < flashEvents.recent.length; index += 1) {
          const strike = flashEvents.recent[index];
          const value = (envelopes[index] ?? 0) * scale;

          if (index < FLASH_SLOTS)
            flashMap?.flash(
              index,
              strike?.point[0] ?? 0,
              strike?.point[2] ?? 0,
              value
            );
          if (
            value > 0 &&
            strike !== undefined &&
            lights < setup.flashLights &&
            context.localLights?.active === true
          ) {
            const colour = weatherStageUniforms.flashColour.value;

            context.localLights.submit(
              'lightning',
              strike.point[0] ?? 0,
              (strike.point[1] ?? 0) + FLASH_LIGHT.height,
              strike.point[2] ?? 0,
              FLASH_LIGHT.cutoff,
              colour.r,
              colour.g,
              colour.b,
              value * particleTuning.flashLightIntensity
            );
            lights += 1;
          }
        }

        if (flashMap !== undefined) {
          flashMap.origin.set(eye.x, eye.z);
          flashMap.run(renderer, envelope > 0);
        }
      }

      // Each uniform is written only on a change: a double stored into a uniform's tagged `value` is a new heap number,
      // and these follow levers that rarely move (T-340, T-466).
      setIfChanged(weatherStageUniforms.flashGain, particleTuning.flashMapGain);
      setIfChanged(
        weatherStageUniforms.puddleCoverage,
        particleTuning.puddleCoverage
      );
      setIfChanged(weatherStageUniforms.wetness, particleTuning.wetness);

      const nextFog =
        rain !== undefined && setup.rain !== 'classic'
          ? particleTuning.rainFogGain
          : 0;

      if (nextFog !== fogGain) {
        fogGain = nextFog;
        setFogGain?.(nextFog);
      }
      setIfChanged(impactLift, particleTuning.playerImpactLift);
      setIfChanged(playerSprayScale, particleTuning.playerSprayScale);
      setIfChanged(softDistance, setup.soft * particleTuning.softDistance);
      setIfChanged(sunShare, particleTuning.litSunShare);
      setIfChanged(rainOpacity, particleTuning.rainOpacity);
      setIfChanged(powderGrainSize, particleTuning.snowPowderGrainSize);
      setIfChanged(powderLifetime, particleTuning.snowPowderLifetime);
      setIfChanged(powderLift, particleTuning.snowPowderLift);
      setIfChanged(powderOpacity, particleTuning.snowPowderOpacity);
      setIfChanged(powderSpread, particleTuning.snowPowderSpread);
      setIfChanged(powderWindResponse, particleTuning.snowPowderWindResponse);
      setIfChanged(sizeSpread, particleTuning.snowSizeSpread);
      setIfChanged(sway, particleTuning.snowSway);
      setIfChanged(rainWidth, particleTuning.rainWidth);
      setIfChanged(
        pixelAngle,
        (2 * Math.tan((camera.fov * Math.PI) / 360)) /
          Math.max(1, renderer.domElement.height)
      );
      setIfChanged(emberUniforms.dt, dt);
      emberUniforms.frame.value = (emberUniforms.frame.value + 1) % 65_536;
      setIfChanged(emberUniforms.emissiveCap, particleTuning.emberEmissiveCap);
      setIfChanged(
        emberUniforms.emissiveGain,
        particleTuning.emberEmissiveGain
      );
      setIfChanged(emberUniforms.gravity, particleTuning.emberGravity);
      setIfChanged(emberUniforms.life, particleTuning.emberLife);
      setIfChanged(emberUniforms.maxPixels, particleTuning.emberMaxPixels);
      setIfChanged(emberUniforms.maxSize, particleTuning.emberMaxSize);
      setIfChanged(emberUniforms.pixelAngle, pixelAngle.value);
      setIfChanged(emberUniforms.rate, particleTuning.emberRate);
      setIfChanged(emberUniforms.size, particleTuning.emberSize);
      setIfChanged(emberUniforms.speed, particleTuning.emberSpeed);

      embers.forEach(frameEmber);
      composite?.follow(camera);

      if (rain !== undefined && setup.rippleStamps > 0) {
        camera.getWorldPosition(eye);
        for (let index = 0; index < setup.rippleStamps; index += 1) {
          const x = eye.x + (stampRandom(stampState) - 0.5) * RAIN_BOX;
          const z = eye.z + (stampRandom(stampState) - 0.5) * RAIN_BOX;

          if (!context.stamp(x, z, DROP_RIPPLE.radius, DROP_RIPPLE.strength))
            break;
        }
      }

      frames += 1;
      if (frames >= SWEEP_FRAMES) {
        frames = 0;
        sweep();
      }
    },
    /**
     * Whether the additive pass may draw at half resolution: the particles fade against the pre-pass depth (Medium up
     * with `particles.soft`), so an occluded fragment adds nothing without a depth test; `particles.fullResAdditive`
     * keeps it whole (dev A/B).
     */
    halfAdditive: () =>
      depth !== undefined && setup.soft > 0 && !particleTuning.fullResAdditive,
    /** GPU buffers and meshes owned now. */
    ownedResources: () =>
      embers.size +
      (composite === undefined ? 0 : 1) +
      (splashes === undefined ? 0 : 1),
    /** Applies a level at a frame boundary; the same level changes nothing. A pre-pass change rebuilds. */
    set: (next: ParticleSetup): Error | undefined => {
      const nextDepth =
        next.level === 'classic'
          ? undefined
          : (inputs.get('prePassDepth') as TextureNode | undefined);

      if (sameSetup(next, setup) && nextDepth === depth) return undefined;

      return build(next);
    },
    /** The stack's hook for the rain's near-ground fog gain (time-of-day-weather.md 4.3). */
    setFogGainHook: (hook: (gain: number) => void) => {
      setFogGain = hook;
    }
  };
};

/** Whether two setups build the same thing. */
const sameSetup = (a: ParticleSetup, b: ParticleSetup) =>
  a.level === b.level &&
  a.soft === b.soft &&
  a.lit === b.lit &&
  a.gpuExtra === b.gpuExtra &&
  a.rain === b.rain &&
  a.drops === b.drops &&
  a.splashes === b.splashes &&
  a.rippleStamps === b.rippleStamps &&
  a.flashMap === b.flashMap;

/** A pipeline's particle feature. */
export type Particles = ReturnType<typeof createParticles>;
