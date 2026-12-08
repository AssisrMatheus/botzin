import type { Transport } from '@botzin/transport/transport';

import { resolve } from '@botzin/graphics-presets/preset';
import { createLogger } from '@botzin/log/logger';
import { materialColor } from 'three/tsl';
import { Mesh, MeshBasicNodeMaterial, SphereGeometry } from 'three/webgpu';

import type { CpuTuningPort } from '../../debug/cpu-levers.ts';
import type { attachInspector } from '../../debug/dev-inspector.ts';
import type { attachStutterMatch } from '../../debug/stutter-capture.ts';
// The match scene's module: the one definition the registry loads. `resolve` and `planAssets` are the scene's own
// (T-378); `create` composes the match from the scene's own modules on the engine's renderer (T-393 deleted the old
// one-file body): the world, the HUD, the sim loop, the entity driver, the camera rig, the effects,
// the net session, the sound, the frame and the activation. It decides no rule: positions, phases and health come out of
// the WebAssembly simulation, and reach the HUD only through the bus (INV-STRUCTURE-005, INV-DATA-001). The client pins the assets used for its terrain and roster (INV-RELEASE-002).
import type { EngineContext } from '../../engine/engine.ts';
import type {
  Scene,
  SceneContext,
  SceneDefinition
} from '../../engine/scenes/scene-definition.ts';
import type { BotInstance } from '../../render-kit/shapes/shape-template.ts';
import type { GraphicsSettings } from '../../render-kit/stack/graphics-settings.ts';
import type * as DebugSeamModule from './debug-seam.ts';
import type { MatchCells } from './frame.ts';
import type { createGpuTiming } from './gpu-timing.ts';
import type { MatchData } from './resolve.ts';
import type { SingleCannonEffects } from './singlecannon-effects.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { enterMatchNetwork } from '../../classic-network/match-connection.ts';
import {
  fetchSeatTicket,
  seatIdentity
} from '../../classic-network/match-report.ts';
import {
  roundSigner,
  roundVerifier
} from '../../classic-network/round-proof.ts';
import { bindCpuLevers } from '../../debug/cpu-levers.ts';
import { DEBUG_BUILD } from '../../debug/debug-build.ts';
import { trackUniformGroups } from '../../debug/uniform-groups.ts';
import { devManifest } from '../../engine/assets/dev-assets.ts';
import { backendIdOf } from '../../engine/backends/backend.ts';
import { attachPlayerGraphics } from '../../engine/player-graphics.ts';
import {
  observeTextureRequests,
  type TextureLane
} from '../../engine/textures/texture-requests.ts';
import { groundDropParams } from '../../render-kit/animation/ground-drop-params.ts';
import { botBlowUps } from '../../render-kit/effects/blow-up.ts';
import { createDecals } from '../../render-kit/effects/decals.ts';
import { createFootprints } from '../../render-kit/effects/footprints.ts';
import { createWaterVolume } from '../../render-kit/effects/water-volume.ts';
import { shapeFactsOf } from '../../render-kit/shapes/shape-detail.ts';
import { ADDITIVE_LAYER } from '../../render-kit/stack/features/additive-pass.ts';
import { markSelfLit } from '../../render-kit/stack/features/emissive/emissive-output.ts';
import { particleTuning } from '../../render-kit/stack/features/particles/particle-params.ts';
import { bindGraphicsLevers } from '../../render-kit/stack/graphics-levers.ts';
import { selectMapLook } from '../../render-kit/stack/modern-look.ts';
import { fluidRegion } from '../../render-kit/world/water-depth.ts';
import { cameraParams } from '../../renderer/camera-params.ts';
import { bindRenderer } from '../../renderer/renderer-binding.ts';
import { chatMessage } from '../../shell/hud/chat-rules.ts';
import { chat } from '../../shell/hud/chat-store.ts';
import { createActivation } from './activation.ts';
import { createBotAnimator } from './animation-driver.ts';
import { createMatchAudio } from './audio.ts';
import {
  createBenchmarkBridge,
  postBenchmarkError
} from './benchmark-bridge.ts';
import { createMatchRig } from './camera-rig.ts';
import { createControls } from './controls.ts';
import {
  localPersonOf,
  localSeatsOf,
  personIdsOf,
  readCpuLoadouts,
  withCpuLoadouts
} from './cpu-seats.ts';
import { playerDefinitions, playerHeights } from './data/bot-presentation.ts';
import { droneMountsOf } from './data/drone-mounts.ts';
import {
  controlledProjectileKeys,
  deployedShapeUrls,
  inFlightPeaks
} from './data/in-flight-data.ts';
import { readWorldEmitters } from './data/world-emitter-data.ts';
import { createMatchDriver } from './driver.ts';
import {
  createMatchEffects,
  createMatchLightning,
  EFFECT_WEAPON
} from './effect-triggers.ts';
import { followFootIkSetting } from './foot-ik-setting.ts';
import { loadFootprintTextures } from './footprint-textures.ts';
import { createMatchFrame } from './frame.ts';
import { createGroundDropDriver } from './ground-drop-driver.ts';
import { createHud } from './hud.ts';
import { bindMatchLevers } from './match-params.ts';
import { createIndexedDbCheckpoints } from './net/checkpoint-store.ts';
import { createNetDriver } from './net/net-driver.ts';
import { createNetLink } from './net/net-link.ts';
import { createMatchNet } from './net/net-session.ts';
import { createPlayerGate } from './net/peer-role.ts';
import {
  createRankedMatch,
  rankedEligible,
  sha256Hex
} from './net/ranked/ranked-match.ts';
import { gateIoOf } from './net/select-transport.ts';
import { createSpectatorDriver } from './net/spectator-session.ts';
import { planMatchAssets } from './plan-assets.ts';
import { holdRenderScaleCap } from './render-scale-cap.ts';
import { planMatchTransport, resolveMatch } from './resolve.ts';
import { createShapeLoaders } from './shape-loaders.ts';
import { createBenchmarkScript } from './sim/benchmark-script.ts';
import { createInputSource } from './sim/input-source.ts';
import { clientIdsOf, isBotRoster } from './sim/match-setup.ts';
import { createFireScript } from './sim/scripted-inputs.ts';
import { loadSimFiles } from './sim/sim-files.ts';
import { createSimLoop, MAX_FRAME_MS } from './sim/sim-loop.ts';
import { loadSimWasm } from './sim/sim-wasm.ts';
import { loadSingleCannonEffects } from './singlecannon-effects.ts';
import { createSpectatorView } from './spectator-view.ts';
import { createDispose, createFailBoot } from './teardown.ts';
import { createTickFanout } from './tick-fanout.ts';
import { frameStage } from './warm-up-camera.ts';
import { createWarmUpQueue } from './warm-up-queue.ts';
import { rosterOf } from './warm-up-stage.ts';
import { gpuIdle, warmUpMatch } from './warm-up.ts';
import { createMatchWorld } from './world.ts';
import { shapeBoundsOf } from './world/projected-shadow.ts';
import {
  loadWorldEmitters,
  worldParticleTexture
} from './world/world-emitters.ts';

const log = createLogger().scope('match');

const PROJECTILE_COLOUR = 0xff7a00;

/** Builds a match's body: its scene handle and its debug seams, or the failure that stopped the boot. */
export type CreateMatchBody = (
  context: SceneContext<EngineContext>,
  data: MatchData
) => Promise<
  | Error
  | (MatchSeams & {
      /** Finishes the initial bakes after the startup graphics settings have been applied. */
      readonly bakeInitial?: () => Promise<void>;
      /** The CPU tuning tables of the local session, which the `cpu` lever group binds (T-521); absent in a production build. */
      readonly cpuTuning?: CpuTuningPort;
      /** The world's graphics settings, which the `graphics` lever group binds (ADR 0050). */
      readonly graphicsSettings?: GraphicsSettings;
      /** The pipeline's description; a body that has one is measured by the `perf` probe in a debug session (T-452). */
      readonly pipeline?: () => unknown;
      readonly scene: Scene;
      /** More debug seams, exposed under their names like `graphics` (a validation scene's `sink`, `feature`; T-452). */
      readonly seams?: Readonly<Record<string, unknown>>;
    })
>;

/** The parts only a debug build holds: what `loadDebugParts` returns. */
export type DebugParts = {
  readonly inspector: ReturnType<typeof attachInspector> | undefined;
  readonly seamModule: typeof DebugSeamModule | undefined;
  /** The stutter capture's feed (T-552): present in a debug session whose shell installed the capture. */
  readonly stutter?: ReturnType<typeof attachStutterMatch>;
  readonly timing: ReturnType<typeof createGpuTiming> | undefined;
  readonly uniformTracker: ReturnType<typeof trackUniformGroups> | undefined;
};

/** The seams a match's body hands to the debug capability record, by the name each is exposed under. */
export type MatchSeams = {
  /** `window.botzin.graphics` (ADR 0050), present when the debug seam was built. */
  readonly graphics?: unknown;
  readonly match: unknown;
  readonly net: unknown;
  readonly resources: unknown;
};

