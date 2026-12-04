// The mission objects that are neither statics, foliage, terrain, sky nor water (T-110): the map's ambient dirigible
// `Movie` (the `BOTZIN` blimp) and its two `outdoorflash` `StaticShape`s, read from the map's data (T-194,
// `map-scenery.ts`; world_1's `dirigible2`, iceland's `dirigible8`). The blimp's pose comes from the Rust movie module
// (`@botzin/movie`: the engine's `Actor::advanceTime` rule); this file places and draws.

import {
  loadMovieWasm,
  type MoviePose,
  type MutableMoviePose,
  PARTICLE_RECORD_FLOATS
} from '@botzin/movie/movie-wasm';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import {
  type AnimationClip,
  AnimationMixer,
  Box3,
  Group,
  Matrix4,
  Mesh,
  NoColorSpace,
  type Object3D,
  type PerspectiveCamera,
  type Texture,
  Vector3
} from 'three/webgpu';

import type { WorldTextures } from '../../../engine/textures/world-textures.ts';
import type { ClipSampler } from '../../../render-kit/animation/clip-sampler.ts';
import type { StaticEmitter } from '../../../render-kit/stack/features/local-lights/pool.ts';
import type { SceneLighting } from '../../../render-kit/stack/scene-lighting.ts';
import type {
  FlareDesc,
  SunDesc
} from '../../../render-kit/world/map-environment.ts';
import type { MissionWall } from '../../../render-kit/world/mission-area-wall.ts';

import {
  fetchDevBytes,
  fetchDevText
} from '../../../engine/assets/dev-assets.ts';
import { gameFileUrl } from '../../../engine/assets/game-files.ts';
import { createClipSampler } from '../../../render-kit/animation/clip-sampler.ts';
import {
  createSmokeMesh,
  createTrailDriver,
  type EngineNode,
  type ParticleRule
} from '../../../render-kit/effects/smoke-trail.ts';
import {
  disposeShapeResources,
  loadConvertedShape
} from '../../../render-kit/shapes/shape-template.ts';
import { markSelfLit } from '../../../render-kit/stack/features/emissive/emissive-output.ts';
import { shapeEmitterOf } from '../../../render-kit/stack/features/local-lights/static-emitters.ts';
import { SHADOWLESS } from '../../../render-kit/stack/scene-lighting.ts';
import { markFogOrigin } from '../../../render-kit/stack/world-fog-shapes.ts';
import { createMissionWall } from '../../../render-kit/world/mission-area-wall.ts';
import {
  detailSizesOf,
  placeStatic
} from '../../../render-kit/world/static-view.ts';
import {
  WORLD_1_SKY,
  WORLD_1_SUN
} from '../../../render-kit/world/world-environment.ts';
import {
  movieJsonRoute,
  movieScriptEvents,
  type MovieScriptKey,
  type SceneScenery,
  WORLD_1_SCENERY
} from './map-scenery.ts';
import { movieMatrix } from './movie-pose.ts';
import { createSunFlare, type FlareRule } from './sun-flare.ts';
import {
  DIRIGIBLE_EMITTER_ENABLE_TICKS,
  DIRIGIBLE_EMITTER_NODES,
  DIRIGIBLE_PARTICLE_TEXTURE,
  DIRIGIBLE_PARTICLES,
  MOVIE_TICK_MS,
  WORLD_1_SUN_FLARE
} from './world-effects.ts';
import { STATIC_SHAPE_AMBIENT } from './world-scene-objects.ts';

/** One ambient actor: its shape, the Rust movie that moves it, and the threads its movie's script keys start. */
export type ActorAssets = {
  readonly movie: MoviePlayer;
  readonly shape: SceneShape;
  /** The sequence names the movie's `playThread(slot, "name")` keys start (`whale1.mv` tick 0: `ambient`). */
  readonly threads: readonly string[];
};

/** Something that gives the blimp's pose a given time after playback began (the Rust movie, or a stand-in). */
export type MoviePlayer = {
  /**
   * The movie time in ms at which each emitter slot's `enableEmitter(slot, true)` key runs (`movieScriptEvents`);
   * absent, world_1's `DIRIGIBLE_EMITTER_ENABLE_TICKS`.
   */
  readonly emitterMs?: readonly number[];
  readonly pose: (elapsedMs: number) => Error | MoviePose;
  /** {@link MoviePlayer.poseInto} with the time in `cell[0]` ms, a typed cell: no freshly computed number is passed boxed. */
  readonly poseFrom?: (
    cell: Float64Array,
    target: MutableMoviePose
  ) => Error | true;
  /**
   * The same pose written into `target`, which the scene makes once: the frame then allocates nothing (`pose` makes a
   * record, an array and an object per call, T-329). A player without it is read through `pose`.
   */
  readonly poseInto?: (
    elapsedMs: number,
    target: MutableMoviePose
  ) => Error | true;
};

/** A pose target for {@link MoviePlayer.poseInto}: three position numbers and nine rotation numbers. */
const poseTarget = (): MutableMoviePose => ({
  position: [0, 0, 0],
  rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1]
});

/** A player's pose at a time: into `target` when the player can, else the player's own object. */
const poseOf = (
  player: MoviePlayer,
  elapsedMs: number,
  target: MutableMoviePose
): Error | MoviePose => {
  if (player.poseInto === undefined) {
    return player.pose(elapsedMs);
  }

  const result = player.poseInto(elapsedMs, target);

  return result === true ? target : result;
};

