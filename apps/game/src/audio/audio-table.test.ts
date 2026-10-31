import type { GameEvent } from '@botzin/snapshot/types';

import { describe, expect, test } from 'bun:test';

import {
  cuesFor,
  DESCRIPTIONS,
  FIXED_EVENT_SOUNDS,
  PROFILES,
  WEAPON_SOUNDS
} from './audio-table.ts';

const position = [1, 2, 3] as const;

describe('the event to sound table', () => {
  test('a SingleCannon shot starts SingleCannonFireSound on the shooting bot, as a close 3D sound', () => {
    const cues = cuesFor({
      botId: 4,
      kind: 'shotFired',
      weaponId: 'SingleCannon'
    });

    expect(cues).toHaveLength(1);
    expect(cues[0]).toMatchObject({
      anchor: 'bot',
      delayMs: 0,
      profile: 'SingleCannonFireSound'
    });
    expect(PROFILES.SingleCannonFireSound.file).toBe(
      'weapons/singlecannon_firing.ogg'
    );
    expect(DESCRIPTIONS.AudioClose3d).toMatchObject({
      isLooping: false,
      maxDistance: 30,
      positional: true,
      referenceDistance: 10,
      volume: 1
    });
  });

  test('an explosion starts the weapon explosion profile at the explosion, as a default 3D sound', () => {
    const cues = cuesFor({
      kind: 'explosion',
      position,
      weaponId: 'SingleCannon'
    });

    expect(cues[0]).toMatchObject({
      anchor: 'explosion',
      profile: 'SingleCannonExplosionSound'
    });
    expect(DESCRIPTIONS.AudioDefault3d).toMatchObject({
      maxDistance: 60,
      referenceDistance: 20
    });
  });

  test('a kill starts the bot explosion 1000 ms later, on the bot', () => {
    expect(cuesFor({ botId: 1, killerClient: 0, kind: 'killed' })).toEqual([
      expect.objectContaining({
        anchor: 'bot',
        delayMs: 1000,
        profile: 'PlayerExplosionSound'
      })
    ]);
  });

  test('the clock warning is the 2D AudioClockEnding', () => {
    const [cue] = cuesFor({ kind: 'clockWarning' });

    expect(cue).toMatchObject({ anchor: 'none', profile: 'AudioClockEnding' });
    expect(DESCRIPTIONS.Audio2DClient.positional).toBe(false);
  });

  test('events the original plays nothing for have no cue, each with the reason', () => {
    const silent = [
      { amount: 5, botId: 1, damageType: 'x', kind: 'damaged' },
      { kind: 'gameOver', winnerTeam: 0 },
      { botId: 1, kind: 'spawned', position },
      { clientId: 0, kind: 'turnStarted', turnNum: 1, turnTimeMs: 1000 },
      { kind: 'windChanged', speed: 1 }
    ] satisfies GameEvent[];

    for (const event of silent) {
      expect(cuesFor(event)).toEqual([]);
      expect(
        (FIXED_EVENT_SOUNDS[event.kind] as { silent?: string }).silent
      ).toContain('script:');
    }
  });

  test('a weapon with no table row makes no sound, and every cited profile has a file and a description', () => {
    expect(
      cuesFor({ botId: 1, kind: 'shotFired', weaponId: 'Unknown' })
    ).toEqual([]);
    expect(
      cuesFor({ botId: 1, kind: 'shotFired', weaponId: 'toString' })
    ).toEqual([]);

    const profiles = [
      ...Object.values(WEAPON_SOUNDS).flatMap((weapon) => [
        weapon.explosion.profile,
        weapon.fire.profile
      ]),
      ...Object.values(FIXED_EVENT_SOUNDS).flatMap((entry) =>
        entry.cues.map((cue) => cue.profile)
      )
    ];

    for (const name of profiles) {
      expect(PROFILES[name].file).toEndWith('.ogg');
      expect(PROFILES[name].cite).toStartWith('script:');
      expect(DESCRIPTIONS[PROFILES[name].description].volume).toBe(1);
    }
  });
});