/** Indicates that the match could not start: missing dev assets, a refused setup or a bad model. */
export class MatchStartError extends Error {
  readonly code = 'match-start' as const;
  readonly name = 'MatchStartError';
}

/**
 * Loads the debug-only parts: each import sits behind its build gate, so a production build contains none of the modules
 * nor what they name (INV-LEVERS-002). The order is the old body's: the Inspector, the timing, the seam, the tracker.
 * @param context - The scene's context (its renderer; `debug` says whether a debug session runs).
 * @param debugPerformance - `?debug&performance` in a dev build.
 * @param wantInspector - `?debug&inspector`.
 * @param sandboxInspector - A debug-build local sandbox requested the Inspector.
 * @returns The parts, each `undefined` outside its gate.
 */
// spec: docs/specs/game/engine/scene-levers.md#rules
export const loadDebugParts = async (
  context: SceneContext<EngineContext>,
  debugPerformance: boolean,
  wantInspector: boolean,
  sandboxInspector = false
): Promise<DebugParts> => {
  const { renderer } = context;
  // The three.js Inspector, dev only (T-095): `?debug&inspector`. The import sits behind `import.meta.env.DEV`, so a
  // production build never contains the module or the addon.
  // A production build replaces `import.meta.env.MODE` statically, so this return makes every import below dead code
  // there and the bundle holds none of their chunks. The runtime gates alone (`debugPerformance`, `DEBUG_BUILD` across
  // modules) do not fold, and the seam, the GPU timing and the Inspector shipped once the match was in every build
  // (T-392, owner Q17; INV-LEVERS-001; B4 preview, 2026-11-18). Tests leave MODE unset.
  if (import.meta.env.MODE === 'production') {
    return {
      inspector: undefined,
      seamModule: undefined,
      timing: undefined,
      uniformTracker: undefined
    };
  }

  const inspector =
    (debugPerformance && wantInspector) || sandboxInspector
      ? (await import('../../debug/dev-inspector.ts')).attachInspector(renderer)
      : undefined;
  // The GPU timing and the debug seam, debug builds only (T-393): dynamic imports behind the build gate, so a production
  // build contains neither module nor what they name.
  const timing = debugPerformance
    ? (await import('./gpu-timing.ts')).createGpuTiming(
        renderer,
        inspector !== undefined
      )
    : undefined;
  const seamModule =
    DEBUG_BUILD && (context.debug !== undefined || debugPerformance)
      ? await import('./debug-seam.ts')
      : undefined;
  // The restart check names the group of every uniform buffer (T-220); debug and dev only.
  const uniformTracker = DEBUG_BUILD
    ? trackUniformGroups(renderer.info)
    : undefined;

  // T-552: the stutter capture's feed (the loop's frames, each tick's events), debug sessions only.
  const stutter =
    DEBUG_BUILD && context.debug !== undefined
      ? (await import('../../debug/stutter-capture.ts')).attachStutterMatch({
          events: context.events,
          loop: context.loop,
          renderer
        })
      : undefined;

  return { inspector, seamModule, stutter, timing, uniformTracker };
};

/**
 * What the match is composed of: every module the scene builds and calls. The real ones by default; a test hands its
 * own, so the order and the arguments of the scene's wiring are unit-tested without a renderer.
 */
export const matchModules = {
  bindRenderer,
  clientIdsOf,
  createActivation,
  createBotAnimator,
  createControls,
  createDecals,
  createDispose,
  createFailBoot,
  createFireScript,
  createFootprints,
  createGroundDropDriver,
  createHud,
  createInputSource,
  createMatchAudio,
  createMatchDriver,
  createMatchEffects,
  createMatchFrame,
  createMatchLightning,
  createMatchNet,
  createMatchRig,
  createMatchWorld,
  createNetDriver,
  createNetLink,
  createRankedMatch,
  createShapeLoaders,
  createSimLoop,
  createTickFanout,
  createWaterVolume,
  devManifest,
  gpuIdle,
  holdRenderScaleCap,
  loadDebugParts,
  loadFootprintTextures,
  loadSimFiles,
  loadSimWasm,
  loadSingleCannonEffects,
  loadWorldEmitters,
  /** This seat's account and committed level for a ranked header, from its seat ticket (a guest without one). */
  rankedIdentity: () =>
    seatIdentity(() => fetchSeatTicket(globalThis.location.href)),
  readWorldEmitters,
  warmUpMatch
};

/** The match's composition, handed to a validation scene that runs it over its own modules (T-452). */
export type MatchComposition = Readonly<{
  composeMatch: typeof composeMatch;
  matchModules: MatchModules;
}>;

/** The modules the match is composed of. */
export type MatchModules = typeof matchModules;

/**
 * Composes the match from the data its `resolve` returned: everything the match draws, simulates and plays, built on the
 * engine's renderer. Resolves to the failure when anything it needs is missing. It draws nothing by itself: the returned
 * `scene` is driven by the engine's loop (`frame`), warms its pipelines in `warmUp`, attaches its input and bus bindings
 * on `activate`, and releases everything it created on `dispose`.
 */
