// The match's driver: the entity objects of a match and where they are. Each frame `place` takes the latest snapshot and
// gives every entity (a bot, a projectile, a field item) a view built on first sight, moves it to `lerp(prev, curr, alpha)`
// of its two ticks, shows or hides it, writes the bot's plate, and releases the entities that left the snapshot. It also
// owns the shapes it loads (the field item, each weapon), the dev pose and the presentation settings. It decides no rule
// (INV-STRUCTURE-005): everything it draws is read from the snapshot. The GPU-bound parts (the bot model, the shadows,
// the effects' projectile, the lighting, the loaders) come in as capabilities, so a test drives it with fakes.
import type { EntityView, RenderSnapshot } from '@botzin/snapshot/types';
import type { AnimationMixer, Mesh, Object3D } from 'three/webgpu';

import { Group } from 'three/webgpu';

import type { ClipSampler } from '../../render-kit/animation/clip-sampler.ts';
import type { Pool } from '../../render-kit/pools/object-pool.ts';
import type {
  BotInstance,
  ProjectileInstance,
  ProjectileModel,
  WeaponModel
} from '../../render-kit/shapes/shape-template.ts';
import type { ShapeView } from '../../render-kit/shapes/shape-view.ts';
import type { ShapeHeader } from '../../render-kit/shapes/static-detail.ts';
import type { SceneLighting } from '../../render-kit/stack/scene-lighting.ts';
import type { DevPose } from '../../renderer/dev-pose.ts';
import type { createBotAnimator } from './animation-driver.ts';
import type { DroneMount } from './data/drone-mounts.ts';
import type { InFlightPeaks } from './data/in-flight-data.ts';
import type { DroneTemplate } from './drones.ts';
import type {
  BotGroundDrop,
  GroundDropDriver,
  GroundDropInput
} from './ground-drop-driver.ts';
import type { PlateInput } from './hud/nameplate.ts';
import type { ShapeBounds } from './world/projected-shadow.ts';

import { gameFileUrl } from '../../engine/assets/game-files.ts';
import {
  blendPoseInto,
  createPoseScratch,
  toScene
} from '../../render-kit/interpolation.ts';
import { createPool } from '../../render-kit/pools/object-pool.ts';
import { createActorFade } from '../../render-kit/shapes/node-materials.ts';
import {
  captureShapeRest,
  type ShapeRest
} from '../../render-kit/shapes/shape-rest.ts';
import {
  createShapeView,
  TRANSFORM_STRIDE,
  TRANSFORM_X,
  TRANSFORM_Y,
  TRANSFORM_YAW,
  TRANSFORM_Z
} from '../../render-kit/shapes/shape-view.ts';
import {
  projectileLightOf,
  sharedItemLight
} from '../../render-kit/stack/features/emissive/emissive-decisions.ts';
import { pulsingLightIntensity } from '../../render-kit/stack/features/local-lights/pool.ts';
import { markFogOrigin } from '../../render-kit/stack/world-fog-shapes.ts';
import { SYNC_ALPHA, SYNC_PITCH } from './animation-driver.ts';
import { netSmoothingParams } from './correction-params.ts';
import {
  applyCorrection,
  Correction,
  decayCorrection,
  noteSnapshot
} from './correction-smoothing.ts';
import {
  projectileShapeOf,
  weaponImageOf
} from './data/image-animation-table.ts';
import { BotDrones, createDroneModels } from './drones.ts';
import { createBotGroundDrop } from './ground-drop-driver.ts';
import { plateFields, plateFieldsInto } from './hud/nameplate-rules.ts';

/** The field items' light (`emissive-decisions.json`, the three `item-light` rows agree), read once (T-463). */
const itemLight = sharedItemLight();

/**
 * How far above an item's origin its light sits: about the centre of `itempack_g2`'s box (`Item::registerLights` lights
 * from the object's box centre in stock; `HYPOTHESIS` for the binary and the exact height).
 */
const ITEM_LIGHT_HEIGHT = 0.5;

/** What the driver reads of a bot model's instance: its holder, its write methods and the bones the shadow follows. */
export type DriverBot = Partial<Pick<BotInstance, 'detail' | 'model'>> &
  Pick<BotInstance, 'bones' | 'holder' | 'rig' | 'view'>;

/** The bot's animator as the driver uses it. */
export type EntityAnimator = Pick<
  ReturnType<typeof createBotAnimator>,
  'active' | 'nodes' | 'pin' | 'syncFromCells' | 'updateFrom'
>;

/** The ids that appeared and disappeared since the tick the lists were last emptied, in the order they did. */
export type EntityLists = {
  appeared: Int32Array;
  appearedCount: number;
  disappeared: Int32Array;
  disappearedCount: number;
};

/** What an entity object starts with besides its holder and view; a part not given stays `undefined`. */
export type EntityParts = {
  readonly animator?: EntityAnimator | undefined;
  readonly handle?: number | undefined;
  readonly pool?: Pool<PooledView> | undefined;
  readonly projectileInstance?: ProjectileInstance | undefined;
  readonly shadow?: ShadowSlot | undefined;
  readonly shape?: ProjectileShape | undefined;
};

/** The field-item shape template once loaded (T-145). */
export type ItemModel = {
  create(): {
    holder: Group;
    mixer: AnimationMixer | undefined;
    sampler: ClipSampler | undefined;
  };
  dispose(): void;
};

/** The debug labels' sink (`?debug&labels`). */
export type LabelSink = {
  add(id: string, text: string, anchor: Object3D): void;
  remove(id: string): void;
};

/** A shape template once loaded, `null` once the dev server had no file for it, or the load still running. */
export type LoadedShape<Model> = Model | null | Promise<void> | undefined;

/** What the driver is built from. */
export type MatchDriverDeps<Bot extends DriverBot> = Readonly<{
  /** The plain ball a projectile with no shape of its own is drawn as. */
  ball: () => Mesh;
  /** The bot model: makes a bot (its holder, bones and view) and then its animator, in that order. */
  bots: {
    animate(bot: Bot, defId: string): EntityAnimator;
    create(defId: string): Bot;
  };
  /** Whether a bot gets a `Bot n` debug label (`?debug&labels`). */
  debugLabels: boolean;
  /** Deployed static-shape models by the item that creates them. */
  deployedShapes?: ReadonlyMap<string, string>;
  /** A development build: the plate-name override applies. */
  dev: boolean;
  /** A bot definition's drone mounts (`content.bots[<Bot>].droneMounts`); absent or empty draws no drones. */
  droneMounts?: (defId: string) => readonly DroneMount[];
  /** SingleCannon's effects: the projectile shape, or `undefined` without them. */
  effects: undefined | { acquireProjectile(): ProjectileShape | undefined };
  /** The weapon whose projectile the effects draw (`EFFECT_WEAPON`). */
  effectWeapon: string;
  /** The ground drop of the bots' drawn bodies (T-534); absent draws every body at the simulation's position. */
  groundDrop?: GroundDropDriver;
  labels: LabelSink;
  lighting: Partial<Pick<SceneLighting, 'localLights'>> &
    Pick<SceneLighting, 'register' | 'unregister'>;
  loaders: ShapeLoaders;
  /** Logs a view pool that grew past its size (once per pool). */
  log?: (message: string) => void;
  /** The preset's render-scale ceiling, the presentation setting the inspector may change. */
  maxRenderDpr: number;
  /**
   * The dev pose's parameter parser (`renderer/dev-pose.ts`), handed over by the debug seam in debug builds only: a
   * production build holds no parser, and `setDevPose` refuses.
   */
  parseDevPose?: (text: string) => DevPose | Error;
  /** The most projectiles and items in flight at once (`inFlightPeaks`): the sizes of the view pools, built at `create`. */
  peaks: InFlightPeaks;
  plates: PlateSink;
  scene: { add(object: Object3D): void };
  /** The bot shape's bounds the shadow box is sized by; `undefined` leaves a bot without a shadow. */
  shadowBounds: (defId: string) => (ShapeBounds & ShapeHeader) | undefined;
  shadows:
    | undefined
    | {
        acquire(
          holder: Group,
          caster: {
            bounds: ShapeBounds;
            nodeOffset: (out: [number, number]) => void;
            radius: number;
            smallestVisibleSize: number;
          }
        ): ShadowSlot | undefined;
      };
  /**
   * The match's warm-up queue (T-552): each weapon, projectile and item shape registers one instance of itself on load,
   * and the driver uses the shape only once that entry is uploaded and compiled. Absent: a shape is used on load.
   */
  warmQueue?: Readonly<{ register: (object: Object3D) => Promise<void> }>;
  /** Whether the dev server has the weapon shapes. */
  weaponsAvailable: boolean;
}>;

