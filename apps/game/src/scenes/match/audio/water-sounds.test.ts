import type { EntityView } from '@botzin/snapshot/types';

// T-187: a bot's water sounds against the datablocks (`script:base/server/player.cs:111-214,581-790`) and the stock `Player`
// rules the binary was checked against (`playFootstepSound` `bin:0x4a2a20`, `createSplash` `bin:0x4a8730`, the exit test
// `bin:0x4ad76f`, `updateWaterSounds` `bin:0x4a2c10`). The script tests are skipped when the decompiled scripts are not
// on disk (spec: docs/specs/release/versions.md#static-release-staging).
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type {
  LoopSlot,
  PlayerSoundSlots,
  WaterSoundSink
} from './water-sounds.ts';

import { createWaterVolume } from '../../../render-kit/effects/water-volume.ts';
import { WORLD_1_WATER } from '../../../render-kit/world/world-environment.ts';
import { PROFILES } from '../data/audio-table.ts';
import { playerHeights } from '../data/bot-presentation.ts';
import {
  createWaterSounds,
  DEFAULT_SHAPE_SOUNDS,
  footstepProfiles,
  G2_SHAPE_SOUNDS,
  impactWaterProfile,
  playerSoundSlots,
  WATER_SOUND_RULES,
  waterCoverage
} from './water-sounds.ts';

const ROOT = join(import.meta.dir, '../../../../../..');
const content: unknown = JSON.parse(
  readFileSync(
    join(ROOT, 'packages/game-schema/fixtures/content.mvp.json'),
    'utf8'
  )
);
const heights = playerHeights(content);
const SHAPE_SOUNDS = playerSoundSlots(content);
const SCRIPTS = join(ROOT, 'work/scripts/decompiled');
const PLAYER = join(SCRIPTS, 'base/server/player.cs');
const AUDIO = join(SCRIPTS, 'base/server/audioProfiles.cs');
const present = existsSync(PLAYER) && existsSync(AUDIO);
const player = present ? readFileSync(PLAYER, 'utf8') : '';
const audio = present ? readFileSync(AUDIO, 'utf8') : '';