// spec: docs/specs/game/scenes/match.md#the-scene
export const composeMatch = async (
  context: SceneContext<EngineContext>,
  data: MatchData,
  modules: MatchModules = matchModules
): ReturnType<CreateMatchBody> => {
  const { bus, canvas, disposer, page, renderer } = context;
  // The world owns pending replacements until the scene is torn down.
  const sceneTextures = context.textures.scene(context.events);
  disposer.add(sceneTextures.dispose);
  let lane: TextureLane = 'required';
  const textures = observeTextureRequests(
    sceneTextures,
    context.events,
    () => lane
  );
  const combatTextures = observeTextureRequests(
    sceneTextures,
    context.events,
    () => 'prefetch'
  );
  const preset = resolve({ base: 'classic' }, {});
  if (preset instanceof Error) return preset;

  const { room, setup, transport: transportPlan } = data;
  const observer =
    context.spectators?.role === 'spectator'
      ? context.spectators.observer
      : undefined;
  const assignedSlot = data.params.room?.slot;
  // The link's seats are the people only: a CPU seat has no peer, and a person's link slot is its client id
  // (`cpu-seats.ts`; spec: docs/specs/game/cpu-players.md#seat).
  const people = personIdsOf(setup);
  const teamSeat =
    assignedSlot !== undefined &&
    (setup.clients.length > 2 || isBotRoster(data.params.setup.roster))
      ? { count: people.length, slot: assignedSlot }
      : undefined;
  // The client this page plays in a local match with CPU seats (null: hot seat, or a match of CPUs only).
  const localPerson = room.kind === 'local' ? localPersonOf(setup) : null;
  const benchmark = data.benchmark === true;
  const { map } = data.params;
  const { seed } = data.params.setup;
  const { aim, idle, lagJitterMs, lagLoss, lagMs, shots } = data.params.debug;
  // The scripted fire exists in debug builds only: a production build holds no scripted input (T-392, Q17).
  const script = DEBUG_BUILD && data.params.debug.script;
  const debugParams = data.params.debug;
  const manualClock = data.params.debug.clock === 'manual';

  const debugPerformance = import.meta.env.DEV && debugParams.performance;
  // The Inspector, the GPU timing, the debug seam and the uniform tracker: debug builds only (`loadDebugParts`).
  const { inspector, seamModule, stutter, timing, uniformTracker } =
    await modules.loadDebugParts(
      context,
      debugPerformance,
      debugParams.inspector,
      !observer &&
        setup.type === 'sandbox' &&
        context.debug !== undefined &&
        debugParams.inspector
    );

  // The HUD (`scenes/match/hud.ts`) and the world are owned here: freed by `fail` on a failed boot and by `dispose` at teardown.
  // What a failed boot must release besides `owned`: the renderer and its device are the engine's and outlive a match
  // that failed to start, so nothing is freed by disposing them any more. Each resource adds its release when it is
  // built; `fail` runs them last built first. A match that starts releases through `dispose` instead.
  const built: (() => void)[] = [];
  const owned: Parameters<typeof modules.createFailBoot>[0] = {
    built,
    inspector,
    uniformTracker
  };
  const failBoot = modules.createFailBoot(owned);
  /** Releases boot resources and notifies a benchmark parent when boot fails. */
  const fail = (error: Error) => {
    if (benchmark) postBenchmarkError(error.message);

    return failBoot(error);
  };

  const manifest = await modules.devManifest();

  if (!manifest.match || !manifest.environment) {
    return fail(
      new MatchStartError(
        'the dev server has no match assets (work/assets, work/converted incl. the sky and water textures, packages/sim/dist); run pnpm --filter @botzin/asset-pack and pnpm --filter @botzin/sim build'
      )
    );
  }

  // The content, the simulation module, the terrain and the shapes, each fetched once (`sim-files.ts`).
  const files = await modules.loadSimFiles(map, data.params.versions.sim);
  // T-467: the map's Modern look row, before the world and its lighting are built (Classic never reads it).
  selectMapLook(map);

  if (files instanceof Error) return fail(files);

  const {
    content,
    contentText,
    keys,
    mapEnvironment,
    shapeBlob,
    simBytes,
    terrainData,
    terrainFile
  } = files;
  const placement = mapEnvironment.terrain;

  const sim = await modules.loadSimWasm(simBytes);

  if (sim instanceof Error) {
    return fail(sim);
  }

  // The loadouts the simulation rolled for the CPU seats: the shell draws them, never the roster's placeholder kit.
  // spec: docs/specs/game/cpu-players.md#loadout
  const loadouts = readCpuLoadouts(setup, () =>
    sim.createSession({
      content: contentText,
      setup: JSON.stringify(setup),
      shapes: shapeBlob,
      terrain: terrainFile
    })
  );

  if (loadouts instanceof Error) return fail(loadouts);
  /** The setup the shell draws from: every seat with the kit it plays. */
  const seats = withCpuLoadouts(setup, loadouts);

  // The match's shared cells: what changes after the pieces are built. The animation clock the water reads, in seconds, is
  // set once per frame so two draws in a test see the same water. Frame time lives in cells, not captured `let`s: a double
  // in a closure variable is a new heap number per write (T-340).
  const cells: MatchCells = {
    cannonAdditive: false,
    clock: { deltaMs: 0, seconds: 0 },
    paused: false,
    viewport: bus.getState().viewport,
    worldEmitters: undefined
  };
  // The stack, the shadows, the map world, the bot model, the replicas, the scenery and the foliage (`scenes/match/world.ts`).
  const matchWorld = await modules.createMatchWorld({
    clock: cells.clock,
    data: seats === setup ? data : { ...data, setup: seats },
    debugPerformance,
    files,
    gpu: context.gpu,
    manifest,
    preset,
    renderer,
    textures
  });

  if (matchWorld instanceof Error) return fail(matchWorld);
  owned.world = matchWorld;

  const {
    botModels,
    camera,
    environment,
    lighting,
    pipeline,
    projectedShadows,
    replicas,
    scene,
    sceneObjects,
    statics
  } = matchWorld;
  // The HUD (`scenes/match/hud.ts`): the labels, the GUI font, the wind arrow, the radar and the nameplates (T-109, T-157,
  // T-160); the overlay layers are the output stage's, bottom first (T-374). The terrain the camera's line of sight can
  // hit is the plates' height field.
  // A live spectator's free camera and trajectory preview (local view controls, `spectator-view.ts`).
  const spectatorView = observer
    ? createSpectatorView({
        camera,
        /** Mirrors the controls into the HUD; the free camera places itself after the rig's pose. */
        onChange: (spectator) => {
          bus.dispatch({ spectator, type: 'spectator/view' });
          matchRig.setFreeCamera(
            spectator.freeCamera && spectatorView ? spectatorView.place : null
          );
        },
        orbitDistance: cameraParams.botMaxDist - cameraParams.botMinDist
      })
    : undefined;
  if (spectatorView)
    bus.dispatch({ spectator: spectatorView.view(), type: 'spectator/view' });
  const hud = await modules.createHud({
    camera,
    chat,
    ...(spectatorView ? { spectatorView: spectatorView.view } : {}),
    field:
      terrainData === undefined || placement === undefined
        ? undefined
        : {
            heights: terrainData.heights,
            origin: [placement.position[0], placement.position[1]],
            squareSize: placement.squareSize
          },
    layers: pipeline.overlays.layers,
    renderer,
    scene,
    /** The viewport the tracker measured, read at each use. */
    viewport: () => cells.viewport,
    visibleDistance: mapEnvironment.sky.visibleDistance,
    worldShapes: textures
  });

  if (hud instanceof Error) {
    return fail(hud);
  }

  owned.hud = hud;

  // The `Bot n` debug label stays only for `?debug&labels`, where it marks entity ids and teams.
  const debugLabels = debugPerformance && debugParams.labels;
  const projectileGeometry = new SphereGeometry(0.5, 12, 8);
  const projectileMaterial = new MeshBasicNodeMaterial({
    color: PROJECTILE_COLOUR
  });
  projectileMaterial.colorNode = materialColor;
  // T-463 (owner 2026-11-20): every weapon's projectile glows in Modern; the ball another weapon wears too.
  // spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
  markSelfLit(projectileMaterial, 'effect');

  /** The original's keyboard and mouse bindings (T-140). */
  const controls = modules.createControls({
    /** The last authoritative inventory, including the mounted slot. */
    tray: () => bus.getState().match?.tray ?? []
  });
  // The match: a session, its driver and the input source (`sim-loop.ts`). `restart` builds new ones. The closures name
  // `matchRig` and `ticks`, defined below: they are first called by the start, after both exist.
  let gate: ReturnType<typeof createPlayerGate> | undefined;
  let publishTick: (() => void) | undefined;
  const simLoop = modules.createSimLoop({
    createPlayback: observer
      ? (session) =>
          createSpectatorDriver(
            session,
            keys,
            ticks.onTick,
            // spec: docs/specs/networking/classic-directory.md#live-spectators
            // The player's mouse look and camera toggles drive the camera once per tick; the result is discarded, so
            // nothing a spectator does reaches the simulation or the transport. A free camera owns the mouse instead.
            (snapshot) => {
              if (!spectatorView?.view().freeCamera)
                matchRig.routeLook(snapshot, controls.sample());
            }
          )
      : undefined,
    files: { content: contentText, shapes: shapeBlob, terrain: terrainFile },
    /** Builds the input source of each start over the match's controls, look and script. */
    inputs: (trajectory) =>
      modules.createInputSource({
        // The keyboard drives the people only; the simulation plays (and drops outside inputs for) a CPU seat.
        clientIds: modules.clientIdsOf(setup),
        controls,
        look: matchRig.routeLook,
        script: benchmark
          ? createBenchmarkScript({ trajectory })
          : script
            ? modules.createFireScript({
                aim,
                holdTicks: 10,
                idleTurns: idle,
                shots,
                /** T-153: the aim reads the trajectory aid's path of the bot it charges. */
                trajectory
              })
            : undefined
      }),
    keys,
    local: !observer && room.kind === 'local',
    /** Shows the failure and clears the device's record. */
    onFail: (error) => {
      log.error('simulation stopped', { message: error.message });
      bus.dispatch({
        message: error.message,
        status: 'error',
        type: 'renderer/failed'
      });
    },
    /** Draws the replicated shapes of a new session. */
    onSession: (created) => {
      // The replicated shapes (T-264): placed by the simulation's rule, the same on every start, so drawn once.
      if (replicas.any) {
        const drawn = replicas.draw(created.replicas());

        if (drawn instanceof Error) {
          return drawn;
        }

        if (drawn?.group.parent === null) {
          scene.add(drawn.group);
        }
      }

      return undefined;
    },
    /** Hands each tick to the fan-out. */
    onTick: (report) => {
      ticks.onTick(report);
      publishTick?.();
    },
    setup,
    sim
  });
  const { rayCast, rayT, terrainCast } = simLoop;

  // The bots' footprints (T-185), when the dev server has the converted images.
  const decals = modules.createDecals();
  const footprints = modules.createFootprints({
    cast: terrainCast,
    hooks: { add: decals.add }
  });

  scene.add(decals.group);

  // The additive pass is shared by SingleCannon's particles and the world's emitters: each reports whether it has an additive
  // particle alive, and the pass runs when either does (T-225).
  // Match weapon trails, explosions, debris, splash and shake (T-150). A checkout without the converted
  // shapes and particle textures keeps the plain projectile ball and no explosion.
  /** Looks up authored footfalls on the active player model. */
  const footTriggers = (defId: string, sequence: number) =>
    botModels.get(defId)?.triggers[sequence];
  let effects: SingleCannonEffects | undefined;
  /** Fetch combat-only assets after the manager publishes scene readiness. */
  const prefetchCombat = async () => {
    const name = 'combat-effects';
    context.events.emit({ name, type: 'asset:prefetch' });
    const loadedEffects = await modules
      .loadSingleCannonEffects({
        additive: {
          layer: ADDITIVE_LAYER,
          /** Remembers the cannon's state and runs the pass when either source has additive particles. */
          setActive: (alive: boolean) => {
            cells.cannonAdditive = alive;
            pipeline.setAdditiveActive(
              alive || (cells.worldEmitters?.additiveAlive() ?? false)
            );
          },
          setEnabled: pipeline.setExactAdditive
        },
        botExplosions: botBlowUps(
          content,
          seats.clients.map((client) => client.botDef)
        ),
        castRay: rayCast,
        footTriggers,
        heights: playerHeights(content),
        lighting,
        /**
         * The T-483 Modern bot water contact, behind `particles.playerSpray` (off: the original's particles at every
         * level, owner 2026-12-01, T-517). Per-setting quality also covers custom mixes and every apply-to-all level.
         */
        // spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
        modernParticles: () =>
          particleTuning.playerSpray &&
          matchWorld.graphics.get('particleQuality') !== 'classic',
        textures: combatTextures,
        volleySize: inFlightPeaks(content).projectiles,
        wasm: sceneObjects.wasm,
        water: mapEnvironment.waters,
        weapons: setup.type === 'sandbox' ? keys.weapons : stageRoster.weapons
      })
      .catch((error: unknown) =>
        error instanceof Error ? error : new MatchStartError(String(error))
      );
    if (loadedEffects instanceof Error) {
      if (!context.signal.aborted) {
        context.events.emit({
          cause: loadedEffects,
          name,
          type: 'asset:failed'
        });
        log.warn('combat effects unavailable', {
          message: loadedEffects.message
        });
      }
      return;
    }
    if (context.signal.aborted) {
      loadedEffects.dispose();
      return;
    }
    effects = loadedEffects;
    scene.add(effects.group);
    matchEffects.attachCannon(effects);
    context.events.emit({ name, type: 'asset:ready' });
  };

  // The entity objects and where they are each frame (`scenes/match/driver.ts`); it owns the item and weapon shapes.
  // The weapons that deploy a shape on impact, by weapon id (the wall gun's `EnergyWall`), for the driver and the stage.
  const deployedShapes = deployedShapeUrls(content);
  // The room roster's bots and weapons, staged by the warm-up (T-503).
  const stageRoster = rosterOf(seats.clients);
  // The match's warm-up queue (T-552): every shape the driver loads uploads its textures before it is used. It compiles
  // nothing: the stage frames draw every shape the match loads before play, and compiling the instances against the scene
  // pass in the queue made play run at 30 Hz for seconds after each shot (measured, the queue's "No compile" rule).
  // spec: docs/specs/game/engine/shader-warm-up.md#the-queue
  const warmQueue = createWarmUpQueue({
    /** Uploads one texture ahead of the first frame that samples it. */
    initTexture: (texture) => {
      renderer.initTexture(texture);
    }
  });

  disposer.add(warmQueue.dispose);
  const driver = modules.createMatchDriver<BotInstance>({
    /** The plain ball a projectile with no shape of its own is drawn as. */
    ball: () => new Mesh(projectileGeometry, projectileMaterial),
    bots: {
      /** Makes a bot's animator over its model and the content. */
      animate: (bot, defId) =>
        modules.createBotAnimator(
          bot,
          content,
          undefined,
          botModels.get(defId)?.actions,
          () =>
            groundDropParams.mode === 'ik' &&
            (matchWorld.activePresetId() === 'modern' ||
              matchWorld.graphics.current().params['lighting.model'] ===
                'realtime')
        ),
      /** Makes a bot from the match's bot model. */
      create: (defId) => {
        const template = botModels.get(defId);
        if (!template)
          throw new MatchStartError(`Player shape was not loaded for ${defId}`);
        return template.model.create();
      }
    },
    debugLabels,
    deployedShapes,
    dev: import.meta.env.DEV,
    /** Each bot's drone slots and offsets from the content (`droneMounts`, `player.cs:737-740`). */
    droneMounts: (defId) => droneMountsOf(content, defId),
    /** Reads the combat effects once their background load has finished. */
    get effects() {
      return effects;
    },
    effectWeapon: EFFECT_WEAPON,
    // T-534: the bodies rest their nearer sole on the drawn ground (presentation only; the holders keep the sim's place).
    groundDrop: modules.createGroundDropDriver(
      {
        /** The definition's `boundingBox` half extents in x and y (`PlayerData.boundingBox`, `player.cs:757`). */
        box: (defId) => {
          const extent = playerDefinitions(content)[defId]?.armor?.boundingBox;

          return extent === undefined
            ? undefined
            : [(extent[0] ?? 0) / 2, (extent[1] ?? 0) / 2];
        },
        drawnTerrain: matchWorld.terrain?.drawnHeights,
        // T-535: the leg solve skips bots past `ikRange` of the eye.
        eye: camera,
        rayT,
        /** The simulation's terrain-only ray. */
        terrainT: (from, to) => terrainCast.t(from, to),
        water:
          mapEnvironment.waters.length === 0
            ? undefined
            : modules.createWaterVolume(mapEnvironment.waters).contains
      },
      groundDropParams
    ),
    labels: hud.labels,
    lighting,
    // The item and weapon templates lease from the engine's GPU content cache (T-390).
    loaders: modules.createShapeLoaders({
      geometryDetail: matchWorld.stack.geometryDetail,
      gpu: context.gpu,
      lighting,
      textures
    }),
    /** A view pool that grew past its size says so once. */
    log: (message) => {
      log.warn(message);
    },
    maxRenderDpr: preset.render.maxRenderDpr,
    // The dev pose's parser exists in debug builds only (T-393).
    parseDevPose: seamModule?.parseDevPose,
    peaks: inFlightPeaks(content),
    plates: hud.plates,
    scene,
    /** Uses the same DTS header as this entity’s model. */
    shadowBounds: (defId) => {
      const url = botModels.get(defId)?.url;
      if (url === undefined) return undefined;
      const bounds = shapeBoundsOf(url);
      const facts = shapeFactsOf(url);
      return bounds && facts ? { ...bounds, ...facts } : undefined;
    },
    shadows: projectedShadows,
    warmQueue,
    weaponsAvailable: manifest.weapons
  });
  const { presentation } = driver;
  // The match camera (T-385): the director, the chase and orbit poses, the FOV and aspect, over the driver's holders.
  const localSeats = localSeatsOf(setup, !observer && room.kind === 'local');
  const matchRig = modules.createMatchRig({
    camera,
    controlledProjectiles: controlledProjectileKeys(content),
    controls,
    holderOf: driver.holderOf,
    /** The client of this peer in a networked match. */
    localClient: () => matchNet.localClient() ?? localPerson,
    maxFrameMs: MAX_FRAME_MS,
    /** The people whose input this page samples. */
    ownsLook: (client) =>
      !observer &&
      (localSeats === null || (client !== null && localSeats.includes(client))),
    params: cameraParams,
    // The dev camera's parser exists in debug builds only (T-393).
    parseDevCamera: seamModule?.parseDevCamera,
    rayCast,
    /** The effects' shake, once they are built. */
    shake: (shaken) => {
      effects?.applyShake(shaken);
    },
    viewport: context.viewport
  });
  // The seats this page plays in a local match with CPU seats, so the HUD shows a CPU's turn as a remote player's; the
  // rig's release clears them with it (one scope entry).
  bus.dispatch({
    seats: localSeats,
    type: 'match/local-seats'
  });
  // spec: docs/specs/game/engine/animation.md#foot-ik-setting
  // T-537: the player's Foot IK setting picks the ground drop's mode from the start and through every change; it stops
  // following with the rig (one scope entry).
  const stopFootIk = followFootIkSetting();
  disposer.add(() => {
    matchRig.dispose();
    stopFootIk();
    bus.dispatch({ seats: null, type: 'match/local-seats' });
  });

  // The mission's `ParticleEmitterNode`s (T-225), drawn from the datablocks in the content. Optional like the effects: a
  // missing particle texture or module leaves the map without them.
  const emitterData = modules.readWorldEmitters(content, map);

  if (emitterData instanceof Error) {
    log.warn('world emitters not read', { message: emitterData.message });
  } else if (emitterData.nodes.length > 0) {
    const loadedEmitters = await modules
      .loadWorldEmitters({
        additive: { layer: ADDITIVE_LAYER },
        data: emitterData,
        /** Whether the exact additive accumulation is on. */
        exact: () => effects?.exactAdditive() ?? false,
        loadTexture: worldParticleTexture(textures),
        wasm: sceneObjects.wasm,
        waters: mapEnvironment.waters.map(({ position, scale }, index) => ({
          area: scale[0] * scale[1],
          /** The block's mesh, so the frame orders it among the emitters (`environment.tuning.waters` is in the same order). */
          drawable: environment.tuning.waters[index]?.mesh,
          surfaceZ: fluidRegion(position, scale).surfaceZ
        }))
      })
      .catch((error: unknown) =>
        error instanceof Error ? error : new MatchStartError(String(error))
      );

    if (loadedEmitters instanceof Error) {
      log.warn('world emitters not loaded', {
        message: loadedEmitters.message
      });
    } else {
      cells.worldEmitters = loadedEmitters;
      scene.add(loadedEmitters.group);
    }
  }

  // The trajectory aid (`GuiTrajectoryHud`, T-156): the dots along the turn client's predicted shot, up to the room's ceiling.
  await hud.loadAid();

  // spec: docs/specs/networking/match-report.md#the-ranked-match
  // The ranked side (T-528, ADR 0062): a networked match of people only. A CPU seat, a sandbox, an observer or a lone
  // person awards nothing, so it records nothing and reports nothing.
  const ranked =
    room.kind !== 'local' &&
    rankedEligible({
      networked: true,
      observer: observer !== undefined,
      people,
      setup
    })
      ? modules.createRankedMatch({
          botsPerClient: setup.settings.playersPerClient,
          crypto: sim.rankedCrypto,
          documents: Promise.all([
            sha256Hex(simBytes),
            sha256Hex(new TextEncoder().encode(contentText)),
            sha256Hex(terrainFile),
            sha256Hex(shapeBlob)
          ]).then(([simBuild, contentHash, terrain, shapes]) => ({
            content: contentHash,
            shapes,
            simBuild,
            terrain,
            versions: {
              assets: data.params.versions.assets,
              client: data.params.versions.client,
              sim: data.params.versions.sim ?? 'dev'
            }
          })),
          identity: modules.rankedIdentity(),
          log,
          /** Authenticates this recorder's last certified remote input. */
          loss: (seat, epoch, from) => {
            bus.emit({ epoch, from, seat, type: 'match/rank-loss' });
          },
          people,
          /** Hands the registration to the shell, which sends it to the room directory before tick 0 (never awaited). */
          register: (registration) => {
            bus.emit({ registration, type: 'match/rank-key' });
          },
          /** Hands the report to the shell, which sends it to the room directory (never awaited). */
          report: (report) => {
            bus.emit({ report, type: 'match/report' });
          },
          /** Authenticates this device's first newly authored input epoch. */
          resume: (epoch, to) => {
            bus.emit({ epoch, to, type: 'match/rank-resume' });
          },
          roomId: room.roomId,
          setup,
          storage: localStorage
        })
      : undefined;

  // The net session (T-381): the rollback session and its driver exist once the opponent has joined; it owns the
  // match's state (the network status, the active-match record, the failure that stopped it) and the link.
  const matchNet = modules.createMatchNet({
    ...(context.spectators?.role === 'player'
      ? {
          /** Offers one agreed removal tick to the room directory. */
          onDropExpired: (seat: number, tick: number) => {
            bus.emit({ seat, tick, type: 'match/drop-expired' });
          }
        }
      : {}),
    /** Publishes the farewell once every input needed to leave is available. */
    onExitReady: ({ bytes, tick }) => {
      bus.emit({
        tick,
        type: 'match/left-round',
        ...(bytes ? { bytes } : {})
      });
    },
    /** Authenticates the returning seat's last connected frontier independently of the replay report. */
    onRecoverSeat: (frontier) => {
      bus.emit({ frontier, type: 'match/rank-recover' });
    },
    // The match's durable checkpoint on this device, so a reload or a new tab resumes it (match.md, "Reconnecting").
    ...(room.kind === 'local'
      ? {}
      : { checkpoints: createIndexedDbCheckpoints('room:' + room.roomId) }),
    /** Builds the rollback driver of the opponent that joined. */
    createDriver: ({ clientId, send, session }) =>
      modules.createNetDriver({
        inputs: modules.createInputSource({
          clientIds: [clientId],
          controls,
          look: matchRig.routeLook,
          script: script
            ? modules.createFireScript({
                aim,
                client: clientId,
                holdTicks: 10,
                idleTurns: idle,
                shots,
                /** T-153: the aim reads the trajectory aid's path of the bot it charges. */
                trajectory: (buffer) => session.trajectory(buffer)
              })
            : undefined
        }),
        keys,
        /** The monotonic clock the delay controller reads. */
        now: () => performance.now(),
        onTick: ticks.onTick,
        ...(teamSeat === undefined
          ? {}
          : {
              peers: people.filter((id) => id !== clientId)
            }),
        send,
        session
      }),
    /**
     * Creates the rollback session for the local seat; a ranked match starts from its commit-reveal's seed and records
     * its signed replay from tick 0 (T-528). A `replacement` session recovers from another peer's history: the ranked
     * side signs only newly authored inputs after its recovery epoch begins (INV-NET-007).
     */
    createSession: (clientId: number, replacement = false) => {
      const setupText = JSON.stringify(
        ranked === undefined ? setup : { ...setup, seed: ranked.seed() }
      );
      const created = sim.createNetSession(
        {
          content: contentText,
          setup: setupText,
          shapes: shapeBlob,
          terrain: terrainFile
        },
        clientId
      );

      if (!(created instanceof Error))
        ranked?.attach(created, setupText, replacement);

      return created;
    },
    debugPerformance,
    fail: simLoop.fail,
    /** A rollback match runs on its own timer, which waits while paused or on the manual clock. */
    halted: () => manualClock || cells.paused,
    log,
    loop: simLoop,
    // Seat reservations apply to people; the simulation decides when the round ends, including CPU seats.
    people: people.length,
    /** Tells the network panel. */
    publish: (net) => {
      bus.dispatch({ net, type: 'net/update' });
    },
    ...(ranked === undefined ? {} : { ranked }),
    ...(assignedSlot === undefined ? {} : { seat: assignedSlot }),
    // The page's link is read when the record is written and at each heartbeat, after a host shared its room.
    rejoinLink: page.link,
    roomId: room.kind === 'local' ? null : room.roomId,
    storage: localStorage,
    // The match's own assets, client and sim versions (T-392), each in its own field.
    versions: data.params.versions
  });
  // Chat over the net link, kill lines, the lag icon and the crosshair feeds (T-180).
  hud.wire({
    /** GuiCrossHairHud checks the control object and the eased camera distance (bin:0x4e44cf). */
    atPlayerEye: () =>
      matchRig.readout.mode() === 'bot' && matchRig.state.pos() === 0,
    bus,
    /** The original's keyboard and mouse bindings. */
    controls,
    local: room.kind === 'local',
    /** Supplies local client to the match layer. */
    localClient: () => matchNet.localClient() ?? localPerson,
    /** Supplies send reliable to the match layer. */
    sendReliable: (bytes, slot) =>
      matchNet.link()?.sendReliable(bytes, slot) ?? false,
    /** The running session, for the aid's path. */
    session: () => simLoop.session() ?? matchNet.session(),
    /** Supplies since last received ms to the match layer. */
    sinceLastReceivedMs: () => matchNet.link()?.sinceLastReceivedMs() ?? null,
    /** The session's terrain and static ray cast. */
    terrainT: (from, to) =>
      rayT(from as [number, number, number], to as [number, number, number])
  });

  /**
   * The match's sound (T-079) on the engine's audio context: starts the sounds of the snapshot's events, the mission's
   * emitters and music (read from the content, T-221) and the blimp's engine loop (the movie's `PlayAudio` key, T-110,
   * T-194); the dev route serves the files.
   */
  const sound = modules.createMatchAudio({
    audio: context.audio,
    blimp:
      sceneObjects.engineSoundDelayMs === undefined
        ? undefined
        : {
            delayMs: sceneObjects.engineSoundDelayMs,
            /** The blimp's place now, which the engine loop follows. */
            position: () => sceneObjects.blimpPosition()
          },
    content,
    footTriggers,
    map,
    // The bots' water sounds test the map's own `WaterBlock`s (T-224); a map with none has no water to be in.
    water:
      mapEnvironment.waters.length === 0
        ? null
        : modules.createWaterVolume(mapEnvironment.waters)
  });

  // The map's `Lightning`s (T-203) and the effects' drive (`scenes/match/effect-triggers.ts`, T-386): the strikes, the cannon's effects,
  // the world's emitters, the decals and the footprints, called in the order this scene always called them.
  const lightning = modules.createMatchLightning({
    /** The module's lightning bridge. */
    createBridge: (capacity) => sim.createLightningBridge(capacity),
    /** The thunder through the match's audio, at the strike's place (`bin:0x502690`). */
    onThunder: (cue) => {
      sound.playOneShot(cue.profile, cue.delaySeconds, cue.position);
    },
    /** Logs the module's message. */
    onUnavailable: (message) => {
      log.warn('lightning unavailable', { map, message });
    },
    rayT,
    rules: mapEnvironment.lightning,
    scene,
    seed,
    /** The session a strike asks for its bot target (the local one, or the rollback one). */
    session: () => simLoop.session() ?? matchNet.session(),
    terrainCast,
    textures,
    waters: mapEnvironment.waters
  });
  const matchEffects = modules.createMatchEffects({
    cannon: effects,
    decals,
    footprints: { ...footprints, footTriggers },
    lightning
  });

  matchEffects.attachWorldEmitters(cells.worldEmitters);
  /**
   * The roster's weapons (with their projectiles) and the combat effects, started once and awaited before the warm-up, so
   * the stage compiles them under the loading overlay instead of the first weapon select, shot or explosion compiling them
   * in play (T-552, causes 1 and 9).
   */
  let combatLoad: Promise<void> | undefined;
  /** Starts the combat content's load once and resolves when it settled (a failed load leaves the plain ball). */
  const loadCombat = () => {
    combatLoad ??= (async () => {
      for (const weapon of stageRoster.weapons) driver.weaponModelFor(weapon);
      // A failed shape load leaves its shape out (the plain ball, no weapon), as a load in play did.
      await Promise.all([
        prefetchCombat(),
        driver.loaded().catch(() => undefined)
      ]);
    })();

    return combatLoad;
  };

  context.events.on('scene:ready', () => {
    lane = 'prefetch';
    void modules.loadFootprintTextures(combatTextures).then((loaded) => {
      if (context.signal.aborted) {
        for (const map of Object.values(loaded)) map?.dispose();
      } else decals.attachTextures(loaded);
    });
    // A scene that reaches readiness without its warm-up (`?skipwarmup`) still loads the combat content.
    void loadCombat();
    lane = 'deferred';
  });

  // The tick fan-out (`scenes/match/tick-fanout.ts`): the sound, the effects, the HUD, the log and the seam's trail.
  const ticks = modules.createTickFanout({
    driver,
    hud,
    inspector,
    log,
    matchEffects,
    simLoop,
    snowWind: matchWorld.snowWind,
    sound,
    tap: stutter?.tap
  });
  if (stutter !== undefined) disposer.add(stutter.dispose);

  // Everything built since the GUI font, for a start that fails below.
  built.push(
    () => {
      projectileGeometry.dispose();
      projectileMaterial.dispose();
    },
    () => {
      driver.dispose();
    },
    // WHY: the old body freed the effects after the sound on a failed start (`fail` runs this list last built first), so the
    // effects are registered first (T-386).
    () => {
      matchEffects.dispose();
    },
    () => {
      sound.dispose();
    }
  );

  const started = room.kind === 'local' ? simLoop.start() : undefined;

  if (started !== undefined) {
    return fail(started);
  }

  if (observer) {
    const session = simLoop.session();
    if (!session) return fail(new MatchStartError('Missing observer session'));
    disposer.add(
      observer.bind({
        /** Applies a confirmed player departure. */
        departure: (bytes) => !session.observeDeparture(bytes),
        /** Feeds this peer’s input frames into the observer simulation. */
        frame: (bytes, slot) =>
          !session.observeMessage(slot, bytes, performance.now()),
        /** Catches up using a normal reconnect handover. */
        resume: (bytes) => !session.observeResume(bytes),
        tick: session.tick
      })
    );
  }
  const participant =
    context.spectators?.role === 'player' ? context.spectators : undefined;
  let admit: ((transport: Transport) => Transport) | undefined;
  if (participant) {
    const [signer, verifier] = await Promise.all([
      roundSigner(participant.secret),
      roundVerifier(participant.link.key)
    ]);
    const { setup: matchSetup, type, versions } = data.params;
    const publicSetup = JSON.stringify({
      map,
      setup: matchSetup,
      type,
      versions
    });
    /** Admits peers to this transport connection. */
    admit = (transport) => {
      gate?.dispose();
      gate = createPlayerGate({
        setup: publicSetup,
        signer,
        transport,
        verifier,
        ...(assignedSlot === undefined ? {} : { slot: assignedSlot }),
        /** Supplies the same input history a reconnecting client uses. */
        handover: () => {
          const bytes =
            matchNet.session()?.checkpoint() ??
            simLoop.session()?.spectatorHandOver();
          return bytes instanceof Uint8Array ? bytes : undefined;
        },
        name:
          setup.clients.find((client) => client.id === (assignedSlot ?? 0))
            ?.name ?? m.MsgPlayerName(),
        /** Only unscoped chat reaches a spectator. */
        onObserverChat: (name, text) => {
          chat.push(chatMessage(name, text, false));
        }
      });
      return gate.transport;
    };
    disposer.add(() => gate?.dispose());
    disposer.add(
      chat.onSend((message) => {
        if (!message.team) gate?.publicChat(message.text);
      })
    );
    if (room.kind === 'local') {
      try {
        const net = admit(enterMatchNetwork(participant.link, page, false));
        disposer.add(() => {
          void net.close();
        });
        // A CPU seat's inputs are not in the history: every viewer recomputes them (cpu-players.md, "Seat").
        const clients = modules.clientIdsOf(setup);
        /** Sends local player frames to any connected spectators. */
        publishTick = () => {
          if (!gate?.observers()) return;
          const local = simLoop.session();
          if (!local) return;
          // Repeat recent inputs on the unreliable channel just as rollback peers do.
          for (const slot of clients) {
            const bytes = local.spectatorFrames(
              slot,
              Math.max(0, local.tick() - 4)
            );
            if (bytes instanceof Uint8Array && bytes.length)
              gate.publish(bytes);
          }
        };
      } catch (error) {
        log.warn('match network unavailable', { message: String(error) });
      }
    }
  }

  if (debugPerformance) {
    const requested = debugParams.camera;
    const refused =
      requested === null ? null : matchRig.setDevCamera(requested);

    if (refused !== null) {
      log.warn('camera parameter ignored', { reason: refused.message });
    }
  }

  if (debugPerformance) {
    const requested = debugParams.pose;
    const refused = requested === null ? null : driver.setDevPose(requested);

    if (refused !== null) {
      log.warn('pose parameter ignored', { reason: refused.message });
    }
  }

  // The match's render-scale cap on the engine's viewport, restored by the scope's disposer from here on. It is held
  // before the warm-up, so the warm-up renders at the capped size (T-393: moving it to `activate` would change those sizes
  // wherever the device pixel ratio is above the cap).
  const renderScaleCap = modules.holdRenderScaleCap(
    context.viewport,
    () => presentation.maxRenderDpr,
    disposer
  );
  const activation = modules.createActivation({
    /** The bind handler of this fake or option. */
    bind: (port) => modules.bindRenderer(bus, port),
    cap: renderScaleCap,
    cells,
    controls: {
      /** Attaches player bindings for the lifetime of this activation; the touch layer reaches them through the port. */
      attach: () => {
        // A spectator uses the player's own controls outside the free camera, which the view attaches and detaches.
        if (spectatorView)
          return spectatorView.attach(window, canvas, (target) =>
            controls.attach(target, canvas)
          );
        const detach = controls.attach(window, canvas);
        // spec: docs/specs/ui/touch.md#the-controls-seam
        context.touch?.set(controls.touch);
        // spec: docs/specs/ui/gamepad.md#the-pad-seam
        context.pad?.set(controls.pad);
        return () => {
          context.touch?.set(null);
          context.pad?.set(null);
          detach();
        };
      }
    },
    hud,
    /** The size the engine's viewport measured. */
    measure: () => context.viewport.current(),
    /** Restarts the match from tick 0. */
    reset: () => {
      // A match over the network has no restart: the other peer would not follow (`simLoop.reset` does nothing).
      simLoop.reset(() => {
        ticks.clear();
        for (const drops of matchWorld.precipitation) drops.resetLandings();
        matchWorld.plantLeak(scene);
      });
    },
    rig: matchRig,
    subscribe: context.viewport.subscribe
  });
  // Explicit `?benchmarkScene=1` local match iframe bridge: same-origin parent protocol, transient settings,
  // baking + shader warm-up and deterministic visible-only combat frame sampling.
  let awaitingMatchFrame = true;
  let warmingBenchmark = false;
  const benchmarkBridge = benchmark
    ? createBenchmarkBridge({
        /** Applies transient graphics settings without touching player storage. */
        applySettings: (settings) => matchWorld.graphics.setMany(settings),
        /** Finishes sky/lighting bakes for the newly applied trial settings and drains the GPU queue. */
        bakeInitial: async (signal) => {
          signal.throwIfAborted();
          await pipeline.bakeInitial(signal);
          signal.throwIfAborted();
          await modules.gpuIdle(renderer);
        },
        /** Resets the local match back to tick 0 so every trial replays identical combat. */
        resetMatch: () =>
          simLoop.restart(() => {
            ticks.clear();
            for (const drops of matchWorld.precipitation) drops.resetLandings();
          }),
        /** Advances the simulation deterministically past the opening countdown into active combat. */
        stepLeadIn: (count) => {
          const stepMs = simLoop.session()?.tickMs ?? 32;

          for (let index = 0; index < count; index += 1) {
            simLoop.time.deltaMs = stepMs;
            simLoop.advance();
            driver.stepTime.seconds = stepMs / 1000;
            driver.step();
            cells.clock.deltaMs = stepMs;
            cells.clock.seconds = (simLoop.fedMs()?.[0] ?? 0) / 1000;
            matchEffects.advanceFrom(cells.clock, simLoop.latest());
          }
        },
        /** Compiles pipelines for the newly applied trial settings. */
        warmUp: async (signal) => {
          warmingBenchmark = true;
          awaitingMatchFrame = true;
          await warmMatch(signal);
          if (!signal.aborted) warmingBenchmark = false;
        }
      })
    : undefined;

  const { draw, frame } = modules.createMatchFrame({
    ...(benchmarkBridge === undefined ? {} : { benchmark: benchmarkBridge }),
    camera,
    cells,
    driver,
    /** Reads the combat effects once their background load has finished. */
    get effects() {
      return effects;
    },
    hud,
    lightning,
    local: room.kind === 'local',
    manualClock,
    matchEffects,
    pipeline,
    presentation: room.kind === 'local' ? undefined : matchNet.presentation,
    profile: timing?.profile,
    rayT,
    /** The render width handler of this fake or option. */
    renderWidth: () => context.viewport.renderWidth(),
    rig: matchRig,
    simLoop,
    sound,
    world: matchWorld
  });

  /**
   * Compiles the match's pipelines before its first visible frame (and before each benchmark trial), once the combat
   * content has loaded (T-552).
   */
  const warmMatch = async (signal: AbortSignal) => {
    if (bus.getState().status !== 'loading')
      bus.dispatch({ status: 'loading', type: 'renderer/loading' });
    await loadCombat();
    if (signal.aborted) return;
    // The Modern particle feature dresses each marked layer material (soft fade, lit smoke) in a sweep every 60 frames;
    // dressed now, the warm-up compiles the programs play draws (T-552).
    pipeline.dressParticles();
    await warmLoaded(signal);
    // The loading screen waits for every shape the warm-up loaded to be uploaded and compiled (owner 2026-12-04: "It's ok
    // if loading takes longer.").
    await warmQueue.drained();
  };
  /** The warm-up over the loaded match. */
  const warmLoaded = (signal: AbortSignal) =>
    modules.warmUpMatch(
      {
        draw,
        driver,
        effects,
        hud,
        /** The idle handler of this fake or option. */
        idle: () => modules.gpuIdle(renderer),
        /** The latest handler of this fake or option. */
        latest: () => simLoop.latest(),
        manualClock,
        pipeline,
        projectile: {
          geometry: projectileGeometry,
          material: projectileMaterial
        },
        scene,
        sceneObjects,
        stage: {
          /** The stage's pieces over the match's own driver, camera, effects and HUD: no sim, no session, no sound. */
          deps: (spent) => ({
            /** Frames the row with the match camera, and gives the pose back. */
            camera: (center, width) => frameStage(camera, center, width),
            driver,
            effects:
              effects === undefined
                ? undefined
                : {
                    /** Advances the cannon's kits only. */
                    advance: (ms) => {
                      matchEffects.stageAdvance(ms);
                    },
                    /** Pools, lights and queue back to the baseline. */
                    end: () => {
                      matchEffects.stageEnd();
                    },
                    randomState: effects.renderRandom,
                    /** Starts the stage's events through the cannon triggers. */
                    start: ({ events, snapshot }) => {
                      matchEffects.stageStart({ events, snapshot });
                    }
                  },
            /** One stage frame: the projected shadows of the row (the frame's `world.finish`), the overlays over the row's snapshot, then the stack. */
            frame: (snapshot) => {
              // As the frame's `draw`: the labels and the plates take the viewport first. Under the manual clock the
              // stage runs before any match frame, and plates drawn with their 1 x 1 default screen scale their name sheet
              // past the device's texture limit (T-503, measured: a 20916 x 7347 texture in the presets suite).
              hud.update();
              // The bots' shadow bitmaps render in `finish`, not in the stack: without it their pipelines compile on the
              // first real frame (T-503, measured: 6 late `projected-shadow-view.ts` pipelines).
              matchWorld.finish();
              hud.warm();
              hud.render(snapshot);
              pipeline.render();
            },
            hud: {
              /** Removes the stage's labels. */
              clearFeedback: () => {
                hud.clearFeedback();
              },
              /** Shows the stage's labels. */
              feedback: (events) => {
                hud.stageFeedback(events);
              }
            },
            /** Every effect layer shown for the frames drawn inside. */
            reveal: (draw) => {
              if (effects === undefined) draw();
              else effects.warm(draw);
            },
            spent
          }),
          // Every match stages its whole roster: bots, weapons, projectiles, effects, care package items, and the weapons
          // that deploy a shape (the wall gun's wall) as that shape too (T-505, T-552).
          roster: {
            ...stageRoster,
            deployed: stageRoster.weapons.filter((weapon) =>
              deployedShapes.has(weapon)
            )
          }
        },
        statics,
        /** The world emitters handler of this fake or option. */
        worldEmitters: () => cells.worldEmitters
      },
      signal
    );
  // spec: docs/specs/game/scenes/match.md#sandbox-controls
  // Only a sandbox match, local or in a room started as one (solo or multiplayer), routes operator commands: to the
  // local session, or to the rollback session that shares them with peers. The operator panel reaches the route over
  // the bus with no `?debug` or Inspector; any other match has neither the route nor the binding.
  const sandboxBus =
    (room.kind !== 'local' ||
      data.params.soloRoomSandbox === true ||
      DEBUG_BUILD) &&
    !observer &&
    setup.type === 'sandbox'
      ? await import('./sandbox-bus.ts')
      : undefined;
  const sandboxRoute = sandboxBus?.createSandboxRoute({
    local: simLoop.session,
    net: matchNet.session,
    networked: room.kind !== 'local'
  });
  let unbindSandbox: (() => void) | undefined;
  // The Inspector groups and console commands of the same route: a debug page (`?debug`) of a sandbox only.
  const sandboxModule =
    import.meta.env.MODE !== 'production' &&
    sandboxRoute !== undefined &&
    context.debug !== undefined
      ? await Promise.all([
          import('../../debug/sandbox-controls.ts'),
          import('../../debug/sim-commands.ts')
        ])
      : undefined;
  let releaseSandbox: (() => void) | undefined;
  const debugSeam = seamModule?.createDebugSeam({
    applyViewport: activation.applyViewport,
    cells,
    content,
    decals,
    draw,
    driver,
    /** Reads the combat effects once their background load has finished. */
    get effects() {
      return effects;
    },
    footprints,
    hud,
    inspector,
    lagMs,
    lightning,
    mapEnvironment,
    matchNet,
    matchRig,
    matchWorld,
    preset,
    renderer,
    ...(sandboxModule === undefined || sandboxRoute === undefined
      ? {}
      : { sandbox: sandboxRoute.send }),
    simLoop,
    sound,
    ticks,
    timing,
    transportPlan,
    uniformTracker
  });

  /** Starts the networked match's session; set when the room is networked, run once at `activate`. */
  let connectNet: (() => void) | undefined;

  if (room.kind !== 'local' && transportPlan !== undefined) {
    if (room.kind === 'host') {
      // The credentials go in the address bar's fragment, which the browser never sends anywhere (INV-NET-003).
      page.shareRoom(room);
    }

    disposer.add(
      bus.onEvent((event) => {
        if (event.type === 'match/leave-round') matchNet.leave();
        if (event.type === 'match/rank-epoch-key')
          ranked?.epochKey(event.seat, event.epoch, event.key);
        if (event.type === 'match/seat-presence')
          matchNet.presence(event.host, event.seats);
        if (event.type === 'match/player-departed') matchNet.depart(event);
      })
    );
    /** Connects the room once the warm-up ended (T-503), so the rollback session and its pump start after the stage. */
    connectNet = () => {
      matchNet.connect((handlers) => {
        const raw = transportPlan.connect({
          io: gateIoOf(page),
          roomId: participant?.link.round ?? room.roomId,
          secret: participant?.link.key ?? room.secret,
          versions: data.params.versions
        });
        return modules.createNetLink({
          ...handlers,
          ...(teamSeat === undefined
            ? { slot: assignedSlot }
            : { seat: teamSeat }),
          lagJitterMs,
          lagLoss,
          lagMs,
          onReliable: hud.receive,
          transport: admit?.(raw) ?? raw
        });
      });
    };
  }

  const dispose = modules.createDispose({
    detach: activation.detach,
    driver,
    hud,
    inspector,
    matchEffects,
    matchNet,
    projectile: {
      /** Frees the plain ball's geometry and material. */
      dispose: () => {
        projectileGeometry.dispose();
        projectileMaterial.dispose();
      }
    },
    rig: matchRig,
    simLoop,
    sound,
    stopMatch: ticks.stop,
    uniformTracker,
    world: matchWorld
  });

  debugSeam?.populateInspector();
  activation.applyViewport();

  log.debug('match initialized', {
    botModels: botModels.size,
    tickMs: simLoop.session()?.tickMs
  });

  /** The local session the `cpu` levers write to; a networked match has none, and says so. */
  const localSession = () => {
    const local = simLoop.session();

    if (local === undefined) {
      throw new Error(
        'the cpu levers need a local match (a networked match cannot be tuned)'
      );
    }

    return local;
  };

  return {
    /** Finishes the load-time rendering work under the scene's loading overlay. */
    bakeInitial: async () => {
      context.signal.throwIfAborted();
      await pipeline.bakeInitial(context.signal);
      context.signal.throwIfAborted();
      await modules.gpuIdle(renderer);
    },
    ...(debugSeam === undefined ? {} : { graphics: debugSeam.graphics }),
    // Bound in a local match only: a networked match has no local session to tune, and a lever read there throws, which
    // stopped every networked debug match from starting.
    // spec: docs/specs/game/cpu-players.md#difficulties
    ...(DEBUG_BUILD && room.kind === 'local'
      ? {
          cpuTuning: {
            /** The tables in force; a match without a local session has none. */
            read: () => localSession().cpuTuning.read(),
            /** Sets the tables on the local session; a networked match refuses. */
            write: (json: string) => localSession().cpuTuning.write(json)
          }
        }
      : {}),
    graphicsSettings: matchWorld.graphics,
    match: debugSeam?.match,
    net: debugSeam?.net,
    pipeline: pipeline.describe,
    resources: debugSeam?.resources,
    /** What the scene manager drives: `warmUp` between `create` and `activate`, `frame` once per loop frame after it, `dispose` once. */
    scene: {
      /** Publishes sandbox controls only while this match owns the scene. */
      activate: () => {
        // The warm-up (and its stage) is over: a networked match starts its rollback session now, so the peers begin
        // together only once each side is ready (T-503). A local match advances only in `frame`.
        connectNet?.();
        connectNet = undefined;
        activation.activate();
        benchmarkBridge?.activate();
        if (sandboxBus !== undefined && sandboxRoute !== undefined) {
          unbindSandbox = sandboxBus.bindSandboxBus({
            bus,
            content,
            route: sandboxRoute,
            snapshot: simLoop.latest
          });
        }
        const match = debugSeam?.match;
        if (
          sandboxModule !== undefined &&
          match?.simDebug !== undefined &&
          context.debug !== undefined
        ) {
          const controls = sandboxModule[0].createSandboxControls({
            content,
            /** Reads the outcome from the session commands reach now, including after a reset. */
            debugOutcome: () => sandboxRoute?.outcome() ?? null,
            ...(inspector === undefined
              ? {}
              : { inspector: inspector.inspector }),
            simDebug: match.simDebug,
            snapshot: simLoop.latest
          });
          context.debug.expose('sandbox', controls.commands);
          context.debug.expose(
            'sim',
            sandboxModule[1].createSimCommands(match)
          );
          /** Revokes the published controls before disposing their session. */
          releaseSandbox = () => {
            controls.dispose();
            context.debug?.expose('sandbox', undefined);
            context.debug?.expose('sim', undefined);
          };
        }
      },
      /** Removes the sandbox binding and controls before the Inspector and session are disposed. */
      dispose: () => {
        benchmarkBridge?.dispose();
        unbindSandbox?.();
        releaseSandbox?.();
        dispose();
      },
      // spec: docs/specs/game/engine/shader-warm-up.md#the-step
      /** Uncovers the canvas once a live snapshot replaces the staged pixels. */
      frame: (info) => {
        if (warmingBenchmark) return;
        if (frame(info) && awaitingMatchFrame) {
          awaitingMatchFrame = false;
          if (bus.getState().status === 'loading')
            bus.dispatch({
              backend: backendIdOf(renderer),
              sceneTerrain: true,
              type: 'renderer/ready'
            });
        }
      },
      /** Compiles the match's pipelines before its first visible frame. */
      warmUp: warmMatch
    }
  };
};

