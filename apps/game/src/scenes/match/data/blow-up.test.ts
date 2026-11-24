// T-183: what `ShapeBase::blowUp` makes for a destroyed bot and a booby trap, and where (`blow-up.ts`, `bin:0x4cf040`).
// Values come from the scripts (`script:base/server/player.cs:556-580`, `item.cs:140-181`, `fxdata.cs:910-1840`); the order of
// effects and the frame-time rules (INV-PLATFORM-007) are pinned here.
import type { EntityView, Vec3 } from '@botzin/snapshot/types';

import { describe, expect, test } from 'bun:test';

import type { Hooks, Vector } from '../explosion-director.ts';

import {
  blowUpExplosion,
  BOT_BLOW_UPS,
  botBlowUps,
  ITEM_BLOW_UPS
} from '../../../render-kit/effects/blow-up.ts';
import { createRandom } from '../../../render-kit/effects/random.ts';
import { blowUpPoint } from '../blow-up-point.ts';
import { createExplosionDirector, TICK_MS } from '../explosion-director.ts';
import { DEBRIS, EXPLOSIONS } from './datablocks.ts';

/** An entity that moved from `prev` to `curr`. */
const entityAt = (id: number, prev: Vec3, curr: Vec3) =>
  ({
    curr: { pitch: 0, position: curr, yaw: 0 },
    id,
    prev: { pitch: 0, position: prev, yaw: 0 }
  }) as unknown as EntityView;

/** A director over recording hooks, as `explosion-director.test.ts` makes one. */
const setup = () => {
  const log = {
    begins: [] as string[],
    bursts: [] as { count: number; emitter: string }[],
    debris: [] as { name: string; position: Vector }[],
    emits: [] as { emitter: string; ms: number; point: Vector }[],
    shakes: 0
  };
  const hooks: Hooks = {
    /** Records a new emitter and returns its slot. */
    begin: (emitter) => {
      log.begins.push(emitter);

      return log.begins.length;
    },
    /** Records a burst. */
    burst: (emitter, _center, _normal, _radius, count) => {
      log.bursts.push({ count, emitter });
    },
    /** Records a launched debris. */
    debris: (name, position) => {
      log.debris.push({ name, position: [...position] });
    },
    /** Records an emission. */
    emit: (emitter, _slot, point, _normal, ms) => {
      log.emits.push({ emitter, ms, point: [...point] });
    },
    /** Records a shake. */
    shake: () => {
      log.shakes += 1;
    }
  };
  const director = createExplosionDirector({
    blocks: EXPLOSIONS,
    capacity: 16,
    durations: { 'sphere.dts': 1 },
    hooks,
    random: createRandom(1)
  });

  return { director, log };
};

describe('which explosion blowUp makes', () => {
  test('a bot makes BotG1Explosion and a booby trap BoobyTrapExplosion, on land and in water (no underwaterExplosion)', () => {
    const bot = BOT_BLOW_UPS.Bot01Shape;
    const item = ITEM_BLOW_UPS.BoobyTrap;

    if (item === undefined) {
      throw new Error('BoobyTrap has no blow-up entry');
    }

    if (bot === undefined) {
      throw new Error('Bot01Shape has no blow-up entry');
    }
    for (const wet of [false, true]) {
      expect(blowUpExplosion(bot, wet)).toBe('BotG1Explosion');
      expect(blowUpExplosion(item, wet)).toBe('BoobyTrapExplosion');
    }
  });

  test('the underwater datablock is used only when the point is in water and the datablock has one (`shapeBase.cc:1425`)', () => {
    const entry = {
      cite: 'test',
      explosion: 'Dry',
      underwaterExplosion: 'Wet'
    };

    expect(blowUpExplosion(entry, true)).toBe('Wet');
    expect(blowUpExplosion(entry, false)).toBe('Dry');
    expect(blowUpExplosion({ ...entry, underwaterExplosion: null }, true)).toBe(
      'Dry'
    );
  });
});

describe('where blowUp is drawn (INV-PLATFORM-007)', () => {
  const centre: Vec3 = [10, 20, 31];
  const entity = entityAt(7, [0, 0, 0], [10, 20, 30]);

  test('at the entity position interpolated at the frame alpha, keeping the box-centre offset', () => {
    const out: [number, number, number] = [0, 0, 0];

    for (const [alpha, expected] of [
      [0, [0, 0, 1]],
      [0.5, [5, 10, 16]],
      [1, [10, 20, 31]]
    ] as const) {
      blowUpPoint({ alpha, entities: [entity] }, 7, centre, out);
      expect(out).toEqual([...expected]);
    }
  });

  test('a different alpha gives a different point: the placement is not snapped to the tick', () => {
    const a: [number, number, number] = [0, 0, 0];
    const b: [number, number, number] = [0, 0, 0];

    blowUpPoint({ alpha: 0.25, entities: [entity] }, 7, centre, a);
    blowUpPoint({ alpha: 0.75, entities: [entity] }, 7, centre, b);
    expect(b[0] - a[0]).toBeCloseTo(5, 6);
  });

  test('an entity that left the snapshot uses the event point', () => {
    const out: [number, number, number] = [0, 0, 0];

    blowUpPoint({ alpha: 0.5, entities: [] }, 9, centre, out);
    expect(out).toEqual([10, 20, 31]);
  });
});

