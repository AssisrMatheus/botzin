// A bot's water sounds (T-187): the stock `Player` client rules that pick a footstep's profile by the bot's water
// coverage, the splash sound by the entry speed, the exit sound, and the two underwater loops, with the sound slots of
// the bot's datablock. Stock Torque `vendor/tge14/$HWNDPARENT/engine/game/player.cc` (read, nothing copied), each rule
// checked against the shipped binary (`bin:` is `botzin.patch.exe`, Ghidra; `docs/research/player-water.md` "Sounds"):
//
// - `playFootstepSound` (`:3988-4022`, `bin:0x4a2a20`): dry plays the surface's sound; coverage under
//   `footstepSplashHeight` (`PlayerData+0xc14`) plays `FootShallowSound` (`+0x3e0`), under 1 `FootWadingSound`
//   (`+0x3e4`), else only a left step plays `FootUnderwaterSound` (`+0x3e8`) and `FootBubblesSound` (`+0x3ec`).
// - `createSplash` (`:4235`, `bin:0x4a8730`): speed `>= hardSplashSoundVelocity` (`+0xc0c`) plays `impactWaterHard`
//   (`+0x410`), `>= mediumSplashSoundVelocity` (`+0xc08`) `impactWaterMedium` (`+0x40c`), else `impactWaterEasy` (`+0x408`).
// - the ghost's branch of `updateMove` (`:1670-1679`, `bin:0x4ad76f..0x4ad7f7`): in the liquid once coverage reaches 1;
//   out of it when coverage drops under 0.8 (`bin:0x7278b8`, double), playing `exitingWater` (`+0x414`) when the speed
//   is at least `exitSplashSoundVelocity` (`+0xc10`) and the bot is not mounted (`+0x6d0`).
// - `updateWaterSounds` (`:4150-4181`, `bin:0x4a2c10`): fully covered (`+0x69c >= 1`) and `Enabled` (`+0x6f4 == 0`), the
//   `movingBubblesSound` loop (`+0x3f0`) runs while the speed is over 1 (`bin:0x71c5ac`) and `waterBreathSound`
//   (`+0x3f4`) always; otherwise both stop.
//
// `alxPlay` of an unassigned slot plays nothing (`bin:0x658aa0` returns 0 for a null profile, stock `audio.cc:926`), and
// the `PlayerData` constructor zeroes all 18 slots (`bin:0x4a8ccc..0x4a8d3c`, `xor eax, eax` then `+0x3d0..+0x414`).
// `DefaultShape` assigns only the foot slots (`script:base/server/player.cs:661-667`); no script assigns the impact,
// exit, bubble or breath slots, so the original plays none of those sounds. The rules are ported anyway, so a datablock
// that assigns a slot plays it.
//
// Presentation only (INV-STRUCTURE-005): it reads the snapshot and changes nothing.
import type { EntityView } from '@botzin/snapshot/types';

import type { Vector } from '../effects/explosion-director.ts';
import type { WaterVolume } from '../effects/water-volume.ts';
import type { PROFILES } from './audio-table.ts';
import type { Foot } from './footsteps.ts';

import {
  BOT_HEIGHT,
  splashesInto,
  TICK_SECONDS
} from '../effects/player-water.ts';

/** The two underwater loops of `updateWaterSounds`. */
export type LoopSlot = 'moveBubbles' | 'waterBreath';

