// The match's frame (T-059, T-393 moved it out of the old body): one function the engine's loop calls, and the draw it
// ends with. A frame feeds real time into the fixed loop unless paused or on the manual clock, steps the entity objects,
// ages the effects, then draws the latest snapshot: place the objects, frame the camera, update the world, the strikes
// and the emitters, scale the labels, render. It decides no rule; every value comes out of the simulation's snapshot.
import type { RenderSnapshot } from '@botzin/snapshot/types';
import type { PerspectiveCamera } from 'three/webgpu';

import { Vector3 } from 'three/webgpu';

import type { FrameInfo } from '../../engine/loop.ts';
import type { Viewport } from '../../shell/game-bus.ts';
import type { MatchRig } from './camera-rig.ts';
import type { MatchDriver } from './driver.ts';
import type {
  createMatchEffects,
  createMatchLightning
} from './effect-triggers.ts';
import type { FrameProfile } from './gpu-timing.ts';
import type { Hud } from './hud.ts';
import type { createSimLoop } from './sim/sim-loop.ts';
import type { SingleCannonEffects } from './singlecannon-effects.ts';
import type { MatchWorld } from './world.ts';
import type { WorldEmitterSet } from './world/world-emitters.ts';

import { FRAME_DELTA_S, FRAME_ELAPSED_S } from '../../engine/loop.ts';
import { createControlEye } from './control-eye.ts';
import { MAX_FRAME_MS } from './sim/sim-loop.ts';

/** What a frame is made of. */
export type FrameDeps = Readonly<{
  /** Optional benchmark sampling hook (`?benchmarkScene=1`): supplies deterministic step ms and observes rendered frames. */
  benchmark?: Readonly<{
    readonly frameStepMs: () => number | undefined;
    readonly onFrameRendered: () => void;
  }>;
  camera: PerspectiveCamera;
  cells: MatchCells;
  /** Torque's `ParticleEngine::windVelocity` and the cannon's view of the camera. */
  driver: Pick<MatchDriver, 'holderOf' | 'place' | 'step' | 'stepTime'>;
  effects: Pick<SingleCannonEffects, 'render'> | undefined;
  hud: Pick<Hud, 'render' | 'update' | 'updateAid'>;
  lightning: Pick<ReturnType<typeof createMatchLightning>, 'updateFrom'>;
  /** Whether the match is local (a rollback match runs on its own timer). */
  local: boolean;
  manualClock: boolean;
  matchEffects: Pick<ReturnType<typeof createMatchEffects>, 'advanceFrom'>;
  /** The render stack. */
  pipeline: {
    render: () => void;
    setAdditiveActive: (active: boolean) => void;
    /** The sky's per-frame clock and wind (T-460). */
    readonly skyFrame: {
      seconds: number;
      windSpeed: number;
      windX: number;
      windY: number;
    };
  };
  /** Samples a rollback snapshot at draw time between the pump's fixed-tick updates. */
  presentation?: ((snapshot: RenderSnapshot) => RenderSnapshot) | undefined;
  /** The profile marks and the GPU timing, present only with `?debug&performance` (dev). */
  profile: FrameProfile | undefined;
  /** The sim's terrain and static ray cast, the sun's line of sight. */
  rayT: (
    from: [number, number, number],
    to: [number, number, number]
  ) => number;
  /** The engine viewport's drawing width. */
  renderWidth: () => number;
  rig: Pick<MatchRig, 'applied' | 'frame' | 'update'>;
  simLoop: Pick<
    ReturnType<typeof createSimLoop>,
    'advance' | 'fedMs' | 'latest' | 'recordAlpha' | 'time'
  >;
  /** Starts sounds collected by the drivers and lightning. */
  sound: { readonly drain: () => void };
  world: Pick<MatchWorld, 'finish' | 'syncFilter' | 'updateFrom'>;
}>;

