// The feature scenes (T-452): one small scene per rendering element, for a Modern phase to validate its feature alone
// (a body of water, a shadow caster on a plane, ...). A feature is a module that exports `feature`, a
// `FeatureDefinition`; adding one is a file beside this one and one line below. The scene around it
// (`validation/feature.ts`) gives it a stage lit and fogged by a map's own `Sun` and `Sky` on the Classic render stack,
// the graphics settings, the render-side levers and the measurement; the feature adds its objects and its named poses.
// Debug builds only, like every validation scene.
// spec: docs/specs/game/scenes/validation.md#feature-scenes
import type { PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu';

import type { GpuContentCache } from '../../../../engine/assets/gpu-cache.ts';
import type { Disposer } from '../../../../engine/disposer.ts';
import type { EngineLevers } from '../../../../engine/engine.ts';
import type { WorldTextures } from '../../../../engine/textures/world-textures.ts';
import type { createRenderStack } from '../../../../render-kit/stack/render-stack.ts';
import type { MapEnvironment } from '../../../../render-kit/world/map-environment.ts';
import type { FeaturePose } from '../poses.ts';

/** One feature scene's definition. */
export type FeatureDefinition = Readonly<{
  /** Builds the feature's objects into the stage; registers their releases on `stage.disposer`. */
  build: (
    stage: FeatureStage
  ) => Error | FeatureInstance | Promise<Error | FeatureInstance>;
  /** One line: what the scene shows and which phase validates with it. */
  description: string;
}>;

/** What a built feature hands back. */
export type FeatureInstance = Readonly<{
  /** A frame check the feature runs on itself (T-455's `fog`); the harness records what it returns. */
  check?: () => Promise<unknown>;
  /** Read-outs for a check (counts, sizes); plain data. */
  describe?: () => unknown;
  /** Named camera poses (eye and target, Torque axes, the original's 90 degrees horizontal); the first is the start. */
  poses: Readonly<Record<string, FeaturePose>>;
  /** Called once per frame before the render, with the frame clock in seconds. */
  update?: (seconds: number) => void;
}>;

/** What a feature builds into: the stage's scene, camera, lights, pipeline and fog, and the map it borrows them from. */
export type FeatureStage = Readonly<{
  camera: PerspectiveCamera;
  /** Registers a release; the scene runs them when it is disposed, last registered first. */
  disposer: Disposer;
  /** The map's environment (its `Sun`, `Sky`, liquids, ...), read from the content: what the stage is lit and fogged by. */
  environment: MapEnvironment;
  /** The engine's GPU content cache, for a feature that leases a shape (the bot of `shadows`, T-454). */
  gpu: GpuContentCache;
  /** The lever binder of a debug session, for a feature's own group (T-456); absent without one. */
  levers?: EngineLevers;
  /** The map whose `Sun` and `Sky` light the stage (`?map=`, world_1 by default). */
  map: string;
  renderer: WebGPURenderer;
  scene: Scene;
  stack: Stack;
  textures: WorldTextures;
}>;

/** A feature module: it exports one definition named `feature`. */
type FeatureModule = { readonly feature: FeatureDefinition };

/** The render stack the stage is built on. */
type Stack = Exclude<ReturnType<typeof createRenderStack>, Error>;

/** Every feature scene, by its `?feature=` name: its code is fetched only when a page asks for it. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const featureModules = {
  /** A crease, an overhang and close props on a terrain block under an overcast sky (the ambient phase, T-458). */
  ambient: () => import('./ambient.ts'),
  /** A box and a sphere standing on a plane under the map's sun (the shadow phases' caster). */
  caster: () => import('./caster.ts'),
  /** A sightline over a height drop and a water body, with probe panels (the Modern fog phase, T-455). */
  fog: () => import('./fog.ts'),
  /** A red block, a slab overhang and a closed test box on a flat grey block (the probe GI phase, T-464). */
  gi: () => import('./gi.ts'),
  /** Checker boards at three depths, glowing spheres and a circling block (the output and lens phase, T-457). */
  lens: () => import('./lens.ts'),
  /** A night-lit ground, local lights from a held explosion, a projectile, an item, and a self-lit lava patch (T-463). */
  lights: () => import('./lights.ts'),
  /** A lake over a sloping bed with a pole and a wading bot, and acid and lava pools (the Modern liquids phase, T-461). */
  liquids: () => import('./liquids.ts'),
  /** A checkered ground, a wall, smoke and fire cutting into them and the map's rain (the particles phase, T-465). */
  particles: () => import('./particles.ts'),
  /** Still water under a bright sky, a pole, a bot and metal and glass on the shore (the Modern reflection phase, T-459). */
  reflect: () => import('./reflect.ts'),
  /** Thin high-contrast geometry and alpha-tested grilles against the sky, with a camera pan lever (T-456, anti-aliasing). */
  resolve: () => import('./resolve.ts'),
  /** A bot, a tall column and an alpha-tested screen on a mounded ground under a low sun (the sun shadow phase, T-454). */
  shadows: () => import('./shadows.ts'),
  /** Open sky over a flat ground and a tall column under the map's sun (the Modern sky and clouds phase, T-460). */
  sky: () => import('./sky.ts'),
  /** A slatted roof over a plane: sheets of sunlight through the slots in the fog (the volumetrics phase, T-462). */
  volumetrics: () => import('./volumetrics.ts')
} satisfies Record<string, () => Promise<FeatureModule>>;

/** Whether `name` is a registered feature (a name read from a URL is untrusted). */
export const isFeatureName = (
  name: string
): name is keyof typeof featureModules => Object.hasOwn(featureModules, name);

/** Loads a feature's definition by name, or the error naming the registered ones. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const loadFeature = async (
  name: string
): Promise<Error | FeatureDefinition> => {
  if (!isFeatureName(name)) {
    return new Error(
      `no feature scene named ${JSON.stringify(name)}; features: ${Object.keys(featureModules).join(', ')}`
    );
  }

  const load: () => Promise<FeatureModule> = featureModules[name];

  return (await load()).feature;
};