/** A `PlayerData`'s water and foot sound slots (`null`: unassigned, so `alxPlay` plays nothing) and their thresholds. */
export type PlayerSoundSlots = {
  readonly cite: string;
  /** `exitSplashSoundVelocity` (`PlayerData+0xc10`). */
  readonly exitSplashSoundVelocity: number;
  /** `exitingWater` (`+0x414`). */
  readonly exitWater: null | ProfileName;
  /** `FootBubblesSound` (`+0x3ec`). */
  readonly footBubbles: null | ProfileName;
  /** `FootHardSound` (`+0x3d4`): the step on a surface with no material sound (every surface: no `MaterialPropertyMap`). */
  readonly footHard: null | ProfileName;
  /** `FootShallowSound` (`+0x3e0`). */
  readonly footShallow: null | ProfileName;
  /** `footstepSplashHeight` (`+0xc14`): the coverage under which a wet step is shallow. */
  readonly footstepSplashHeight: number;
  /** `FootUnderwaterSound` (`+0x3e8`). */
  readonly footUnderwater: null | ProfileName;
  /** `FootWadingSound` (`+0x3e4`). */
  readonly footWading: null | ProfileName;
  /** `hardSplashSoundVelocity` (`+0xc0c`). */
  readonly hardSplashSoundVelocity: number;
  /** `impactWaterEasy` (`+0x408`). */
  readonly impactWaterEasy: null | ProfileName;
  /** `impactWaterHard` (`+0x410`). */
  readonly impactWaterHard: null | ProfileName;
  /** `impactWaterMedium` (`+0x40c`). */
  readonly impactWaterMedium: null | ProfileName;
  /** `mediumSplashSoundVelocity` (`+0xc08`). */
  readonly mediumSplashSoundVelocity: number;
  /** `movingBubblesSound` (`+0x3f0`). */
  readonly moveBubbles: null | ProfileName;
  /** `waterBreathSound` (`+0x3f4`). */
  readonly waterBreath: null | ProfileName;
};

/** A profile the table knows. */
export type ProfileName = keyof typeof PROFILES;

/**
 * `DefaultShape` (`script:base/server/player.cs:581-754`): the foot slots `:661-667`, `footstepSplashHeight` `:660`, the
 * three splash velocities `:646-648`. The declared `ImpactLightWater*Sound`, `ExitingWaterLightSound`,
 * `PlayerMoveBubblesSound`, `WaterBreathMaleSound` and `FootLightBubblesSound` (`:116-125`, `:166-170`, `:195-214`,
 * `replaceme.ogg`) are named by no datablock field.
 */
export const DEFAULT_SHAPE_SOUNDS = {
  cite: 'script:base/server/player.cs:646-648,660-667 (DefaultShape)',
  exitSplashSoundVelocity: 5,
  exitWater: null,
  footBubbles: null,
  footHard: 'FootLightHardSound',
  footShallow: 'FootLightShallowSplashSound',
  footstepSplashHeight: 0.35,
  footUnderwater: 'FootLightUnderwaterSound',
  footWading: 'FootLightWadingSound',
  hardSplashSoundVelocity: 20,
  impactWaterEasy: null,
  impactWaterHard: null,
  impactWaterMedium: null,
  mediumSplashSoundVelocity: 10,
  moveBubbles: null,
  waterBreath: null
} as const satisfies PlayerSoundSlots;

/**
 * The bot datablocks that inherit `DefaultShape`'s sounds unchanged (`script:base/server/player.cs:755-790`). The G2
 * shapes (`DefaultG2Shape`, `:829-839`) set every foot slot to `FootSoundDefault_G2` (`footfall_g2.ogg`,
 * `AudioClosest3d`, `:126-130`); no G2 bot is in the content and its sound is not produced, so they are not listed.
 */
export const SHAPE_SOUNDS: Readonly<Record<string, PlayerSoundSlots>> = {
  Bot01Shape: DEFAULT_SHAPE_SOUNDS,
  Bot02Shape: DEFAULT_SHAPE_SOUNDS,
  Bot04Shape: DEFAULT_SHAPE_SOUNDS,
  Bot05Shape: DEFAULT_SHAPE_SOUNDS,
  Bot06Shape: DEFAULT_SHAPE_SOUNDS,
  Bot07Shape: DEFAULT_SHAPE_SOUNDS,
  Bot10Shape: DEFAULT_SHAPE_SOUNDS,
  Bot11Shape: DEFAULT_SHAPE_SOUNDS,
  Bot12Shape: DEFAULT_SHAPE_SOUNDS
};

