// The render stack: a scene's lighting, fog model and render pipeline, built from a graphics preset. Two scenes built
// with the same preset and the same content draw the same image; that is what "draws like the match" rests on.

import type { GraphicsPreset } from '@botzin/graphics-presets/preset';

import { CLASSIC_GEOMETRY_DETAIL_SCALE } from '@botzin/graphics-presets/settings';
import {
  type Camera,
  NoColorSpace,
  type Object3D,
  RenderTarget,
  type Scene,
  UnsignedByteType,
  type WebGPURenderer
} from 'three/webgpu';

import type { Disposer } from '../../engine/disposer.ts';
import type { GeometryDetail } from '../shapes/static-detail.ts';
import type { FogDescription } from './features/fog.ts';
import type { LightingDesc } from './scene-lighting.ts';
import type { FogSetup } from './world-fog-layers.ts';
import type { FogSky } from './world-fog.ts';

import { setDetailFadeEnabled } from '../shapes/detail-fade.ts';
import { WORLD_1_SKY } from '../world/world-environment.ts';
import { FEATURES } from './features/registry.ts';
import { createPipeline } from './pipeline.ts';
import { scaledHaze, viewDistance } from './view-distance.ts';

/** A scene's render stack. */
// spec: docs/specs/game/engine/render-kit.md#same-preset-same-pixels
export type RenderStack = {
  /** What the fog draws now (`original`, or the layers with their evaluator); allocates, so never per frame. */
  readonly describeFog: () => FogDescription;
  /** Frees the pipeline, the fog node and the lighting (also run by the scene's disposer). */
  readonly dispose: () => void;
  /** The fog model shapes, water and the sky read. */
  readonly fog: ReturnType<typeof FEATURES.fog.create>['model'];
  /** The fog model drawn now, without allocating (the per-frame underwater sync reads it). */
  readonly fogModel: () => FogSetup['model'];
  /** The live geometry detail scale read by the scene's world and shape views. */
  readonly geometryDetail: GeometryDetail;
  /** The lighting materials are prepared for. */
  readonly lighting: ReturnType<typeof FEATURES.lighting.create>;
  /** The render pipeline (stages, features, `describe`). */
  readonly pipeline: ReturnType<typeof createPipeline>;
  /**
   * Renders one frame offscreen at the current camera and reads the pixels back (the test seam; it allocates, so it is
   * never on the frame path). Only the overlay layers whose bit is set in `layers` are composited (the match's capture
   * keeps its nameplates, bit 0, and leaves the HUD's wind arrow and radar out); the others are put back afterwards.
   */
  readonly readFrame: (
    width: number,
    height: number,
    layers?: number
  ) => Promise<Uint8Array>;
  /** Draws one frame to the canvas. */
  readonly render: () => void;
  /**
   * Scales `objects` (the sky group, centred on the camera) with the view distance (T-465); returns the detach, which
   * puts their scale back to 1.
   */
  readonly scaleWithView: (objects: readonly Object3D[]) => () => void;
  /** Turns Modern's timed, dithered fade between shape detail levels on or off (`detail-fade.ts`); never per frame. */
  readonly setDetailFade: (enabled: boolean) => void;
  /**
   * Draws the fog a resolved Volumetrics level asks for (T-455): Classic's, or the Modern layers over the lighting's sun.
   * The graphics settings call it with `fogSetupOf( params )`; it never runs per frame.
   */
  readonly setFog: (setup: FogSetup) => Error | undefined;
  /** Sets the geometry detail multiplier for this scene. */
  readonly setGeometryDetail: (scale: number) => void;
  /**
   * Applies View distance (T-465, `view-distance.ts`): the far plane, the haze's start and end and the scaled objects,
   * all times `scale` of the mission's. Never per frame; scale 1 on a stack never scaled touches nothing.
   */
  readonly setViewDistance: (scale: number) => Error | undefined;
};

/** What the stack draws with: the page's one renderer, and the scene's own scene, camera and disposer. */
// spec: docs/specs/game/engine/render-kit.md#same-preset-same-pixels
export type RenderStackContext = {
  /** The scene's camera; the pipeline's scene pass is built over it. */
  readonly camera: Camera;
  /** Everything the stack creates is registered here and dies with the scene. */
  readonly disposer: Disposer;
  /** The page's one renderer (engine-and-scene.md, "One renderer per page"). */
  readonly renderer: WebGPURenderer;
  /** The scene's three.js scene; the stack installs the fog on it. */
  readonly scene: Scene;
};

/** The map's light and sky, which the lighting and the fog model are built from; both default to the match's. */
export type RenderStackEnvironment = {
  /** Dev only: the haze's start distance instead of the sky's fog distance (`?debug&fogstart=`, parsed by the scene). */
  readonly fogStart?: number;
  /** The sky's fog distances and volumes (`map-environment.ts` `sky`). */
  readonly sky?: FogSky;
  /** The sun's direction and colours (`map-environment.ts` `sun`). */
  readonly sun?: LightingDesc;
};

/** Thrown when a preset asks for a feature the stack does not build yet. */
export class UnsupportedPresetError extends Error {
  override name = 'UnsupportedPresetError';
}

