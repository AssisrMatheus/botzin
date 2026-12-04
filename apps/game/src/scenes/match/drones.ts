// A bot's drones in the scene (T-145 drones; the follow motion is `drone-follow.ts`). The snapshot's `droneMask` says which
// slots are enabled (`Player::enableDrone`: bit 0 repair, bit 1 shield); each enabled slot with a loaded shape is a holder of
// its own in the scene, not a child of the bot, because the original keeps the drone's position in the world and eases it
// toward the bot's transform times the slot's offset (`bin:0x4b0b30`). The driver owns the shapes, the release of holders and
// the call order; this file decides nothing about rules.

import type { AnimationMixer, Group } from 'three/webgpu';

import type { ClipSampler } from '../../render-kit/animation/clip-sampler.ts';
import type { ShapeView } from '../../render-kit/shapes/shape-view.ts';
import type { DroneMount } from './data/drone-mounts.ts';

import { createActorFade } from '../../render-kit/shapes/node-materials.ts';
import {
  TRANSFORM_STRIDE,
  TRANSFORM_X,
  TRANSFORM_Y,
  TRANSFORM_YAW,
  TRANSFORM_Z
} from '../../render-kit/shapes/shape-view.ts';
import { droneModelUrl } from './data/drone-mounts.ts';
import { DroneFollow, mountWorldInto } from './drone-follow.ts';

/** What the drones of a match are built from. */
export type DroneDeps = Readonly<{
  /** Starts the load of a drone shape's converted model; absent when the match has no drone loader. */
  load: (url: string) => Promise<DroneTemplate>;
  /** Puts a made drone's holder in the match (scene, lighting, fog origin). */
  place: (holder: Group) => void;
  /** Takes a drone's holder out of the match. */
  release: (holder: Group) => void;
}>;

/** One made drone: its holder, its looping thread and its write methods. */
export type DroneInstance = {
  holder: Group;
  mixer: AnimationMixer | undefined;
  sampler: ClipSampler | undefined;
  view: ShapeView;
};

/** A drone shape once loaded: a template made into one drone per slot. */
export type DroneTemplate = {
  create(): DroneInstance;
  dispose(): void;
};

/** A drone template as the cache holds it: loaded, a failed load, the load running, or never asked for. */
type LoadedTemplate = DroneTemplate | null | Promise<void> | undefined;

/** The drone shapes of a match, each loaded once on first use and freed with the match. */
export const createDroneModels = (load: DroneDeps['load']) => {
  const templates = new Map<string, LoadedTemplate>();
  let disposed = false;

  return {
    /** Frees every template, and the loads still running (a template that arrives later is freed on arrival). */
    dispose: () => {
      disposed = true;

      for (const template of templates.values()) {
        if (template != null && !(template instanceof Promise)) {
          template.dispose();
        }
      }

      templates.clear();
    },
    /** The loaded template of a URL; the first request starts the load, a failed or running load gives `undefined`. */
    get: (url: string) => {
      const known = templates.get(url);

      if (known === undefined) {
        templates.set(
          url,
          load(url).then(
            (template) => {
              if (disposed) {
                template.dispose();

                return;
              }

              templates.set(url, template);
            },
            () => {
              if (!disposed) {
                templates.set(url, null);
              }
            }
          )
        );

        return undefined;
      }

      return known instanceof Promise || known === null ? undefined : known;
    },
    /** The loads still running, for the warm-up stage's wait (T-552). */
    pending: (): Promise<void>[] => {
      const running: Promise<void>[] = [];

      for (const template of templates.values()) {
        if (template instanceof Promise) running.push(template);
      }

      return running;
    }
  };
};

/** The models of a match, as the drones of a bot ask for them. */
export type DroneModels = ReturnType<typeof createDroneModels>;

/** One slot of a bot: the mount, the follow state and the drone while the slot is enabled and loaded. */
type Slot = {
  readonly bit: number;
  readonly cells: Float64Array;
  drone: DroneInstance | undefined;
  /** The drone's own opacity while the bot is fading; `undefined` at full opacity. */
  fade: ReturnType<typeof createActorFade> | undefined;
  readonly follow: DroneFollow;
  readonly mount: DroneMount;
  /** The slot's drone while its bit is off (T-552): hidden in the match, its render objects and fade twins kept for the next time. */
  parked: DroneInstance | undefined;
  readonly target: Float64Array;
  readonly time: Float64Array;
  readonly url: string | undefined;
};