/** The plates' sink: the match's nameplates, written once per bot per frame and removed with the bot. */
export type PlateSink = {
  remove(id: string): void;
  set(id: string, input: PlateInput): void;
};

/** What a pool hands out: a holder and the view over it. */
export type PooledView = { holder: Group; view: ShapeView };

/** Presentation settings the dev inspector may change (none is simulation state); the defaults are the shipped look. */
export type Presentation = {
  readonly alpha: number;
  interpolate: boolean;
  maxRenderDpr: number;
};

/** A projectile's shape from the effects (T-150); `place` moves it, `release` returns it to the pool. */
export type ProjectileShape = {
  place(
    position: readonly [number, number, number],
    flight: readonly [number, number, number]
  ): void;
  release(): void;
};

/** A bot's projected shadow slot (T-216), released with the entity. */
export type ShadowSlot = {
  /** Frees the slot; `kept`: the caster's view is parked for reuse, so its meshes keep their render objects (T-552). */
  release(kept?: boolean): void;
};

/** The shapes the driver loads: the field item, each projectile and each weapon, from the url it asks for. */
export type ShapeLoaders = {
  /** A drone's shape (`weapons/drones[_g2]/<name>.ktx2.glb`); without it no bot draws drones. */
  drone?(url: string): Promise<DroneTemplate>;
  item(url: string): Promise<ItemModel>;
  projectile?(url: string): Promise<ProjectileModel>;
  weapon(url: string): Promise<WeaponModel>;
};

/** `T` with its fields writable: a per-entity scratch record the frame refills in place. */
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** A projectile's pooled view: its holder, the plain ball it wears when the effects give it no shape, and the view. */
type ProjectileView = PooledView & { ball: Mesh | undefined };

/**
 * An entity's object: its holder in the scene and everything that is released with it. One class whose instances get
 * every field at construction, in one order, so a bot, a projectile and a field item share one V8 map for the page's
 * life (the bots keep it alive). Literals of three shapes, with fields added later by `place` and `dressItem`, gave each
 * kind maps of its own, and a projectile's died with it: a new map at a later shot threw away the optimised code of
 * `place`, `stepEntity` and `holderOf` and of the camera rig's `frame`, which inlines `holderOf` ("wrong map"), and
 * `frame` then ran in Sparkplug for about a thousand frames, a new heap number per double it read (T-419).
 */
// spec: docs/specs/game/scenes/match.md#the-driver
export class EntityObject {
  /** A bot's animator. */
  animator: EntityAnimator | undefined;
  /** A bot's definition, the key of the parked views it goes back to. */
  botDef: string | undefined = undefined;
  /** A bot's rest state, put back when its parked view is handed out again. */
  botRest: ShapeRest | undefined = undefined;
  /** The rollback correction's display offset and the poses it was last drawn between (T-516), made with the object. */
  correction = new Correction();
  /** A bot's drones, its enabled slots following it (`drones.ts`); `undefined` for a bot with no mounts. */
  drones: BotDrones | undefined = undefined;
  /** Per-instance materials during a scripted player fade. */
  fade: ReturnType<typeof createActorFade> | undefined;
  /** A bot's ground drop (T-534): its offset state and cached grounds, made with the bot when the match has the drop. */
  ground: BotGroundDrop | undefined = undefined;
  /** A pooled view's handle in `pool` (a projectile or an item), given back when the entity is dropped. */
  handle: number | undefined;
  /** The entity's holder in the scene. */
  holder: Group;
  /** A field item's `ambient` thread through the clip sampler (T-330), set with the model. */
  itemSampler: ClipSampler | undefined = undefined;
  /** A field item's clock in seconds (cell 0), set with the model. */
  itemTime: Float64Array | undefined = undefined;
  /** A field item's `ambient` thread (T-145), set once its shape has loaded. */
  mixer: AnimationMixer | undefined = undefined;
  /** A bot's skinned shape, whose parent (the body pivot) the ground drop moves under the holder (T-534). */
  model: Object3D | undefined = undefined;
  /** A bot's plate id and the input its fields are written into each frame (T-158: no object per bot per frame). */
  plate:
    undefined | { readonly id: string; readonly input: Mutable<PlateInput> } =
    undefined;
  /** The pool the entity's holder came from; a bot's holder comes from the bot model. */
  pool: Pool<PooledView> | undefined;
  /** A non-effects projectile's animated shape instance, advanced in `stepEntity`. */
  projectileInstance: ProjectileInstance | undefined;
  /** The `place` pass that last saw this entity (an integer epoch; `Set.clear` allocates a new table, T-330). */
  seen = 0;
  /** A bot's projected shadow slot (T-216), released with the entity. */
  shadow: ShadowSlot | undefined;
  /** A projectile's shape from the effects (T-150) or a weapon's projectile template, released with the entity. */
  shape: ProjectileShape | undefined;
  /** The holder's write methods: where the entity is and whether it is drawn (render-kit.md, "Shape templates and views"). */
  view: ShapeView;

  /**
   * Makes an entity's object.
   * @param holder the holder in the scene
   * @param view the holder's write methods
   * @param parts what else it starts with
   */
  constructor(holder: Group, view: ShapeView, parts: EntityParts) {
    this.animator = parts.animator;
    this.handle = parts.handle;
    this.holder = holder;
    this.pool = parts.pool;
    this.projectileInstance = parts.projectileInstance;
    this.shadow = parts.shadow;
    this.shape = parts.shape;
    this.view = view;
  }
}

const LIST_CAPACITY = 64;
/** The most dropped bot views kept per definition (T-552): a room seats at most 10 bots, and a respawn takes one back. */
const MAX_PARKED_BOTS = 10;

