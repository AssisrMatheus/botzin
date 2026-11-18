// A mission's own sounds, read from the content pack (T-221): the `AudioEmitter` objects its `.mis` places and the
// music track its `MissionInfo` names. `content-import` copies both into `environments.<map>` (`objects`: the
// emitters with their fields as written; `datablocks`: the `AudioProfile` each one names, from
// `script:base/server/audioProfiles.cs`; `track`: `MissionInfo.track`), so a map adds data and no code here.
// `ambient-table.ts` stays as the cited reference of what `world_1` plays: `mission-audio.test.ts` checks that the
// values read here equal it field for field, and re-reads both missions' `.mis` lines.
//
// Shell only (INV-STRUCTURE-005): it turns mission text into the numbers the sound player starts sources with; no
// rule reads it.
import type { Vec3 } from '@botzin/snapshot/types';

import type { Channel, Description } from '../scenes/match/data/audio-table.ts';

import { AUDIO_MUSIC } from '../scenes/match/data/ambient-table.ts';

/** One `AudioEmitter` of a mission, read from its fields. */
export type MissionEmitter = {
  readonly cite: string;
  /** The emitter's own description: with `useProfileDescription = 0` its fields are the description. */
  readonly description: Description;
  /** Path under the game's `data/sound/`, from the profile's `fileName`. */
  readonly file: string;
  readonly muteAtMaxDistance: boolean;
  readonly name: string;
  /** Torque world position (x, y, z); unused by a 2D emitter. */
  readonly position: Vec3;
};

/** What a mission plays: its emitters and its music. */
export type MissionSounds = {
  readonly emitters: readonly MissionEmitter[];
  /** `undefined` when the mission names no track: it plays no music. */
  readonly music?: {
    readonly cite: string;
    /** `schedule("3000", "0", "playMusic", $MusicTrack)` (`script:base/client/mission.cs:19`). */
    readonly delayMs: number;
    readonly description: Description;
    /** Path under the game's `data/sound/`, from `MissionInfo.track`. */
    readonly file: string;
  };
};

/** Indicates that the content has no usable audio for the map. */
export class MissionAudioError extends Error {
  readonly code = 'mission-audio' as const;
  readonly name = 'MissionAudioError';
}

/** The delay between the mission starting and its music (`script:base/client/mission.cs:19`). */
const MUSIC_DELAY_MS = 3000;

/** `$MusicAudioType` and `$SimAudioType` (`script:base/client/audioProfiles.cs:1-2`). */
const CHANNELS: Readonly<Record<string, Channel>> = {
  '1': 'music',
  '2': 'sim'
};

/** The path under `data/sound/` of a `~/data/sound/…` or `base/data/sound/…` file name. */
const soundFile = (fileName: string) => {
  const match = /(?:^|\/)data\/sound\/(.+)$/i.exec(fileName);

  return match?.[1];
};

/** The member `key` of a record, or `undefined`. */
const at = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;

/** A mission object's fields, with lower-case keys (Torque field names are case-insensitive). */
const fieldsOf = (object: unknown) => {
  const raw = at(object, 'fields');

  return new Map(
    typeof raw === 'object' && raw !== null
      ? Object.entries(raw).map(
          ([key, value]) => [key.toLowerCase(), String(value)] as const
        )
      : []
  );
};

/** Reads one emitter; an error names what is wrong. */
const readEmitter = (
  object: unknown,
  profiles: ReadonlyMap<string, string>,
  where: string
): Error | MissionEmitter => {
  const fields = fieldsOf(object);
  /** The raw text of a field. */
  const text = (key: string) => fields.get(key.toLowerCase());
  /** A number field. */
  const number = (key: string) => Number(text(key));
  const position = (text('position') ?? '').trim().split(/\s+/).map(Number);
  const channel = CHANNELS[text('type') ?? ''];
  const profile = text('profile') ?? '';
  const file = profiles.get(profile.toLowerCase());
  const rawName = at(object, 'name');
  const name = typeof rawName === 'string' ? rawName : '';
  const volume = number('volume');
  const isLooping = text('isLooping') === '1';
  const positional = text('is3D') === '1';
  const cite = `${where} (AudioEmitter ${name}, profile ${profile})`;

  if (
    channel === undefined ||
    file === undefined ||
    position.length < 3 ||
    position.some(Number.isNaN) ||
    Number.isNaN(volume)
  ) {
    return new MissionAudioError(`${cite} has an unreadable field`);
  }

  const common = { channel, cite: `${cite}: ${where}`, isLooping, volume };
  const [x = 0, y = 0, z = 0] = position;

  if (!positional) {
    return {
      cite,
      description: { ...common, positional: false },
      file,
      muteAtMaxDistance: text('muteAtMaxDistance') === '1',
      name,
      position: [x, y, z]
    };
  }

  const maxDistance = number('maxDistance');
  const referenceDistance = number('referenceDistance');

  if (Number.isNaN(maxDistance) || Number.isNaN(referenceDistance)) {
    return new MissionAudioError(`${cite} has no distances`);
  }

  return {
    cite,
    description: {
      ...common,
      maxDistance,
      positional: true,
      referenceDistance
    },
    file,
    muteAtMaxDistance: text('muteAtMaxDistance') === '1',
    name,
    position: [x, y, z]
  };
};

/**
 * The sounds of the map `mapId` from the content pack. The music's description is the client's `AudioMusic`
 * (`script:base/client/audioProfiles.cs:25-30`), the same for every mission. Missing audio data is no sound, not an
 * error; only an emitter with an unreadable field is an `Error`.
 */
export const readMissionSounds = (
  content: unknown,
  mapId: string
): Error | MissionSounds => {
  const environment = at(at(content, 'environments'), mapId);
  const objects = at(environment, 'objects');
  const datablocks = at(environment, 'datablocks');
  const track = at(environment, 'track');

  // A map without audio data plays silently (owner, 2026-11-11): no emitters, no music.
  if (!Array.isArray(objects) || !Array.isArray(datablocks)) {
    return { emitters: [] };
  }

  const music = typeof track === 'string' ? soundFile(track) : undefined;

  const profiles = new Map<string, string>();

  for (const block of datablocks) {
    if (at(block, 'class') !== 'AudioProfile') {
      continue;
    }

    const file = soundFile(fieldsOf(block).get('filename') ?? '');
    const name = at(block, 'name');

    if (file !== undefined && typeof name === 'string') {
      profiles.set(name.toLowerCase(), file);
    }
  }

  const emitters: MissionEmitter[] = [];

  for (const [index, object] of objects.entries()) {
    if (at(object, 'class') !== 'AudioEmitter') {
      continue;
    }

    const emitter = readEmitter(
      object,
      profiles,
      `environments.${mapId}.objects[${String(index)}]`
    );

    if (emitter instanceof Error) {
      return emitter;
    }

    emitters.push(emitter);
  }

  if (music === undefined) {
    return { emitters };
  }

  return {
    emitters,
    music: {
      cite: `environments.${mapId}.track = ${track as string} (MissionInfo.track; \`script:base/client/missionDownload.cs:42\`)`,
      delayMs: MUSIC_DELAY_MS,
      description: AUDIO_MUSIC,
      file: music
    }
  };
};