/** Binds the match's lever groups for the lifetime of its scene scope. */
// spec: docs/specs/game/engine/scene-levers.md#rules
const bindScopedLevers = (
  context: SceneContext<EngineContext>,
  graphics: GraphicsSettings | undefined,
  cpuTuning: CpuTuningPort | undefined
) => {
  const binder = context.debug?.levers;

  if (binder === undefined) return;
  for (const unbind of bindMatchLevers(binder)) context.disposer.add(unbind);
  // T-521: the CPU players' tuning tables, over the local session only.
  if (cpuTuning !== undefined) {
    context.disposer.add(bindCpuLevers(binder, cpuTuning));
  }
  if (graphics !== undefined) {
    context.disposer.add(bindGraphicsLevers(binder, graphics));
  }
};

/**
 * The match's definition over a body factory (the real one, or a fake in a test). The match is exclusive: the previous
 * scene is disposed before its assets load, because two heavy scenes alive at once would exceed the GPU memory budget
 * (ADR 0016).
 */
// spec: docs/specs/game/scenes/match.md#the-scene
export const matchSceneOf = (
  createBody: CreateMatchBody
): SceneDefinition<MatchData, EngineContext> => ({
  /** Builds the body, hands its seams to the debug record when there is one, and returns the scene the loop drives. */
  async create(context, data) {
    const body = await createBody(context, data);

    if (body instanceof Error) {
      return body;
    }

    // The seams exposed by name besides `match`, `net` and `resources`: `graphics`, a validation scene's own, and the
    // `perf` probe of a body that describes its pipeline (debug sessions of a debug build only, T-452).
    const named: [string, unknown][] = [
      ...(body.graphics === undefined
        ? []
        : [['graphics', body.graphics] as [string, unknown]]),
      ...Object.entries(body.seams ?? {})
    ];
    const perf =
      import.meta.env.MODE !== 'production' &&
      DEBUG_BUILD &&
      context.debug !== undefined &&
      body.pipeline !== undefined
        ? (await import('../../debug/perf-snapshot.ts')).createPerfProbe({
            loop: context.loop,
            pipeline: body.pipeline,
            renderer: context.renderer,
            ...(body.graphicsSettings === undefined
              ? {}
              : { settings: body.graphicsSettings })
          })
        : undefined;

    if (perf !== undefined) {
      context.disposer.add(perf.dispose);
      named.push(['perf', perf.commands]);
    }

    for (const [name, seam] of named) context.debug?.expose(name, seam);

    context.debug?.expose('match', body.match);
    context.debug?.expose('net', body.net);
    context.debug?.expose('resources', body.resources);

    // spec: docs/modern-rendering/dynamic-resolution.md#frame-cap-as-built-t-456
    // Limit fps at Target fps (T-456) caps the engine loop while this scene lives; Classic leaves it uncapped.
    // A benchmark scene applies transient settings per trial and never attaches to saved player graphics.
    if (body.graphicsSettings !== undefined) {
      if (body.bakeInitial !== undefined && data.benchmark !== true)
        context.disposer.add(
          attachPlayerGraphics(body.graphicsSettings, context.loop)
        );
      context.disposer.add(
        body.graphicsSettings.attachFrameCap(context.loop.setFrameCap)
      );
    }

    const scene =
      body.bakeInitial === undefined && context.debug?.levers !== undefined
        ? {
            ...body.scene,
            /** Validation scenes bind their groups when they activate. */
            activate: () => {
              bindScopedLevers(context, body.graphicsSettings, body.cpuTuning);
              body.scene.activate();
            }
          }
        : body.scene;

    if (body.bakeInitial !== undefined) {
      try {
        context.signal.throwIfAborted();
        bindScopedLevers(context, body.graphicsSettings, body.cpuTuning);
        await context.debug?.levers?.applyInitial?.();
        await body.bakeInitial();
      } catch (error) {
        if (data.benchmark === true) {
          postBenchmarkError(
            error instanceof Error ? error.message : String(error)
          );
        }
        scene.dispose();
        throw error;
      }
    }

    if (named.length === 0 || context.debug === undefined) return scene;

    // The page builds `window.botzin` from its own key list once the load resolves, after `create` exposed the seams
    // (`shell/Game.tsx`), so the named seams are exposed again on the first frame, when the handle exists. Until the page
    // passes every exposed seam through, this keeps `window.botzin.graphics` (ADR 0050 Decision 5), `perf` and a
    // validation scene's seam without editing the shell (T-450 scope rules; question in T-450).
    let late = true;

    return {
      ...scene,
      /** Exposes the named seams once more on the first frame, then draws the frame. */
      frame: (info) => {
        if (late) {
          late = false;
          for (const [name, seam] of named) context.debug?.expose(name, seam);
        }

        scene.frame(info);
      }
    };
  },
  exclusive: true,
  planAssets: planMatchAssets,
  /** The scene's own `resolve`, with the page's transport plan as its capability. */
  resolve: (context, input) =>
    resolveMatch(
      {
        ...context,
        planTransport: planMatchTransport,
        sandboxEnabled: DEBUG_BUILD || context.spectators?.role === 'spectator'
      },
      input
    )
});

/**
 * The match's body, or, in a debug build behind `?debug`, the validation scene its params ask for (`?sink`,
 * `?feature=<name>`; T-452). The validation module is a dynamic import behind the build gate: a production build holds
 * none of it and always plays the match.
 */
// spec: docs/specs/game/scenes/validation.md#routing
const createBody: CreateMatchBody = async (context, data) => {
  const request = data.params.debug.devScene;

  if (
    import.meta.env.MODE !== 'production' &&
    DEBUG_BUILD &&
    data.params.debug.performance &&
    request !== undefined
  ) {
    return (await import('./validation/route.ts')).composeValidationScene(
      context,
      data,
      request,
      {
        composeMatch,
        matchModules
      }
    );
  }

  return composeMatch(context, data);
};

/** The match scene. */
// spec: docs/specs/game/engine/scene-management.md#the-registry
export const scene = matchSceneOf(createBody);
