import type { EntityView } from '@botzin/snapshot/types';

// T-184: a bot's water effects against the datablocks (`script:base/server/player.cs:295-472,637-648`) and the stock `Player`
// rules (`updateSplash`, `updateFroth`, `collidingWithWater`; `bin:0x4b0970` for the first). The datablock tests are skipped
// when the decompiled scripts are not on disk (spec: docs/specs/release/versions.md#static-release-staging).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Vector } from '../explosion-director.ts';
import type { SplashBlock } from './datablocks.ts';

import { createWaterVolume } from '../../../render-kit/effects/water-volume.ts';
import { readMapEnvironment } from '../../../render-kit/world/map-environment.ts';
import { WORLD_1_WATER } from '../../../render-kit/world/world-environment.ts';
import { createPlayerWater, PLAYER_WATER } from '../player-water.ts';
import { playerHeights } from './bot-presentation.ts';
import { EMITTERS, PARTICLES, SPLASHES } from './datablocks.ts';

const ROOT = join(import.meta.dir, '../../../../../..');
const content: unknown = JSON.parse(
  readFileSync(
    join(ROOT, 'packages/game-schema/fixtures/content.mvp.json'),
    'utf8'
  )
);
const heights = playerHeights(content);
const SCRIPT = join(ROOT, 'work/scripts/decompiled/base/server/player.cs');
const present = existsSync(SCRIPT);
const text = present ? readFileSync(SCRIPT, 'utf8') : '';

