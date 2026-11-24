// Dev and debug only (T-368 oracle): a test scene built from the render kit alone, for the same map, preset and camera
// as the match, read back offscreen. Equal frames from the match and from this scene show that a scene built with the
// kit draws as the match does (render-kit.md, "Same preset, same pixels"). It allocates freely: it runs once per check,
// never on the frame path.

import type { GraphicsPreset } from '@botzin/graphics-presets/preset';
import type { PerspectiveCamera, WebGPURenderer } from 'three/webgpu';

import { Scene } from 'three/webgpu';

import type { RenderStackEnvironment } from '../render-kit/stack/render-stack.ts';
import type { MapWorldInputs } from '../render-kit/world/map-world.ts';

import { createDisposer } from '../engine/disposer.ts';
import { createRenderStack } from '../render-kit/stack/render-stack.ts';
import { loadMapWorld } from '../render-kit/world/map-world.ts';
import { WORLD_CLOCK_MS } from '../render-kit/world/world-view-cells.ts';
import { createProjectedShadows } from '../scenes/match/world/projected-shadow-view.ts';

/** What the kit scene is built and posed from: the match's own inputs, camera, clock and view cells. */
export type KitFrameInputs = {
  /** The match camera; the scene draws through a copy of it. */
  readonly camera: PerspectiveCamera;
  /** The water and sky clock the match drew at. */
  readonly clock: { readonly seconds: number };
  /** The map's sun and sky fog, as the match built its stack with. */
  readonly environment: RenderStackEnvironment;
  /** The match's geometry detail multiplier when it drew the frame. */
  readonly geometryDetail: number;
  /** The frame size in device pixels. */
  readonly height: number;
  /** The preset the match was built with. */
  readonly preset: GraphicsPreset;
  /** The page's one renderer. */
  readonly renderer: WebGPURenderer;
  /** The map world's view cells the match's last frame used (`WORLD_*`). */
  readonly view: Float64Array;
  /** The frame size in device pixels. */
  readonly width: number;
  /** The map world's inputs, as the match loaded its own. */
  readonly world: Omit<MapWorldInputs, 'shadowReceiver'>;
};

/**
 * Builds a scene from the kit alone (a render stack, the projected shadows' receiver, the map world), poses it at the
 * match camera, reads one frame back and frees everything it made.
 */
// spec: docs/specs/game/engine/render-kit.md#same-preset-same-pixels
export const readKitFrame = async (
  inputs: KitFrameInputs
): Promise<Error | Uint8Array> => {
  const { renderer } = inputs;
  const scene = new Scene();
  const camera = inputs.camera.clone();
  const disposer = createDisposer();

  try {
    const stack = createRenderStack(
      { camera, disposer, renderer, scene },
      inputs.preset,
      inputs.environment
    );

    if (stack instanceof Error) return stack;

    stack.setGeometryDetail(inputs.geometryDetail);
    const { lighting } = stack;
    const shadows = createProjectedShadows({
      haze: stack.fog.hazeInto,
      /** The sun's travel direction in Torque axes: the stock shadow light. */
      lightDirection: () => lighting.sunDirection,
      renderer,
      scene
    });

    disposer.add(() => {
      shadows.dispose();
    });

    const world = await loadMapWorld(stack, disposer, {
      ...inputs.world,
      shadowReceiver: shadows.receiver
    });

    if (world instanceof Error) return world;

    const { environment, interiors, statics, terrain } = world;

    // As the match adds its world (`scenes/match/world.ts`), in the same order.
    scene.background = environment.background;
    scene.add(
      ...lighting.objects,
      ...(terrain === undefined ? [] : [terrain.mesh]),
      statics.group,
      interiors.group,
      ...environment.objects
    );
    if (terrain !== undefined)
      lighting.register(terrain.mesh, { cast: true, receive: true });
    lighting.register(statics.group, { cast: true, receive: true });
    camera.updateMatrixWorld(true);
    world.update(camera, inputs.clock, inputs.view);
    inputs.view[WORLD_CLOCK_MS] = inputs.clock.seconds * 1000;
    shadows.update(camera, inputs.view);

    return await stack.readFrame(inputs.width, inputs.height);
  } finally {
    disposer.dispose();
  }
};