/**
 * The cells the match's pieces share: what changes after the pieces are built. Plain fields, so a read allocates
 * nothing; frame time lives in `clock`, never in a captured `let` (T-340).
 */
export type MatchCells = {
  /** The cannon's additive particles are alive (the pass runs when this or a world emitter is). */
  cannonAdditive: boolean;
  /**
   * The animation clock the water reads, in seconds, set once per frame so two draws in a test see the same water; and the
   * frame's clamped time in milliseconds the effects advance by. Callees read both from here rather than take a double
   * argument, which would box one per call (T-400).
   */
  readonly clock: { deltaMs: number; seconds: number };
  /** The simulation clock is frozen by the HUD's pause. */
  paused: boolean;
  /** The viewport the tracker measured, read at each use. */
  viewport: Viewport;
  /** The world's particle emitters, once they loaded. */
  worldEmitters: undefined | WorldEmitterSet;
};

/** The frame and the draw the seam's captures call. */
export type MatchFrame = Readonly<{
  /** Draws the latest snapshot; `present` false stops before the render (a read-back's capture renders into its own target). */
  draw: (snapshot: RenderSnapshot, present?: boolean) => void;
  /** Whether this loop frame submitted a live snapshot to the canvas. */
  frame: (info: FrameInfo) => boolean;
}>;

/**
 * Builds the frame and the draw over the match's pieces.
 * @param deps - The pieces.
 * @returns The frame the loop calls and the draw the seam's captures use.
 */