/** The fields of one datablock of a script text. */
const fields = (text: string, type: string, name: string) => {
  const start = text.indexOf(`datablock ${type}(${name}`);
  const end = text.indexOf('\n};', start);
  const found = new Map<string, string>();

  for (const match of text
    .slice(start, end)
    .matchAll(/^\s+([\w"[\]]+)\s*=\s*"?([^";]*)"?;/gm)) {
    found.set(match[1] ?? '', (match[2] ?? '').trim());
  }

  return found;
};

/** Every `.cs` file under a directory. */
const scripts = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? scripts(join(dir, entry.name))
      : entry.name.endsWith('.cs')
        ? [join(dir, entry.name)]
        : []
  );

const water = createWaterVolume(WORLD_1_WATER);
const SURFACE = water.surfaceZ;
/** A point inside the river's footprint (`player-water.test.ts`). */
const X = -20.5;
const Y = -298;
const HEIGHT = 1.532;

describe.skipIf(!present)('the bot sound slots equal player.cs', () => {
  test('DefaultShape: the foot slots, footstepSplashHeight and the three splash sound velocities', () => {
    const found = fields(player, 'PlayerData', 'DefaultShape');

    expect(Number(found.get('footstepSplashHeight'))).toBe(
      DEFAULT_SHAPE_SOUNDS.footstepSplashHeight
    );
    expect(Number(found.get('mediumSplashSoundVelocity'))).toBe(
      DEFAULT_SHAPE_SOUNDS.mediumSplashSoundVelocity
    );
    expect(Number(found.get('hardSplashSoundVelocity'))).toBe(
      DEFAULT_SHAPE_SOUNDS.hardSplashSoundVelocity
    );
    expect(Number(found.get('exitSplashSoundVelocity'))).toBe(
      DEFAULT_SHAPE_SOUNDS.exitSplashSoundVelocity
    );
    expect(found.get('FootHardSound')).toBe(DEFAULT_SHAPE_SOUNDS.footHard);
    expect(found.get('FootShallowSound')).toBe(
      DEFAULT_SHAPE_SOUNDS.footShallow
    );
    expect(found.get('FootWadingSound')).toBe(DEFAULT_SHAPE_SOUNDS.footWading);
    expect(found.get('FootUnderwaterSound')).toBe(
      DEFAULT_SHAPE_SOUNDS.footUnderwater
    );
  });

  test('no script assigns the impact, exit, bubble or breath slots, so they stay null', () => {
    const assigned =
      /^\s*(?:%\w+\.)?(impactWaterEasy|impactWaterMedium|impactWaterHard|exitingWater|movingBubblesSound|waterBreathSound|FootBubblesSound)\s*=/gim;
    const hits = scripts(SCRIPTS).flatMap((file) => [
      ...readFileSync(file, 'utf8').matchAll(assigned)
    ]);

    expect(hits).toHaveLength(0);
    expect([
      DEFAULT_SHAPE_SOUNDS.impactWaterEasy,
      DEFAULT_SHAPE_SOUNDS.impactWaterMedium,
      DEFAULT_SHAPE_SOUNDS.impactWaterHard,
      DEFAULT_SHAPE_SOUNDS.exitWater,
      DEFAULT_SHAPE_SOUNDS.moveBubbles,
      DEFAULT_SHAPE_SOUNDS.waterBreath,
      DEFAULT_SHAPE_SOUNDS.footBubbles
    ]).toEqual([null, null, null, null, null, null, null]);
  });

  test('every listed bot inherits DefaultShape and overrides no sound field', () => {
    for (const name of Object.keys(SHAPE_SOUNDS).filter(
      (id) => !id.startsWith('BotG2')
    )) {
      expect(player).toContain(`datablock PlayerData(${name} : DefaultShape)`);
      expect(
        [...fields(player, 'PlayerData', name).keys()].filter((key) =>
          /sound|water|splash/i.test(key)
        )
      ).toEqual([]);
      expect(SHAPE_SOUNDS[name]).toBe(DEFAULT_SHAPE_SOUNDS);
    }
  });

  test('both G2 shapes inherit their hard, shallow, wading and submerged footsteps from DefaultG2Shape', () => {
    for (const id of ['BotG201Shape', 'BotG202Shape']) {
      expect(player).toContain(`datablock PlayerData(${id} : DefaultG2Shape)`);
      expect(SHAPE_SOUNDS[id]).toBe(G2_SHAPE_SOUNDS);
    }
    const parent = fields(player, 'PlayerData', 'DefaultG2Shape');
    for (const [field, profile] of Object.entries({
      FootHardSound: G2_SHAPE_SOUNDS.footHard,
      FootShallowSound: G2_SHAPE_SOUNDS.footShallow,
      FootUnderwaterSound: G2_SHAPE_SOUNDS.footUnderwater,
      FootWadingSound: G2_SHAPE_SOUNDS.footWading
    }))
      expect(parent.get(field)).toBe(profile);
    expect(
      fields(player, 'AudioProfile', 'FootSoundDefault_G2').get('fileName')
    ).toBe(`~/data/sound/${PROFILES.FootSoundDefault_G2.file}`);
  });

  test('the wet foot profiles: file and description', () => {
    for (const name of [
      'FootLightShallowSplashSound',
      'FootLightWadingSound',
      'FootLightUnderwaterSound'
    ] as const) {
      const found = fields(player, 'AudioProfile', name);

      expect(found.get('fileName')).toBe(`~/data/sound/${PROFILES[name].file}`);
      expect(found.get('description')).toBe(PROFILES[name].description);
    }

    expect(
      fields(audio, 'AudioDescription', 'AudioClosest3d').get('maxDistance')
    ).toBe('15');
  });
});

describe('waterCoverage (waterFind, bin:0x4c2b20)', () => {
  test('dry, out of the footprint or with no water: 0', () => {
    expect(waterCoverage(water, [X, Y, SURFACE + 0.01], HEIGHT)).toBe(0);
    expect(waterCoverage(water, [5000, 5000, SURFACE - 1], HEIGHT)).toBe(0);
    expect(waterCoverage(null, [X, Y, SURFACE - 1], HEIGHT)).toBe(0);
  });

  test('feet under the surface: the covered fraction of the box; top at or under it: 1', () => {
    expect(waterCoverage(water, [X, Y, SURFACE - 0.766], HEIGHT)).toBeCloseTo(
      0.5,
      12
    );
    expect(waterCoverage(water, [X, Y, SURFACE - HEIGHT], HEIGHT)).toBe(1);
    expect(waterCoverage(water, [X, Y, SURFACE - 10], HEIGHT)).toBe(1);
  });
});

describe('footstepProfiles (playFootstepSound, bin:0x4a2a20)', () => {
  /** The profiles one step plays. */
  const steps = (coverage: number, foot: 'left' | 'right') => {
    const out: string[] = [];

    footstepProfiles(DEFAULT_SHAPE_SOUNDS, coverage, foot, (profile) => {
      out.push(profile);
    });

    return out;
  };

  test('dry: FootHardSound on either foot', () => {
    expect(steps(0, 'left')).toEqual(['FootLightHardSound']);
    expect(steps(0, 'right')).toEqual(['FootLightHardSound']);
  });

  test('under footstepSplashHeight (0.35): shallow; from it to under 1: wading', () => {
    expect(steps(0.01, 'right')).toEqual(['FootLightShallowSplashSound']);
    expect(steps(0.3499, 'left')).toEqual(['FootLightShallowSplashSound']);
    expect(steps(0.35, 'left')).toEqual(['FootLightWadingSound']);
    expect(steps(0.999, 'right')).toEqual(['FootLightWadingSound']);
  });

  test('fully under: the left foot plays FootUnderwaterSound (FootBubbles unassigned), the right nothing', () => {
    expect(steps(1, 'left')).toEqual(['FootLightUnderwaterSound']);
    expect(steps(1, 'right')).toEqual([]);
    expect(PROFILES.FootLightUnderwaterSound.description).toBe(
      'AudioClosest3d'
    );
  });
});

/** A table that assigns every slot, to show the rules choose them (the original's assigns none of these). */
const ASSIGNED = {
  ...DEFAULT_SHAPE_SOUNDS,
  exitWater: 'WeaponUseSound',
  impactWaterEasy: 'SingleCannonFireSound',
  impactWaterHard: 'SingleCannonExplosionSound',
  impactWaterMedium: 'AssaultRifleFireSound',
  moveBubbles: 'SFX_Dirigible',
  waterBreath: 'PlayerGR01'
} as const satisfies PlayerSoundSlots;

describe('impactWaterProfile (createSplash, bin:0x4a8730)', () => {
  test('>= 20 hard, >= 10 medium, else easy; the original has none of them', () => {
    expect(impactWaterProfile(ASSIGNED, 9.99)).toBe('SingleCannonFireSound');
    expect(impactWaterProfile(ASSIGNED, 10)).toBe('AssaultRifleFireSound');
    expect(impactWaterProfile(ASSIGNED, 19.99)).toBe('AssaultRifleFireSound');
    expect(impactWaterProfile(ASSIGNED, 20)).toBe('SingleCannonExplosionSound');
    expect(impactWaterProfile(DEFAULT_SHAPE_SOUNDS, 25)).toBeNull();
  });
});

/** A bot of the snapshot moving from `from` to `to` this tick. */
const bot = (
  from: [number, number, number],
  to: [number, number, number],
  life: EntityView['life'] = 'alive'
) =>
  ({
    curr: { pitch: 0, position: to, yaw: 0 },
    defId: 'Bot01Shape',
    id: 1,
    kind: 'bot',
    life,
    prev: { pitch: 0, position: from, yaw: 0 }
  }) as unknown as EntityView;

/** A sink that records what the rules ask for. */
const recorder = () => {
  const log: string[] = [];
  const sink: WaterSoundSink = {
    /** Records a one-shot. */
    play: (profile) => {
      log.push(`play ${profile}`);
    },
    /** Records a loop start. */
    startLoop: (_id, slot: LoopSlot, profile) => {
      log.push(`start ${slot} ${profile}`);
    },
    /** Records a loop stop. */
    stopLoop: (_id, slot) => {
      log.push(`stop ${slot}`);
    }
  };

  return { log, sink };
};

describe('createWaterSounds', () => {
  test("the original's slots: a bot that dives, swims and climbs out plays only footsteps", () => {
    const sounds = createWaterSounds({ heights, water });
    const { log, sink } = recorder();
    const above: [number, number, number] = [X, Y, SURFACE + 2];
    const under: [number, number, number] = [X, Y, SURFACE - 3];

    sounds.step(bot(above, above), undefined, sink);
    sounds.step(bot(above, under), undefined, sink);
    sounds.step(bot(under, [X + 0.2, Y, SURFACE - 3]), 'left', sink);
    sounds.step(bot(under, [X, Y, SURFACE - 3]), 'right', sink);
    sounds.step(bot(under, above), undefined, sink);
    sounds.step(bot(above, above), 'left', sink);

    expect(log).toEqual([
      'play FootLightUnderwaterSound',
      'play FootLightHardSound'
    ]);
  });

  test('createSplash: entering fast and steeply picks the slot by speed, once', () => {
    const sounds = createWaterSounds({
      heights,
      shapeSounds: { Bot01Shape: ASSIGNED },
      water
    });
    const { log, sink } = recorder();
    const above: [number, number, number] = [X, Y, SURFACE + 0.5];
    // 0.7 m in a 32 ms tick: 21.9 m/s straight down.
    const below: [number, number, number] = [X, Y, SURFACE - 0.2];

    sounds.step(bot(above, above), undefined, sink);
    sounds.step(bot(above, below), undefined, sink);
    sounds.step(bot(below, below), undefined, sink);

    expect(log).toEqual(['play SingleCannonExplosionSound']);
  });

  test('updateWaterSounds: fully under and alive, breath loops and bubbles loop while faster than 1; dying stops both', () => {
    const sounds = createWaterSounds({
      heights,
      shapeSounds: { Bot01Shape: ASSIGNED },
      water
    });
    const { log, sink } = recorder();
    const deep: [number, number, number] = [X, Y, SURFACE - 3];
    // 0.04 m per tick: 1.25 m/s; 0.02 m: 0.625 m/s.
    const moved: [number, number, number] = [X + 0.04, Y, SURFACE - 3];
    const crept: [number, number, number] = [X + 0.06, Y, SURFACE - 3];

    sounds.step(bot(deep, deep), undefined, sink);
    expect(log).toEqual(['start waterBreath PlayerGR01']);
    sounds.step(bot(deep, moved), undefined, sink);
    sounds.step(bot(moved, crept), undefined, sink);
    sounds.step(bot(crept, crept, 'dead'), undefined, sink);

    expect(log).toEqual([
      'start waterBreath PlayerGR01',
      'start moveBubbles SFX_Dirigible',
      'stop moveBubbles',
      'stop waterBreath'
    ]);
    expect(WATER_SOUND_RULES.moveBubblesSpeed).toBe(1);
  });

  test('exitingWater: in the liquid at coverage 1, out under 0.8 a tick later (the coverage updateMove sees), at >= 5 m/s', () => {
    const sounds = createWaterSounds({
      heights,
      shapeSounds: { Bot01Shape: { ...ASSIGNED, waterBreath: null } },
      water
    });
    const { log, sink } = recorder();
    const deep: [number, number, number] = [X, Y, SURFACE - HEIGHT - 0.01];
    // 0.5 m up in a tick: 15.6 m/s; coverage (1.542 - 0.5) / 1.532 = 0.68.
    const rising: [number, number, number] = [X, Y, deep[2] + 0.5];
    const higher: [number, number, number] = [X, Y, deep[2] + 1];

    sounds.step(bot(deep, deep), undefined, sink);
    sounds.step(bot(deep, deep), undefined, sink);
    sounds.step(bot(deep, rising), undefined, sink);
    expect(log).toEqual([]);
    sounds.step(bot(rising, higher), undefined, sink);
    expect(log).toEqual(['play WeaponUseSound']);
  });

  test('exitingWater: a slow exit (under exitSplashSoundVelocity 5) plays nothing', () => {
    const sounds = createWaterSounds({
      heights,
      shapeSounds: { Bot01Shape: { ...ASSIGNED, waterBreath: null } },
      water
    });
    const { log, sink } = recorder();
    const deep: [number, number, number] = [X, Y, SURFACE - HEIGHT - 0.01];
    // 0.1 m per tick: 3.1 m/s.
    let at: [number, number, number] = deep;

    sounds.step(bot(at, at), undefined, sink);
    sounds.step(bot(at, at), undefined, sink);

    for (let tick = 0; tick < 12; tick += 1) {
      const next: [number, number, number] = [X, Y, at[2] + 0.1];

      sounds.step(bot(at, next), undefined, sink);
      at = next;
    }

    expect(log).toEqual([]);
  });

  test('a removed bot stops its loops', () => {
    const sounds = createWaterSounds({
      heights,
      shapeSounds: { Bot01Shape: ASSIGNED },
      water
    });
    const { log, sink } = recorder();
    const deep: [number, number, number] = [X, Y, SURFACE - 3];

    sounds.step(bot(deep, deep), undefined, sink);
    // A tick that steps no bot ends: the bot of the tick before is gone.
    sounds.endTick(sink);
    sounds.endTick(sink);

    expect(log).toEqual(['start waterBreath PlayerGR01', 'stop waterBreath']);
  });
});