describe('BotG1Explosion as the director plays it', () => {
  test('makes two sub-explosions with smoke and spark emitters, 18 to 22 debris of WeaponExplosionDebris4, a shake, and no burst', () => {
    const { director, log } = setup();

    director.spawn('BotG1Explosion', [1, 2, 3], [0, 0, 1], 1);
    // The main explosion has no emitter of its own; each sub-explosion has the smoke and the spark emitter.
    expect(log.begins.toSorted()).toEqual([
      'WeaponExplosionSmokeEmitter1',
      'WeaponExplosionSmokeEmitter1',
      'WeaponExplosionSparkEmitter1',
      'WeaponExplosionSparkEmitter1'
    ]);
    expect(log.bursts).toEqual([]);
    expect(log.debris.length).toBeGreaterThanOrEqual(18);
    expect(log.debris.length).toBeLessThanOrEqual(22);
    expect(
      log.debris.every((piece) => piece.name === 'WeaponExplosionDebris4')
    ).toBe(true);
    expect(log.shakes).toBe(1);
    expect(director.created()).toBe(3);
  });

  test('the debris datablock is the dualcannon one with its trail emitter and spark explosion', () => {
    expect(DEBRIS.WeaponExplosionDebris4.data.emitters).toEqual([
      'WeaponDebrisTrailEmitter1'
    ]);
    expect(DEBRIS.WeaponExplosionDebris4.data.explosion).toBe(
      'WeaponDebrisExplosion1'
    );
    expect(DEBRIS.WeaponExplosionDebris4.data.ignoreWater).toBe(true);
  });

  test('emitters and shape advance by the frame time, never by the 32 ms tick', () => {
    const { director, log } = setup();

    director.spawn('BotG1Explosion', [0, 0, 0], [0, 0, 1], 1);
    // Sub-explosions have `offset` 0 and 1 and no delay: they have exploded. Frames of 7 ms.
    for (let frame = 0; frame < 10; frame += 1) {
      director.advance(7);
    }

    expect(log.emits.length).toBeGreaterThan(0);
    expect(log.emits.every((emit) => emit.ms === 7)).toBe(true);
    expect(TICK_MS).toBe(32);
  });

  test('the same time in different frame splits emits the same total', () => {
    const totals = [8, 4, 1].map((frame) => {
      const { director, log } = setup();

      director.spawn('BotG1Explosion', [0, 0, 0], [0, 0, 1], 1);
      for (let at = 0; at < 64; at += frame) {
        director.advance(frame);
      }

      return log.emits.reduce((sum, emit) => sum + emit.ms, 0);
    });

    expect(new Set(totals).size).toBe(1);
  });
});

describe('BoobyTrapExplosion as the director plays it', () => {
  test('bursts 75 fire particles, makes smoke and spark emitters and both sub-explosions, 18 to 22 debris, and draws sphere.dts', () => {
    const { director, log } = setup();

    director.spawn('BoobyTrapExplosion', [4, 5, 6], [0, 0, 1], 1);
    expect(log.bursts).toEqual([
      { count: 75, emitter: 'WeaponExplosionFireEmitter4' }
    ]);
    expect(
      log.begins.filter((name) => name === 'WeaponExplosionSmokeEmitter5')
    ).toHaveLength(1);
    expect(
      log.begins.filter((name) => name === 'WeaponExplosionSparkEmitter1')
    ).toHaveLength(3);
    expect(
      log.begins.filter((name) => name === 'WeaponExplosionSmokeEmitter1')
    ).toHaveLength(2);
    expect(log.debris.length).toBeGreaterThanOrEqual(18);
    expect(EXPLOSIONS.BoobyTrapExplosion.data.explosionShape).toBe(
      'sphere.dts'
    );
    expect(EXPLOSIONS.BoobyTrapExplosion.data.sizes[0]).toEqual([10, 10, 10]);
  });
});

// spec: docs/research/death-effects.md#the-explosions
test('each selected bot uses its inherited explosion and authored break-apart model', () => {
  const content = {
    bots: {
      Bot12Shape: { explosion: 'BotG1Explosion' },
      BotG202Shape: {
        debrisShape: '~/data/shapes/player/botg2_02/debris.dts',
        explosion: 'BotG2Explosion'
      }
    }
  };
  const chosen = botBlowUps(content, ['Bot12Shape', 'BotG202Shape']);
  expect(chosen.Bot12Shape?.explosion).toBe('BotG1Explosion');
  expect(chosen.Bot12Shape?.debrisUrl).toBeUndefined();
  expect(chosen.BotG202Shape?.explosion).toBe('BotG2Explosion');
  expect(chosen.BotG202Shape?.debrisUrl).toBe(
    '/__dev/player/botg2_02/debris.ktx2.glb'
  );
});