/** {@link poseOf} with the time in `cell[0]` ms. */
const poseOfCell = (
  player: MoviePlayer,
  cell: Float64Array,
  target: MutableMoviePose
): Error | MoviePose => {
  if (player.poseFrom === undefined) {
    return poseOf(player, cell[0] ?? 0, target);
  }

  const result = player.poseFrom(cell, target);

  return result === true ? target : result;
};

/** The effects of the scene objects: the sun flare and the blimp's smoke trail (each is left out when its assets are not loaded). */
export type SceneEffects = {
  readonly flare?: {
    /** The mission's `BlendMode` (`fxSunLight + 0x2b0`; `sun-flare-blend.ts`). */
    readonly blendMode?: number;
    /** The mission's `FlareTP` (`fxSunLight + 0x291`): the local flare draws in third person too (T-289). */
    readonly flareThirdPerson?: boolean;
    /** The sun light's direction in Torque axes (the way the light travels). */
    readonly lightDirection: readonly [number, number, number];
    readonly map: Texture;
    readonly rule: FlareRule;
    readonly visibleDistance: number;
  };
  readonly smoke?: {
    readonly map: Texture;
    readonly rule: ParticleRule & {
      /**
       * The live records written to the start of `target` and how many are live (the Rust rule's `recordsInto`, T-329); a rule
       * without it is read through `records()`.
       */
      readonly recordsInto?: (target: Float32Array) => number;
    };
  };
};

/**
 * The assets the scene objects are built from. A map without a `Movie` passes no `blimp` or `movie`, and one without
 * `StaticShape`s has no static shape models.
 */
export type SceneObjectAssets = {
  /** The ambient actors' shapes and movies, in the order of `scenery.actors` (`world_3`'s whales, T-236). */
  readonly actors?: readonly ActorAssets[];
  readonly blimp?: SceneShape;
  readonly effects?: SceneEffects;
  readonly movie?: MoviePlayer;
  /** One model per distinct StaticShapeData shape path. */
  readonly shapes?: ReadonlyMap<string, SceneShape>;
  readonly wall?: { readonly map: Texture; readonly mission: MissionWall };
};

/** What a frame is drawn with: the camera and the drawing buffer's width (the flare's size depends on both). */
export type SceneView = {
  readonly camera: PerspectiveCamera;
  readonly drawingWidth: number;
  /** The control object's eye in scene axes; the mission wall measures from it (T-207), else from the camera. */
  readonly eye?: undefined | { readonly x: number; readonly z: number };
  /** `TestLOS`'s ray over the match's terrain and statics (T-289); absent counts as blocked. */
  readonly lineOfSight?: (
    from: [number, number, number],
    to: [number, number, number]
  ) => boolean;
};

/** `(x, y, z) -> (-x, z, y)` of the converter, and its own inverse: Torque shape axes and a converted shape's axes. */
const CONVERTER = new Matrix4().set(
  -1,
  0,
  0,
  0,
  0,
  0,
  1,
  0,
  0,
  1,
  0,
  0,
  0,
  0,
  0,
  1
);

/**
 * A shape node's transform in Torque shape axes: the node's transform inside its model, conjugated by the converter's
 * axis map. `null` when the model has no node of that name.
 */
export const torqueNode = (
  model: Object3D,
  name: string
): EngineNode | null => {
  const node = model.getObjectByName(name);

  if (node === undefined) {
    return null;
  }

  model.updateWorldMatrix(true, true);

  const inside = new Matrix4()
    .copy(model.matrixWorld)
    .invert()
    .multiply(node.matrixWorld);
  const torque = new Matrix4()
    .copy(CONVERTER)
    .multiply(inside)
    .multiply(CONVERTER);
  const e = torque.elements;

  return {
    position: [e[12], e[13], e[14]],
    // Three's elements are column major: row r, column c is `e[c * 4 + r]`.
    rotation: [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]]
  };
};

/** A converted shape: its model and the clips its glTF carries. */
export type SceneShape = {
  readonly clips: readonly AnimationClip[];
  readonly model: Object3D;
};

/** Indicates that the scene objects could not be loaded or built. */
class SceneObjectsError extends Error {
  readonly name = 'SceneObjectsError';
}

/** What a scene without a movie reports when asked for the blimp's pose, made once so the report allocates nothing. */
const NO_MOVIE = new SceneObjectsError('the scene has no movie');

/** What a model's nodes are: the visual meshes stay, every other role (collision, detail markers) is hidden. */
const hideNonVisual = (model: Object3D) => {
  model.traverse((node) => {
    const { role } = node.userData as Record<string, unknown>;

    if (typeof role === 'string' && role !== 'visual') {
      node.visible = false;
    }
  });
};

/**
 * Keeps the largest detail level of a model visible and hides the smaller ones (`TSShape::details` is sorted
 * largest first, `detailSizesOf`). `HYPOTHESIS`: the engine picks the level from the projected size every frame
 * (`ShapeBase::prepRenderImage`); an ambient actor in view is large on screen, so its largest level is the one drawn.
 */
const keepLargestDetail = (model: Object3D) => {
  const [largest] = detailSizesOf(model);

  model.traverse((node) => {
    const { dtsDetailSize } = node.userData as Record<string, unknown>;

    if (
      largest !== undefined &&
      typeof dtsDetailSize === 'number' &&
      dtsDetailSize < largest
    ) {
      node.visible = false;
    }
  });
};

