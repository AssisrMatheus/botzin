import { describe, expect, test } from 'bun:test';

import { EMITTER_PROFILES, MISSIONS } from './ambient-table.ts';

describe('the world_1 ambient table', () => {
  const { emitters, music } = MISSIONS.world_1;

  test("has the mission file's 8 emitters: 1 wind bed, 2 winds, 3 rivers, 2 outdoors", () => {
    expect(emitters.map((emitter) => emitter.name)).toEqual([
      'SND_BG',
      'SND_Wind',
      'SND_Wind',
      'SND_Water',
      'SND_Water',
      'SND_Water',
      'SND_OUTDOOR',
      'SND_OUTDOOR'
    ]);
  });

  test('every emitter loops on the sim channel and names a profile file the dev route serves', () => {
    for (const emitter of emitters) {
      expect(emitter.description.isLooping).toBe(true);
      expect(emitter.description.channel).toBe('sim');
      expect(EMITTER_PROFILES[emitter.profile].file).toMatch(
        /^levels\/\w+_loop\.ogg$/
      );
    }
  });

  test('only SND_BG is 2D; the 3D ones keep their own reference and maximum distances', () => {
    expect(
      emitters.filter((emitter) => !emitter.description.positional)
    ).toHaveLength(1);
    expect(emitters[6].description).toMatchObject({
      maxDistance: 50,
      referenceDistance: 25
    });
  });

  test('the music is bgm/world_1.ogg, 3 s after the mission starts, looping and 2D on the music channel', () => {
    expect(music).toMatchObject({ delayMs: 3000, file: 'bgm/world_1.ogg' });
    expect(music.description).toMatchObject({
      channel: 'music',
      isLooping: true,
      positional: false
    });
  });
});