/** The fields of one datablock of `player.cs`, `key["i"]` kept whole. */
const fields = (type: string, name: string) => {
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

describe.skipIf(!present)('the bot water values equal player.cs', () => {
  test('DefaultShape: splash, velocity, angle, frequency, epsilon, bubble time, emitters', () => {
    const found = fields('PlayerData', 'DefaultShape');
    const wanted: Record<string, unknown> = PLAYER_WATER;
    /** Equal values of the script field and the port's constant. */
    const same = (field: string, key: string) => {
      const value: unknown =
        key === 'splash' ? found.get(field) : Number(found.get(field));

      expect(value).toEqual(wanted[key]);
    };

    same('Splash', 'splash');
    same('splashVelocity', 'splashVelocity');
    same('splashAngle', 'splashAngle');
    same('splashFreqMod', 'splashFreqMod');
    same('splashVelEpsilon', 'splashVelEpsilon');
    same('bubbleEmitTime', 'bubbleEmitTime');
    expect(
      [0, 1, 2].map((index) => found.get(`splashEmitter["${String(index)}"]`))
    ).toEqual([...PLAYER_WATER.splashEmitters]);
  });

  test('Bot01Shape: the box height is the ray length of collidingWithWater', () => {
    expect(
      Number(
        fields('PlayerData', 'Bot01Shape').get('boundingBox')?.split(' ')[2]
      )
    ).toBe(heights.Bot01Shape ?? 0);
  });

  test('PlayerSplash', () => {
    const found = fields('SplashData', 'PlayerSplash');
    const data: SplashBlock['data'] = SPLASHES.PlayerSplash.data;

    for (const key of [
      'numSegments',
      'ejectionFreq',
      'ejectionAngle',
      'ringLifetime',
      'velocity',
      'startRadius',
      'acceleration',
      'texWrap'
    ] as const) {
      expect(data[key]).toBe(Number(found.get(key)));
    }
    expect(data.lifetimeMs).toBe(Number(found.get('lifetimeMS')));
    expect([...data.emitters]).toEqual([
      found.get('emitter["0"]') ?? '',
      found.get('emitter["1"]') ?? ''
    ]);
    expect(data.colors).toEqual(
      [0, 1, 2, 3].map((index) =>
        (found.get(`colors["${String(index)}"]`) ?? '').split(' ').map(Number)
      )
    );
    expect(data.times).toEqual(
      [0, 1, 2, 3].map((index) =>
        Number(found.get(`times["${String(index)}"]`))
      )
    );
  });

  test('every emitter and particle of the bot', () => {
    for (const name of [
      'PlayerSplashMistEmitter',
      'PlayerBubbleEmitter',
      'PlayerFoamEmitter',
      'PlayerFoamDropletsEmitter',
      'PlayerSplashEmitter'
    ] as const) {
      const found = fields('ParticleEmitterData', name);
      const data: Record<string, unknown> = EMITTERS[name].data;

      expect(data.ejectionPeriodMs).toBe(Number(found.get('ejectionPeriodMS')));
      expect(data.ejectionVelocity).toBe(Number(found.get('ejectionVelocity')));
      expect(data.velocityVariance).toBe(Number(found.get('velocityVariance')));
      expect(data.ejectionOffset).toBe(Number(found.get('ejectionOffset')));
      expect(data.thetaMin).toBe(Number(found.get('thetaMin')));
      expect(data.thetaMax).toBe(Number(found.get('thetaMax')));
      expect(data.lifetimeMs).toBe(Number(found.get('lifetimeMS') ?? 0));
      expect<string>(EMITTERS[name].particles).toBe(
        found.get('particles') ?? ''
      );
    }

    for (const name of [
      'PlayerSplashMist',
      'PlayerBubbleParticle',
      'PlayerFoamParticle',
      'PlayerFoamDropletsParticle',
      'PlayerSplashParticle'
    ] as const) {
      const found = fields('ParticleData', name);
      const data: Record<string, unknown> = PARTICLES[name].data;

      expect(data.lifetimeMs).toBe(Number(found.get('lifetimeMS')));
      expect(data.gravityCoefficient).toBe(
        Number(found.get('gravityCoefficient'))
      );
      expect(data.dragCoefficient).toBe(Number(found.get('dragCoefficient')));
      expect<number[]>([...PARTICLES[name].data.sizes].slice(0, 3)).toEqual(
        [0, 1, 2].map((index) => Number(found.get(`sizes["${String(index)}"]`)))
      );
    }
  });
});

const water = createWaterVolume(WORLD_1_WATER);
const SURFACE = water.surfaceZ;
const X = 0;
const Y = -300;

type Emission = {
  readonly alpha?: number;
  readonly ms: number;
  readonly name: string;
  readonly point: Vector;
  readonly velocity: Vector;
};

/** A world over recording hooks, and a bot builder. */
const setup = (steppedSpray = false, volume = water) => {
  const emissions: Emission[] = [];
  const splashes: Vector[] = [];
  let slot = 0;
  const rules = createPlayerWater({
    heights,
    hooks: {
      /** A stand-in emitter slot. */
      begin: () => {
        slot += 1;

        return slot;
      },
      /** Records an emission. */
      emit: (name, _slot, point, velocity, ms) => {
        emissions.push({
          ms,
          name,
          point: [...point],
          velocity: [...velocity]
        });
      },
      /** Records a splash. */
      splash: (point) => {
        splashes.push([...point]);
      }
    },
    /** Selects animated foot contact in this fixture. */
    steppedSpray: () => steppedSpray,
    water: volume
  });

  return { emissions, rules, splashes };
};

/** A bot between two ticks. */
const bot = (before: Vector, after: Vector, id = 1): EntityView =>
  ({
    curr: { pitch: 0, position: after, yaw: 0 },
    defId: 'Bot01Shape',
    id,
    kind: 'bot',
    life: 'alive',
    prev: { pitch: 0, position: before, yaw: 0 }
  }) as unknown as EntityView;

describe('the bot enters the water (updateSplash)', () => {
  test('a fast fall through the surface makes a PlayerSplash at the crossing and starts the bubbles', () => {
    const { emissions, rules, splashes } = setup();

    // Seen above the water first (`mLastPos`), then a tick that falls 0.5 m under: 15.6 m/s straight down.
    rules.update(
      [bot([X, Y, SURFACE + 1], [X, Y, SURFACE + 1])],
      { alpha: 1 },
      16
    );
    rules.update(
      [bot([X, Y, SURFACE + 1], [X, Y, SURFACE - 0.5])],
      { alpha: 1 },
      16
    );
    expect(splashes).toHaveLength(1);
    expect(splashes[0]?.[2]).toBeCloseTo(SURFACE, 9);
    expect(splashes[0]?.[0]).toBeCloseTo(X, 6);
    // `mBubbleEmitterTime = 0`, then `+= dt`: the bubble emitter emits from `mLastPos` to the render position this frame.
    const bubbles = emissions.filter(
      (entry) => entry.name === 'PlayerBubbleEmitter'
    );

    expect(bubbles.length).toBe(2);
    expect(bubbles[1]?.ms).toBe(16);
  });

  test('too slow (under splashVelocity 4), not downward enough, or already wet: no splash', () => {
    const { rules, splashes } = setup();

    // 0.1 m in a tick = 3.1 m/s.
    rules.update(
      [bot([X, Y, SURFACE + 0.05], [X, Y, SURFACE + 0.05])],
      { alpha: 1 },
      16
    );
    rules.update(
      [bot([X, Y, SURFACE + 0.05], [X, Y, SURFACE - 0.05])],
      { alpha: 1 },
      16
    );
    expect(splashes).toHaveLength(0);

    // Fast but nearly level: dot with straight down 0.1 < 67 / 360.
    rules.update(
      [bot([X, Y, SURFACE + 0.1], [X, Y, SURFACE + 0.1], 2)],
      { alpha: 1 },
      16
    );
    rules.update(
      [bot([X, Y, SURFACE + 0.1], [X + 1, Y, SURFACE - 0.01], 2)],
      { alpha: 1 },
      16
    );
    expect(splashes).toHaveLength(0);

    // Already in the water at the last tick.
    rules.update(
      [bot([X, Y, SURFACE - 1], [X, Y, SURFACE - 1], 3)],
      { alpha: 1 },
      16
    );
    rules.update(
      [bot([X, Y, SURFACE - 1], [X, Y, SURFACE - 3], 3)],
      { alpha: 1 },
      16
    );
    expect(splashes).toHaveLength(0);
  });

  test('the splash is made once per tick, not once per frame (the position equals mLastPos on later frames)', () => {
    const { rules, splashes } = setup();
    const above = bot([X, Y, SURFACE + 1], [X, Y, SURFACE + 1]);
    const falling = bot([X, Y, SURFACE + 1], [X, Y, SURFACE - 0.5]);

    rules.update([above], { alpha: 1 }, 16);
    rules.update([falling], { alpha: 0.2 }, 16);
    rules.update([falling], { alpha: 0.6 }, 16);
    rules.update([falling], { alpha: 1 }, 16);
    expect(splashes).toHaveLength(1);
  });
});

describe('the bubbles and the foam (updateFroth)', () => {
  /** A bot that splashed at the start of the run. */
  const splashed = () => {
    const world = setup();

    world.rules.update(
      [bot([X, Y, SURFACE + 1], [X, Y, SURFACE + 1])],
      { alpha: 1 },
      16
    );
    world.rules.update(
      [bot([X, Y, SURFACE + 1], [X, Y, SURFACE - 3])],
      { alpha: 1 },
      16
    );
    world.emissions.length = 0;

    return world;
  };

  test('bubbles last bubbleEmitTime (0.4 s) after the splash, and never before one', () => {
    const { emissions, rules } = splashed();
    const sunk = bot([X, Y, SURFACE - 3], [X, Y, SURFACE - 3]);
    let frames = 0;

    // 16 ms frames: bubbleTime is 0.016 after the splash frame, so 23 more frames stay under 0.4.
    while (frames < 40) {
      rules.update([sunk], { alpha: 1 }, 16);
      frames += 1;
    }
    const emitting = emissions.filter(
      (entry) => entry.name === 'PlayerBubbleEmitter' && entry.ms > 0
    );

    expect(emitting.length).toBe(23);
    expect(emitting.every((entry) => entry.ms === 16)).toBe(true);

    const fresh = setup();

    fresh.rules.update([sunk], { alpha: 1 }, 16);
    expect(fresh.emissions).toHaveLength(0);
  });

  test('a fully submerged bot makes no foam, only the bubbles; the surface is cut when the box straddles it', () => {
    const { emissions, rules } = splashed();

    rules.update(
      [bot([X, Y, SURFACE - 3], [X, Y, SURFACE - 3])],
      { alpha: 1 },
      16
    );
    expect(emissions.some((entry) => entry.name === 'PlayerFoamEmitter')).toBe(
      false
    );
    emissions.length = 0;
    // Feet 0.5 m under, head 1.032 m over: the ray from the head to the feet meets the surface.
    rules.update(
      [bot([X + 2, Y, SURFACE - 0.5], [X + 2.1, Y, SURFACE - 0.5], 9)],
      { alpha: 1 },
      16
    );
    const foam = emissions.filter((entry) =>
      ['PlayerFoamDropletsEmitter', 'PlayerFoamEmitter'].includes(entry.name)
    );

    expect(foam.length).toBeGreaterThan(0);
    // The contact point is on the surface plane above the feet.
    expect(foam.at(-1)?.point[2]).toBeCloseTo(SURFACE, 9);
  });

  test('foam emits trunc(speed * splashFreqMod * dt) ms, nothing under splashVelEpsilon', () => {
    const { emissions, rules } = setup();
    const speed = 0.1 / 0.032;
    const at = SURFACE - 0.5;

    rules.update([bot([X + 5, Y, at], [X + 5, Y, at])], { alpha: 1 }, 20);
    emissions.length = 0;
    rules.update([bot([X + 5, Y, at], [X + 5.1, Y, at])], { alpha: 1 }, 20);
    const expected = Math.trunc(speed * PLAYER_WATER.splashFreqMod * 0.02);
    const foam = emissions.filter(
      (entry) => entry.name === 'PlayerFoamEmitter' && entry.ms > 0
    );

    expect(expected).toBe(18);
    expect(foam.map((entry) => entry.ms)).toEqual([expected]);
    emissions.length = 0;

    // 0.015 m in a tick = 0.47 m/s < 0.6: the emission count is 0.
    rules.update([bot([X + 5, Y, at], [X + 5.015, Y, at])], { alpha: 1 }, 20);
    expect(
      emissions
        .filter((entry) => entry.name === 'PlayerFoamEmitter')
        .map((e) => e.ms)
    ).toEqual([0]);
  });

  test('the bubbles are emitted at the position interpolated at the frame alpha (INV-PLATFORM-007)', () => {
    const { emissions, rules } = splashed();

    rules.update(
      [bot([X, Y, SURFACE - 3], [X + 1, Y, SURFACE - 3])],
      { alpha: 0.25 },
      16
    );
    const bubble = emissions.filter(
      (entry) => entry.name === 'PlayerBubbleEmitter' && entry.ms > 0
    );

    expect(bubble[0]?.point[0]).toBeCloseTo(X + 0.25, 9);
    expect(bubble[0]?.velocity[0]).toBeCloseTo(1 / 0.032, 6);
  });
});

// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
test('Modern wading places a short kick at each wet footfall, once across repeated frames', () => {
  const { emissions, rules } = setup(true);
  const at = SURFACE - 0.2;
  const moving = bot([X, Y, at], [X, Y + 0.1, at]);
  /** Advance the bot's actual run sequence to the supplied normalized position. */
  const frame = (bodyPosition: number) => {
    rules.update(
      [{ ...moving, bodyPosition, bodySequence: 2 }],
      { alpha: 1 },
      16
    );
  };
  frame(0);
  frame(0.04); // right foot
  frame(0.04);
  frame(0.52); // between footfalls
  frame(0.59); // left foot
  const droplets = emissions.filter(
    (e) => e.name === 'PlayerFoamDropletsEmitter' && e.ms > 0
  );
  expect(droplets.map((e) => e.point[0])).toEqual([X + 0.25, X - 0.25]);
  expect(droplets.every((e) => e.point[2] === SURFACE)).toBe(true);
  expect(droplets.map((e) => e.ms)).toEqual([35, 35]);
  rules.clear();
  emissions.length = 0;
  frame(0);
  expect(emissions).toHaveLength(0);
});

// spec: docs/specs/game/engine/effects.md#kits-and-triggers
test('Classic on Swamp carries the dry wake origin, emits continuously and starts one splash on re-entry', () => {
  const environment = readMapEnvironment(content, 'swamp');
  if (environment instanceof Error) throw environment;
  const volume = createWaterVolume(environment.waters);
  const { emissions, rules, splashes } = setup(false, volume);
  // swamp.mis:1156, swamp_water surface. All positions use Torque coordinates.
  const surface = volume.surfaceZ;
  expect(surface).toBeCloseTo(40.3313, 4);
  const dry: Vector = [0, -300, surface + 0.01];
  const shore: Vector = [0.16, -300, surface + 0.01];
  const wet: Vector = [0.32, -300, surface - 0.01];
  const walking: Vector = [0.48, -300, wet[2]];
  const above: Vector = [0.48, -300, surface + 0.2];
  const below: Vector = [0.48, -300, surface - 0.2];
  const frame = { alpha: 1 };
  const dt = 16.75;
  rules.update([bot(dry, dry)], frame, dt);
  rules.update([bot(dry, shore)], frame, dt);
  rules.update([bot(shore, wet)], frame, dt);
  expect(emissions.find((e) => e.name === 'PlayerFoamEmitter')?.point).toEqual(
    dry
  );
  emissions.length = 0;
  rules.update([bot(wet, walking)], frame, dt);
  // The fourth 16.75 ms frame advances the client clock 17 ms: trunc(5 × 300 × 0.017) per stream.
  expect(emissions.map((e) => [e.name, e.ms, e.point[2]])).toEqual([
    ['PlayerFoamDropletsEmitter', 25, surface],
    ['PlayerFoamEmitter', 25, surface]
  ]);
  expect(splashes).toHaveLength(0);
  rules.update([bot(walking, above)], frame, dt);
  rules.update([bot(above, below)], frame, dt);
  rules.update([bot(above, below)], frame, dt);
  expect(splashes).toEqual([[below[0], below[1], surface]]);
  expect(
    emissions
      .filter((e) => e.name === 'PlayerBubbleEmitter' && e.ms > 0)
      .map((e) => e.ms)
  ).toEqual([17, 17]);
  // At frame 24 the full clock reads 402 ms. Truncating each frame would keep the bubbles alive at 384 ms.
  const submerged = bot(below, below);
  for (let index = 2; index < 23; index += 1)
    rules.update([submerged], frame, dt);
  emissions.length = 0;
  rules.update([submerged], frame, dt);
  expect(emissions.some((e) => e.name === 'PlayerBubbleEmitter')).toBe(false);
});
