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

import type { WaterVolume } from '../../../render-kit/effects/water-volume.ts';
import type { PROFILES } from '../data/audio-table.ts';
import type { Vector } from '../explosion-director.ts';
import type { Foot } from './footsteps.ts';

import { playerDefinitions } from '../data/bot-presentation.ts';
import { splashesInto, TICK_SECONDS } from '../player-water.ts';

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

/** DefaultG2Shape assigns all foot materials and depths the same sound (player.cs:829-839). */
export const G2_SHAPE_SOUNDS = {
  ...DEFAULT_SHAPE_SOUNDS,
  cite: 'script:base/server/player.cs:829-839',
  footHard: 'FootSoundDefault_G2',
  footShallow: 'FootSoundDefault_G2',
  footUnderwater: 'FootSoundDefault_G2',
  footWading: 'FootSoundDefault_G2'
} as const satisfies PlayerSoundSlots;

/**
 * The bot datablocks that inherit `DefaultShape`'s sounds unchanged (`script:base/server/player.cs:755-790`). The G2
 * shapes (`DefaultG2Shape`, `:829-839`) set every foot slot to `FootSoundDefault_G2` (`footfall_g2.ogg`,
 * `AudioClosest3d`, `:126-130`).
 */
export const playerSoundSlots = (
  content: unknown
): Readonly<Record<string, PlayerSoundSlots>> =>
  Object.fromEntries(
    Object.entries(playerDefinitions(content)).map(([id, def]) => [
      id,
      def.generation === 2 ? G2_SHAPE_SOUNDS : DEFAULT_SHAPE_SOUNDS
    ])
  );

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
  coverageInto(coverageCell, water, position, height);

  return coverageCell[0] ?? 0;
};

/** The coverage {@link coverageInto} computed: a cell, because a double returned from a call is a heap number unless the call is inlined (T-331). */
const coverageCell = new Float64Array(1);

/** {@link waterCoverage} written into `cell[0]` instead of returned: the same rule. */
const coverageInto = (
  cell: Float64Array,
  water: null | WaterVolume,
  position: Readonly<Vector>,
  height: number
) => {
  if (!water?.contains(position[0], position[1], position[2])) {
    cell[0] = 0;

    return;
  }

  const top = position[2] + height;

  cell[0] =
    top <= water.surfaceZ
      ? 1
      : Math.min(1, Math.max(0, (water.surfaceZ - position[2]) / height));
};

/** `alxPlay`: nothing for an unassigned slot. */
const playSlot = (
  profile: null | ProfileName,
  play: (profile: ProfileName) => void
) => {
  if (profile !== null) {
    play(profile);
  }
};

/** `playFootstepSound` for an unknown surface: the profiles a step plays, in order (none for a null slot). */
export const footstepProfiles = (
  sounds: PlayerSoundSlots,
  coverage: number,
  foot: Foot,
  play: (profile: ProfileName) => void
) => {
  if (coverage === 0) {
    playSlot(sounds.footHard, play);
  } else if (coverage < sounds.footstepSplashHeight) {
    playSlot(sounds.footShallow, play);
  } else if (coverage < 1) {
    playSlot(sounds.footWading, play);
  } else if (foot === 'left') {
    playSlot(sounds.footUnderwater, play);
    playSlot(sounds.footBubbles, play);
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
  covered: boolean;
  /** Where `coverage` was computed, so a bot that has not moved keeps it (`covered` false: none yet). */
  coveredAt: Vector;
  coveredValue: number;
  inLiquid: boolean;
  lastPosition: Vector;
  /** The tick number `step` last saw the bot in, for `endTick`. */
  mark: number;
};

/** The water sound rules for every bot, one call per tick. */
export const createWaterSounds = ({
  heights,
  shapeSounds = {},
  water
}: {
  /** The datablocks' slots, by `defId`; the original's by default. */
  readonly heights: Readonly<Record<string, number>>;
  readonly shapeSounds?: Readonly<Record<string, PlayerSoundSlots>>;
  /** The mission's water block, or `null` for none. */
  readonly water: null | WaterVolume;
}) => {
  const bots = new Map<number, BotWaterSounds>();
  /** The same states in a list with their ids, for `keepOnly` to walk without an iterator. */
  const order: { readonly id: number; readonly state: BotWaterSounds }[] = [];
  /** The sink and bot of the step in progress, so the footstep's callback is made once, not per step. */
  let activeBot: EntityView | undefined;
  let activeSink: undefined | WaterSoundSink;
  /** Plays a footstep profile at the bot being stepped. */
  const playFootstep = (profile: ProfileName) => {
    if (activeBot !== undefined) {
      activeSink?.play(profile, activeBot);
    }
  };
  /** The number of the tick being stepped. */
  let tickNo = 0;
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
    const wet = bot.life === 'alive' || bot.life === 'dead';
    let state = bots.get(bot.id);

    if (state === undefined) {
      state = {
        breath: false,
        bubbles: false,
        // `ShapeBase`'s constructor starts `mWaterCoverage` at 0 (`shapeBase.cc:602`), `Player`'s `inLiquid` false (`:794`).
        coverage: 0,
        covered: false,
        coveredAt: [0, 0, 0],
        coveredValue: 0,
        inLiquid: false,
        lastPosition: [current[0], current[1], current[2]],
        mark: tickNo
      };
      bots.set(bot.id, state);
      order.push({ id: bot.id, state });
    }

    state.mark = tickNo;

    // The coverage is a function of the position (the water and the bot's height do not change), so a bot that has not
    // moved keeps it: `water.contains` takes three doubles per call (T-331).
    if (
      !state.covered ||
      state.coveredAt[0] !== current[0] ||
      state.coveredAt[1] !== current[1] ||
      state.coveredAt[2] !== current[2]
    ) {
      coverageInto(coverageCell, water, current, heights[bot.defId] ?? 0);
      state.coveredValue = coverageCell[0] ?? 0;
      state.coveredAt[0] = current[0];
      state.coveredAt[1] = current[1];
      state.coveredAt[2] = current[2];
      state.covered = true;
    }

    const coverage = state.coveredValue;

    for (let axis = 0; axis < 3; axis += 1) {
      velocity[axis] =
        ((current[axis] ?? 0) - (before[axis] ?? 0)) / TICK_SECONDS;
    }
    const speed = Math.sqrt(
      velocity[0] * velocity[0] +
        velocity[1] * velocity[1] +
        velocity[2] * velocity[2]
    );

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
      activeBot = bot;
      activeSink = sink;
      footstepProfiles(sounds, coverage, foot, playFootstep);
      activeBot = undefined;
      activeSink = undefined;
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

  /**
   * Ends a tick: forgets the bots `step` did not see in it, stopping their loops (`HYPOTHESIS`: a removed bot's loops end
   * with it). A mark per state stands for the tick's set of ids, which would be a `Set` cleared every tick (T-331).
   */
  const endTick = (sink: WaterSoundSink) => {
    for (let index = order.length - 1; index >= 0; index -= 1) {
      const entry = order[index];

      if (entry !== undefined && entry.state.mark !== tickNo) {
        silence(entry.id, entry.state, sink);
        bots.delete(entry.id);
        order.splice(index, 1);
      }
    }

    tickNo += 1;
  };

  /** Forgets every bot (a match restart); the caller drops the loops' audio. */
  const clear = () => {
    bots.clear();
    order.length = 0;
  };

  return { clear, endTick, step };
};
