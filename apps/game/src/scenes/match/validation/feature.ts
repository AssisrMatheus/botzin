// The feature scene (T-452): one registered feature (`features/registry.ts`) on a small stage, with no match and no
// simulation: the Classic render stack lit and fogged by a map's own `Sun` and `Sky` (`?map=`, world_1 by default), the
// per-setting graphics state over its pipeline (ADR 0050), the render-side `sky`, `fog` and `weather` levers, the
// feature's named poses, and the debug seams a check reads (`feature`, `graphics`, the `perf` probe through the match's
// definition). Debug builds behind `?debug` only: the match's definition imports it dynamically behind the build gate.
// spec: docs/specs/game/scenes/validation.md#feature-scenes
import { resolve } from '@botzin/graphics-presets/preset';
import { PerspectiveCamera, Scene } from 'three/webgpu';

import type { EngineContext } from '../../../engine/engine.ts';
import type { SceneContext } from '../../../engine/scenes/scene-definition.ts';
import type { MatchData } from '../resolve.ts';
import type { CreateMatchBody, MatchComposition } from '../scene.ts';

import { createGraphicsCommands } from '../../../debug/graphics-commands.ts';
import { createDisposer } from '../../../engine/disposer.ts';
import { FRAME_ELAPSED_S } from '../../../engine/loop.ts';
import {
  createGraphicsSettings,
  readDeviceFacts
} from '../../../render-kit/stack/graphics-settings.ts';
import { createRenderStack } from '../../../render-kit/stack/render-stack.ts';
import {
  bindSkyLookLevers,
  weatherLookParams,
  windInto
} from '../../../render-kit/stack/sky-look.ts';
import { fogColor } from '../../../render-kit/stack/sky.ts';
import { cameraTaste } from '../../../renderer/camera-taste.ts';
import {
  applyMatchFarPlane,
  applyMatchFov,
  torqueToScene,
  verticalFov
} from '../../../renderer/dev-camera.ts';
import { loadSimFiles } from '../sim/sim-files.ts';
import { loadFeature } from './features/registry.ts';
import { type FeaturePose, poseText } from './poses.ts';
import { readSceneStats } from './scene-stats.ts';

