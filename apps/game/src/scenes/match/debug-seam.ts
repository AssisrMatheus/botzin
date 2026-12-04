// The match's debug seam (T-059, T-117, T-393 moved it out of the old body): the members `window.botzin.match`, `.net` and
// `.resources` hold for the browser tests, and the Inspector's panels. Every member only reads or drives what the match
// already holds; none decides a rule. The scene imports this module dynamically behind `DEBUG_BUILD`, so a production
// build contains none of it (INV-LEVERS-002), including the dev camera's and dev pose's markers and conversions it names.
import type { resolve } from '@botzin/graphics-presets/preset';
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { materialColor } from 'three/tsl';
import {
  type Object3D,
  Raycaster,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import type { DecalDebugSeam } from '../../debug/decal-commands.ts';
import type { attachInspector } from '../../debug/dev-inspector.ts';
import type { SimDebugSeam } from '../../debug/sim-commands.ts';
import type { trackUniformGroups } from '../../debug/uniform-groups.ts';
import type { createDecals } from '../../render-kit/effects/decals.ts';
import type {
  createFootprints,
  DECAL_BLOCKS
} from '../../render-kit/effects/footprints.ts';
import type {
  LightningDesc,
  MapEnvironment
} from '../../render-kit/world/map-environment.ts';
import type { createMatchAudio } from './audio.ts';
import type { MatchDriver } from './driver.ts';
import type { createMatchLightning } from './effect-triggers.ts';
import type { MatchCells } from './frame.ts';
import type { GpuTiming } from './gpu-timing.ts';
import type { Hud } from './hud.ts';
import type { createMatchNet } from './net/net-session.ts';
import type { MatchData } from './resolve.ts';
import type { createSimLoop } from './sim/sim-loop.ts';
import type { NetSession } from './sim/sim-wasm.ts';
import type { SingleCannonEffects } from './singlecannon-effects.ts';
import type { TickFanout } from './tick-fanout.ts';
import type { MatchWorld } from './world.ts';

import { DEBUG_BUILD } from '../../debug/debug-build.ts';
import { readFootGround } from '../../debug/foot-ground.ts';
import { changedPixels } from '../../debug/frame-diff.ts';
import { createGraphicsCommands } from '../../debug/graphics-commands.ts';
import { renderObjectCounts } from '../../debug/uniform-groups.ts';
import { groundDropParams } from '../../render-kit/animation/ground-drop-params.ts';
import { blendPose, toScene } from '../../render-kit/interpolation.ts';
import { DEV_CAMERA_MARKER, sceneToTorque } from '../../renderer/dev-camera.ts';
import { DEV_POSE_MARKER, torqueMatrix } from '../../renderer/dev-pose.ts';
import { CAMERA_OFFSET, type MatchRig } from './camera-rig.ts';
import { NET_HUD_MS } from './net/net-session.ts';

/** The dev camera's and the dev pose's parameter parsers, handed to the rig and the driver in debug builds only. */
export { parseDevCamera } from '../../renderer/dev-camera.ts';
export { parseDevPose } from '../../renderer/dev-pose.ts';

/** Half the size, in device pixels, of the window around a bot where the with/without comparison counts. */
const INSPECT_HALF = 70;
/** The capture's layers: only the nameplates, as the read-back always held (bit 0, the nameplate layer). */
const CAPTURE_LAYERS = 0b001;

/**
 * The match's field-item limit: `fieldItems.maxItems` of the loaded content (`$Game::MaxItems`, `script:base/server/game.cs:6`),
 * or `null` when the content has none.
 */
const fieldItemLimit = (content: unknown) => {
  const items: unknown =
    typeof content === 'object' && content !== null
      ? Reflect.get(content, 'fieldItems')
      : undefined;
  const limit: unknown =
    typeof items === 'object' && items !== null
      ? Reflect.get(items, 'maxItems')
      : undefined;

  return typeof limit === 'number' ? limit : null;
};

/**
 * Checks at compile time that the `match` object has the members the shell's commands read (`debug/sim-commands.ts`,
 * `debug/decal-commands.ts`); the shell receives it untyped through the debug record.
 */
const checkedMatchSeam = <Seam extends DecalDebugSeam & SimDebugSeam>(
  seam: Seam
) => seam;

/** What the seam reads and drives: the match's pieces. */
export type DebugSeamDeps = Readonly<{
  /** Applies the cap and takes the viewport size (the Inspector's lever calls it). */
  applyViewport: () => void;
  cells: MatchCells;
  /** The loaded content (`content.json`). */
  content: unknown;
  decals: Pick<ReturnType<typeof createDecals>, 'stats'>;
  /** Draws the snapshot as a frame does; `present` false stops before the render. */
  draw: (snapshot: RenderSnapshot, present?: boolean) => void;
  driver: MatchDriver;
  effects: SingleCannonEffects | undefined;
  footprints: Pick<ReturnType<typeof createFootprints>, 'place'>;
  hud: Hud;
  inspector:
    | Pick<NonNullable<ReturnType<typeof attachInspector>>, 'populate'>
    | undefined;
  /** The simulated lag the page configured, for the Inspector's readout. */
  lagMs: number;
  lightning: ReturnType<typeof createMatchLightning>;
  mapEnvironment: MapEnvironment;
  matchNet: ReturnType<typeof createMatchNet>;
  matchRig: MatchRig;
  matchWorld: MatchWorld;
  preset: Exclude<ReturnType<typeof resolve>, Error>;
  renderer: WebGPURenderer;
  /** The sandbox route's send (`sandbox-bus.ts`), present only on a debug page of a sandbox match. */
  sandbox?: (command: string) => string | undefined;
  simLoop: ReturnType<typeof createSimLoop>;
  sound: ReturnType<typeof createMatchAudio>;
  ticks: Pick<TickFanout, 'advance' | 'events'>;
  /** The GPU timing, present only with `?debug&performance`. */
  timing: GpuTiming | undefined;
  transportPlan: MatchData['transport'];
  uniformTracker: ReturnType<typeof trackUniformGroups> | undefined;
}>;

/** A texture as the census reads it. */
type CensusTexture = {
  readonly image?: { height?: number; width?: number };
  readonly isRenderTargetTexture?: boolean;
  readonly name?: string;
};

/** Where each counted texture was made (`memoryCensus(name)`), for a leak's owner. */
const censusStacks = new WeakMap<CensusTexture, string>();

/** Wraps an `info`'s texture counting so the live textures can be listed (`memoryCensus`, T-466). */
const trackTextures = (info: object) => {
  const live = new Set<CensusTexture>();
  const target = info as {
    createTexture: (texture: CensusTexture) => void;
    destroyTexture: (texture: CensusTexture) => void;
  };
  const create = target.createTexture.bind(target);
  const destroy = target.destroyTexture.bind(target);

  /** Counts a texture the renderer made, with where it was made. */
  target.createTexture = (texture) => {
    live.add(texture);
    censusStacks.set(texture, new Error('created').stack ?? '');
    create(texture);
  };
  /** Forgets a texture the renderer freed. */
  target.destroyTexture = (texture) => {
    live.delete(texture);
    destroy(texture);
  };

  return live;
};

/** An unnamed owner's shape for the material audit (T-466): vertex count, attributes, colour texture, render order. */
const shapeOf = (node: object, material: unknown) => {
  const geometry = (
    node as { geometry?: { attributes?: Record<string, { count?: number }> } }
  ).geometry;
  const attributes = geometry?.attributes ?? {};
  const map = (material as { map?: null | { name?: string } }).map;

  return `${String(attributes.position?.count ?? 0)} vertices [${Object.keys(attributes).join(',')}], map ${map?.name ?? 'none'}, transparent ${String((material as { transparent?: boolean }).transparent)}, order ${String((node as { renderOrder?: number }).renderOrder)}`;
};

/**
 * Builds the seam over the match's pieces.
 * @param deps - The pieces.
 * @returns The three seam objects, and the Inspector's panel population.
 */
// spec: docs/specs/game/scenes/match.md#the-debug-seam

export const createDebugSeam = (deps: DebugSeamDeps) => {
  const {
    cells,
    content,
    decals,
    draw,
    driver,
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
    simLoop,
    sound,
    ticks,
    timing,
    transportPlan,
    uniformTracker
  } = deps;
  /** The textures counted since the first `memoryCensus` call (dev only). */
  let censusLive: Set<CensusTexture> | undefined;
  const { applyViewport } = deps;
  const {
    camera,
    environment,
    foliage,
    interiors,
    lighting,
    pipeline,
    projectedShadows,
    scene,
    sceneObjects,
    stack,
    statics,
    terrain
  } = matchWorld;
  const { devFogStart } = matchWorld.switches;
  const worldInputs = matchWorld.inputs;
  const fogModel = stack.fog;
  const { holderOf, place, presentation } = driver;
  /**
   * Starts a node frame as the renderer's animation loop does (three r186 `Animation.js`: `nodeFrame.update()`), so a
   * read-back rendered outside the loop is a frame of its own. `nodeFrame` is the renderer's private `_nodes.nodeFrame`.
   */
  const startNodeFrame = () => {
    const nodes = Reflect.get(renderer, '_nodes') as
      undefined | { nodeFrame?: { update: () => void } };

    if (nodes?.nodeFrame === undefined) {
      throw new Error(
        'three renderer has no node frame (Renderer._nodes.nodeFrame)'
      );
    }

    nodes.nodeFrame.update();
  };
  let lastNetStats: ReturnType<NetSession['stats']> | undefined;
  let lastNetStatsAt = 0;

  /** The simulation values the dev inspector shows. Reads only: a copy of counters, never a write (INV-DATA-001). */
  const readSim = () => {
    const nowMs = performance.now();

    // The module's counters are read at most four times a second, like the network panel.
    const netSession = matchNet.session();

    if (netSession !== undefined && nowMs - lastNetStatsAt >= NET_HUD_MS) {
      lastNetStatsAt = nowMs;
      lastNetStats = netSession.stats();
    }

    const stats = netSession === undefined ? undefined : lastNetStats;

    return {
      confirmedTick:
        stats?.confirmedTick ?? simLoop.latest()?.confirmedTick ?? 0,
      inputDelay: stats?.delay ?? 0,
      maxInputDelay: stats?.maxDelay ?? 0,
      maxRollbackDepth: stats?.maxDepth ?? 0,
      netStatus: matchNet.state().net,
      rollbackDepth:
        stats === undefined ? 0 : Math.max(0, stats.tick - stats.confirmedTick),
      rollbacks: stats?.rollbacks ?? 0,
      rttConfiguredMs: lagMs * 2,
      // T-165: the fixed binary frame the shell reads each tick (`packages/sim/src/frame.rs`), read in place.
      snapshotBytes: (simLoop.session() ?? netSession)?.frameBytes() ?? 0,
      snapshotEntities: simLoop.latest()?.entities.length ?? 0,
      snapshotEvents: simLoop.latest()?.events.length ?? 0,
      tick: simLoop.latest()?.tick ?? 0,
      ticksRun: simLoop.driver()?.stats().ticksRun ?? 0
    };
  };
  /**
   * Renders the pipeline offscreen at the current camera and reads the pixels back (screenshots of WebGPU are
   * unreliable). The target is 8-bit and not `SRGBColorSpace`: the pipeline's `output` stage already encodes in the
   * shader, so an sRGB target would encode a second time (ADR 0015, review). It is device-sized, while the scene pass
   * follows the canvas, so above the 1.75 render DPR cap the pass is stretched to it.
   */
  const readFrame = () => {
    // The nameplates at the read-back's size, then the frame with only their layer (`CAPTURE_LAYERS`).
    hud.renderPlates(cells.viewport.deviceWidth, cells.viewport.deviceHeight);

    return stack.readFrame(
      cells.viewport.deviceWidth,
      cells.viewport.deviceHeight,
      CAPTURE_LAYERS
    );
  };

  /**
   * For each bot: where its object is in the scene next to the snapshot's position, how far it floats above the
   * ground (the terrain mesh or a static's collision hull), where it lands on the screen, and how many pixels change in a window around it when the bots are
   * hidden (proof that the converted model is drawn there).
   */
  const inspect = async () => {
    const snapshot = simLoop.latest();

    if (snapshot === undefined) {
      return [];
    }

    draw(snapshot);

    const withBots = await readFrame();

    driver.setBotsVisible(false);
    draw(snapshot);

    const withoutBots = await readFrame();

    driver.setBotsVisible(true);
    draw(snapshot);
    camera.updateMatrixWorld();

    return snapshot.entities
      .filter((entity) => entity.kind === 'bot')
      .map((entity) => {
        const holder = holderOf(entity.id);
        const pose = blendPose(entity.prev, entity.curr, snapshot.alpha);
        const expected = toScene(pose.position);
        const position = holder?.position ?? new Vector3(Number.NaN);
        const ray = new Raycaster(
          new Vector3(position.x, position.y + 50, position.z),
          new Vector3(0, -1, 0)
        );
        // The ground is what the simulation collides with: the terrain and the statics' collision hulls (the
        // `role: 'collision'` nodes of the converted shapes). The highest surface at or below the bot is its ground.
        const hulls: Object3D[] = [];

        statics.group.traverse((node) => {
          if (node.userData.role === 'collision') {
            hulls.push(node);
          }
        });
        const hits = ray
          .intersectObjects(
            terrain === undefined ? hulls : [terrain.mesh, ...hulls],
            true
          )
          .filter((hit) => hit.point.y <= position.y + 0.01)
          .sort((a, b) => b.point.y - a.point.y);
        const ground = hits[0];
        const ndc = position
          .clone()
          .add(new Vector3(0, 0.75, 0))
          .project(camera);
        const centreX = ((ndc.x + 1) / 2) * cells.viewport.deviceWidth;
        const centreY = ((1 - ndc.y) / 2) * cells.viewport.deviceHeight;

        return {
          changed: changedPixels(
            withBots,
            withoutBots,
            cells.viewport.deviceWidth,
            {
              centreX,
              centreY,
              half: INSPECT_HALF
            }
          ),
          clientTeam: entity.team,
          groundGap: ground === undefined ? null : position.y - ground.point.y,
          groundHits: hits.map((hit) => hit.point.y),
          id: entity.id,
          model: holder?.children.length ?? 0,
          onScreen: Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1 && ndc.z < 1,
          scene: [position.x, position.y, position.z],
          snapshot: [...expected],
          snapshotSim: pose.position
        };
      });
  };
  /** Hands the Inspector its panels: the camera, the environment, the lighting, the pipeline and the sim readout. */
  const populateInspector = () => {
    inspector?.populate({
      applyViewport,
      background: environment.background,
      camera,
      /** Whether `?camera=` froze the camera. */
      cameraFrozen: () => matchRig.devCameraFrozen(),
      cameraOffset: CAMERA_OFFSET,
      /** The match clock in seconds. */
      clockSeconds: () => cells.clock.seconds,
      environment: environment.tuning,
      fog: fogModel,
      layers: [
        ...(terrain === undefined
          ? []
          : [{ name: 'terrain', object: terrain.mesh }]),
        { name: 'statics', object: statics.group },
        { name: 'interiors', object: interiors.group },
        { name: 'sceneObjects', object: sceneObjects.group },
        ...(foliage === undefined
          ? []
          : [{ name: 'foliage', object: foliage.mesh }])
      ],
      lighting,
      pipeline,
      presentation,
      shadows: projectedShadows,
      sim: readSim,
      sun: mapEnvironment.sun,
      /** The viewport the tracker measured. */
      viewport: () => cells.viewport
    });
  };
  const match = checkedMatchSeam({
    ...(DEBUG_BUILD
      ? {
          /**
           * Loads a `.cube` colour-grading LUT from a URL as the `grade` lever group's `custom` table and selects it
           * (`features/tone-grade.ts`). Returns the failure message, or undefined. The grade shows while
           * `grade.enabled` is on and the preset is Modern.
           */
          loadLut: async (url: string) =>
            matchWorld.toneGrade() === undefined
              ? 'tone and grade levers not loaded yet'
              : (await matchWorld.toneGrade()?.loadCube(url))?.message,
          /**
           * Dev placement of a footprint decal (T-219, `debug/decal-commands.ts`): the print of `decal` under the world point,
           * through the live step's ray and decal path, `ageMs` into its life. Returns the refusal message, or undefined.
           */
          placeFootprint: (
            decal: keyof typeof DECAL_BLOCKS,
            position: readonly [number, number, number],
            yaw: number,
            ageMs: number
          ) =>
            footprints.place(decal, position, yaw, ageMs)
              ? undefined
              : 'no print: the ray from above the point found no terrain',
          /** Returns Classic and refuses unavailable variants. */
          preset: (id?: string) => matchWorld.setPreset(id)
        }
      : {}),
    ...(DEBUG_BUILD && deps.sandbox !== undefined
      ? {
          /**
           * Queues a debug command for the sandbox (T-183, `debug/sim-commands.ts`, `docs/architecture/levers.md`):
           * JSON of the schema's `DebugCommand`, through the same route as the operator panel (the local session, or
           * the rollback session that shares it with the peer). Returns the refusal message, or undefined when queued.
           */
          simDebug: deps.sandbox
        }
      : {}),
    ...(import.meta.env.DEV
      ? {
          /**
           * The kit check (T-368): the latest snapshot drawn at a fixed water clock with only the map world shown (sky,
           * water, terrain, statics, interiors and the lights), read back, against the same frame from a scene built from the
           * render kit alone (`debug/kit-frame.ts`). Compared here, channel by channel: `within` counts the pixels whose
           * largest channel difference is at most `bound`, `varied` the match pixels unlike its first one (a blank frame
           * would pass otherwise).
           */
          kitFrames: async (seconds: number, bound = 13) => {
            const snapshot = simLoop.latest();

            if (snapshot === undefined) {
              return { error: 'no snapshot yet' };
            }

            startNodeFrame();
            cells.clock.seconds = seconds;
            draw(snapshot, false);

            const shown = new Set<Object3D>([
              ...lighting.objects,
              interiors.group,
              statics.group,
              ...(terrain === undefined ? [] : [terrain.mesh]),
              ...environment.objects
            ]);
            const hidden = scene.children.filter(
              (child) => child.visible && !shown.has(child)
            );
            const width = cells.viewport.deviceWidth;
            const height = cells.viewport.deviceHeight;

            for (const child of hidden) child.visible = false;
            const matchPixels = await stack.readFrame(width, height);
            for (const child of hidden) child.visible = true;

            const { readKitFrame } = await import('../../debug/kit-frame.ts');
            const kitPixels = await readKitFrame({
              camera,
              clock: { seconds },
              environment: {
                ...(devFogStart === undefined ? {} : { fogStart: devFogStart }),
                sky: mapEnvironment.sky,
                sun: mapEnvironment.sun
              },
              geometryDetail: stack.geometryDetail.scale,
              height,
              preset,
              renderer,
              view: matchWorld.view,
              width,
              world: worldInputs
            });

            if (kitPixels instanceof Error) {
              return { error: kitPixels.message };
            }

            let equal = 0;
            let within = 0;
            let varied = 0;
            let largest = 0;

            for (let at = 0; at < matchPixels.length; at += 4) {
              let difference = 0;

              for (let channel = 0; channel < 3; channel += 1) {
                difference = Math.max(
                  difference,
                  Math.abs(
                    (matchPixels[at + channel] ?? 0) -
                      (kitPixels[at + channel] ?? 0)
                  )
                );
              }

              if (difference === 0) equal += 1;
              if (difference <= bound) within += 1;
              largest = Math.max(largest, difference);
              if (
                matchPixels[at] !== matchPixels[0] ||
                matchPixels[at + 1] !== matchPixels[1] ||
                matchPixels[at + 2] !== matchPixels[2]
              )
                varied += 1;
            }

            return {
              equal,
              height,
              hidden: hidden.length,
              largest,
              pixels: width * height,
              varied,
              width,
              within
            };
          },
          /**
           * The field-item limit of the running match, read-only: `fieldItems.maxItems` of the loaded content, which is
           * `$Game::MaxItems` (`script:base/server/game.cs:6`). The restart check (`e2e/mvp.ts` `settle`) waits for this
           * many items instead of a copy of it (T-252).
           */
          maxItems: fieldItemLimit(content),
          /** Overrides a plate label for captures without changing the simulation. */
          plateName: (id: number, text: null | string) => {
            driver.setPlateName(id, text);
          }
        }
      : {}),
    /** Feeds `milliseconds` of wall-clock time to the fixed loop, as that much real time would. */
    advance: (milliseconds: number) => ticks.advance(milliseconds),
    /** Development builds: a buffer of the Modern ambient read back (`sky`, `skySh`, `skyShLive`, `sun`), or `undefined`. */
    ambientRead: async (
      which: 'sky' | 'skySh' | 'skyShLive' | 'sun' | 'sunTarget'
    ) => {
      const values = await matchWorld.graphics.ambient()?.read(which);

      return values === undefined ? undefined : Array.from(values);
    },
    /**
     * Places and freezes the camera at `x,y,z;tx,ty,tz;fov` in Torque world coordinates (T-096), or releases it with
     * `null`. Returns the refusal message, or `null` when it took.
     */
    camera: (value: null | string) =>
      matchRig.setDevCamera(value)?.message ?? null,
    /** The camera as drawn: scene and Torque position and aim, the vertical FOV, aspect and the frozen flag. */
    cameraState: () => {
      camera.updateMatrixWorld();
      const forward = camera.getWorldDirection(new Vector3());

      return {
        aspect: camera.aspect,
        forwardTorque: sceneToTorque([forward.x, forward.y, forward.z]),
        frozen: matchRig.devCameraFrozen(),
        horizontalFovDegrees:
          (2 *
            Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) *
            180) /
          Math.PI,
        marker: DEV_CAMERA_MARKER,
        /** The camera director's mode of the latest snapshot (T-178). */
        mode: matchRig.readout.mode(),
        /** The turn phase of the snapshot `mode` was computed from (the drawn one; `match.snapshot()` is a tick ahead). */
        modePhase: matchRig.readout.phase(),
        modeTurnClient: matchRig.readout.turnClient(),
        positionScene: camera.position.toArray(),
        positionTorque: sceneToTorque([
          camera.position.x,
          camera.position.y,
          camera.position.z
        ]),
        /** The camera rig (T-151): the third-person fraction, the head and the orbit angles. */
        rig: {
          eyeElevation: matchRig.state.eyeElevation(1),
          headYaw: matchRig.state.headYaw(1),
          orbit: { ...matchRig.state.orbit },
          pos: matchRig.state.pos()
        },
        verticalFovDegrees: camera.fov
      };
    },
    /**
     * The latest snapshot drawn at a fixed water clock and read back (T-091 look check): the same state gives the
     * same pixels, so two captures compare. Returns the frame size and its RGBA bytes.
     */
    capture: async (seconds: number) => {
      const snapshot = simLoop.latest();

      if (snapshot === undefined) {
        return undefined;
      }

      // Every per-frame update `draw` makes, at this clock, then the read-back's own render, as a node frame of its own:
      // three re-skins a skinned mesh once per `frameId` (`Skinning.js`), which only its animation loop advances
      // (`Animation.js`), so a capture rendered within the last frame's id reused that frame's bone matrices, a function
      // of frame timing (T-274).
      startNodeFrame();
      cells.clock.seconds = seconds;
      draw(snapshot, false);

      return {
        height: cells.viewport.deviceHeight,
        pixels: await readFrame(),
        width: cells.viewport.deviceWidth
      };
    },
    /**
     * Per bot: the clips its threads are on after the latest snapshot (T-065): the body's root and arm sequences, the
     * mounted weapon and the image thread's sequence and clip.
     */
    clips: () => {
      const snapshot = simLoop.latest();

      if (snapshot !== undefined) {
        place(snapshot);
      }

      return [...driver.entities]
        .filter(([, object]) => object.animator !== undefined)
        .map(([id, object]) => ({ id, ...object.animator?.active() }));
    },
    /** SingleCannon's effects as drawn now: visible meshes of each kind and the live pools (T-150); `null` without them. */
    effects: () => deps.effects?.describe() ?? null,
    /** Points the camera at one entity until cleared with `null`. */
    focus: (id: null | number) => {
      matchRig.setFocus(id);
    },
    /** The placed foliage billboards (T-097): `[x, y, z, width, height, flipped]` in Torque axes. */
    foliage: () =>
      (foliage?.items ?? []).map((item) => [
        item.x,
        item.y,
        item.z,
        item.width,
        item.height,
        item.flipped
      ]),
    /**
     * T-532: one bot's lowest drawn foot vertices (left and right, skinned at the drawn pose) with the drawn ground and
     * the simulation's ground under each, Torque axes (`debug/foot-ground.ts`, `e2e/foot-ground.ts`).
     */
    footGround: (id: number) =>
      readFootGround({
        holder: holderOf(id),
        interiors: interiors.group,
        /** The simulation's ray over terrain and statics. */
        rayT: (from, to) => simLoop.rayT(from, to),
        /** T-535: the ground drop's sole samples (heel and toe gaps in the harness). */
        soleSamples: driver.entities.get(id)?.ground?.samples,
        statics: statics.group,
        terrain: terrain?.mesh,
        /** The simulation's terrain-only ray. */
        terrainT: (from, to) => simLoop.terrainCast.t(from, to)
      }),
    /** Recent frame alphas (real-time mode) and counters of the loop. */
    frames: () => ({
      ...simLoop.driver()?.stats(),
      alphas: simLoop.recentAlphas()
    }),
    /**
     * T-534: one bot's ground drop: the drawn body's offset under its holder, its weight and target, and the grounds the
     * rule read under each sample (soles, then the box), or null for a bot without one.
     */
    groundDrop: (id: number) => {
      const object = driver.entities.get(id);
      const drop = object?.ground;

      return drop === undefined
        ? null
        : {
            ...drop.state,
            alive: drop.flags[0] === 1,
            collision: [...drop.collision],
            grounds: [...drop.grounds],
            /** T-535: the leg solve's state (`IK_STATE` slots of `ground-drop-driver.ts`) and the animated sole corners. */
            ik: [...drop.ik],
            ikCorners: [...drop.corners],
            inWater: drop.flags[1] === 1,
            /** T-537: the mode in use (the Foot IK setting, or an explicit lever). */
            mode: groundDropParams.mode,
            pivotY: object?.model?.parent?.position.y ?? null,
            /** T-535: the shape's sole rig hash (bind data: equal page loads print equal hashes) and its samples. */
            rigHash: drop.rigHash ?? null,
            samples: drop.samples === undefined ? null : [...drop.samples],
            terrain: [...drop.terrain],
            touches: drop.flags[2] === 1,
            xy: [...drop.xy]
          };
    },
    /** T-535: turns one bot's ground drop cost probe on or off (`ik` cell `ms`); false for a bot without a drop. */
    groundDropTimed: (id: number, on: boolean) => {
      const drop = driver.entities.get(id)?.ground;

      if (drop === undefined) return false;
      drop.timed = on;

      return true;
    },
    inspect,
    /** The mission interiors as the scene built them: file and placement (T-264). */
    interiors: () => interiors.describe(),
    /** The map's lightning: the pool, the strikes started and the live ones (T-203). */
    lightning: () => lightning.describe(),
    /** The rendered environment's terrain, sky and water blocks (T-239). */
    mapGeometry: () => ({
      sky: environment.reflections.sky.length,
      terrain: terrain !== undefined,
      waters: environment.liquids.length
    }),
    /**
     * Every material in the loaded scene, with its owner, whether it is a node material, and the class of its colour
     * graph (T-084: a TSL node, never a fixed-function colour); `custom` marks graphs other than the default
     * `materialColor`, including terrain blending and static material slots.
     */
    materialAudit: () => {
      const audit: {
        colorNode: null | string;
        custom: boolean;
        fogged: boolean;
        /** The material's id, the number a WebGPU pipeline label carries (`renderPipeline_<type>_<id>`, T-466). */
        id: number;
        isNode: boolean;
        isTslNode: boolean;
        owner: string;
        /** The owner's parent name, to tell pooled meshes apart (T-466). */
        parent: string;
        /** The owner's vertex count and its colour texture's name, to name an unnamed owner (T-466). */
        shape: string;
        staticSlots: boolean;
        type: string;
      }[] = [];

      scene.traverse((node) => {
        if (!('material' in node)) {
          return;
        }

        const material: unknown = node.material;

        for (const item of Array.isArray(material)
          ? (material as unknown[])
          : [material]) {
          const record = item as {
            colorNode?: { constructor: { name: string }; isNode?: boolean };
            fog?: boolean;
            id?: number;
            isNodeMaterial?: boolean;
            type?: string;
          };
          const colorNode = record.colorNode;

          audit.push({
            colorNode: colorNode?.constructor.name ?? null,
            custom: colorNode !== undefined && colorNode !== materialColor,
            fogged: record.fog === true && scene.fogNode?.isNode === true,
            id: record.id ?? -1,
            isNode: record.isNodeMaterial === true,
            isTslNode: colorNode?.isNode === true,
            owner: node.name || node.type,
            parent: node.parent?.name ?? '',
            shape: shapeOf(node, item),
            staticSlots: node.userData.staticSlotVariant === 'merged',
            type: record.type ?? 'unknown'
          });
        }
      });

      return audit;
    },
    /**
     * The textures `renderer.info` has counted since the first call and not freed, grouped by name, size and kind (`rt`
     * for a render target's): the first call wraps the renderer's `info.createTexture` and `destroyTexture`, so a leak
     * hunt calls it once, changes a level, and compares two later readings (T-466 memory oracle). Dev builds only.
     */
    memoryCensus: (stacksOf?: string) => {
      censusLive ??= trackTextures(renderer.info);

      const census: Record<string, number> = {};

      for (const texture of censusLive) {
        // With a name, the creation stacks of the live textures of that name instead of the counts.
        if (stacksOf !== undefined) {
          if (texture.name === stacksOf) {
            const key = censusStacks.get(texture) ?? '';

            census[key] = (census[key] ?? 0) + 1;
          }
          continue;
        }

        const key = `${texture.isRenderTargetTexture === true ? 'rt' : 'tex'}:${texture.name ?? ''}:${String(texture.image?.width)}x${String(texture.image?.height)}`;

        census[key] = (census[key] ?? 0) + 1;
      }

      return census;
    },
    /** Reports actual scene materials and renderer counters for the performance oracle. */
    performance: () => {
      const nonNode: string[] = [];
      const withoutColorNode: string[] = [];
      let materials = 0;

      scene.traverse((node) => {
        if ('material' in node) {
          const material: unknown = node.material;
          for (const item of Array.isArray(material)
            ? (material as unknown[])
            : [material]) {
            materials += 1;
            if (
              typeof item === 'object' &&
              item !== null &&
              (!('isNodeMaterial' in item) || item.isNodeMaterial !== true)
            ) {
              nonNode.push(
                `${node.name || node.type}: ${'type' in item ? String(item.type) : 'unknown'}`
              );
            }
            if (
              typeof item === 'object' &&
              item !== null &&
              (!('colorNode' in item) ||
                item.colorNode === null ||
                item.colorNode === undefined)
            ) {
              withoutColorNode.push(node.name || node.type);
            }
          }
        }
      });

      return {
        calls: renderer.info.render.drawCalls,
        frameNumber: timing?.frameNumber() ?? 0,
        gpuSource: timing?.gpuSource() ?? 'queue upper bound',
        materials,
        nonNode,
        overlaps: timing?.overlaps() ?? 0,
        statics: statics.group.children.length,
        textureBytes: renderer.info.memory.texturesSize,
        timestamps: timing?.samples() ?? [],
        triangles: renderer.info.render.triangles,
        withoutColorNode
      };
    },
    /** Current debug render frame, without traversing the scene. */
    performanceFrame: () => timing?.frameNumber() ?? 0,
    /** Number of attributed GPU samples at or after `from`, without copying them. */
    performanceGpuCount: (from: number) => {
      return timing?.sampleCount(from) ?? 0;
    },
    /** The render pipeline's stages, target, output settings, fog and lighting (T-091; ADR 0015, decision 7). */
    pipeline: () => pipeline.describe(),
    /** How many times the output graph was rebuilt and when, kept apart from `pipeline()` (T-552). */
    pipelineGraph: () => pipeline.graphHistory(),
    /**
     * Adds an identity stage in the `display` slot, turns it on and off again, and draws a frame each time (T-091):
     * proof that toggling a stage rebuilds the output node on the real renderer. Returns what `describe` said.
     */
    pipelineProbe: () => {
      const added = pipeline.addStage({
        /** The probe stage changes nothing: it hands back the colour it was given. */
        build: (previous) => previous,
        enabled: false,
        id: 'probe',
        slot: 'display'
      });
      const observed: boolean[] = [];

      for (const enabled of [true, false]) {
        const failure = pipeline.setStage('probe', enabled);

        pipeline.render();
        observed.push(
          failure === undefined &&
            pipeline
              .describe()
              .stages.some(
                (stage) => stage.id === 'probe' && stage.enabled === enabled
              )
        );
      }

      return { added: added === undefined, observed };
    },
    /**
     * Holds one bot at `bot;x,y,z;yaw;sequence;rootPos;imagePos` in Torque coordinates, with its root and image
     * threads at fixed positions (T-028), or releases it with `null`. Returns the refusal message, or `null`.
     */
    pose: (value: null | string) => driver.setDevPose(value)?.message ?? null,
    /**
     * The bot the pose holds (or the one given), as Torque would print it: entity id, its world matrix, the position
     * and heading, and the clips and positions of its threads; `null` when no such bot is drawn (T-028).
     */
    poseState: (id?: number) => {
      const target = id ?? driver.devPose()?.bot;
      const object =
        target === undefined ? undefined : driver.entities.get(target);

      if (target === undefined || object === undefined) {
        return null;
      }

      const torque = sceneToTorque([
        object.holder.position.x,
        object.holder.position.y,
        object.holder.position.z
      ]);
      const yaw = object.holder.rotation.y;
      // Where the animated head sits above the bot's feet: negative when the pose turned the body upside down.
      object.holder.updateMatrixWorld(true);
      const head = object.holder.getObjectByName('Bip01_Head');

      return {
        ...object.animator?.active(),
        headAboveFeet:
          head === undefined
            ? null
            : head.getWorldPosition(new Vector3()).y - object.holder.position.y,
        held: driver.devPose()?.bot === target,
        id: target,
        marker: DEV_POSE_MARKER,
        matrixTorque: torqueMatrix(torque, yaw),
        nodesTorque: object.animator?.nodes() ?? null,
        positionTorque: torque,
        yaw
      };
    },
    /** The map's drawn precipitation: pool size, this frame's box and wind, steps taken (T-196). */
    precipitation: () =>
      matchWorld.precipitation.map((drops) => drops.describe()),
    /** Development builds: the Modern ambient's rebake scheduler state, or `null` without it (T-466). */
    rebakeState: () => matchWorld.graphics.ambient()?.rebakeState() ?? null,
    /** The dirigible movie actor and the `outdoorflash` shapes as the scene built them, and the movie's loop (T-110). */
    sceneObjects: () => ({
      durationMs: sceneObjects.durationMs,
      effects: sceneObjects.describeEffects(),
      failure: sceneObjects.failure()?.message ?? null,
      items: sceneObjects.describe()
    }),
    /** Holds the dirigible and the ambient clips at `seconds` since playback began; `null` releases them (T-110). */
    sceneTime: (seconds: null | number) => {
      sceneObjects.hold(seconds ?? undefined);
    },
    /**
     * Where a Torque point lands on the drawn frame, in normalised device coordinates (`x` right, `y` up, both -1 to 1),
     * and whether it is in front of the camera (T-156 placement check; the camera is the one of the last drawn frame).
     */
    screenOf: (x: number, y: number, z: number) => {
      camera.updateMatrixWorld();
      const point = new Vector3(x, z, -y).project(camera);

      return { front: point.z < 1, x: point.x, y: point.y };
    },
    /** Test seam (T-216): the projected shadows' atlas as RGBA bytes. */
    shadowAtlas: async () => Array.from(await projectedShadows.readAtlas()),
    /** Test seam (T-216): the projected shadows' dev levers, `strength` 1 is the original's. */
    shadowLevers: {
      /** Replaces the first slot's bitmap with 64 by 64 luminance bytes of the original's order. */
      setBitmap: (bytes: number[] | undefined) => {
        projectedShadows.setBitmap(
          bytes === undefined ? undefined : Uint8Array.from(bytes)
        );
      },
      setDetail: projectedShadows.setDetail,
      setEnabled: projectedShadows.setEnabled,
      setStrength: projectedShadows.setStrength
    },
    /**
     * T-532: the simulation's ground under a Torque point (its ray over terrain and statics from 4 m over to 30 m under
     * `z`), or null for none.
     */
    simGround: (x: number, y: number, z: number) => {
      const t = simLoop.rayT([x, y, z + 4], [x, y, z - 30]);

      return t < 0 ? null : z + 4 - t * 34;
    },
    /** Reads or toggles the native Classic skybox layer (`sky.layers.box`), matching the Inspector's `draw sky box`. */
    skyBox: (enabled?: boolean) => {
      if (typeof enabled === 'boolean') {
        environment.tuning.sky.layers.box = enabled;
      }

      return environment.tuning.sky.layers.box;
    },
    /**
     * The latest snapshot the renderer drew from, as a copy. The frame reader pools its entity records and rewrites
     * them each tick (`frame-reader.ts`, T-331), and a test that steps ticks keeps what it reads (`e2e/audio.ts` keeps
     * each bot's `curr.position`), so the handle hands out a detached copy. Dev and debug only; never on the frame path.
     */
    snapshot: () => structuredClone(simLoop.latest()),
    /** The mission statics as the scene built them: shape, placement and the detail level drawn now (T-097). */
    statics: () => statics.describe(),
    /**
     * The dev path (T-203): starts a strike now at the Torque point `(x, y)`. A map without a `Lightning` gets one over
     * the stock constructor's values (`STOCK_LIGHTNING`) with `fields` laid on top (a mission's own values, for a look
     * check on a map that has none); it keeps no schedule of its own (`strikesPerMinute` 0).
     */
    strike: (x: number, y: number, fields?: Partial<LightningDesc>) => {
      lightning.strikeAt(x, y, cells.clock.seconds, fields);
    },
    /** Reads or sets the shared scene sun's world-space position (`lighting.sun.position`) for lighting checks. */
    sunPosition: (next?: readonly [number, number, number]) => {
      if (next !== undefined) {
        lighting.sun.position.set(next[0], next[1], next[2]);
      }

      return [
        lighting.sun.position.x,
        lighting.sun.position.y,
        lighting.sun.position.z
      ] as const;
    },
    /** The trajectory aid as drawn now (T-156): the dots shown, whether the mesh is visible; `null` without it. */
    trajectoryAid: () => {
      const aid = hud.aid();

      return aid === undefined
        ? null
        : {
            dots: aid.count(),
            positions: aid.positions(),
            spot: aid.spotState(),
            visible: aid.mesh.visible
          };
    },
    /** The wind arrow's last pose (T-157): the wind in the camera frame, and the arrow's columns; `null` without the shape. */
    windArrowPose: () => {
      const last = hud.windArrow?.last();

      return last === undefined
        ? null
        : {
            direction: last.direction,
            x: [...last.axes.x],
            y: [...last.axes.y],
            z: [...last.axes.z]
          };
    }
  });
  const net = {
    /** Events the module reported (confirmed ticks only), oldest first. */
    events: () => ticks.events(),
    /** The state hash of every confirmed tick from `fromTick` on. */
    hashes: (fromTick = 0) => matchNet.session()?.hashes(fromTick) ?? [],
    /** What the page configured, so a test can see which transport ran and that no TURN server was used. */
    info: () => ({
      client: matchNet.localClient(),
      ...transportPlan?.info,
      opponent: matchNet.hasOpponent(),
      ...matchNet.link()?.stats()
    }),
    /** Stops the module from simulating beyond `tick` (0 lifts the limit). */
    limit: (tick: number) => {
      matchNet.session()?.limit(tick);
    },
    /** The module's counters, or undefined before the opponent joined. */
    stats: () => matchNet.session()?.stats(),
    /** `local`, `waiting`, `playing` or `left`. */
    status: () => matchNet.state().net
  };
  /** The const handler of this fake or option. */
  const resources = () => ({
    ...renderer.info.memory,
    audio: sound.stats(),
    calls: renderer.info.render.drawCalls,
    decals: decals.stats(),
    effects: deps.effects?.stats() ?? null,
    entities: driver.entities.size,
    // The parked bot views and kept stage meshes the driver holds for their pipelines (T-552).
    entityViews: driver.retained(),
    features: pipeline.ownedResources(),
    // The roots the lighting holds: a holder that left the match and stayed here is a leak (T-220).
    registered: lighting.describe().registered,
    // The uniform buffers by group name and size (T-220), so a step or growth in `uniformBuffers` names its owner.
    renderObjects: DEBUG_BUILD ? renderObjectCounts(renderer) : {},
    sceneChildren: scene.children.length,
    shadows: projectedShadows.stats(),
    shadowSlots: projectedShadows.activeCount(),
    uniformGroups: uniformTracker?.counts() ?? {},
    // The world's `ParticleEmitterNode`s (T-225): `null` on a map without any.
    worldEmitters: cells.worldEmitters?.stats() ?? null
  });

  // spec: docs/modern-rendering/quality-tiers.md#levers
  // `window.botzin.graphics`: the per-setting graphics commands over the world's settings (ADR 0050).
  const graphics = createGraphicsCommands(matchWorld.graphics);

  return { graphics, match, net, populateInspector, resources };
};