/** The drones of one bot. */
export class BotDrones {
  /** The slots that have a drone in the match now, as a mask (a test and the seam read it). */
  get present() {
    let present = 0;

    for (const slot of this.slots) {
      if (slot.drone !== undefined) {
        present |= slot.bit;
      }
    }

    return present;
  }
  /** The bot's latest placed pose: Torque `x`, `y`, `z` and yaw. */
  private readonly bot = new Float64Array(TRANSFORM_STRIDE);
  private readonly deps: Pick<DroneDeps, 'place' | 'release'>;
  private readonly models: DroneModels;
  /** Whether `bot` holds a pose yet (the first `update` has none to compare with). */
  private placed = false;
  private readonly slots: Slot[];

  private visible = true;

  /**
   * Makes the drones of a bot.
   * @param mounts the bot's mounts
   * @param models the match's drone shapes
   * @param deps where a drone's holder goes in and out of the match
   */
  constructor(
    mounts: readonly DroneMount[],
    models: DroneModels,
    deps: Pick<DroneDeps, 'place' | 'release'>
  ) {
    this.deps = deps;
    this.models = models;
    this.slots = mounts.map((mount) => ({
      bit: 1 << mount.slot,
      cells: new Float64Array(TRANSFORM_STRIDE),
      drone: undefined,
      fade: undefined,
      follow: new DroneFollow(),
      mount,
      parked: undefined,
      target: new Float64Array(3),
      time: new Float64Array(1),
      url: droneModelUrl(mount.shape)
    }));
  }

  /**
   * Advances every enabled drone by `dt` seconds: it eases toward its target and plays its thread.
   * @param dt the frame's seconds
   */
  advance(dt: number) {
    for (const slot of this.slots) {
      const drone = slot.drone;

      if (drone === undefined) {
        continue;
      }

      mountWorldInto(slot.target, this.bot, slot.mount.offset);
      slot.follow.step(
        slot.target[0] ?? 0,
        slot.target[1] ?? 0,
        slot.target[2] ?? 0,
        this.bot[TRANSFORM_YAW] ?? 0,
        dt
      );
      slot.cells[TRANSFORM_X] = slot.follow.x;
      slot.cells[TRANSFORM_Y] = slot.follow.y;
      slot.cells[TRANSFORM_Z] = slot.follow.z;
      slot.cells[TRANSFORM_YAW] = slot.follow.yaw;
      drone.view.setTransform(slot.cells, 0);
      drone.view.setVisible(this.visible);
      drone.mixer?.update(dt);

      if (drone.sampler !== undefined) {
        slot.time[0] = (slot.time[0] ?? 0) + dt;
        drone.sampler.apply(slot.time);
      }
    }
  }

  /** Takes every drone out of the match, the parked ones too. */
  dispose() {
    this.sync(0);

    for (const slot of this.slots) {
      slot.fade?.dispose();
      slot.fade = undefined;

      if (slot.parked !== undefined) {
        this.deps.release(slot.parked.holder);
        slot.parked = undefined;
      }
    }
  }

  /**
   * Parks every drone (T-552): a bot view kept for the next bot of its definition keeps its drones, hidden, and starts
   * again as a new `BotDrones` would (no pose yet, drawn).
   */
  park() {
    this.sync(0);
    this.placed = false;
    this.visible = true;
  }