// spec: docs/specs/game/scenes/match.md#the-scene
export const createMatchFrame = (deps: FrameDeps): MatchFrame => {
  const {
    camera,
    cells,
    driver,
    hud,
    lightning,
    manualClock,
    matchEffects,
    pipeline,
    profile,
    rayT,
    rig,
    simLoop,
    world
  } = deps;
  /** The wind the world emitters last drew with, Torque axes. */
  const emitterWind: [number, number, number] = [0, 0, 0];
  /** `worldEmitters.render`'s argument, refilled in place each frame (T-330). */
  const emitterFrame = { camera, wind: emitterWind };
  /** The camera and drawing width the scene objects' sun flare is sized from (`dglGetPixelScale`, T-110). */
  const flareView: {
    camera: typeof camera;
    drawingWidth: number;
    eye: undefined | Vector3;
    lineOfSight: (
      from: [number, number, number],
      to: [number, number, number]
    ) => boolean;
  } = {
    camera,
    drawingWidth: 0,
    eye: undefined,
    /** `fxSunLight::TestLOS` (`bin:0x5001a0`): the eye-to-sun ray over terrain and statics is clear when it hits nothing (T-289). */
    lineOfSight: (from, to) => rayT(from, to) < 0
  };
  /** The control object's eye in scene axes, refilled each frame for the mission wall (T-207). */
  const controlEye = new Vector3();
  const controlNode = createControlEye();
  /** {@link flareView} refilled for this frame (T-158: one object for the match). */
  const sceneView = (snapshot: RenderSnapshot) => {
    // The mission wall measures from the control object's eye (`bin:0x4085f3`: `getCameraTransform` with no `pos`), not
    // from the render camera. The control object is the followed bot; with none (a projectile or point camera) the
    // wall falls back to the camera (`HYPOTHESIS`: a projectile's eye is its own position).
    const holder = driver.holderOf(snapshot.camera.follow ?? -1);

    if (holder === undefined) {
      flareView.eye = undefined;
    } else {
      controlEye.setFromMatrixPosition(controlNode(holder).matrixWorld);
      flareView.eye = controlEye;
    }

    flareView.drawingWidth = deps.renderWidth();

    return flareView;
  };

  /**
   * Draws the latest snapshot: place the objects, frame the camera, scale the labels, render. `present` false stops before
   * the render (a read-back's capture renders into its own target).
   */
  const draw = (snapshot: RenderSnapshot, present = true) => {
    driver.place(snapshot);
    deps.effects?.render();
    hud.updateAid();
    rig.frame(snapshot);
    world.updateFrom(snapshot, sceneView, cells.viewport, rig.applied);
    const { windDirection, windSpeed } = snapshot.hud;
    // The strikes the sim tick has reached, drawn at their age (T-203).
    lightning.updateFrom(cells.clock, snapshot.tick, camera);
    const { worldEmitters } = cells;

    if (worldEmitters !== undefined) {
      // `ParticleEngine::windVelocity` as the cannon's particles take it (`scenes/match/effect-triggers.ts` `onTick`).
      emitterWind[0] = windDirection[0] * windSpeed;
      emitterWind[1] = windDirection[1] * windSpeed;
      emitterWind[2] = windDirection[2] * windSpeed;
      worldEmitters.render(emitterFrame);
      pipeline.setAdditiveActive(
        cells.cannonAdditive || worldEmitters.additiveAlive()
      );
    }
    world.syncFilter();
    hud.update();
    world.finish();

    if (!present) {
      return;
    }

    deps.sound.drain();
    // The GUI goes over the encoded frame, as the original draws its GUI after the 3D view (T-115).
    hud.render(snapshot);
    // The sky's clock and the gameplay wind, as the wind arrow reads them (T-460; read only, field stores).
    const sky = pipeline.skyFrame;

    sky.seconds = cells.clock.seconds;
    sky.windX = windDirection[0];
    sky.windY = windDirection[1];
    sky.windSpeed = windSpeed;
    pipeline.render();
  };

  /** One frame of the engine's loop: real time into the fixed loop unless paused or manual, then draw. */
  const frame = (info: FrameInfo) => {
    // The loop's delta, clamped as before: a longer gap is a stall, not play time. The loop runs from the engine's
    // start, so the match's first frame gets one frame's delta (it was 0 when the match scheduled its own loop);
    // after a stop the loop re-seeds its clock, so a pause is never handed over as one delta.
    // Read from the loop's cells: the record's `deltaS` and `elapsedS` would box a double per read on this path.
    const delta = Math.min(
      (info.time[FRAME_DELTA_S] ?? 0) * 1000,
      MAX_FRAME_MS
    );
    const benchmarkStep = deps.benchmark?.frameStepMs();
    const elapsed = benchmarkStep ?? delta;
    const milliseconds = (info.time[FRAME_ELAPSED_S] ?? 0) * 1000;

    // Advance the lens before sampling the next Move, so mouse sensitivity follows the rendered FOV.
    rig.update(info);
    // The animation clock (`animationSeconds`, `water-clock.ts`) written inline as two stores: a call with double arguments
    // boxes each one and its result (T-400). Only the manual clock reads the fed time, from the driver's cell: `stats()`
    // builds an object.
    if (manualClock || benchmarkStep !== undefined) {
      cells.clock.seconds = (simLoop.fedMs()?.[0] ?? 0) / 1000;
    } else {
      cells.clock.seconds = milliseconds / 1000;
    }

    profile?.simStart();
    if (!manualClock && !cells.paused && benchmarkStep !== 0) {
      // A rollback match runs on its own timer (`pump`), not on the draw rate.
      if (deps.local) {
        simLoop.time.deltaMs = elapsed;
        simLoop.advance();
      }

      driver.stepTime.seconds = elapsed / 1000;
      driver.step();

      cells.clock.deltaMs = elapsed;
      matchEffects.advanceFrom(cells.clock, simLoop.latest());
    }

    profile?.simEnd();
    const latest = simLoop.latest();

    if (latest !== undefined) {
      const drawn = deps.presentation?.(latest) ?? latest;
      simLoop.recordAlpha(drawn);

      const submitStart = profile?.renderStart() ?? 0;

      draw(drawn);
      profile?.renderEnd(submitStart);
      deps.benchmark?.onFrameRendered();
      return true;
    }
    return false;
  };

  return { draw, frame };
};