/**
 * Builds the scene objects from prepared assets: the blimp under its own holder (moved each frame), and one holder
 * per mission `StaticShape` with the shape's `ambient` clip looping (`StaticShapeData::onAdd` plays it at time scale
 * 1, `script:base/server/fxdata.cs:2436 "ambient"`). `scenery` is the map's (`sceneryOf`); world_1's by default.
 */
export const createMatchSceneObjects = (
  assets: SceneObjectAssets,
  scenery: SceneScenery = WORLD_1_SCENERY,
  lighting?: SceneLighting
) => {
  const group = new Group();
  group.name = 'sceneObjects';
  const wall =
    assets.wall === undefined
      ? undefined
      : createMissionWall(assets.wall.mission, assets.wall.map);
  if (wall !== undefined) group.add(wall.group);

  /** The ambient `Actors` registered with the lighting, to forget on dispose. */
  const ambientHolders: Group[] = [];
  /**
   * An `Actor` takes `ShapeBase::renderObject`'s fog of its origin and `getLightingAmbientColor`'s ray from its world-box
   * centre (T-284, `bin:0x5fef40`); the shape's box centre is taken at the identity pose, which the movie then carries.
   */
  const ambientActor = (holder: Group) => {
    markFogOrigin(holder);
    if (lighting === undefined) return;
    holder.updateMatrixWorld(true);

    const box = new Box3().setFromObject(holder, true);

    if (box.isEmpty()) return;
    lighting.registerAmbientActor(holder, box.getCenter(new Vector3()));
    ambientHolders.push(holder);
  };
  const blimp = new Group();
  const actorShape = scenery.movie?.actor.shape ?? '';
  blimp.name = scenery.movie?.name ?? '';
  blimp.userData = {
    class: 'Actor',
    movie: blimp.name,
    shape: actorShape
  };
  // The movie sets the whole transform every frame, as `Actor::advanceTime` does with the actor's.
  blimp.matrixAutoUpdate = false;
  const blimpModel =
    assets.movie === undefined || scenery.movie === undefined
      ? undefined
      : assets.blimp?.model.clone();
  if (blimpModel !== undefined) {
    hideNonVisual(blimpModel);
    // Converted meshes face -Z where the engine's face +Y; statics turn their model half a turn (`match-statics.ts`).
    blimpModel.rotation.y = Math.PI;
    blimp.add(blimpModel);
    group.add(blimp);
    ambientActor(blimp);
  }

  /**
   * The clip mixers and each clip's length. `setTime(elapsed)` with a time past the clip's end makes three.js wrap the time
   * and dispatch a `loop` event object every frame (`AnimationAction.js:829`); a time already inside the clip does not, and
   * the pose is the same, so the frame sets the time modulo the length (T-329).
   */
  const mixers: { readonly mixer: AnimationMixer; readonly period: number }[] =
    [];
  /** The clips `clip-sampler.ts` plays (linear position, quaternion and scale tracks): no mixer, no allocation. */
  const samplers: ClipSampler[] = [];
  /** The clock `step` reads, in seconds. */
  const secondsIn = new Float64Array(1);
  /** The clock the samplers read, a typed cell so no number is boxed per call. */
  const clockCell = new Float64Array(1);
  /** The movie time in ms, for the trail driver (`advanceToCell`). */
  const clockMsCell = new Float64Array(1);
  /** Plays `clip` on `model`: by a sampler when the clip allows it, else by a mixer that `update` sets the time of. */
  const playClip = (model: Object3D, clip: AnimationClip) => {
    const sampler = createClipSampler(model, clip);

    if (sampler !== undefined) {
      samplers.push(sampler);

      return;
    }

    const mixer = new AnimationMixer(model);

    mixer.clipAction(clip).play();
    mixers.push({ mixer, period: clip.duration });
  };
  /** The blimp's pose, written by every read of the player (`poseInto`) and read before the next one. */
  const blimpPose = poseTarget();
  // The ambient actors (`world_3`'s whales): each is moved by its own movie and plays the thread its script key starts
  // (`playThread(0, "ambient")` at tick 0 of `whale1.mv`, `Actor::advanceTime` runs the key, `bin:0x473790`).
  const actors = (assets.actors ?? []).flatMap((actor, index) => {
    const entry = scenery.actors[index];

    if (entry === undefined) return [];

    const holder = new Group();
    // The whale is a skinned shape (`JOINTS_0`/`WEIGHTS_0`): `Object3D.clone` would lose its skeleton, so the skeleton-aware clone.
    const model = clone(actor.shape.model);

    holder.name = entry.name;
    holder.userData = {
      class: 'Actor',
      movie: entry.name,
      shape: entry.actor.shape
    };
    holder.matrixAutoUpdate = false;
    hideNonVisual(model);
    keepLargestDetail(model);
    model.rotation.y = Math.PI;
    holder.add(model);
    group.add(holder);
    ambientActor(holder);
    for (const name of actor.threads) {
      const clip = actor.shape.clips.find(
        (candidate) => candidate.name === name
      );

      if (clip !== undefined) {
        playClip(model, clip);
      }
    }

    return [{ holder, movie: actor.movie, pose: poseTarget() }];
  });
  const staticEmitters: StaticEmitter[] = [];
  const shapes = scenery.shapes.flatMap((entry) => {
    const shape = assets.shapes?.get(entry.shape);

    if (shape === undefined) return [];

    const holder = new Group();
    const placement = placeStatic({ ...entry, name: undefined });
    const model = shape.model.clone();
    const axis = new Vector3(...placement.axis);

    holder.name = entry.dataBlock;
    holder.userData = {
      class: 'StaticShape',
      dataBlock: entry.dataBlock,
      line: entry.line,
      shape: entry.shape
    };
    holder.position.set(...placement.position);
    if (axis.lengthSq() > 0) {
      holder.quaternion.setFromAxisAngle(axis.normalize(), placement.angle);
    }
    holder.scale.set(...placement.scale);
    hideNonVisual(model);
    model.rotation.y = Math.PI;
    holder.add(model);
    group.add(holder);

    // spec: docs/modern-rendering/emissives.md#outdoor-panel
    holder.updateMatrixWorld(true);
    model.traverse((node) => {
      if (!(node instanceof Mesh)) return;

      const mesh = node as Mesh;
      const { geometry, material } = mesh;
      const materials = Array.isArray(material) ? material : [material];

      if (materials.every((material) => material.transparent)) {
        node.userData[SHADOWLESS] = true;
      }
      for (const surface of materials) {
        // These animated additive layers keep their drawn colour but contribute no moving bloom halo.
        if (surface.name === 'ray_01' || surface.name === 'fxscan') {
          markSelfLit(surface, 0);
        }
      }
      if (!node.visible || Array.isArray(material)) return;

      const source = `shape-material:${entry.shape.replace(/\.dts$/i, '.glb')}#${material.name}`;
      if (geometry.boundingBox === null) geometry.computeBoundingBox();
      const bounds = geometry.boundingBox;

      if (bounds === null) return;

      const center = node.localToWorld(bounds.getCenter(new Vector3()));
      const span = bounds
        .getSize(new Vector3())
        .multiply(node.getWorldScale(new Vector3()))
        .length();
      const emitter = shapeEmitterOf(source, center.toArray(), span);

      if (emitter !== undefined) staticEmitters.push(emitter);
    });

    const clip = shape.clips.find(
      (candidate) => candidate.name === STATIC_SHAPE_AMBIENT
    );

    if (clip !== undefined) {
      playClip(model, clip);
    }

    return [holder];
  });

  // The smoke trail: three emitters on the engine nodes (`DirigibleActorData`, `script:base/server/fxdata.cs:68-73`).
  const nodes =
    blimpModel === undefined
      ? []
      : DIRIGIBLE_EMITTER_NODES.map((name) => torqueNode(blimpModel, name));
  const engineNodes = nodes.filter((node): node is EngineNode => node !== null);
  const smoke =
    assets.effects?.smoke !== undefined &&
    nodes.length > 0 &&
    engineNodes.length === nodes.length
      ? {
          driver: createTrailDriver({
            enabledAtMs:
              assets.movie?.emitterMs ??
              DIRIGIBLE_EMITTER_ENABLE_TICKS.map(
                (tick) => tick * MOVIE_TICK_MS
              ),
            nodes: engineNodes,
            /** The actor's pose at a movie time (`assets.movie`, the Rust rule). */
            pose: (ms) =>
              assets.movie === undefined
                ? NO_MOVIE
                : poseOf(assets.movie, ms, blimpPose),
            rule: assets.effects.smoke.rule
          }),
          mesh: createSmokeMesh({
            capacity: DIRIGIBLE_PARTICLES.cap,
            map: assets.effects.smoke.map,
            useInverseAlpha: DIRIGIBLE_PARTICLES.useInverseAlpha
          }),
          rule: assets.effects.smoke.rule
        }
      : undefined;

  if (smoke !== undefined) {
    group.add(smoke.mesh.mesh);
  }

  // The sun flare: `fxSunLight` of the mission (`script:base/data/missions/world_1.mis:808`, `iceland.mis:416`).
  const flare =
    assets.effects?.flare !== undefined
      ? createSunFlare(assets.effects.flare)
      : undefined;

  if (flare !== undefined) {
    group.add(flare.mesh);

    if (flare.localMesh !== undefined) {
      group.add(flare.localMesh);
    }
  }

  const scratch = new Matrix4();
  /** The smoke records of the frame, and the views of its live prefix by count. */
  const smokeScratch = new Float32Array(
    DIRIGIBLE_PARTICLES.cap * PARTICLE_RECORD_FLOATS
  );
  const smokeViews: Float32Array[] = [];
  /** The view of the first `count` records of {@link smokeScratch}, made the first time that count is seen. */
  const smokeView = (count: number) => {
    let found = smokeViews[count];

    if (found === undefined) {
      found = smokeScratch.subarray(0, count * PARTICLE_RECORD_FLOATS);
      smokeViews[count] = found;
    }

    return found;
  };
  /** Sets an actor's transform; a changed one dirties its ambient ray (`SceneObject::setTransform`, stock `sceneObject.cc:577`). */
  const moveAmbient = (holder: Group, matrix: Matrix4) => {
    if (!holder.matrix.equals(matrix)) {
      holder.matrix.copy(matrix);
      lighting?.markAmbientDirty(holder);
    }
    holder.matrixWorldNeedsUpdate = true;
  };
  /** The last pose error, so a failing movie is visible to a test instead of silently freezing the blimp. */
  let failure: Error | undefined;
  /** The clock reading at the first draw: the movie starts playing when the match is running (`Movie::play`). */
  let origin: number | undefined;
  /** A time a test or capture holds the objects at, in seconds since playback began; `undefined` follows the clock. */
  let held: number | undefined;

  /**
   * Moves the blimp along its path and runs the shapes' ambient clips. `clockSeconds` is the renderer's free-running
   * clock; the first one seen is the start of playback (HYPOTHESIS: the original starts both when the game is
   * running, `onGameRunning` -> `processMissionObjects`, `script:base/server/game.cs:390`, while the port starts
   * them at its first draw).
   */
  const step = (view?: SceneView) => {
    const clockSeconds = secondsIn[0] ?? 0;

    if (view !== undefined) {
      const eye = view.eye ?? view.camera.position;

      wall?.updateFrom(eye);
    }
    origin ??= clockSeconds;

    // The frame's time in seconds and in ms, computed into typed cells and passed on as cells: no number is boxed (T-329).
    // One store per branch: `held ?? clockSeconds - origin` merges a value that may be `undefined` with a computed double,
    // which the optimised code boxes before the store (12 B per frame while the clock runs).
    if (held === undefined) {
      clockCell[0] = clockSeconds - origin;
    } else {
      clockCell[0] = held;
    }
    clockMsCell[0] = clockCell[0] * 1000;

    const pose =
      assets.movie === undefined
        ? undefined
        : poseOfCell(assets.movie, clockMsCell, blimpPose);

    if (pose instanceof Error) {
      failure = pose;
    } else if (pose !== undefined) {
      moveAmbient(blimp, movieMatrix(pose, scratch));
    }
    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- `for...of` makes an iterator object every frame (T-329)
    for (let index = 0; index < actors.length; index += 1) {
      const actor = actors[index];

      if (actor === undefined) continue;

      const actorPose = poseOfCell(actor.movie, clockMsCell, actor.pose);

      if (actorPose instanceof Error) {
        failure = actorPose;
      } else {
        moveAmbient(actor.holder, movieMatrix(actorPose, scratch));
      }
    }
    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- `for...of` makes an iterator object every frame (T-329)
    for (let index = 0; index < samplers.length; index += 1) {
      samplers[index]?.apply(clockCell);
    }
    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- `for...of` makes an iterator object every frame (T-329)
    for (let index = 0; index < mixers.length; index += 1) {
      const entry = mixers[index];

      if (entry !== undefined) {
        const elapsed = clockCell[0];

        entry.mixer.setTime(
          entry.period > 0
            ? elapsed - Math.floor(elapsed / entry.period) * entry.period
            : elapsed
        );
      }
    }
    if (smoke !== undefined) {
      smoke.driver.advanceToCell(clockMsCell);
      const { rule } = smoke;

      if (rule.recordsInto === undefined) {
        smoke.mesh.upload(rule.records());
      } else {
        // The Rust records land in one scratch array; the mesh takes a view of the live prefix, one per count seen (a
        // trail's count moves within a small range), so a frame makes no array and no view (T-329).
        const count = Math.min(
          DIRIGIBLE_PARTICLES.cap,
          rule.recordsInto(smokeScratch)
        );

        smoke.mesh.upload(smokeView(count));
      }
    }
    if (flare !== undefined && view !== undefined) {
      flare.updateFrom(clockCell, view);
    }
  };

  /** The meshes `warm` stopped culling, and whether each was culled before; reused by every warm-up. */
  const unculled: { culled: boolean; mesh: Object3D }[] = [];

  /**
   * Runs `drawFrame` once with the blimp's smoke trail and the sun flare in view, drawn empty, so their pipelines are
   * built before play and not when the trail first spawns a particle or the flare first has a size (T-158). The blimp and
   * the outdoor flashes are drawn wherever the camera looks (culling off for the frame, shadow passes included), so they
   * do not compile when the camera first turns to them in play (T-552, cause 5). Hidden nodes (other detail levels,
   * collision) stay hidden: they never draw.
   */
  const warm = (drawFrame: () => void) => {
    smoke?.mesh.prime(true);
    flare?.prime(true);
    unculled.length = 0;
    group.traverse((node) => {
      if (node instanceof Mesh) {
        unculled.push({ culled: node.frustumCulled, mesh: node });
        node.frustumCulled = false;
      }
    });

    try {
      drawFrame();
    } finally {
      for (const { culled, mesh } of unculled) mesh.frustumCulled = culled;
      unculled.length = 0;
      smoke?.mesh.prime(false);
      flare?.prime(false);
    }
  };

  /** `step` with the clock given as a number (tests, captures). */
  const update = (clockSeconds: number, view?: SceneView) => {
    secondsIn[0] = clockSeconds;
    step(view);
  };
  /** `step` with the clock read from `cells[cell]`: the frame path, where a double passed as an argument would be boxed. */
  const updateFrom = (cells: Float64Array, cell: number, view?: SceneView) => {
    secondsIn[0] = cells[cell] ?? 0;
    step(view);
  };

  /** Holds the objects at `seconds` since playback began (or releases them with `undefined`), for captures. */
  const hold = (seconds: number | undefined) => {
    held = seconds;
  };

  /** The objects as the scene built them, for the list test and the debug seam. */
  const describe = () => [
    ...(blimpModel === undefined
      ? []
      : [
          {
            class: 'Actor',
            name: blimp.name,
            position: blimp.position.toArray(),
            shape: actorShape,
            worldPosition: new Vector3()
              .setFromMatrixPosition(blimp.matrix)
              .toArray()
          }
        ]),
    ...actors.map(({ holder }) => ({
      class: 'Actor',
      /** The meshes drawn now: the largest detail level's only. */
      drawnMeshes: (() => {
        let count = 0;

        holder.traverseVisible((node) => {
          if ('isMesh' in node) count += 1;
        });

        return count;
      })(),
      name: holder.name,
      position: holder.position.toArray(),
      shape: String(holder.userData.shape),
      worldPosition: new Vector3()
        .setFromMatrixPosition(holder.matrix)
        .toArray()
    })),
    ...shapes.map((holder) => ({
      class: 'StaticShape',
      name: holder.name,
      position: holder.position.toArray(),
      shape: String(holder.userData.shape),
      worldPosition: holder.position.toArray()
    }))
  ];

  // The loaded models are this scene's (T-390): the clones share their geometry, materials and textures and nothing else holds
  // them, so they are freed here, and a match loaded again leaves nothing of them on the device.
  /** Frees the GPU resources of the loaded models, the clones' and the effects', and stops the clips. */
  const dispose = () => {
    for (const actor of assets.actors ?? []) {
      disposeShapeResources(actor.shape.model);
    }
    if (assets.blimp !== undefined) disposeShapeResources(assets.blimp.model);
    for (const shape of assets.shapes?.values() ?? []) {
      disposeShapeResources(shape.model);
    }
    assets.effects?.flare?.map.dispose();
    assets.effects?.smoke?.map.dispose();
    for (const holder of ambientHolders)
      lighting?.unregisterAmbientActor(holder);
    wall?.dispose();
    for (const { mixer } of mixers) {
      mixer.stopAllAction();
      mixer.uncacheRoot(mixer.getRoot());
    }
    smoke?.mesh.dispose();
    smoke?.rule.dispose();
    flare?.dispose();
  };

  // The literal holds fractions so the array is a double array from the start (no Smi to double transition at the first call).
  const blimpAt: [number, number, number] = [0.5, 0.5, 0.5];

  /** The blimp's Torque position now (what the engine sound follows); `undefined` before the first pose. */
  const blimpPosition = (): [number, number, number] | undefined => {
    if (origin === undefined || blimpModel === undefined) {
      return undefined;
    }

    const { elements } = blimp.matrix;

    // The holder's matrix is in scene axes: Torque `(x, y, z)` is `(x, z, -y)`. One array, rewritten each call: the engine
    // loop reads it at once (T-329).
    blimpAt[0] = elements[12];
    blimpAt[1] = -elements[14];
    blimpAt[2] = elements[13];

    return blimpAt;
  };

  /** What the effects drew: the sun flare and the trail's particle count, for the debug seam. */
  const describeEffects = () => ({
    flare: flare?.describe() ?? null,
    smoke:
      smoke === undefined
        ? null
        : { particles: smoke.mesh.mesh.geometry.instanceCount }
  });

  /** The last movie error, or `undefined` while the pose has been fine. */
  const lastFailure = () => failure;

  return {
    blimpPosition,
    describe,
    describeEffects,
    dispose,
    failure: lastFailure,
    group,
    hold,
    staticEmitters,
    update,
    updateFrom,
    warm
  };
};