  /**
   * Records the bot's pose for the next `advance`, and makes or frees drones to match the mask. A drone made now starts at
   * the bot's own position and eases out to its offset (`DroneFollow.snapTo`, `bin:0x4ab852..0x4ab88d`: the ghost's first
   * update puts every slot there). The same snap follows a position set while the bot is fully faded out: the
   * `setPosition` of the teleport guns and the `setTransform` of the decoy producer run at `mFadeVal` 0
   * (`script:base/server/weapons/teleportgun.cs:145`, `decoyproducer.cs:279`), the engine sets the player's position without
   * a warp (stock `Player::setTransform`, `player.cc:3004`; `HYPOTHESIS` that Botzin's keeps `NoWarpMask`), so the
   * drone starts again from the bot instead of sweeping across the map.
   * @param mask the snapshot's `droneMask`
   * @param visible whether the bot is drawn
   * @param cells the bot's transform (`TRANSFORM_*` slots, Torque axes)
   * @param opacity the bot's fade (`mFadeVal`, the snapshot's `opacity`)
   */
  update(mask: number, visible: boolean, cells: Float64Array, opacity = 1) {
    const moved =
      this.placed &&
      (cells[TRANSFORM_X] !== this.bot[TRANSFORM_X] ||
        cells[TRANSFORM_Y] !== this.bot[TRANSFORM_Y] ||
        cells[TRANSFORM_Z] !== this.bot[TRANSFORM_Z]);

    // Copied cell by cell: a `subarray` view would allocate every frame for every bot with drones.
    for (let cell = 0; cell < TRANSFORM_STRIDE; cell += 1) {
      this.bot[cell] = cells[cell] ?? 0;
    }
    this.placed = true;
    this.visible = visible;
    this.sync(mask);

    if (moved && opacity <= 0) {
      this.snapDrones();
    }

    this.fadeTo(opacity);
  }

  /**
   * Draws every drone with the bot's fade. The original sets the draw's override fade to the player's `mFadeVal`
   * (`ds:0x906498`) before the body and again before each drone shape instance (`bin:0x4a7ba9`, `bin:0x4a7d46`), so a
   * drone fades in and out with its bot; the bot's fade is stock `ShapeBase` fade, the cloak is not applied to drones.
   */
  private fadeTo(opacity: number) {
    for (const slot of this.slots) {
      if (slot.drone === undefined) {
        continue;
      }

      if (opacity < 1) {
        slot.fade ??= createActorFade();
        slot.fade.update(slot.drone.holder, opacity);
      } else {
        // T-552: the twins stay with the drone, hidden, for its next fade.
        slot.fade?.end();
      }
    }
  }

  /** Puts every drone of the bot at the bot's own position and heading (`DroneFollow.snapTo`). */
  private snapDrones() {
    for (const slot of this.slots) {
      if (slot.drone !== undefined) {
        slot.follow.snapTo(
          this.bot[TRANSFORM_X] ?? 0,
          this.bot[TRANSFORM_Y] ?? 0,
          this.bot[TRANSFORM_Z] ?? 0,
          this.bot[TRANSFORM_YAW] ?? 0
        );
      }
    }
  }

  /** Makes the drones of the mask's slots whose shape is loaded and frees the others. */
  private sync(mask: number) {
    for (const slot of this.slots) {
      const wanted = (mask & slot.bit) !== 0;

      if (!wanted && slot.drone !== undefined) {
        // T-552: the drone waits, hidden and in the match, for its slot to come back: no new instance, render object or
        // pipeline at the next spawn.
        slot.fade?.end();
        slot.drone.view.setVisible(false);
        slot.parked = slot.drone;
        slot.drone = undefined;
      }

      if (!wanted) {
        slot.follow.x = 0;
        slot.follow.y = 0;
        slot.follow.z = 0;
        slot.time[0] = 0;
      } else if (slot.drone === undefined && slot.url !== undefined) {
        const template = this.models.get(slot.url);

        const parked = slot.parked;

        if (parked !== undefined) {
          slot.parked = undefined;
          slot.drone = parked;
          // As a new instance: its thread from the start (the sampler's clock is `slot.time`, reset when parked).
          parked.mixer?.setTime(0);
          slot.follow.snapTo(
            this.bot[TRANSFORM_X] ?? 0,
            this.bot[TRANSFORM_Y] ?? 0,
            this.bot[TRANSFORM_Z] ?? 0,
            this.bot[TRANSFORM_YAW] ?? 0
          );
        } else if (template !== undefined) {
          slot.drone = template.create();
          slot.follow.snapTo(
            this.bot[TRANSFORM_X] ?? 0,
            this.bot[TRANSFORM_Y] ?? 0,
            this.bot[TRANSFORM_Z] ?? 0,
            this.bot[TRANSFORM_YAW] ?? 0
          );
          // Hidden until `advance` has placed it, so it is never drawn at the origin.
          slot.drone.view.setVisible(false);
          this.deps.place(slot.drone.holder);
        }
      }
    }
  }
}