/**
 * Builds the lighting, the fog model and the pipeline from a preset. Only the Classic features exist so far (baked
 * lighting, no shadows, the original fog); a preset asking for others is an error rather than a different look.
 */
// spec: docs/specs/game/engine/render-kit.md#same-preset-same-pixels
export const createRenderStack = (
  context: RenderStackContext,
  preset: GraphicsPreset,
  environment: RenderStackEnvironment = {}
): RenderStack | UnsupportedPresetError => {
  if (
    preset.lighting.model !== 'baked' ||
    preset.lighting.shadows !== 'off' ||
    preset.fog.model !== 'original'
  )
    return new UnsupportedPresetError('unsupported Classic features');

  const { camera, disposer, renderer, scene } = context;
  const lighting = FEATURES.lighting.create(
    renderer,
    undefined,
    environment.sun
  );

  const disposeLighting = disposer.add(() => {
    lighting.dispose();
  });

  const fog = FEATURES.fog.create(
    environment.fogStart === undefined
      ? environment.sky
      : { ...(environment.sky ?? WORLD_1_SKY), fogStart: environment.fogStart }
  );

  const disposeFog = disposer.add(() => {
    fog.dispose();
  });
  fog.install(scene);

  const pipeline = createPipeline({
    camera,
    fogUniforms: fog.model.modern.uniforms,
    lighting,
    preset,
    renderer,
    scene
  });
  const disposePipeline = disposer.add(() => {
    pipeline.dispose();
  });
  // The rain's near-ground fog gain (T-465) goes into the Modern fog's layers.
  pipeline.particles.setFogGainHook((gain) => {
    fog.model.modern.setRainGain(gain);
  });
  // View distance (T-465): the far plane and the mission haze it scales, read once, before any change.
  const viewed = camera as Camera & {
    far?: number;
    updateProjectionMatrix?: () => void;
  };
  const baseFar = typeof viewed.far === 'number' ? viewed.far : undefined;
  const missionSky = environment.sky ?? WORLD_1_SKY;
  const missionHaze = {
    color: missionSky.fogColor,
    distance: environment.fogStart ?? missionSky.fogDistance,
    visibleDistance: missionSky.visibleDistance
  };
  const scaled = new Set<Object3D>();
  const geometryDetail = { camera, scale: CLASSIC_GEOMETRY_DETAIL_SCALE };

  viewDistance.scale = 1;
  disposer.add(() => {
    viewDistance.scale = 1;
  });

  return {
    describeFog: fog.describe,
    /** Runs the three teardowns now, once; the disposer will not run them again. */
    dispose: () => {
      // Each remover runs its teardown once, so the scene's disposer will not run it again.
      disposePipeline();
      disposeFog();
      disposeLighting();
    },
    fog: fog.model,
    /** The fog model drawn now. */
    fogModel: () => fog.setup().model,
    geometryDetail,
    lighting,
    pipeline,
    // The target is 8-bit and not `SRGBColorSpace`: the pipeline's `output` stage already encodes in the shader, so an
    // sRGB target would encode a second time (ADR 0015).
    /** Renders offscreen into an 8-bit target and reads the pixels back. */
    readFrame: async (width, height, layers = 0) => {
      const target = new RenderTarget(width, height, {
        type: UnsignedByteType
      });

      target.texture.colorSpace = NoColorSpace;
      const shown = pipeline.overlays.only(layers);

      renderer.setRenderTarget(target);
      pipeline.render();
      renderer.setRenderTarget(null);
      pipeline.overlays.restore(shown);

      const pixels = await renderer.readRenderTargetPixelsAsync(
        target,
        0,
        0,
        width,
        height
      );

      target.dispose();

      return Uint8Array.from(pixels);
    },
    /** Draws one frame to the canvas through the pipeline. */
    render: () => {
      pipeline.render();
    },
    /** Registers objects that scale with the view distance; returns the detach. */
    scaleWithView: (objects) => {
      for (const object of objects) {
        scaled.add(object);
        object.scale.setScalar(viewDistance.scale);
      }

      return () => {
        for (const object of objects) {
          scaled.delete(object);
          object.scale.setScalar(1);
        }
      };
    },
    // spec: docs/modern-rendering/quality-tiers.md#detail-fade
    setDetailFade: setDetailFadeEnabled,
    /** Draws the fog a Volumetrics level asks for, over the lighting's sun; `high`/`ultra` read the built fog volume (T-462). */
    setFog: (setup) =>
      fog.setModel(setup, lighting.sun, pipeline.volumetrics.volume()?.lookup),
    /** Applies the resolved multiplier to the next draw. */
    // spec: docs/modern-rendering/quality-tiers.md#geometry-detail
    setGeometryDetail: (scale) => {
      geometryDetail.scale = scale;
    },
    // spec: docs/modern-rendering/quality-tiers.md#texture-filtering-and-view-distance-as-built-t-465
    /** Applies a View distance scale (see the type). */
    setViewDistance: (scale) => {
      if (scale === viewDistance.scale) return undefined;
      viewDistance.scale = scale;
      if (baseFar !== undefined) {
        viewed.far = baseFar * scale;
        viewed.updateProjectionMatrix?.();
      }

      fog.model.setFog(scaledHaze(missionHaze, scale));

      for (const object of scaled) object.scale.setScalar(scale);

      return undefined;
    }
  };
};
