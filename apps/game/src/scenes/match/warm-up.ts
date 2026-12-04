// The match's shader warm-up (T-138, T-158; T-393 moved it out of the old body): between `create` and `activate` the
// scene draws the frames that create every pipeline the match uses (the scene pass target, the materials, the output
// stage), with one instance of each object that first appears later in view, and awaits the GPU queue so that work does
// not land in the first seconds of play, where a frame over MAX_FRAME_MS would drop fed time. Nothing here changes the
// match state; the two draws present frames of the match behind the loading overlay, and nothing the reveal frame
// adds stays in the scene.
import type { RenderSnapshot } from '@botzin/snapshot/types';
import type {
  BufferGeometry,
  Material,
  Object3D,
  WebGPURenderer
} from 'three/webgpu';

import { Mesh } from 'three/webgpu';

import type { MatchDriver } from './driver.ts';
import type { Hud } from './hud.ts';
import type { SingleCannonEffects } from './singlecannon-effects.ts';
import type { WorldEmitterSet } from './world/world-emitters.ts';

import { EFFECT_WEAPON } from './effect-triggers.ts';
import { runStage, type StageDeps, type StageRoster } from './warm-up-stage.ts';

/** Resolves when the GPU has finished the work submitted so far (no-op where the backend has no WebGPU queue). */
export const gpuIdle = async (renderer: WebGPURenderer) => {
  const device = (
    renderer.backend as {
      device?: { queue?: { onSubmittedWorkDone?: () => Promise<void> } };
    }
  ).device;

  await device?.queue?.onSubmittedWorkDone?.();
};

/** What the warm-up draws with and over. */
export type WarmUpDeps = Readonly<{
  /** Draws the snapshot as a frame does, presenting it. */
  draw: (snapshot: RenderSnapshot) => void;
  /** The entity driver, which loads the weapon shape. */
  driver: Pick<MatchDriver, 'weaponModelFor' | 'weaponShape'>;
  /** SingleCannon's effects, when they loaded. */
  effects: Pick<SingleCannonEffects, 'warm'> | undefined;
  /** The HUD, whose overlays are drawn once. */
  hud: Pick<Hud, 'warm'>;
  /** Waits for the GPU queue to drain. */
  idle: () => Promise<void>;
  /** The newest snapshot, or undefined before the first tick. */
  latest: () => RenderSnapshot | undefined;
  /** The manual clock draws nothing before the test feeds it. */
  manualClock: boolean;
  /** Renders the render stack's frame. */
  pipeline: { render: () => void };
  /** The plain ball a projectile of another weapon is drawn as. */
  projectile: Readonly<{ geometry: BufferGeometry; material: Material }>;
  /** The scene the frame draws. */
  scene: Pick<Object3D, 'add'>;
  /** The scene objects (the dirigible, the outdoor flashes), revealed for one frame. */
  sceneObjects: { warm: (draw: () => void) => void };
  /**
   * The stage of the match's roster (T-503), or none: built and drawn after the reveal frame, with no snapshot or sim
   * needed (a networked match has none yet).
   */
  stage?: Readonly<{
    deps: (spent: () => boolean) => StageDeps;
    roster: StageRoster;
  }>;
  /** The mission statics, revealed for one frame. */
  statics: { warm: (draw: () => void) => void };
  /** The world's particle emitters, read now (they load while the body builds). */
  worldEmitters: () => Pick<WorldEmitterSet, 'warm'> | undefined;
}>;

/** Past this time, skip the second base frame. */
const OPTIONAL_WARM_UP_MS = 2_000;
/**
 * Stop submitting warm-up frames at this deadline. Submitted GPU work still drains before activation. T-503 widened it from
 * 5 s: the stage adds the roster's bots, weapons and effects to the frames, and the budget keeps the same shape (the base
 * frames and the cannon reveal frame first, the stage last, each stopping at the deadline).
 */
const WARM_UP_LIMIT_MS = 8_000;

/**
 * Runs the warm-up. Stops without drawing the rest once `signal` aborts (a superseded transition).
 * @param deps - What the warm-up draws with.
 * @param signal - The transition's abort signal.
 */