/** A dropped bot's view, parked for the next bot of its definition (T-552). */
type ParkedBot<Bot extends DriverBot> = {
  readonly bot: Bot;
  readonly drones: BotDrones | undefined;
  readonly fade: ReturnType<typeof createActorFade> | undefined;
  readonly rest: ShapeRest;
  /**
   * Parked while a warm-up stage was torn down: the shapes mounted on it then (the stage's weapons) go to the kept list
   * when the view is handed out, instead of being freed, so their pipelines survive into play.
   */
  readonly staged: boolean;
};
/** The longest step the ground drop eases by, seconds: a longer gap between draws is a stall (T-534). */
const MAX_DROP_STEP_S = 0.1;
/**
 * The step a body settles by when no presentation time passed since the last `place` (a paused or manual clock, a seam
 * draw): long enough for the ease and the rate limit to finish at once, so a still frame always shows the settled body.
 */
const DROP_SETTLE_S = 60;

// spec: docs/specs/game/scenes/match.md#the-driver
/** The entity driver of one match. */
export const createMatchDriver = <Bot extends DriverBot>(
  deps: MatchDriverDeps<Bot>
) => {
  const {
    ball,
    bots,
    debugLabels,
    dev,
    droneMounts,
    effectWeapon,
    groundDrop,
    labels,
    lighting,
    loaders,
    log,
    peaks,
    plates,
    scene,
    shadowBounds,
    shadows,
    weaponsAvailable
  } = deps;
  const entities = new Map<number, EntityObject>();
  /** Dropped bots' views by definition, handed out again at the next spawn (T-552); `dispose` frees them. */
  const parkedBots = new Map<string, ParkedBot<Bot>[]>();
  /** Each live bot entity's model instance, for `parkBot`. */
  const botsOf = new WeakMap<EntityObject, Bot>();
  /** The snapshot's tick fraction `presentation.alpha` shows: a cell, as a store of a double into a field of the `Presentation` literal boxes it (T-400). */
  const presentationAlpha = new Float64Array(1);
  const presentation: Presentation = {
    /** The latest placed snapshot's tick fraction. */
    get alpha() {
      return presentationAlpha[0] ?? 0;
    },
    interpolate: true,
    maxRenderDpr: deps.maxRenderDpr
  };
  const lists: EntityLists = {
    appeared: new Int32Array(LIST_CAPACITY),
    appearedCount: 0,
    disappeared: new Int32Array(LIST_CAPACITY),
    disappearedCount: 0
  };
  /** The tick the lists describe; the lists empty when `place` sees another. */
  let listTick = -1;
  let disposed = false;
  /** Whether the driver was disposed, read after an await (a direct read there stays narrowed to its earlier value). */
  const isDisposed = () => disposed;
  // The field-item shape (T-145), loaded on the first item: a model, or null once the dev server had no file for it.
  const itemShapes = new Map<string, LoadedShape<ItemModel>>();
  // Weapon shapes, loaded on first use: a model, or null once the dev server had no file for it.
  const weaponModels = new Map<string, LoadedShape<WeaponModel>>();
  // Projectile shapes (`weapons/<dir>/projectile.ktx2.glb` or `subprojectile.ktx2.glb`), loaded on first use.
  const projectileModels = new Map<string, LoadedShape<ProjectileModel>>();
  /** Pooled instances per projectile shape path, each built once the shape template loads. */
  const projectileShapePools = new Map<
    string,
    Pool<{
      readonly instance: ProjectileInstance;
      readonly shape: ProjectileShape;
    }>
  >();
  /** Hides or shows every bot's holder, for the with/without comparison. */
  let botsVisible = true;
  /** The bot pose `?debug&pose=` or `match.pose()` holds (T-028), in Torque coordinates; `null` follows the match. */
  let devPose: DevPose | null = null;
  let plateNameOverride: null | { id: number; text: string } = null;
  // A projectile's flight direction, refilled per projectile per frame (T-158).
  const flight: [number, number, number] = [0, 0, 0];
  /** The view a handle just acquired names. */
  const viewOf = <T>(pool: Pool<T>, handle: number): T => {
    const found = pool.get(handle);

    if (found === undefined) {
      throw new Error('a pool handle that was just acquired is stale');
    }

    return found;
  };

  /**
   * The meshes the warm-up stage released, kept with their render objects until `dispose` (T-552). three.js
   * frees a pipeline when its last render object goes (`Pipelines.delete`), so a stage whose meshes were disposed left
   * nothing compiled for play: every bot, weapon, item and projectile the stage drew compiled again at first use.
   * One owner per kept object: a stage bot (with its fade twins and drones) is a parked view (`parkedBots`); everything
   * else the stage releases, the weapons later taken off its parked bots included, is in this list.
   * `kept` is the list while a stage is torn down, `undefined` otherwise.
   */
  const keptMeshes: Object3D[] = [];
  let kept: Object3D[] | undefined;
  /** Whether a stage's meshes are already kept: a repeated warm-up (the benchmark's trials) keeps no second set. */
  let keptOnce = false;

  /**
   * Tells the renderer the meshes under a holder are gone, so it frees their render objects (and uniform buffers); while a
   * stage is torn down, keeps them instead.
   */
  const releaseMeshes = (holder: Object3D) => {
    holder.traverse((node) => {
      if ('isMesh' in node) {
        if (kept === undefined)
          node.dispatchEvent({ type: 'dispose' } as never);
        else kept.push(node);
      }
    });
  };

  /** Keeps the meshes under a holder with the stage's (a weapon taken off a bot view parked by the stage). */
  const keepMeshes = (holder: Object3D) => {
    holder.traverse((node) => {
      if ('isMesh' in node) keptMeshes.push(node);
    });
  };

  /** Frees the kept stage meshes' render objects (the driver's end). */
  const releaseKept = () => {
    kept = undefined;
    for (const mesh of keptMeshes) {
      mesh.dispatchEvent({ type: 'dispose' } as never);
    }
    keptMeshes.length = 0;
  };

  /** Puts a holder back as `new Group()` has it: shown, at the origin, unturned. */
  const resetHolder = (holder: Group) => {
    holder.visible = true;
    holder.position.set(0, 0, 0);
    holder.rotation.set(0, 0, 0);
    holder.scale.set(1, 1, 1);
    holder.matrixWorldNeedsUpdate = false;
  };

  // The views of projectiles and items, built here at `create` for the original's in-flight peak (`inFlightPeaks`), taken when
  // an entity appears and given back when it disappears, so no view is built at a spawn. `maxRetained` is the peak, so a
  // pool that grew goes back to its size once its views are home.
  // spec: docs/specs/game/engine/pools.md#rules
  /**
   * A projectile-view pool: a holder that wears the plain ball (`withBall`) or an empty one for the effects' own shape,
   * so a spawn never adds or removes a child (a child list edit allocates).
   */
  const makeProjectilePool = (name: string, withBall: boolean, size: number) =>
    createPool<ProjectileView>({
      /** Builds a view: its holder, the ball it wears when it has one, and the write methods. */
      create: () => {
        const holder = new Group();
        const mesh = withBall ? ball() : undefined;

        if (mesh !== undefined) {
          holder.add(mesh);
        }
        markFogOrigin(holder);

        return { ball: mesh, holder, view: createShapeView(holder) };
      },
      /** Frees a view: its meshes' render objects, and the holder leaves the scene. */
      dispose: (pooled) => {
        releaseMeshes(pooled.holder);
        pooled.holder.removeFromParent();
      },
      ...(log === undefined ? {} : { log }),
      maxRetained: size,
      name,
      // A reused view is a fresh one: shown, at the origin, unturned, the ball's shadow flags the lighting set cleared.
      /** Makes an idle view as fresh as a built one. */
      reset: (pooled) => {
        resetHolder(pooled.holder);
        if (pooled.ball !== undefined) {
          pooled.ball.castShadow = false;
          pooled.ball.receiveShadow = false;
        }
      },
      size
    });
  const projectilePool = makeProjectilePool(
    'projectile views',
    true,
    peaks.projectiles
  );
  // An empty holder is built whenever effects or projectile shape templates can supply a projectile's own shape.
  const shapePool = makeProjectilePool(
    'shape projectile views',
    false,
    deps.effects === undefined && loaders.projectile === undefined
      ? 0
      : peaks.projectiles
  );
  const itemPool = createPool<PooledView>({
    /** Builds a view: an empty holder marked as a field item. */
    create: () => {
      const holder = new Group();

      holder.userData.fieldItem = true;
      markFogOrigin(holder);

      return { holder, view: createShapeView(holder) };
    },
    /** Frees a view: its meshes' render objects, and the holder leaves the scene. */
    dispose: (pooled) => {
      releaseMeshes(pooled.holder);
      pooled.holder.removeFromParent();
    },
    ...(log === undefined ? {} : { log }),
    maxRetained: peaks.items,
    name: 'item views',
    // The item's model (its dressing) belongs to one entity, so it leaves with it: an empty holder is a fresh one.
    /** Makes an idle view as fresh as a built one. */
    reset: (pooled) => {
      resetHolder(pooled.holder);
      pooled.holder.clear();
    },
    size: peaks.items
  });
  /** The ids this frame's snapshot holds, kept between frames so `place` allocates no set. */
  let placeEpoch = 0;
  /** The look pitch and tick fraction `animator.syncFromCells` reads, so no double is passed to the call (T-330). */
  const syncInputs = new Float64Array(2);
  const poseScratch = createPoseScratch();
  /** The interpolated transform `place` hands each entity's view (`TRANSFORM_*` slots, Torque axes). */
  const transformCells = new Float64Array(TRANSFORM_STRIDE);
  /** The seconds the entity step advances by, written by the caller each frame (a plain field, as `?? 0` on a cell read boxes). */
  const stepTime = { seconds: 0 };
  /**
   * The ground drop's clock (T-534): cell 0 the presentation seconds `step` advanced since the last `place`, cell 1 the
   * step that `place` eases by. Presentation time, never the wall clock: a wall clock made two draws of one simulation
   * state differ (the presets suite's Classic readback, 202 levels apart), and the same state must draw the same body.
   * With no time advanced (a paused or manual clock, a seam draw) the body settles at once. Cells, not `let`s (T-340).
   */
  const dropClock = new Float64Array([0, 0]);
  /** The ground drop's per-bot input, refilled in place for each bot each frame (T-534). */
  const dropInput: GroundDropInput = {
    alive: false,
    defId: '',
    dt: 0,
    holder: new Group(),
    model: new Group(),
    resting: false,
    x: 0,
    y: 0,
    yaw: 0,
    z: 0
  };

  /** Doubles a list's store when it is full (a rare growth, never a per-tick allocation). */
  const grow = (store: Int32Array) => {
    const bigger = new Int32Array(store.length * 2);

    bigger.set(store);

    return bigger;
  };

  /** Notes an entity that appeared. */
  const noteAppeared = (id: number) => {
    if (lists.appearedCount === lists.appeared.length) {
      lists.appeared = grow(lists.appeared);
    }

    lists.appeared[lists.appearedCount] = id;
    lists.appearedCount += 1;
  };

  /** Notes an entity that disappeared. */
  const noteDisappeared = (id: number) => {
    if (lists.disappearedCount === lists.disappeared.length) {
      lists.disappeared = grow(lists.disappeared);
    }

    lists.disappeared[lists.disappearedCount] = id;
    lists.disappearedCount += 1;
  };

  /** The entity's holder by id, as the debug seam and the camera need them. */
  const holderOf = (id: number): Object3D | undefined =>
    entities.get(id)?.holder;

  /**
   * Takes an entity's holder out of the match: the lighting forgets it, the renderer frees the render objects (and their
   * uniform buffers) of its meshes, and the scene drops it. A discarded mesh never gets a `dispose` of its own, and
   * `renderer.dispose()` is the only other thing that frees them (T-220: +12 uniform buffers per restart, and one set per
   * projectile and item that left the snapshot). Shared geometry, materials and textures stay: the templates own them.
   */
  const releaseHolder = (holder: Group) => {
    lighting.unregister(holder);
    releaseMeshes(holder);
    holder.removeFromParent();
  };

  /** The drone shapes, loaded on first use; none without a drone loader. */
  const droneModels =
    loaders.drone === undefined
      ? undefined
      : createDroneModels(
          (url) =>
            loaders.drone?.(url) ?? Promise.reject(new Error('no drone loader'))
        );

  /** Puts a drone's holder in the match as a bot's is: in the scene, lit, and fogged by its own origin. */
  const placeDrone = (holder: Group) => {
    markFogOrigin(holder);
    scene.add(holder);
    lighting.register(holder, { cast: true, receive: true });
  };

  /**
   * Queues one instance of a loaded shape in the warm-up queue (T-552), with the shadow flags its live instances get
   * (`role`; `undefined` for a weapon, whose meshes are mounted after its bot registered and so keep none): the flags
   * select the shadow nodes of the compiled program, so an instance compiled without them would build another pipeline
   * than the one play draws. The lighting forgets the instance at once: it is never drawn.
   */
  const queueShape = async (
    queue: NonNullable<typeof deps.warmQueue>,
    root: Object3D,
    role: Parameters<typeof lighting.register>[1] | undefined
  ) => {
    if (role !== undefined) {
      lighting.register(root, role);
      lighting.unregister(root);
    }
    await queue.register(root);
  };

  /** Returns a projectile's or item's view to its pool (a bot's holder comes from the bot model and has none). */
  const givePooledViewBack = ({ handle, pool }: EntityObject) => {
    if (handle !== undefined) {
      pool?.release(handle);
    }
  };

  /** Gives a field item its model, now or when the first load ends (a failed load leaves the holder empty). */
  const dressItem = (object: EntityObject, url: string) => {
    const itemShape = itemShapes.get(url);
    if (itemShape === undefined) {
      itemShapes.set(
        url,
        loaders.item(url).then(
          async (model) => {
            if (disposed) {
              model.dispose();
              return;
            }
            if (deps.warmQueue !== undefined) {
              await queueShape(deps.warmQueue, model.create().holder, {
                cast: true,
                receive: true
              });
              if (isDisposed()) {
                model.dispose();

                return;
              }
            }
            itemShapes.set(url, model);
            for (const found of entities.values()) {
              if (found.holder.userData.modelUrl === url) dressItem(found, url);
            }
          },
          () => {
            if (!disposed) itemShapes.set(url, null);
          }
        )
      );
      return;
    }
    if (
      itemShape === null ||
      itemShape instanceof Promise ||
      object.itemTime !== undefined
    )
      return;
    const made = itemShape.create();

    object.holder.add(made.holder);
    object.mixer = made.mixer;
    object.itemSampler = made.sampler;
    object.itemTime = new Float64Array(1);
  };

  /**
   * The travel of the player's `shadowNode`, `Bip01 Pelvis` (`player.cc:327`), in the ground plane, against its default
   * translation (`shapeBase.cc:2551-2562`): the shadow's centre follows the pelvis as the body moves. `HYPOTHESIS`: the
   * bones carry the node's local translation in Torque axes, as the animator writes it, and the pelvis' parent adds none.
   */
  const shadowNodeOffset = (bot: DriverBot) => {
    const index = bot.bones.findIndex(
      (node) => node !== undefined && /^Bip01[ _]Pelvis$/u.test(node.name)
    );
    const pelvis = bot.bones[index];
    const rest = bot.rig?.restTranslation;

    // The animator writes each bone's `matrix` only (T-329: `position` is an accessor over `matrix.elements[12..14]`), so the
    // translation is read from the elements: the same numbers without an accessor call.
    return (out: [number, number]) => {
      if (pelvis === undefined || rest === undefined) {
        out[0] = 0;
        out[1] = 0;

        return;
      }

      out[0] = pelvis.matrix.elements[12] - (rest[index * 3] ?? 0);
      out[1] = pelvis.matrix.elements[13] - (rest[index * 3 + 1] ?? 0);
    };
  };

  /**
   * Parks a dropped bot's view for the next bot of its definition (T-552): out of the scene and the lighting, its shadow
   * slot freed, its fade ended and its drones parked, but its meshes, fade twins and drones keep their render objects, so
   * a respawn builds no pipeline. Returns `false` for an entity that is not a bot, or when its definition already has
   * {@link MAX_PARKED_BOTS} parked (then the caller releases it). `dispose` frees every parked view.
   */
  const parkBot = (object: EntityObject) => {
    const bot = botsOf.get(object);
    const { botDef, botRest } = object;

    if (bot === undefined || botDef === undefined || botRest === undefined) {
      return false;
    }

    let list = parkedBots.get(botDef);

    if (list === undefined) {
      list = [];
      parkedBots.set(botDef, list);
    }

    if (list.length >= MAX_PARKED_BOTS) {
      return false;
    }

    object.shadow?.release(true);
    object.fade?.end();
    object.drones?.park();
    lighting.unregister(object.holder);
    object.holder.removeFromParent();
    list.push({
      bot,
      drones: object.drones,
      fade: object.fade,
      rest: botRest,
      staged: kept !== undefined
    });

    return true;
  };

  /** Makes the object for an entity the snapshot introduces: a bot model with a label, a projectile ball or an item. */
  const createEntity = (entity: EntityView): EntityObject => {
    if (entity.kind === 'item' || entity.kind === 'staticShape') {
      const handle = itemPool.acquire();
      const { holder, view } = viewOf(itemPool, handle);
      const object = new EntityObject(holder, view, { handle, pool: itemPool });

      scene.add(holder);
      lighting.register(holder, { cast: true, receive: true });
      const url =
        entity.kind === 'item'
          ? gameFileUrl('itempack_g2.ktx2.glb')
          : deps.deployedShapes?.get(entity.defId);
      holder.userData.modelUrl = url;
      if (url !== undefined) dressItem(object, url);

      return object;
    }

    if (entity.kind === 'projectile') {
      // SingleCannon's own shape (`projectile.dts`, T-150); other weapons load their own `projectileShapeName` template
      // when available, and fall back to the plain ball when no converted shape is loaded.
      let shape: ProjectileShape | undefined;
      let projectileInstance: ProjectileInstance | undefined;

      if (deps.effects !== undefined && entity.defId === effectWeapon) {
        shape = deps.effects.acquireProjectile();
      } else {
        const acquired = acquireProjectileModel(entity.defId);

        if (acquired !== undefined) {
          shape = acquired.shape;
          projectileInstance = acquired.instance;
        }
      }

      // An authored shape can finish loading after the entity appears. Hold its place so
      // the next snapshot can attach the template without changing the view pool.
      const awaitingModel =
        weaponsAvailable &&
        loaders.projectile !== undefined &&
        projectileShapeOf(entity.defId) !== undefined;
      const pool =
        shape !== undefined || awaitingModel ? shapePool : projectilePool;
      const handle = pool.acquire();
      const { holder, view } = viewOf(pool, handle);

      // `Projectile::renderObject` fogs the shape by its origin's distance (`bin:0x4b3be0`, `world-fog-shapes.ts`); the
      // pooled holder was marked when it was built.
      scene.add(holder);
      lighting.register(holder, { cast: true, receive: false });

      return new EntityObject(holder, view, {
        handle,
        pool,
        projectileInstance,
        shape
      });
    }

    // T-552: a bot of a definition seen before takes a parked view (its meshes, fade twins and drones, with their render
    // objects and so their pipelines), put back to rest exactly as a new instance is made.
    const parked = parkedBots.get(entity.defId)?.pop();
    const bot = parked?.bot ?? bots.create(entity.defId);
    const { holder } = bot;
    const rest = parked?.rest ?? captureShapeRest(holder);

    if (parked !== undefined) {
      rest.restore(parked.staged ? keepMeshes : releaseMeshes);
      if (bot.detail !== undefined) {
        bot.detail.lod.autoUpdate = true;
        bot.detail.show(0);
      }
    }

    // `Player::renderObject` and `renderMountedImage` fog the player and its weapon by the player origin's distance
    // (`bin:0x4a77b0`, `bin:0x4a7250`, `world-fog-shapes.ts`).
    markFogOrigin(holder);
    scene.add(holder);
    lighting.register(holder, { cast: true, receive: true });

    // `Player` casts the stock projected shadow (`mGenerateShadow`, `bin:0x4a30b0`); its mounted weapon is drawn into the
    // same bitmap (`shapeBase.cc:2577-2590`).
    const header = shadowBounds(entity.defId);
    const shadow =
      header === undefined
        ? undefined
        : shadows?.acquire(holder, {
            bounds: header,
            nodeOffset: shadowNodeOffset(bot),
            radius: header.radius,
            smallestVisibleSize: header.smallestVisibleSize
          });

    if (debugLabels) {
      labels.add(
        `bot-${String(entity.id)}`,
        `Bot ${String(entity.team ?? '?')}`,
        holder
      );
    }

    const object = new EntityObject(holder, bot.view, {
      animator: bots.animate(bot, entity.defId),
      shadow
    });

    botsOf.set(object, bot);
    object.botDef = entity.defId;
    object.botRest = rest;
    object.fade = parked?.fade;

    if (groundDrop !== undefined && bot.model !== undefined) {
      object.model = bot.model;
      object.ground = createBotGroundDrop();
    }
    const mounts =
      droneModels === undefined ? [] : (droneMounts?.(entity.defId) ?? []);

    if (parked?.drones !== undefined) {
      object.drones = parked.drones;
    } else if (droneModels !== undefined && mounts.length > 0) {
      object.drones = new BotDrones(mounts, droneModels, {
        place: placeDrone,
        release: releaseHolder
      });
    }

    return object;
  };

  /** Starts the load of a projectile shape: the answer lands in `projectileModels` (a failed load leaves `null`). */
  const startProjectileLoad = (shapePath: string) => {
    if (loaders.projectile === undefined) {
      return;
    }

    projectileModels.set(
      shapePath,
      loaders.projectile(gameFileUrl(`${shapePath}.ktx2.glb`)).then(
        async (model) => {
          if (disposed) {
            model.dispose();

            return;
          }

          if (deps.warmQueue !== undefined) {
            await queueShape(deps.warmQueue, model.create().holder, {
              cast: true,
              receive: false
            });
            if (isDisposed()) {
              model.dispose();

              return;
            }
          }
          projectileModels.set(shapePath, model);
        },
        () => {
          projectileModels.set(shapePath, null);
        }
      )
    );
  };

  /** The projectile shape template for `shapePath` once loaded; the first request starts the load. */
  const projectileModelFor = (shapePath: string) => {
    if (!weaponsAvailable || loaders.projectile === undefined) {
      return undefined;
    }

    const known = projectileModels.get(shapePath);

    if (known === undefined) {
      startProjectileLoad(shapePath);
    }

    return known instanceof Promise || known === null ? undefined : known;
  };

  /** The pool of projectile instances for `shapePath`, built once on first spawn after the template loads. */
  const projectileShapePoolFor = (
    shapePath: string,
    model: ProjectileModel
  ) => {
    let pool = projectileShapePools.get(shapePath);

    if (pool === undefined) {
      const created = createPool<{
        readonly instance: ProjectileInstance;
        readonly shape: ProjectileShape;
      }>({
        /** Builds one pooled projectile shape and its reusable handle. */
        create: () => {
          const instance = model.create();
          let activeHandle = -1;
          const shape: ProjectileShape = {
            /** Moves and orients the projectile shape along its flight vector. */
            place: (position, direction) => {
              instance.place(position, direction);
              instance.holder.visible = true;
            },
            /** Hides the projectile shape and returns its slot to the pool. */
            release: () => {
              lighting.unregister(instance.holder);
              instance.holder.visible = false;
              instance.holder.removeFromParent();
              if (activeHandle >= 0) {
                const released = activeHandle;

                activeHandle = -1;
                created.release(released);
              }
            }
          };

          return {
            instance,
            shape: Object.assign(shape, {
              /** Binds the pool handle so `release()` returns this exact slot. */
              bindHandle: (slot: number) => {
                activeHandle = slot;
              }
            })
          };
        },
        /** Frees the pooled instance's render objects on teardown. */
        dispose: (pooled) => {
          releaseMeshes(pooled.instance.holder);
          pooled.instance.holder.removeFromParent();
        },
        ...(log === undefined ? {} : { log }),
        maxRetained: peaks.projectiles,
        name: `projectile shape ${shapePath}`,
        /** Resets the instance to its spawn state. */
        reset: (pooled) => {
          pooled.instance.holder.visible = false;
          pooled.instance.reset();
        },
        size: peaks.projectiles
      });

      pool = created;
      projectileShapePools.set(shapePath, created);
    }

    return pool;
  };

  /** Acquires a pooled projectile shape for `defId` once its template is loaded, or `undefined` to fall back to the ball. */
  const acquireProjectileModel = (defId: string) => {
    const shapePath = projectileShapeOf(defId);

    if (shapePath === undefined) {
      return undefined;
    }

    const model = projectileModelFor(shapePath);

    if (model === undefined) {
      return undefined;
    }

    const pool = projectileShapePoolFor(shapePath, model);
    const slot = pool.acquire();
    const pooled = viewOf(pool, slot);

    (
      pooled.shape as ProjectileShape & { bindHandle(h: number): void }
    ).bindHandle(slot);
    pooled.instance.reset();
    pooled.instance.holder.visible = false;
    scene.add(pooled.instance.holder);
    lighting.register(pooled.instance.holder, { cast: true, receive: false });

    return pooled;
  };

  /** Starts the load of a weapon shape: the answer lands in `weaponModels` (a failed load leaves `null`). */
  const startWeaponLoad = (mounted: string, shape: string) => {
    weaponModels.set(
      mounted,
      loaders.weapon(gameFileUrl(`${shape}/weapon.ktx2.glb`)).then(
        async (model) => {
          if (disposed) {
            model.dispose();

            return;
          }

          if (deps.warmQueue !== undefined) {
            await queueShape(deps.warmQueue, model.create().root, undefined);
            if (isDisposed()) {
              model.dispose();

              return;
            }
          }
          weaponModels.set(mounted, model);
        },
        () => {
          weaponModels.set(mounted, null);
        }
      )
    );

    // Preload the weapon's projectile shape when it is not served by SingleCannon's effects, so the first shot has it.
    if (mounted !== effectWeapon || deps.effects === undefined) {
      const projectileShape = weaponImageOf(mounted)?.projectileShape;

      if (projectileShape !== undefined) {
        projectileModelFor(projectileShape);
      }
      const childShape = projectileShapeOf(mounted + 'SubProjectile');
      if (childShape !== undefined) projectileModelFor(childShape);
    }
  };

  /** The weapon shape of a mounted-weapon key once it is loaded; the first request starts the load. */
  const weaponModelFor = (mounted: null | string) => {
    const image = weaponImageOf(mounted);

    if (!weaponsAvailable || mounted === null || image === undefined) {
      return undefined;
    }

    const known = weaponModels.get(mounted);

    if (known === undefined) {
      startWeaponLoad(mounted, image.shape);
    }

    return known instanceof Promise || known === null ? undefined : known;
  };

  /** The weapon shape an entity mounts once it is loaded; the first request starts the load. */
  const weaponModelOf = (entity: EntityView) =>
    weaponModelFor(entity.mountedWeapon);

  /** Holds a bot at a dev pose: its place, its heading and the positions of its root and image threads (T-028). */
  const applyDevPose = (
    object: { animator?: EntityAnimator; holder: Group },
    placed: DevPose
  ) => {
    const [x, y, z] = toScene(placed.position);

    object.holder.position.set(x, y, z);
    object.holder.rotation.y = placed.yaw;
    object.animator?.pin({
      imagePosition: placed.imagePosition,
      ...(placed.imageScale === undefined
        ? {}
        : { imageScale: placed.imageScale }),
      ...(placed.imageSequence === undefined
        ? {}
        : { imageSequence: placed.imageSequence }),
      ...(placed.imageState === undefined
        ? {}
        : { imageState: placed.imageState }),
      ...(placed.pitch === undefined ? {} : { pitch: placed.pitch }),
      rootPosition: placed.rootPosition,
      rootSequence: placed.rootSequence
    });
  };

  /** Drops the entity object of an id the latest snapshot no longer holds (`place`'s second pass). */
  const dropIfGone = (object: EntityObject, id: number) => {
    if (object.seen !== placeEpoch) {
      if (!parkBot(object)) {
        object.shadow?.release();
        object.fade?.dispose();
        object.shape?.release();
        object.drones?.dispose();
        releaseHolder(object.holder);
        givePooledViewBack(object);
      }
      labels.remove(`bot-${String(id)}`);
      plates.remove(`bot-${String(id)}`);
      entities.delete(id);
      noteDisappeared(id);
    }
  };

  /** Moves every entity object to `lerp(prev, curr, alpha)` of the snapshot, and drops the ones that left it. */
  const place = (snapshot: RenderSnapshot) => {
    if (snapshot.tick !== listTick) {
      listTick = snapshot.tick;
      lists.appearedCount = 0;
      lists.disappearedCount = 0;
    }

    placeEpoch += 1;

    const advanced = dropClock[0] ?? 0;

    dropClock[1] =
      advanced > 0 ? Math.min(MAX_DROP_STEP_S, advanced) : DROP_SETTLE_S;
    dropClock[0] = 0;
    // WHY two stores, not `interpolate ? alpha : 1`: a branch that merges a double with a constant is a tagged phi in Maglev code.
    poseScratch.alpha = snapshot.alpha;
    if (!presentation.interpolate) {
      poseScratch.alpha = 1;
    }

    const list = snapshot.entities;

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
    for (let index = 0; index < list.length; index += 1) {
      const entity = list[index];

      if (entity === undefined) {
        continue;
      }

      let object = entities.get(entity.id);

      if (object === undefined) {
        object = createEntity(entity);
        noteAppeared(entity.id);
      }

      if (object.pool === shapePool && object.shape === undefined) {
        const loaded = acquireProjectileModel(entity.defId);
        if (loaded !== undefined) {
          object.shape = loaded.shape;
          object.projectileInstance = loaded.instance;
        }
      }

      entities.set(entity.id, object);
      object.seen = placeEpoch;

      presentationAlpha[0] = snapshot.alpha;

      const pose = blendPoseInto(poseScratch, entity.prev, entity.curr);

      // A rollback that moved the entity slides it to its corrected place instead of snapping (T-516).
      noteSnapshot(
        object.correction,
        snapshot.tick,
        entity.prev,
        entity.curr,
        poseScratch,
        netSmoothingParams
      );
      applyCorrection(object.correction, pose);
      transformCells[TRANSFORM_X] = pose.position[0];
      transformCells[TRANSFORM_Y] = pose.position[1];
      transformCells[TRANSFORM_Z] = pose.position[2];
      transformCells[TRANSFORM_YAW] = pose.yaw;
      object.view.setTransform(transformCells, 0);
      if (object.shape !== undefined) {
        // `createOrientFromDir(velocity)`: the shape flies nose first (`Projectile::interpolateTick`).
        const flat = Math.cos(pose.pitch);

        flight[0] = -Math.sin(pose.yaw) * flat;
        flight[1] = Math.cos(pose.yaw) * flat;
        flight[2] = Math.sin(pose.pitch);
        object.shape.place(pose.position, flight);
      }
      syncInputs[SYNC_PITCH] = pose.pitch;
      syncInputs[SYNC_ALPHA] = poseScratch.alpha;
      object.animator?.syncFromCells(entity, syncInputs, weaponModelOf(entity));

      if (devPose?.bot === entity.id) {
        applyDevPose(object, devPose);
      } else {
        object.animator?.pin(undefined);
      }

      // T-534: the body (not the holder) rests its nearer sole on the drawn ground while the simulation has it grounded.
      // T-535: after the dev pose's pin, the last write of the pose to the bones this frame, so the leg solve bends the
      // pose that is drawn.
      if (
        groundDrop !== undefined &&
        object.ground !== undefined &&
        object.model !== undefined
      ) {
        dropInput.alive = entity.life === 'alive';
        dropInput.defId = entity.defId;
        dropInput.dt = dropClock[1];
        dropInput.holder = object.holder;
        dropInput.model = object.model;
        // T-535: idle root with its transition finished: both feet count as planted (the run and jump clips read their soles).
        dropInput.resting = entity.bodySequence === 0 && entity.bodyBlend >= 1;
        dropInput.x = pose.position[0];
        dropInput.y = pose.position[1];
        dropInput.z = pose.position[2];
        dropInput.yaw = pose.yaw;
        groundDrop.update(object.ground, dropInput);
      }

      if (entity.kind === 'bot') {
        if (entity.opacity < 1) {
          object.fade ??= createActorFade();
          object.fade.update(object.holder, entity.opacity);
        } else {
          // T-552: the fade's twins stay with the bot, hidden, so its next teleport builds no pipeline.
          object.fade?.end();
        }
      }

      // A field item is drawn once its fade-in has begun (`startFade`, T-145); the fade itself is not drawn.
      // A bot is drawn until `Destroyed` (`renderWhenDestroyed = 0`, `player.cs:753`); a dead one keeps its body action.
      const shown =
        (entity.life === 'alive' ||
          (entity.kind === 'bot' && entity.life === 'dead')) &&
        (entity.kind === 'bot'
          ? botsVisible && entity.opacity > 0
          : entity.kind === 'item'
            ? entity.opacity > 0
            : true);

      object.view.setVisible(shown);
      // The bot's drones follow its interpolated transform, and are drawn with it and its fade (`drones.ts`,
      // `bin:0x4a7d46`: the drone's override fade is the player's `mFadeVal`, as the body's at `bin:0x4a7ba9`).
      object.drones?.update(
        entity.droneMask ?? 0,
        shown,
        transformCells,
        entity.opacity
      );

      // Modern local lights (T-463): a visible field item submits its `PulsingLight` (stock `Item::registerLights`,
      // faded by its opacity as `mFadeVal`); nothing while the Classic lights are on.
      if (
        entity.kind === 'item' &&
        itemLight !== undefined &&
        lighting.localLights?.active === true &&
        entity.life === 'alive' &&
        entity.opacity > 0
      ) {
        // spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
        lighting.localLights.submit(
          'item',
          pose.position[0],
          pose.position[2] + ITEM_LIGHT_HEIGHT,
          -pose.position[1],
          itemLight.radius,
          itemLight.colour[0],
          itemLight.colour[1],
          itemLight.colour[2],
          pulsingLightIntensity(
            (object.itemTime?.[0] ?? 0) * 1000,
            itemLight.lightTimeMs,
            entity.opacity
          )
        );
      }

      // Modern local lights (T-463, owner 2026-11-20): a projectile the effects do not draw (every weapon but SingleCannon,
      // or SingleCannon when effects are absent) submits its weapon's projectile light, the datablock's colour and radius; nothing in Classic.
      if (
        entity.kind === 'projectile' &&
        !(
          deps.effects !== undefined &&
          entity.defId === effectWeapon &&
          object.shape !== undefined
        ) &&
        lighting.localLights?.active === true
      ) {
        const light = projectileLightOf(entity.defId);

        if (light !== undefined) {
          // spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
          lighting.localLights.submit(
            'projectile',
            pose.position[0],
            pose.position[2],
            -pose.position[1],
            light.radius,
            light.colour[0],
            light.colour[1],
            light.colour[2],
            1
          );
        }
      }

      if (entity.kind === 'bot') {
        // The plate text is the snapshot's shape name (T-114), not a renderer constant. The id and the input are the
        // entity's own, refilled in place (T-158).
        object.plate ??= {
          id: `bot-${String(entity.id)}`,
          input: { anchor: object.holder, ...plateFields(entity) }
        };
        const { input } = object.plate;

        plateFieldsInto(input, entity);
        input.anchor = object.holder;
        if (dev && plateNameOverride?.id === entity.id) {
          input.text = plateNameOverride.text;
        }
        plates.set(object.plate.id, input);
      }
    }

    // `forEach` with a callback made once: a `for of` over the map makes an iterator and an entry array per entity.
    entities.forEach(dropIfGone);
  };

  /** Advances one entity's animator, projectile clips and mixer by the step cell's seconds. */
  const stepEntity = ({
    animator,
    correction,
    drones,
    itemSampler,
    itemTime,
    mixer,
    projectileInstance
  }: EntityObject) => {
    animator?.updateFrom(stepTime);
    decayCorrection(correction, stepTime, netSmoothingParams);
    drones?.advance(stepTime.seconds);
    projectileInstance?.advance(stepTime.seconds);
    mixer?.update(stepTime.seconds);
    if (itemSampler !== undefined && itemTime !== undefined) {
      itemTime[0] = (itemTime[0] ?? 0) + stepTime.seconds;
      itemSampler.apply(itemTime);
    }
  };

  /** Releases one entity object for good: its shadow, fade, projectile shape, drones and holder, and its pooled view. */
  const releaseEntity = (object: EntityObject) => {
    object.shadow?.release();
    object.fade?.dispose();
    object.shape?.release();
    object.drones?.dispose();
    releaseHolder(object.holder);
    givePooledViewBack(object);
  };

  /** Frees every parked bot view (its fade twins, drones and holder) and the kept stage meshes. */
  const releaseRetained = () => {
    releaseKept();
    for (const list of parkedBots.values()) {
      for (const parked of list) {
        parked.fade?.dispose();
        parked.drones?.dispose();
        releaseHolder(parked.bot.holder);
      }
    }
    parkedBots.clear();
  };

  /**
   * Empties the entity objects and the lists (a restart's start). A bot is parked as at a death, and the parked views and
   * the kept stage meshes stay (T-552): the restarted match takes them back, so a restart builds no pipeline and the
   * renderer's counts after it equal the first start's (the restart check, `e2e/mvp.ts` step 7). `dispose` frees them.
   */
  const clear = () => {
    // Parked last entity first: a spawn takes the newest parked view of its definition, so the restarted match's bots,
    // made in the same order, each take back the view they had, at the place it was drawn from (its detail levels' render
    // objects already exist), and the restart check's render object counts equal the first start's.
    const live = [...entities.values()];

    for (let index = live.length - 1; index >= 0; index -= 1) {
      const object = live[index];

      if (object !== undefined && !parkBot(object)) releaseEntity(object);
    }

    entities.clear();
    lists.appearedCount = 0;
    lists.disappearedCount = 0;
  };

  /** Sets or clears the held bot pose from its parameter text; a bad text is returned and changes nothing. */
  const setDevPose = (value: null | string) => {
    if (value === null) {
      devPose = null;

      return null;
    }

    const parsed =
      deps.parseDevPose?.(value) ??
      new Error('the dev pose is a debug build feature');

    if (parsed instanceof Error) {
      return parsed;
    }

    devPose = parsed;

    return null;
  };

  /** Releases the entities, the item shape, every weapon shape, and the loads still running (their model is freed on arrival). */
  const dispose = () => {
    for (const object of entities.values()) releaseEntity(object);
    entities.clear();
    releaseRetained();
    disposed = true;
    droneModels?.dispose();
    projectilePool.dispose();
    shapePool.dispose();
    itemPool.dispose();

    for (const model of itemShapes.values()) {
      if (model != null && !(model instanceof Promise)) model.dispose();
    }
    itemShapes.clear();
    for (const pool of projectileShapePools.values()) {
      pool.dispose();
    }

    projectileShapePools.clear();

    for (const model of projectileModels.values()) {
      if (
        model !== undefined &&
        model !== null &&
        !(model instanceof Promise)
      ) {
        model.dispose();
      }
    }

    projectileModels.clear();

    for (const model of weaponModels.values()) {
      if (
        model !== undefined &&
        model !== null &&
        !(model instanceof Promise)
      ) {
        model.dispose();
      }
    }

    weaponModels.clear();
  };

  return {
    /** Empties the entity objects (a restart's start). */
    clear,
    /** The held dev pose, or `null`. */
    devPose: () => devPose,
    dispose,
    /** The entity objects by id, for the camera, the seam and the checks. */
    entities: entities as ReadonlyMap<number, EntityObject>,
    holderOf,
    /**
     * Keeps the render objects of the meshes released between `keepReleased(true)` and `keepReleased(false)` until
     * `dispose`, so the pipelines the warm-up stage compiled survive its teardown and a restart (T-552). Bots dropped
     * then are parked views, not kept meshes. Only the first stage is kept.
     */
    keepReleased: (on: boolean) => {
      if (on) {
        if (!keptOnce) kept = keptMeshes;
      } else if (kept !== undefined) {
        kept = undefined;
        keptOnce = true;
      }
    },
    /** The ids that appeared and disappeared this tick, in two lists emptied when the tick changes. */
    lists: lists as Readonly<EntityLists>,
    /**
     * Resolves once the weapon, item, projectile and drone shapes started so far have loaded (a load can start another: the weapon's
     * projectile), for the warm-up stage (T-503).
     */
    loaded: async () => {
      for (let round = 0; round < 4; round += 1) {
        const pending = [
          ...weaponModels.values(),
          ...itemShapes.values(),
          ...projectileModels.values(),
          ...(droneModels?.pending() ?? [])
        ].filter((model) => model instanceof Promise);

        if (pending.length === 0) return;
        await Promise.all(pending);
      }
    },
    place,
    /** The view pools' sizes (views held, out and idle), for the restart check and the seam's counters. */
    pools: () => ({
      items: {
        idle: itemPool.idle(),
        out: itemPool.out(),
        size: itemPool.size()
      },
      projectiles: {
        idle: projectilePool.idle(),
        out: projectilePool.out(),
        size: projectilePool.size()
      },
      shapes: {
        idle: shapePool.idle(),
        out: shapePool.out(),
        size: shapePool.size()
      }
    }),
    presentation,
    /**
     * What the driver keeps alive for its pipelines (T-552): the parked bot views and the kept stage meshes. A restart
     * keeps both, so the restart check finds the first start's counts again; `dispose` brings both to 0.
     */
    retained: () => {
      let parked = 0;

      for (const list of parkedBots.values()) parked += list.length;

      return { kept: keptMeshes.length, parked };
    },
    /** Hides or shows every bot, for the with/without comparison. */
    setBotsVisible: (visible: boolean) => {
      botsVisible = visible;
    },
    /** Holds a bot at a dev pose from its text, or releases it with `null`; a bad text is returned. */
    setDevPose,
    /** Overrides a plate label for captures without changing the simulation. */
    setPlateName: (id: number, text: null | string) => {
      plateNameOverride = text === null ? null : { id, text };
    },
    /** Advances every entity's animator and mixer by `stepTime.seconds`. */
    step: () => {
      dropClock[0] = (dropClock[0] ?? 0) + stepTime.seconds;
      entities.forEach(stepEntity);
    },
    /**
     * Steps every entity by zero seconds (the warm-up stage, T-552): a drone is drawn only once a step has placed it, so
     * the stage's drones compile only after one; no animation advances.
     */
    stepStill: () => {
      const seconds = stepTime.seconds;

      stepTime.seconds = 0;
      entities.forEach(stepEntity);
      stepTime.seconds = seconds;
    },
    stepTime,
    weaponModelFor,
    /** A weapon key's load state (a model, `null` for a failed load, the pending load), for the warm-up. */
    weaponShape: (mounted: string) => weaponModels.get(mounted)
  };
};

/** The driver of one match. */
export type MatchDriver = ReturnType<typeof createMatchDriver>;
