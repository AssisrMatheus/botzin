// T-221 oracle, unit part: the music and the emitters the port plays come from each mission's own data (the content
// pack, `environments.<map>`), not from a per-map table. For `world_1` they equal `ambient-table.ts` (what the port
// played before T-221) field for field; for both maps every value is re-read from the `.mis` text at its line.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  EMITTER_PROFILES,
  MISSIONS
} from '../scenes/match/data/ambient-table.ts';
import { readMissionSounds } from './mission-audio.ts';

const ROOT = join(import.meta.dir, '../../../..');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
const MISSION_DIR = join(ROOT, 'work/scripts/decompiled/base/data/missions');
const PROFILES = join(
  ROOT,
  'work/scripts/decompiled/base/server/audioProfiles.cs'
);
const content: unknown = JSON.parse(readFileSync(CONTENT, 'utf8'));
const present = existsSync(MISSION_DIR) && existsSync(PROFILES);

/** The sounds of one map, which must read. */
const soundsOf = (mapId: string) => {
  const sounds = readMissionSounds(content, mapId);

  if (sounds instanceof Error) {
    throw sounds;
  }

  return sounds;
};

describe('world_1 read from the content equals the ambient table', () => {
  const read = soundsOf('world_1');
  const table = MISSIONS.world_1;

  test('the music is the same file, delay and description', () => {
    expect(read.music?.file).toBe(table.music.file);
    expect(read.music?.delayMs).toBe(table.music.delayMs);
    expect(read.music?.description).toEqual(table.music.description);
  });

  test('every emitter has the table value: name, file, position, description and mute flag', () => {
    expect(read.emitters).toHaveLength(table.emitters.length);

    for (const [index, emitter] of table.emitters.entries()) {
      const got = read.emitters[index];

      expect(got?.name).toBe(emitter.name);
      expect(got?.file).toBe(EMITTER_PROFILES[emitter.profile].file);
      expect(got?.position).toEqual(emitter.position);
      expect(got?.muteAtMaxDistance).toBe(emitter.muteAtMaxDistance);
      // The citation text differs (the table cites the `.mis` lines); every other field is the same.
      expect({ ...got?.description, cite: '' }).toEqual({
        ...emitter.description,
        cite: ''
      });
    }
  });
});

/** The `AudioEmitter` blocks of a `.mis` as `[name, fields, line]`. */
const emittersIn = (text: string) => {
  const lines = text.split('\n');
  const out: [string, Map<string, string>, number][] = [];

  for (const [index, line] of lines.entries()) {
    const head = /^\s*new AudioEmitter\((\w*)\) \{/.exec(line);

    if (head === null) {
      continue;
    }

    const fields = new Map<string, string>();

    for (const field of lines.slice(index + 1)) {
      const pair = /^\s*(\w+) = "(.*)";/.exec(field);

      if (pair === null) {
        break;
      }

      fields.set((pair[1] ?? '').toLowerCase(), pair[2] ?? '');
    }

    out.push([head[1] ?? '', fields, index + 1]);
  }

  return out;
};

describe.skipIf(!present)('every value is on its line of the .mis', () => {
  const profiles = readFileSync(PROFILES, 'utf8');

  for (const [mapId, track, count, firstLine] of [
    ['world_1', 'bgm/world_1.ogg', 8, 911],
    ['iceland', 'bgm/world_1.ogg', 7, 519]
  ] as const) {
    test(mapId, () => {
      const text = readFileSync(join(MISSION_DIR, `${mapId}.mis`), 'utf8');
      const read = soundsOf(mapId);
      const expected = emittersIn(text);

      // `MissionInfo.track` (`<map>.mis:7`).
      expect(text.split('\n')[6]).toContain(`base/data/sound/${track}`);
      expect(read.music?.file).toBe(track);
      expect(expected).toHaveLength(count);
      expect(expected[0]?.[2]).toBe(firstLine);
      expect(read.emitters.map((emitter) => emitter.name)).toEqual(
        expected.map(([name]) => name)
      );

      for (const [index, [, fields]] of expected.entries()) {
        const got = read.emitters[index];
        /** A field of the emitter's block. */
        const get = (key: string) => fields.get(key.toLowerCase());
        const profile = get('profile') ?? '';
        const file = new RegExp(
          `datablock AudioProfile\\(${profile}\\) \\{\\s*fileName = "~/data/sound/([^"]+)"`
        ).exec(profiles)?.[1];

        expect(got?.file).toBe(file ?? '<missing>');
        expect([...(got?.position ?? [])]).toEqual(
          (get('position') ?? '').split(' ').map(Number)
        );
        expect(got?.description.volume).toBe(Number(get('volume')));
        expect(got?.description.isLooping).toBe(get('isLooping') === '1');
        expect(got?.description.positional).toBe(get('is3D') === '1');
        expect(got?.description.channel).toBe(
          get('type') === '2' ? 'sim' : 'music'
        );
        expect(got?.muteAtMaxDistance).toBe(get('muteAtMaxDistance') === '1');

        if (got?.description.positional === true) {
          expect(got.description.maxDistance).toBe(Number(get('maxDistance')));
          expect(got.description.referenceDistance).toBe(
            Number(get('referenceDistance'))
          );
        }
      }
    });
  }

  test('the 7 emitters of iceland name the SFX_WindLow, SFX_Wind (3), SFX_River and SFX_Outdoor (2) files', () => {
    expect(soundsOf('iceland').emitters.map((emitter) => emitter.file)).toEqual(
      [
        'levels/lowwind_loop.ogg',
        'levels/wind_loop.ogg',
        'levels/wind_loop.ogg',
        'levels/river_loop.ogg',
        'levels/wind_loop.ogg',
        'levels/outdoor_loop.ogg',
        'levels/outdoor_loop.ogg'
      ]
    );
  });
});

describe('a map without audio data plays silently (owner, 2026-11-11)', () => {
  test('an unknown map has no emitters and no music', () => {
    expect(readMissionSounds(content, 'nowhere')).toEqual({ emitters: [] });
  });

  test('an environment with no track and no emitters has none either', () => {
    const bare = { environments: { bare: { datablocks: [], objects: [] } } };

    expect(readMissionSounds(bare, 'bare')).toEqual({ emitters: [] });
  });
});