// spec: docs/specs/game/engine/shader-warm-up.md#the-step
export const warmUpMatch = async (
  deps: WarmUpDeps,
  signal: AbortSignal
): Promise<void> => {
  const { driver, effects, hud, scene } = deps;
  const warmed = deps.latest();

  // Without a snapshot (a networked match whose session starts after the warm-up) or under the manual clock (which draws
  // nothing before the test feeds it) only the stage can be drawn: it needs no snapshot and leaves no trace (T-503).
  if (warmed === undefined || deps.manualClock) {
    if (deps.stage !== undefined && !signal.aborted) {
      // The manual clock (tests, captures) keeps its frames as before: no scenery reveal, which shows every static level.
      await warmStage(deps, performance.now(), signal, !deps.manualClock);
    }

    return;
  }

  // The weapon shape loads when a bot first mounts it, which is the turn's start, seconds in. Loading the match's
  // weapon here, and drawing one clone, puts its materials in the warm-up frames (T-158).
  if (!deps.stage?.roster.requiredOnly) driver.weaponModelFor(EFFECT_WEAPON);

  const weaponLoad = driver.weaponShape(EFFECT_WEAPON);

  if (weaponLoad instanceof Promise) {
    await weaponLoad;
  }

  if (signal.aborted) {
    return;
  }

  const started = performance.now();

  /** The elapsed pre-warm time, excluding the required weapon download. */
  const elapsed = () => performance.now() - started;

  deps.draw(warmed);
  if (elapsed() < OPTIONAL_WARM_UP_MS) deps.draw(warmed);
  if (elapsed() >= WARM_UP_LIMIT_MS) {
    await deps.idle();

    return;
  }

  // The projectile, explosion, debris and particle materials are not in a frame until the first shot (T-158).
  const loadedWeapon = driver.weaponShape(EFFECT_WEAPON);
  const warmWeapon =
    loadedWeapon instanceof Promise ||
    loadedWeapon === undefined ||
    loadedWeapon === null
      ? undefined
      : loadedWeapon.create();
  // The plain ball a projectile of another weapon is drawn as.
  const warmBall = new Mesh(deps.projectile.geometry, deps.projectile.material);

  warmBall.frustumCulled = false;

  /** One frame with every object the warm-up reveals in view. */
  const drawWarm = () => {
    scene.add(warmBall);
    if (warmWeapon !== undefined) {
      warmWeapon.root.traverse((node) => {
        node.frustumCulled = false;
      });
      scene.add(warmWeapon.root);
    }

    try {
      hud.warm();
      deps.pipeline.render();
    } finally {
      warmWeapon?.root.removeFromParent();
      warmBall.removeFromParent();
    }
  };

  /**
   * The cannon's layers, the world emitters, the statics and the scene objects are all in the warm-up frame. The scenery
   * is always in it, not only inside the optional budget: a static, the blimp or an outdoor flash left out compiled when
   * the camera first turned to it in play (T-552, cause 5).
   */
  const drawAll = () => {
    revealScenery(deps, drawWarm);
  };

  if (effects === undefined) {
    drawAll();
  } else {
    effects.warm(drawAll);
  }

  if (deps.stage !== undefined) {
    await warmStage(deps, started, signal);
  }

  await deps.idle();
};

/** Runs `draw` with the world emitters, the statics (every level, never culled) and the scene objects revealed. */
// spec: docs/specs/game/engine/shader-warm-up.md#the-step
const revealScenery = (
  deps: Pick<WarmUpDeps, 'sceneObjects' | 'statics' | 'worldEmitters'>,
  draw: () => void
) => {
  /** Includes statics and scene objects in the same frames. */
  const drawScenery = () => {
    deps.statics.warm(() => {
      deps.sceneObjects.warm(draw);
    });
  };
  const emitters = deps.worldEmitters();

  if (emitters === undefined) {
    drawScenery();
  } else {
    emitters.warm(drawScenery);
  }
};

/**
 * Draws the roster's stage until `WARM_UP_LIMIT_MS` after `started`, then awaits the GPU. Without the reveal frame (no
 * snapshot yet) the stage frames reveal the scenery too (`withScenery`).
 */
// spec: docs/specs/game/engine/shader-warm-up.md#the-stage
const warmStage = async (
  deps: WarmUpDeps,
  started: number,
  signal: AbortSignal,
  withScenery = false
) => {
  const { stage } = deps;

  if (stage === undefined) return;

  const stageDeps = stage.deps(
    () => performance.now() - started >= WARM_UP_LIMIT_MS
  );

  await runStage(
    withScenery
      ? {
          ...stageDeps,
          /** The stage's own reveal, inside the scenery's. */
          reveal: (draw) => {
            revealScenery(deps, () => {
              stageDeps.reveal(draw);
            });
          }
        }
      : stageDeps,
    stage.roster,
    signal
  );
  await deps.idle();
};
