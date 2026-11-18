// The mission's own sounds, as data with their citations (T-080): the `AudioEmitter` objects a `.mis` file places, and
// the music track its `MissionInfo` names. Nothing here decides a game rule; it says what the original plays during a
// mission. Paths are `script:` under `work/scripts/decompiled/` (the decompiled game scripts and missions), `tge:`
// under `vendor/tge14/$HWNDPARENT/engine/` (stock Torque 1.4, read only, no code copied).
import type { Vec3 } from '@botzin/snapshot/types';

import type { Description } from './audio-table.ts';

/** One `AudioEmitter` of a mission. */
export type Emitter = {
  readonly cite: string;
  /**
   * The emitter's own `AudioDescription`: with `useProfileDescription = 0` the emitter's fields are the description
   * (`tge:game/audioEmitter.cc:139-146`, `:232-237`), not the profile's.
   */
  readonly description: Description;
  /**
   * `muteAtMaxDistance`: a Botzin field stock TGE 1.4 does not have (`HYPOTHESIS`: the source is silent at its maximum
   * distance; the engine does that for every 3D source anyway, `alxUpdateMaxDistance`, `tge:audio/audio.cc:2020-2043`).
   */
  readonly muteAtMaxDistance: boolean;
  /** The object's name in the mission (a `new AudioEmitter(<name>)`). */
  readonly name: string;
  /** Torque world position (x, y, z); unused by a 2D emitter. */
  readonly position: Vec3;
  readonly profile: keyof typeof EMITTER_PROFILES;
};

/** An `AudioProfile` datablock an emitter names: only its file is used, since the emitters set `useProfileDescription = 0`. */
export type EmitterProfile = {
  readonly cite: string;
  /** Path under the game's `data/sound/`, the dev route's `<dir>/<name>.ogg`. */
  readonly file: string;
};

/** What a mission plays: its emitters and its music. */
export type MissionAudio = {
  readonly emitters: readonly Emitter[];
  readonly music: Music;
};

/** The mission's music track and how the client starts it. */
export type Music = {
  readonly cite: string;
  /** Delay between the mission starting and the music, `schedule("3000", "0", "playMusic", $MusicTrack)`. */
  readonly delayMs: number;
  readonly description: Description;
  /** Path under the game's `data/sound/`, from `MissionInfo.track`. */
  readonly file: string;
};

/** `AudioMusic` (`script:base/client/audioProfiles.cs:25-30`): looping, streamed, 2D, on `$MusicAudioType` (1, the `music` channel). */
export const AUDIO_MUSIC = {
  channel: 'music',
  cite: 'script:base/client/audioProfiles.cs:1,25-30 (volume 1, isLooping 1, is3D 0, type $MusicAudioType = 1)',
  isLooping: true,
  positional: false,
  volume: 1
} as const satisfies Description;

/** The `AudioProfile`s the emitters of `world_1` name (`script:base/server/audioProfiles.cs:77-92,138-143`). */
export const EMITTER_PROFILES = {
  SFX_Outdoor: {
    cite: 'script:base/server/audioProfiles.cs:138-143 (outdoor_loop.ogg, AudioActorHalfLooping3d, volume 0.5; unused, the emitter overrides it)',
    file: 'levels/outdoor_loop.ogg'
  },
  SFX_River: {
    cite: 'script:base/server/audioProfiles.cs:92-96 (river_loop.ogg, AudioClosestLooping3d)',
    file: 'levels/river_loop.ogg'
  },
  SFX_Wind: {
    cite: 'script:base/server/audioProfiles.cs:87-91 (wind_loop.ogg, AudioClosestLooping3d)',
    file: 'levels/wind_loop.ogg'
  },
  SFX_WindLow: {
    cite: 'script:base/server/audioProfiles.cs:77-81 (lowwind_loop.ogg, AudioLooping2D)',
    file: 'levels/lowwind_loop.ogg'
  }
} as const satisfies Record<string, EmitterProfile>;

/** The `$MissionName` keys of the missions whose audio is recorded. */
export type MissionName = keyof typeof MISSIONS;

/**
 * `world_1`'s emitters, in the file's order (`script:base/data/missions/world_1.mis`). All are `isLooping 1`,
 * `loopCount -1` (loop forever, `tge:game/audioEmitter.cc:70-82`), `isStreaming 0`, `type 2` (the `sim` channel),
 * `useProfileDescription 0`, `minDistance` 20 (`HYPOTHESIS`: not a stock TGE field, no effect recorded). `referenceDistance`
 * is the stock field `ReferenceDistance` (Torque field names are case-insensitive).
 */