/** The converted model's stem of a shape path: `scene/dirigible.dts` is `dirigible`. */
const shapeStem = (shape: string) =>
  shape.replace(/^scene[/]/iu, '').replace(/\.dts$/iu, '');

/** The URL of a scene object's converted model. */
const modelUrl = (name: string) => gameFileUrl(`${name}.ktx2.glb`);

/**
 * Reads decoded movie JSON (one actor record per slot, keys with ticks): the transform and script keys of the record
 * whose slot is the `Actor`'s `id` (`Movie::addActor`, `bin:0x499d74`).
 */
const readMovieJson = (text: string, actorId: number) => {
  const parsed: unknown = JSON.parse(text);
  const actors: unknown =
    typeof parsed === 'object' && parsed !== null && 'actors' in parsed
      ? parsed.actors
      : undefined;

  if (!Array.isArray(actors)) {
    return new SceneObjectsError('the movie JSON has no actors');
  }

  const record: unknown = actors.find(
    (actor: unknown) =>
      typeof actor === 'object' &&
      actor !== null &&
      'slot' in actor &&
      actor.slot === actorId
  );
  const keys: unknown =
    typeof record === 'object' && record !== null && 'keys' in record
      ? record.keys
      : undefined;

  if (!Array.isArray(keys)) {
    return new SceneObjectsError('the movie JSON has no keys for the actor');
  }

  const transforms = [];
  const scripts: MovieScriptKey[] = [];

  for (const key of keys as unknown[]) {
    if (
      typeof key === 'object' &&
      key !== null &&
      'kind' in key &&
      key.kind === 'script' &&
      'tick' in key &&
      typeof key.tick === 'number' &&
      'script' in key &&
      typeof key.script === 'string'
    ) {
      scripts.push({ script: key.script, tick: key.tick });
    }
    if (
      typeof key === 'object' &&
      key !== null &&
      'kind' in key &&
      key.kind === 'transform' &&
      'tick' in key &&
      typeof key.tick === 'number' &&
      'interpolation' in key &&
      typeof key.interpolation === 'number' &&
      'position' in key &&
      Array.isArray(key.position) &&
      key.position.length === 3 &&
      'rotation' in key &&
      Array.isArray(key.rotation) &&
      key.rotation.length === 4
    ) {
      transforms.push({
        interpolation: key.interpolation,
        position: key.position as [number, number, number],
        rotation: key.rotation as [number, number, number, number],
        tick: key.tick
      });
    }
  }

  return { scripts, transforms };
};

