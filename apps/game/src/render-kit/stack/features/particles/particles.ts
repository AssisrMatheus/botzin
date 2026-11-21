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
// - **Rain** on a map with `Precipitation`: Low the composite (`rain.ts`), Medium and High the map's rule as streaks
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
  type WebGPURenderer
} from 'three/webgpu';

import {
  createEmbers,
  type Embers,
  EMBERS_PER_LAYER,
  emberUniforms
} from './embers.ts';
import { flashEvents } from './flash-events.ts';
import { modernParticleMarkOf, type ParticleMark } from './particle-mark.ts';
import {
  CLASSIC_PARTICLES,
  emberCount,
  flashEnvelope,
  type ParticleSetup,
  particleTuning,
  RAIN_BOX
} from './particle-params.ts';
import { createRainComposite, createRainSplashes } from './rain.ts';

/** What the feature reads from the pipeline. */
export type ParticlesContext = {
  /** The scene's ambient light (the flash lifts its intensity; its colour lights the particles). */
  readonly ambient: { readonly color: Color; intensity: number };
  readonly camera: PerspectiveCamera;
  readonly inputs: {
    readonly get: (name: 'prePassDepth' | 'prePassNormal') => unknown;
  };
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
      readonly width: Node<'float'>;
    }
  | { readonly kind: 'classic' }
  | { readonly kind: 'hidden' };

/** Frames between two sweeps for new particle layers while a Modern level is on. */
const SWEEP_FRAMES = 60;

/** One re-dressed material's own nodes, put back at `classic`. */
type Kept = { readonly colorNode: Node | null };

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
  let depth: TextureNode | undefined;
  const kept = new Map<Material, Kept>();
  let seen = new WeakSet<Material>();
  const embers = new Map<ParticleMark, Embers>();
  let composite: ReturnType<typeof createRainComposite> | undefined;
  let splashes: ReturnType<typeof createRainSplashes> | undefined;
  let frames = 0;
  let lastNow = -1;
  const stampState = { value: 0x1965 };
  const eye = new Vector3();

  // The live look values, written each frame from the levers and the flash.
  const seconds = uniform(0);
  const softDistance = uniform(1);
  const flashLift = uniform(0);
  const sunShare = uniform(particleTuning.litSunShare);
  const rainOpacity = uniform(particleTuning.rainOpacity);
  const rainWidth = uniform(particleTuning.rainWidth);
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

  /** Re-dresses one marked material for the current level. */
  const dress = (material: Material, mark: ParticleMark) => {
    const nodeMaterial = material as Material & {
      colorNode: Node | null;
    };

    if (nodeMaterial.colorNode === null) return;
    if (!kept.has(material))
      kept.set(material, { colorNode: nodeMaterial.colorNode });

    const own = kept.get(material)?.colorNode as Node<'vec4'>;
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

    if (setup.gpuExtra > 0 && mark.blend === 'additive' && !embers.has(mark)) {
      const count = Math.max(
        64,
        ((emberCount(setup.gpuExtra) / 16 / 64) | 0) * 64
      );
      const made = createEmbers(mark, Math.min(EMBERS_PER_LAYER, count));

      embers.set(mark, made);
      scene.add(made.mesh);
    }
  };

  /** Walks the scene for marked materials not yet dressed at this level. */
  const sweep = () => {
    scene.traverse((object: Object3D) => {
      const owned = (object as { material?: Material | Material[] }).material;

      if (owned === undefined) return;

      for (const material of Array.isArray(owned) ? owned : [owned]) {
        if (seen.has(material)) continue;
        seen.add(material);

        const mark = modernParticleMarkOf(material);

        if (mark !== undefined) dress(material, mark);
      }
    });
  };

  /** Puts every material back, frees the sparks and the rain parts, and gives the scene its own rain. */
  const undress = () => {
    for (const [material, own] of kept) {
      const nodeMaterial = material as Material & { colorNode: Node | null };

      nodeMaterial.colorNode = own.colorNode;
      material.needsUpdate = true;
    }

    kept.clear();
    seen = new WeakSet();
    for (const made of embers.values()) {
      made.mesh.removeFromParent();
      made.dispose();
    }

    embers.clear();
    for (const part of [composite, splashes]) {
      if (part === undefined) continue;
      for (const mesh of 'meshes' in part ? part.meshes : [part.mesh])
        mesh.removeFromParent();
      part.dispose();
    }

    composite = undefined;
    splashes = undefined;
    ambient.intensity = baseAmbient;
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

      return undefined;
    }

    depth = inputs.get('prePassDepth') as TextureNode | undefined;
    baseAmbient = ambient.intensity;
    reference.value.set(
      ambient.color.r + sunColour.r * particleTuning.litSunShare,
      ambient.color.g + sunColour.g * particleTuning.litSunShare,
      ambient.color.b + sunColour.b * particleTuning.litSunShare
    );
    sweep();

    return buildRain();
  };

  /** The live values and the flash envelope, once a frame. */
  const flashNow = (now: number) => {
    let envelope = 0;

    for (const strike of flashEvents.recent) {
      if (strike.begun < 0) continue;
      envelope += flashEnvelope(strike.renderTimes, now - strike.begun);
    }

    return Math.min(envelope, 1.5);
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
    /** What the level built now. */
    describe: () => ({
      dressed: kept.size,
      embers: [...embers.values()].reduce((sum, made) => sum + made.count, 0),
      flash: flashLift.value,
      level: setup.level,
      // A map without `Precipitation` attaches no host: its weather builds no rain at any level.
      rain: rain === undefined ? 'none' : setup.rain,
      softDepth: depth !== undefined && setup.soft > 0,
      splashes: splashes === undefined ? 0 : setup.splashes
    }),
    /** Frees what this part created. */
    dispose: () => {
      undress();
      rain?.setMode({ kind: 'classic' });
      rain = undefined;
      flashEvents.reset();
    },
    /** Once a frame, before the scene pass: the levers, the flash lift, the sparks, the rain's sheets and stamps. */
    frame: () => {
      if (setup.level === 'classic') return;

      const now = performance.now() / 1000;
      const dt = lastNow < 0 ? 0 : Math.min(now - lastNow, 0.1);

      lastNow = now;
      seconds.value = now % 3600;
      if (particleTuning.strikeNow) {
        particleTuning.strikeNow = false;
        flashEvents.note(now, flashEvents.count);
      }

      const lift = flashNow(now) * particleTuning.flashGain;

      flashLift.value = lift;
      ambient.intensity = baseAmbient * (1 + lift);
      softDistance.value = setup.soft * particleTuning.softDistance;
      sunShare.value = particleTuning.litSunShare;
      rainOpacity.value = particleTuning.rainOpacity;
      rainWidth.value = particleTuning.rainWidth;
      emberUniforms.dt.value = dt;
      emberUniforms.frame.value = (emberUniforms.frame.value + 1) % 65_536;
      emberUniforms.gravity.value = particleTuning.emberGravity;
      emberUniforms.life.value = particleTuning.emberLife;
      emberUniforms.size.value = particleTuning.emberSize;
      emberUniforms.speed.value = particleTuning.emberSpeed;

      for (const made of embers.values()) made.frame(renderer);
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