/** The rule constants of the engine (not datablock fields). */
export const WATER_SOUND_RULES = {
  /** `updateMove`'s ghost branch leaves the liquid under this coverage (`player.cc:1675`, `bin:0x7278b8` = 0.8). */
  exitCoverage: 0.8,
  /** `updateWaterSounds` runs the bubble loop only above this speed (`player.cc:4154`, `bin:0x71c5ac` = 1.0). */
  moveBubblesSpeed: 1
} as const;

/**
 * `waterFind` (`shapeBase.cc:1227`, `bin:0x4c2b20`, the sim's `hazard::water_coverage`): 0 when the bot's position (its
 * box's bottom centre) is not in the water, 1 when the box top is at or under the surface, else the covered fraction.
 */
export const waterCoverage = (
  water: null | WaterVolume,
  position: Readonly<Vector>,
  height: number
) => {
  if (!water?.contains(position[0], position[1], position[2])) {
    return 0;
  }

  const top = position[2] + height;

  return top <= water.surfaceZ
    ? 1
    : Math.min(1, Math.max(0, (water.surfaceZ - position[2]) / height));
};

/** `playFootstepSound` for an unknown surface: the profiles a step plays, in order (none for a null slot). */
export const footstepProfiles = (
  sounds: PlayerSoundSlots,
  coverage: number,
  foot: Foot,
  play: (profile: ProfileName) => void
) => {
  /** `alxPlay`: nothing for an unassigned slot. */
  const playSlot = (profile: null | ProfileName) => {
    if (profile !== null) {
      play(profile);
    }
  };

  if (coverage === 0) {
    playSlot(sounds.footHard);
  } else if (coverage < sounds.footstepSplashHeight) {
    playSlot(sounds.footShallow);
  } else if (coverage < 1) {
    playSlot(sounds.footWading);
  } else if (foot === 'left') {
    playSlot(sounds.footUnderwater);
    playSlot(sounds.footBubbles);
  }
};

/** `createSplash`'s sound slot for the entry speed. */
export const impactWaterProfile = (sounds: PlayerSoundSlots, speed: number) =>
  speed >= sounds.hardSplashSoundVelocity
    ? sounds.impactWaterHard
    : speed >= sounds.mediumSplashSoundVelocity
      ? sounds.impactWaterMedium
      : sounds.impactWaterEasy;

/** Where the water sounds go. */
export type WaterSoundSink = {
  /** A one-shot sound at the bot. */
  readonly play: (profile: ProfileName, bot: EntityView) => void;
  /** Starts a loop that follows the bot. */
  readonly startLoop: (
    botId: number,
    slot: LoopSlot,
    profile: ProfileName,
    bot: EntityView
  ) => void;
  /** Stops a bot's loop. */
  readonly stopLoop: (botId: number, slot: LoopSlot) => void;
};

/** What the rules keep of one bot: `mLastPos`, the ghost's `inLiquid`, the coverage of the last tick, the loop handles. */
type BotWaterSounds = {
  breath: boolean;
  bubbles: boolean;
  coverage: number;
  inLiquid: boolean;
  lastPosition: Vector;
};