/** What the map gives the scene objects: its `fxSunLight`, `Sun` and `Sky` reach, and its movie and static shapes. */
export type SceneObjectMap = {
  /** The mission's `fxSunLight`, or `undefined` when it has none (no flare is drawn). */
  readonly flare: FlareDesc | undefined;
  /** The mission's `MissionArea` (`readMissionWall`); the wall is drawn only with a texture (bin:0x497cc0 needs `+0x70`). */
  readonly missionWall?: MissionWall;
  /** The mission's `Movie` and `StaticShape`s (`sceneryOf`). */
  readonly scenery: SceneScenery;
  readonly sun: Pick<SunDesc, 'direction'>;
  readonly visibleDistance: number;
};

/** world_1's scene objects: the map the port drew before T-193. */
const WORLD_1_SCENE_OBJECTS: SceneObjectMap = {
  flare: WORLD_1_SUN_FLARE,
  scenery: WORLD_1_SCENERY,
  sun: WORLD_1_SUN,
  visibleDistance: WORLD_1_SKY.visibleDistance
};

type MovieWasm = Exclude<Awaited<ReturnType<typeof loadMovieWasm>>, Error>;

/** The Rust movie of a mission `Movie`: its keys, loop and `MoviePivot` (`Movie::addActor`, `Actor::advanceTime`). */
const createPlayer = (
  wasm: MovieWasm,
  sceneMovie: NonNullable<SceneScenery['movie']>,
  transforms: Parameters<MovieWasm['createMovie']>[0]['keys']
) =>
  wasm.createMovie({
    cyclic: sceneMovie.actor.cyclic,
    keys: transforms,
    lengthTicks: sceneMovie.actor.lengthTicks,
    pivot: {
      axis: [
        sceneMovie.pivot.rotation[0],
        sceneMovie.pivot.rotation[1],
        sceneMovie.pivot.rotation[2]
      ],
      degrees: sceneMovie.pivot.rotation[3],
      position: sceneMovie.pivot.position
    }
  });