/** Places `camera` at a pose: Torque axes to the scene's, the player's horizontal FOV (the original's 90 by default) at the camera's aspect. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const applyPose = (camera: PerspectiveCamera, pose: FeaturePose) => {
  const [x, y, z] = torqueToScene(pose.eye);
  const [tx, ty, tz] = torqueToScene(pose.target);

  camera.position.set(x, y, z);
  camera.lookAt(tx, ty, tz);
  // spec: docs/modern-rendering/lens-effects.md#camera-fov-and-camera-shake
  camera.fov = verticalFov(cameraTaste.horizontalFov, camera.aspect);
  camera.updateProjectionMatrix();
};

/** Composes the feature scene the params name over the map's environment. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const composeFeature = async (
  context: SceneContext<EngineContext>,
  data: MatchData,
  name: string,
  { matchModules }: MatchComposition
): ReturnType<CreateMatchBody> => {
  const { bus, disposer, ktx, renderer } = context;
  const definition = await loadFeature(name);

  if (definition instanceof Error) return definition;

  const preset = resolve({ base: 'classic' }, {});

  if (preset instanceof Error) return preset;

  const files = await loadSimFiles(data.params.map, data.params.versions.sim);

  if (files instanceof Error) return files;

  const { mapEnvironment: environment } = files;
  const scene = new Scene();
  const camera = new PerspectiveCamera(55, 16 / 9, 0.1, 6000);
  // Everything the stage and the feature create; released last created first when the scene is disposed.
  const owned = createDisposer();

  applyMatchFov(camera);
  applyMatchFarPlane(camera, environment.sky.visibleDistance);

  const stack = createRenderStack(
    { camera, disposer: owned, renderer, scene },
    preset,
    {
      sky: environment.sky,
      sun: environment.sun
    }
  );

  if (stack instanceof Error) {
    owned.dispose();

    return stack;
  }

  // spec: docs/modern-rendering/clouds.md#wiring-into-the-match
  // The Modern sky's facts of this map (T-460): its horizon, its sun and its sky box; the stage is flat at z = 0.
  const horizon = fogColor(environment.sky.fogColor);

  stack.pipeline.setSkyHost({
    // The sky-to-fog hook (T-460): the Modern fog follows a lever-moved sun's horizon.
    /** Hands the Modern sky's horizon tint to the Modern fog (T-460). */
    fogTint: (tint) => {
      stack.fog.modern.setSkyTint(tint);
    },
    groundHeight: 0,
    horizon: [horizon.r, horizon.g, horizon.b],
    map: data.params.map,
    missionSun: environment.sun,
    sky: {
      fogVolumes: environment.sky.fogVolumes,
      visibleDistance:
        environment.sky.visibleDistance * environment.sky.visibleDistanceMod
    }
  });

  const graphics = createGraphicsSettings({
    device: readDeviceFacts(renderer as Parameters<typeof readDeviceFacts>[0]),
    target: { ...stack.pipeline, setFog: stack.setFog }
  });

  // The original clears to the fog colour before it draws the sky box (`sky.cc:619`); the stage has no sky box.
  scene.background = stack.fog.colorLinear;
  scene.add(...stack.lighting.objects);

  const built = await definition.build({
    camera,
    disposer: owned,
    environment,
    gpu: context.gpu,
    ktx,
    ...(context.debug?.levers === undefined
      ? {}
      : { levers: context.debug.levers }),
    map: data.params.map,
    renderer,
    scene,
    stack
  });

  if (built instanceof Error) {
    owned.dispose();

    return built;
  }

  const poseNames = Object.keys(built.poses);
  let pose = poseNames[0] ?? '';
  /** The horizontal FOV the camera was last fitted at. */
  let appliedFov = cameraTaste.horizontalFov;
  /** Fits the camera to the viewport and re-applies the pose (its FOV depends on the aspect). */
  const fit = () => {
    const { deviceHeight, deviceWidth } = context.viewport.current();

    if (deviceWidth === 0 || deviceHeight === 0) return;
    camera.aspect = deviceWidth / deviceHeight;
    const current = built.poses[pose];

    if (current !== undefined) applyPose(camera, current);
    appliedFov = cameraTaste.horizontalFov;
  };
  const featureSeam = {
    /** The feature's own frame check, or null when it has none. */
    check: () => built.check?.() ?? Promise.resolve(null),
    /** The feature's name, its description, its read-outs and the active pose. */
    describe: () => ({
      description: definition.description,
      feature: built.describe?.() ?? null,
      map: data.params.map,
      name,
      pose
    }),
    /** The named poses as dev-camera text (`?camera=` of a match takes the same). */
    poses: () =>
      Object.fromEntries(
        Object.entries(built.poses).map(([key, value]) => [
          key,
          poseText(value.eye, value.target)
        ])
      ),
    /** The scene's frame numbers without the canvas HUD (`scene-stats.ts`), for the harness's drawn check. */
    sceneStats: () => readSceneStats(stack, renderer.domElement),
    /** Moves the camera to a named pose; returns why it was refused, or null. */
    setPose: (next: string) => {
      const text = built.poses[next];

      if (text === undefined)
        return `no pose ${next}; poses: ${poseNames.join(', ')}`;
      pose = next;

      applyPose(camera, text);
    }
  };
  /** The drawn wind's direction, written by `windInto` each frame (Torque axes). */
  const windDirection: [number, number, number] = [0, 1, 0];
  /** Stops following the viewport; set at `activate`. */
  let stopFollowing: () => void = () => undefined;
  // The match's debug-only parts (its `loadDebugParts`, behind the build gate): the three.js Inspector under
  // `?debug&inspector`, whose resolved frames are the perf probe's per-pass GPU times, and the uniform tracker.
  const { inspector, uniformTracker } = await matchModules.loadDebugParts(
    context,
    import.meta.env.DEV && data.params.debug.performance,
    data.params.debug.inspector
  );

  disposer.add(owned.dispose);
  disposer.add(() => {
    inspector?.dispose();
    uniformTracker?.dispose();
  });

  return {
    graphics: createGraphicsCommands(graphics),
    graphicsSettings: graphics,
    // The page builds `window.botzin` from these three keys (`shell/Game.tsx`), so a feature scene hands them too.
    match: { featureScene: name },
    net: { featureScene: name },
    pipeline: stack.pipeline.describe,
    /** The renderer memory, as the restart check reads `resources()`. */
    resources: () => ({ ...renderer.info.memory }),
    scene: {
      /** Binds the render-side levers, follows the viewport, then tells the shell the renderer is ready. */
      activate: () => {
        const binder = context.debug?.levers;

        if (binder !== undefined) {
          disposer.add(
            bindSkyLookLevers(binder, {
              fog: stack.fog,
              lighting: stack.lighting,
              missionFog: {
                color: environment.sky.fogColor,
                distance: environment.sky.fogDistance,
                visibleDistance: environment.sky.visibleDistance
              },
              missionSun: environment.sun
            })
          );
        }

        // The match's render-scale cap (`preset.render.maxRenderDpr`): it also sizes the renderer to the viewport now.
        disposer.add(
          context.viewport.setRenderScaleCap(preset.render.maxRenderDpr)
        );
        stopFollowing = context.viewport.subscribe(fit);
        fit();
        bus.dispatch({
          backend: 'webgpu',
          sceneTerrain: false,
          type: 'renderer/ready'
        });
      },
      /** Stops following the viewport; the scope's disposer releases the stage. */
      dispose: () => {
        stopFollowing();
      },
      /** The feature's update at the frame clock, then the render. */
      frame: (info) => {
        // A Camera FOV change re-applies the pose at the new field of view (T-457).
        if (cameraTaste.horizontalFov !== appliedFov) fit();
        const seconds = info.time[FRAME_ELAPSED_S] ?? 0;
        // The sky's clock and the drawn wind (the `weather` levers' override; none = calm): the stage has no simulation.
        const sky = stack.pipeline.skyFrame;
        const speed = windInto(weatherLookParams, windDirection);

        sky.seconds = seconds;
        sky.windX = windDirection[0];
        sky.windY = windDirection[1];
        sky.windSpeed = speed ?? 0;
        built.update?.(seconds);
        stack.render();
      }
    },
    seams: { feature: featureSeam }
  };
};