const WORLD_1_EMITTERS = [
  {
    cite: 'script:base/data/missions/world_1.mis:911-934 (SND_BG, is3D 0: a 2D sound, so its position is not used)',
    description: {
      channel: 'sim',
      cite: 'world_1.mis:916,917,918,919,921,925 (volume 0.05, ref 1, max 100, loop, 2D)',
      isLooping: true,
      positional: false,
      volume: 0.05
    },
    muteAtMaxDistance: false,
    name: 'SND_BG',
    position: [28.4363, -253.518, 63.5602],
    profile: 'SFX_WindLow'
  },
  {
    cite: 'script:base/data/missions/world_1.mis:935-958 (SND_Wind)',
    description: {
      channel: 'sim',
      cite: 'world_1.mis:940-945,949 (volume 0.3, ref 3, max 100, loop, 3D)',
      isLooping: true,
      maxDistance: 100,
      positional: true,
      referenceDistance: 3,
      volume: 0.3
    },
    muteAtMaxDistance: true,
    name: 'SND_Wind',
    position: [35.6365, -300.088, 91.1328],
    profile: 'SFX_Wind'
  },
  {
    cite: 'script:base/data/missions/world_1.mis:959-982 (SND_Wind)',
    description: {
      channel: 'sim',
      cite: 'world_1.mis:964-969,973 (volume 0.3, ref 3, max 100, loop, 3D)',
      isLooping: true,
      maxDistance: 100,
      positional: true,
      referenceDistance: 3,
      volume: 0.3
    },
    muteAtMaxDistance: true,
    name: 'SND_Wind',
    position: [-115.606, -282.142, 89.4787],
    profile: 'SFX_Wind'
  },
  {
    cite: 'script:base/data/missions/world_1.mis:983-1006 (SND_Water)',
    description: {
      channel: 'sim',
      cite: 'world_1.mis:988-993,997 (volume 0.5, ref 3, max 50, loop, 3D)',
      isLooping: true,
      maxDistance: 50,
      positional: true,
      referenceDistance: 3,
      volume: 0.5
    },
    muteAtMaxDistance: true,
    name: 'SND_Water',
    position: [-63.9365, -343.942, 43.2075],
    profile: 'SFX_River'
  },
  {
    cite: 'script:base/data/missions/world_1.mis:1007-1030 (SND_Water)',
    description: {
      channel: 'sim',
      cite: 'world_1.mis:1012-1017,1021 (volume 0.5, ref 3, max 50, loop, 3D)',
      isLooping: true,
      maxDistance: 50,
      positional: true,
      referenceDistance: 3,
      volume: 0.5
    },
    muteAtMaxDistance: true,
    name: 'SND_Water',
    position: [7.47924, -234.38, 45.7562],
    profile: 'SFX_River'
  },
  {
    cite: 'script:base/data/missions/world_1.mis:1031-1054 (SND_Water)',
    description: {
      channel: 'sim',
      cite: 'world_1.mis:1036-1041,1045 (volume 0.5, ref 3, max 50, loop, 3D)',
      isLooping: true,
      maxDistance: 50,
      positional: true,
      referenceDistance: 3,
      volume: 0.5
    },
    muteAtMaxDistance: true,
    name: 'SND_Water',
    position: [-47.5639, -300.09, 43.9901],
    profile: 'SFX_River'
  },
  {
    cite: 'script:base/data/missions/world_1.mis:1074-1097 (SND_OUTDOOR)',
    description: {
      channel: 'sim',
      cite: 'world_1.mis:1079-1084,1088 (volume 0.5, ref 25, max 50, loop, 3D)',
      isLooping: true,
      maxDistance: 50,
      positional: true,
      referenceDistance: 25,
      volume: 0.5
    },
    muteAtMaxDistance: true,
    name: 'SND_OUTDOOR',
    position: [98.535, -319.468, 101.53],
    profile: 'SFX_Outdoor'
  },
  {
    cite: 'script:base/data/missions/world_1.mis:1105-1128 (SND_OUTDOOR)',
    description: {
      channel: 'sim',
      cite: 'world_1.mis:1110-1115,1119 (volume 0.5, ref 25, max 50, loop, 3D)',
      isLooping: true,
      maxDistance: 50,
      positional: true,
      referenceDistance: 25,
      volume: 0.5
    },
    muteAtMaxDistance: true,
    name: 'SND_OUTDOOR',
    position: [-164.795, -276.813, 115.885],
    profile: 'SFX_Outdoor'
  }
] as const satisfies readonly Emitter[];

/** The audio of each mission the port plays. */
export const MISSIONS = {
  world_1: {
    emitters: WORLD_1_EMITTERS,
    music: {
      cite: 'script:base/data/missions/world_1.mis:7 (MissionInfo.track = "base/data/sound/bgm/world_1.ogg"; the same in base/missionList.cs:10); the client reads it at base/client/missionDownload.cs:42 and plays it 3 s after clientCmdMissionStart (base/client/mission.cs:19); playMusic (base/client/audioProfiles.cs:32-61) loops it as AudioMusic, only when $PlayMusic is set (base/main.cs:13-15: only in a secure build, HYPOTHESIS: the release build)',
      delayMs: 3000,
      description: AUDIO_MUSIC,
      file: 'bgm/world_1.ogg'
    }
  }
} as const satisfies Record<string, MissionAudio>;