/** The sequence names a movie's script keys start with `playThread(slot, "name")` (`whale1.mv` tick 0: `ambient`). */
const threadsOf = (scripts: readonly { readonly script: string }[]) => [
  ...new Set(
    scripts.flatMap(({ script }) =>
      [...script.matchAll(/playThread\(\s*\d+\s*,\s*"([^"]+)"/gi)].map(
        (match) => match[1] ?? ''
      )
    )
  )
];

/** Loads the movie, the Rust module and the models, and builds the scene objects, or reports why it cannot. */
export const loadMatchSceneObjects = async (
  textures: WorldTextures,
  lighting: SceneLighting,
  map: SceneObjectMap = WORLD_1_SCENE_OBJECTS
) => {
  const sceneMovie = map.scenery.movie;
  const movieRoute =
    sceneMovie === undefined ? undefined : movieJsonRoute(sceneMovie.fileName);

  if (sceneMovie !== undefined && movieRoute === undefined) {
    return new SceneObjectsError(
      `the movie file ${sceneMovie.fileName} has no decoded route`
    );
  }

  const [wasmBytes, movieText] = await Promise.all([
    fetchDevBytes('/movie.wasm'),
    movieRoute === undefined ? undefined : fetchDevText(movieRoute)
  ]);

  if (wasmBytes instanceof Error) return wasmBytes;
  if (movieText instanceof Error) return movieText;

  const keys =
    movieText === undefined || sceneMovie === undefined
      ? undefined
      : readMovieJson(movieText, sceneMovie.actor.id);

  if (keys instanceof Error) return keys;

  const events =
    keys === undefined
      ? undefined
      : movieScriptEvents(keys.scripts, DIRIGIBLE_EMITTER_NODES.length);

  const wasm = await loadMovieWasm(wasmBytes);

  if (wasm instanceof Error) return wasm;

  const movie =
    keys === undefined || sceneMovie === undefined
      ? undefined
      : createPlayer(wasm, sceneMovie, keys.transforms);

  if (movie instanceof Error) return movie;

  // The ambient actors' movies (`world_3`'s two whales): one Rust movie each, from its own decoded keys.
  const actorMovies = await Promise.all(
    map.scenery.actors.map(async (actor) => {
      const route = movieJsonRoute(actor.fileName);

      if (route === undefined) {
        return new SceneObjectsError(
          `the movie file ${actor.fileName} has no decoded route`
        );
      }

      const text = await fetchDevText(route);

      if (text instanceof Error) return text;

      const read = readMovieJson(text, actor.actor.id);

      if (read instanceof Error) return read;

      const player = createPlayer(wasm, actor, read.transforms);

      return player instanceof Error
        ? player
        : {
            /** Frees the Rust movie. */
            dispose: () => {
              player.dispose();
            },
            player,
            threads: threadsOf(read.scripts)
          };
    })
  );
  const failedActor = actorMovies.find((entry) => entry instanceof Error);

  if (failedActor !== undefined) {
    for (const entry of actorMovies) {
      if (!(entry instanceof Error)) entry.dispose();
    }
    movie?.dispose();

    return failedActor;
  }
  const actorPlayers = actorMovies.filter(
    (entry): entry is Exclude<typeof entry, Error> => !(entry instanceof Error)
  );

  // The sun flare and the blimp's smoke trail: the Rust rules and the two textures (`corona`, `smoke2`).
  const flareRule =
    map.flare === undefined ? undefined : wasm.createFlare(map.flare.input);

  if (flareRule instanceof Error) return flareRule;

  const particleRule =
    movie === undefined
      ? undefined
      : wasm.createParticles({
          cap: DIRIGIBLE_PARTICLES.cap,
          emitter: DIRIGIBLE_PARTICLES.emitter,
          slots: DIRIGIBLE_PARTICLES.slots
        });

  if (particleRule instanceof Error) return particleRule;

  // The mission area's `Texture` field (`base/data/textures/wire.png`) as the pack serves it (`/__dev/data/textures/*.webp`).
  const wallPath = map.missionWall?.texture
    .replace(/^base\//i, '')
    .replace(/\.[^.]+$/, '.webp');
  if (
    wallPath !== undefined &&
    wallPath !== '' &&
    !/^data\/textures\/\w+\.webp$/i.test(wallPath)
  ) {
    return new SceneObjectsError(`unsupported MissionArea texture ${wallPath}`);
  }
  const actorShapes = await Promise.all(
    map.scenery.actors.map((actor) =>
      loadConvertedShape(
        textures,
        modelUrl(shapeStem(actor.actor.shape)),
        lighting,
        'dynamic'
      )
    )
  );
  const [blimp, staticShapes, coronaMap, smokeMap, wallMap] = await Promise.all(
    [
      movie === undefined || sceneMovie === undefined
        ? undefined
        : loadConvertedShape(
            textures,
            modelUrl(shapeStem(sceneMovie.actor.shape)),
            lighting,
            'dynamic'
          ),
      Promise.all(
        [...new Set(map.scenery.shapes.map((entry) => entry.shape))].map(
          /** Loads a static template once, including its own animation clips. */
          async (shape) =>
            [
              shape,
              await loadConvertedShape(
                textures,
                modelUrl(shapeStem(shape)),
                lighting
              )
            ] as const
        )
      ),
      map.flare === undefined
        ? undefined
        : textures.loadTexture(
            gameFileUrl(
              `environment/${map.flare.bitmap.split('/').pop() ?? ''}.webp`
            ),
            { colorSpace: NoColorSpace }
          ),
      particleRule === undefined
        ? undefined
        : textures.loadTexture(
            gameFileUrl(
              `environment/${DIRIGIBLE_PARTICLE_TEXTURE.split('/').pop() ?? ''}.webp`
            ),
            { colorSpace: NoColorSpace }
          ),
      wallPath === undefined || wallPath === ''
        ? undefined
        : // The KTX2 keeps the colour under the transparent texels (straight alpha), as the original's `GBitmap` does
          // (`vendor/tge14/$HWNDPARENT/engine/dgl/bitmapPng.cc:226`); a decoded `<img>` would premultiply them black.
          textures.loadTexture(gameFileUrl(wallPath), {
            colorSpace: NoColorSpace
          })
    ]
  );
  const objects = createMatchSceneObjects(
    {
      actors: actorPlayers.flatMap((entry, index) => {
        const shape = actorShapes[index];

        return shape === undefined
          ? []
          : [
              {
                movie: {
                  /** The actor's pose at a movie time. */
                  pose: (elapsedMs: number) => entry.player.pose(elapsedMs),
                  /** The actor's pose written into a target. */
                  poseFrom: (cell: Float64Array, target: MutableMoviePose) =>
                    entry.player.poseFrom(cell, target),
                  /** The actor's pose written into a target. */
                  poseInto: (elapsedMs: number, target: MutableMoviePose) =>
                    entry.player.poseInto(elapsedMs, target)
                },
                shape,
                threads: entry.threads
              }
            ];
      }),
      ...(blimp === undefined ? {} : { blimp }),
      effects: {
        ...(flareRule === undefined || coronaMap === undefined
          ? {}
          : {
              flare: {
                blendMode: map.flare?.blendMode,
                flareThirdPerson: map.flare?.flareThirdPerson,
                lightDirection: map.sun.direction,
                map: coronaMap,
                rule: flareRule,
                visibleDistance: map.visibleDistance
              }
            }),
        ...(particleRule === undefined || smokeMap === undefined
          ? {}
          : { smoke: { map: smokeMap, rule: particleRule } })
      },
      ...(movie === undefined
        ? {}
        : {
            movie: {
              ...(events === undefined ? {} : { emitterMs: events.emitterMs }),
              /** The Rust movie's pose (`Actor::advanceTime`). */
              pose: (elapsedMs: number) => movie.pose(elapsedMs),
              /** The actor's pose from a time cell. */
              poseFrom: (cell: Float64Array, target: MutableMoviePose) =>
                movie.poseFrom(cell, target),
              /** The Rust movie's pose written into a target. */
              poseInto: (elapsedMs: number, target: MutableMoviePose) =>
                movie.poseInto(elapsedMs, target)
            }
          }),
      shapes: new Map(staticShapes),
      ...(wallMap === undefined || map.missionWall === undefined
        ? {}
        : { wall: { map: wallMap, mission: map.missionWall } })
    },
    map.scenery,
    lighting
  );

  return {
    ...objects,
    /** Frees the Rust movie and the clips. */
    dispose: () => {
      objects.dispose();
      movie?.dispose();
      for (const entry of actorPlayers) entry.dispose();
    },
    /** The movie's loop length in milliseconds; 0 on a map without a movie. */
    durationMs: movie?.durationMs ?? 0,
    /**
     * The movie time at which its `PlayAudio(_, SFX_Dirigible)` key runs (the engine loop starts then); `undefined`
     * when the map has no movie or the movie plays no engine sound.
     */
    engineSoundDelayMs: movie === undefined ? undefined : events?.engineSoundMs,
    /** The loaded Rust module, which SingleCannon's effects (T-150) create their emitters in. */
    wasm
  };
};