/** The water sound rules for every bot, one call per tick. */
export const createWaterSounds = ({
  shapeSounds = SHAPE_SOUNDS,
  water
}: {
  /** The datablocks' slots, by `defId`; the original's by default. */
  readonly shapeSounds?: Readonly<Record<string, PlayerSoundSlots>>;
  /** The mission's water block, or `null` for none. */
  readonly water: null | WaterVolume;
}) => {
  const bots = new Map<number, BotWaterSounds>();
  const velocity: Vector = [0, 0, 0];
  const crossing: Vector = [0, 0, 0];

  /** Stops a bot's loops (`alxStop` of a live handle). */
  const silence = (id: number, state: BotWaterSounds, sink: WaterSoundSink) => {
    if (state.bubbles) {
      sink.stopLoop(id, 'moveBubbles');
      state.bubbles = false;
    }

    if (state.breath) {
      sink.stopLoop(id, 'waterBreath');
      state.breath = false;
    }
  };

  /**
   * One tick of one bot, in the original's order: `updateMove`'s exit test (with the coverage the last tick left),
   * `updateContainer`'s new coverage, then `advanceTime`'s footstep, splash and loops. `foot` is the step the action
   * thread made this tick (`footsteps.ts`). The velocity is the tick's displacement over the tick (`HYPOTHESIS`, as
   * in `player-water.ts`: the snapshot carries no velocity). A bot is never mounted in the port.
   */
  const step = (
    bot: EntityView,
    foot: Foot | undefined,
    sink: WaterSoundSink
  ) => {
    const sounds = shapeSounds[bot.defId] ?? DEFAULT_SHAPE_SOUNDS;
    const current = bot.curr.position;
    const before = bot.prev.position;
    const coverage = waterCoverage(water, current, BOT_HEIGHT[bot.defId] ?? 0);
    const wet = bot.life === 'alive' || bot.life === 'dead';
    let state = bots.get(bot.id);

    if (state === undefined) {
      state = {
        breath: false,
        bubbles: false,
        // `ShapeBase`'s constructor starts `mWaterCoverage` at 0 (`shapeBase.cc:602`), `Player`'s `inLiquid` false (`:794`).
        coverage: 0,
        inLiquid: false,
        lastPosition: [current[0], current[1], current[2]]
      };
      bots.set(bot.id, state);
    }

    for (let axis = 0; axis < 3; axis += 1) {
      velocity[axis] =
        ((current[axis] ?? 0) - (before[axis] ?? 0)) / TICK_SECONDS;
    }
    const speed = Math.hypot(velocity[0], velocity[1], velocity[2]);

    if (wet) {
      if (!state.inLiquid && state.coverage >= 1) {
        state.inLiquid = true;
      } else if (
        state.inLiquid &&
        state.coverage < WATER_SOUND_RULES.exitCoverage
      ) {
        if (
          speed >= sounds.exitSplashSoundVelocity &&
          sounds.exitWater !== null
        ) {
          sink.play(sounds.exitWater, bot);
        }
        state.inLiquid = false;
      }
    }
    state.coverage = coverage;

    if (foot !== undefined) {
      footstepProfiles(sounds, coverage, foot, (profile) => {
        sink.play(profile, bot);
      });
    }

    if (!wet) {
      silence(bot.id, state, sink);

      return;
    }

    if (
      water !== null &&
      splashesInto(
        water,
        state.lastPosition,
        current,
        velocity,
        speed,
        crossing
      )
    ) {
      const profile = impactWaterProfile(sounds, speed);

      if (profile !== null) {
        sink.play(profile, bot);
      }
    }
    state.lastPosition[0] = current[0];
    state.lastPosition[1] = current[1];
    state.lastPosition[2] = current[2];

    if (coverage >= 1 && bot.life === 'alive') {
      const moving = speed > WATER_SOUND_RULES.moveBubblesSpeed;

      if (moving && !state.bubbles && sounds.moveBubbles !== null) {
        sink.startLoop(bot.id, 'moveBubbles', sounds.moveBubbles, bot);
        state.bubbles = true;
      } else if (!moving && state.bubbles) {
        sink.stopLoop(bot.id, 'moveBubbles');
        state.bubbles = false;
      }

      if (!state.breath && sounds.waterBreath !== null) {
        sink.startLoop(bot.id, 'waterBreath', sounds.waterBreath, bot);
        state.breath = true;
      }
    } else {
      silence(bot.id, state, sink);
    }
  };

  /** Forgets the bots that are not in `ids`, stopping their loops (`HYPOTHESIS`: a removed bot's loops end with it). */
  const keepOnly = (ids: ReadonlySet<number>, sink: WaterSoundSink) => {
    for (const [id, state] of bots) {
      if (!ids.has(id)) {
        silence(id, state, sink);
        bots.delete(id);
      }
    }
  };

  /** Forgets every bot (a match restart); the caller drops the loops' audio. */
  const clear = () => {
    bots.clear();
  };

  return { clear, keepOnly, step };
};
