// The original's audio data for the MVP events, as data with its citations (T-079). Nothing here decides a game rule: it
// says which `AudioProfile` the original plays for an event the simulation reports, and with which `AudioDescription`
// (3D or 2D, volume, looping, distances). Paths are `script:` under `work/scripts/decompiled/` (the decompiled game
// scripts), `tge:` under `vendor/tge14/$HWNDPARENT/engine/` (stock Torque 1.4, read only, no code copied).
import type { GameEvent } from '@botzin/snapshot/types';

/** Where a cue sounds: on a bot, at the explosion, or nowhere (a 2D sound). */
export type Anchor = 'bot' | 'explosion' | 'none';

/** The channels of `$pref::Audio::channelVolume<type>`: type 1 is `$MusicAudioType`, type 2 is `$SimAudioType`. */
export type Channel = 'music' | 'sim';

/** One sound an event starts. */
export type Cue = {
  readonly anchor: Anchor;
  readonly cite: string;
  /** Delay after the event, the `schedule(...)` of the original script. */
  readonly delayMs: number;
  readonly profile: keyof typeof PROFILES;
};

/** An `AudioDescription` datablock: how a profile plays. */
export type Description =
  | {
      readonly channel: Channel;
      readonly cite: string;
      readonly isLooping: boolean;
      readonly maxDistance: number;
      readonly positional: true;
      readonly referenceDistance: number;
      readonly volume: number;
    }
  | {
      readonly channel: Channel;
      readonly cite: string;
      readonly isLooping: boolean;
      readonly positional: false;
      readonly volume: number;
    };

/** An `AudioProfile` datablock: a sound file and the description that plays it. */
export type Profile = {
  readonly cite: string;
  readonly description: keyof typeof DESCRIPTIONS;
  /** Path under the game's `data/sound/`, the dev route's `<dir>/<name>.ogg`. */
  readonly file: string;
};

/** `$pref::Audio::masterVolume`, `script:base/client/defaults.cs:51`. */
export const MASTER_VOLUME = 1;

/** `$pref::Audio::channelVolume1` (`$MusicAudioType = 1`, `defaults.cs:52`: 0.6) and `channelVolume2` (`$SimAudioType = 2`, `script:base/client/audioProfiles.cs:1-2`, `defaults.cs:53`: 1). */
export const CHANNEL_VOLUME = {
  music: 0.6,
  sim: 1
} as const satisfies Record<Channel, number>;

/** Every `AudioDescription` the MVP events use, and the mission's moving loops. */
export const DESCRIPTIONS = {
  Audio2DClient: {
    channel: 'sim',
    cite: 'script:base/client/audioProfiles.cs:9-14',
    isLooping: false,
    positional: false,
    volume: 1
  },
  AudioActorHalfLooping3d: {
    channel: 'sim',
    cite: 'script:base/server/audioProfiles.cs:69-76 (volume 1, isLooping 1, is3D 1, referenceDistance 50, maxDistance 100, type $SimAudioType)',
    isLooping: true,
    maxDistance: 100,
    positional: true,
    referenceDistance: 50,
    volume: 1
  },
  AudioClose3d: {
    channel: 'sim',
    cite: 'script:base/server/audioProfiles.cs:21-28',
    isLooping: false,
    maxDistance: 30,
    positional: true,
    referenceDistance: 10,
    volume: 1
  },
  AudioDefault3d: {
    channel: 'sim',
    cite: 'script:base/server/audioProfiles.cs:13-20',
    isLooping: false,
    maxDistance: 60,
    positional: true,
    referenceDistance: 20,
    volume: 1
  }
} as const satisfies Record<string, Description>;

/** Every `AudioProfile` the MVP events use. */
export const PROFILES = {
  AssaultRifleExplosionSound: {
    cite: 'script:base/server/weapons/assaultrifle.cs:11-15',
    description: 'AudioDefault3d',
    file: 'weapons/assaultrifle_explosion.ogg'
  },
  AssaultRifleFireSound: {
    cite: 'script:base/server/weapons/assaultrifle.cs:1-5',
    description: 'AudioClose3d',
    file: 'weapons/assaultrifle_firing.ogg'
  },
  AudioClockEnding: {
    cite: 'script:base/client/audioProfiles.cs:20-24',
    description: 'Audio2DClient',
    file: 'gui/timeout.ogg'
  },
  PlayerExplosionSound: {
    cite: 'script:base/server/player.cs:111-115',
    description: 'AudioClose3d',
    file: 'player/bot_explosion.ogg'
  },
  SFX_Dirigible: {
    cite: 'script:base/server/audioProfiles.cs:132-137 (rockets_loop.ogg, AudioActorHalfLooping3d; `volume = "0.5"` is not an AudioProfile field in stock TGE, `tge:audio/audioDataBlock.cc:410-415` has filename, description and preload, HYPOTHESIS the same in Botzin)',
    description: 'AudioActorHalfLooping3d',
    file: 'levels/rockets_loop.ogg'
  },
  SingleCannonExplosionSound: {
    cite: 'script:base/server/weapons/singlecannon.cs:11-15',
    description: 'AudioDefault3d',
    file: 'weapons/singlecannon_explosion.ogg'
  },
  SingleCannonFireSound: {
    cite: 'script:base/server/weapons/singlecannon.cs:1-5',
    description: 'AudioClose3d',
    file: 'weapons/singlecannon_firing.ogg'
  },
  WeaponUseSound: {
    cite: 'script:base/server/weapon.cs:1-5 (weapon_switch.ogg, AudioClose3d), played by `serverPlay3D(WeaponUseSound, %obj.getTransform())` at :52',
    description: 'AudioClose3d',
    file: 'weapons/weapon_switch.ogg'
  }
} as const satisfies Record<string, Profile>;

/**
 * Per weapon (the content key the simulation reports in `weaponId`): the profile of the image's Fire state
 * (`stateSound["4"]`) and of the projectile's explosion (`ExplosionData.soundProfile`; the underwater explosion names
 * the same profile).
 */
export const WEAPON_SOUNDS = {
  AssaultRifle: {
    explosion: {
      cite: 'script:base/server/weapons/assaultrifle.cs:23 (soundProfile), :54 (water), :90-91 (Explosion =, underwaterExplosion =)',
      profile: 'AssaultRifleExplosionSound'
    },
    fire: {
      cite: 'script:base/server/weapons/assaultrifle.cs:280 (stateSound["4"])',
      profile: 'AssaultRifleFireSound'
    }
  },
  SingleCannon: {
    explosion: {
      cite: 'script:base/server/weapons/singlecannon.cs:23 (soundProfile), :55 (water), :91-92 (Explosion =, underwaterExplosion =)',
      profile: 'SingleCannonExplosionSound'
    },
    fire: {
      cite: 'script:base/server/weapons/singlecannon.cs:279 (stateSound["4"] in Fire)',
      profile: 'SingleCannonFireSound'
    }
  }
} as const satisfies Record<
  string,
  Record<
    'explosion' | 'fire',
    { readonly cite: string; readonly profile: keyof typeof PROFILES }
  >
>;

/** The event kinds that name no weapon: their cues, or the reason the original plays nothing. */
export const FIXED_EVENT_SOUNDS = {
  clockWarning: {
    cues: [
      {
        anchor: 'none',
        cite: 'script:base/server/game.cs:236 (sendClockEnding 5 s before endTurn), :318-321, base/client/game.cs:21-25 (alxCreateSource(AudioClockEnding), a 2D sound)',
        delayMs: 0,
        profile: 'AudioClockEnding'
      }
    ]
  },
  damaged: {
    cues: [],
    silent:
      'script:base/server/player.cs:1313 playPain() plays `PainCrySound`, which no script defines (no datablock of that name exists in the decompiled scripts), so no sound'
  },
  gameOver: {
    cues: [],
    silent:
      'no sound call in script:base/server/game.cs for the end of the game (the end-game dialog `clientCmdShowEndGame` plays none)'
  },
  killed: {
    cues: [
      {
        anchor: 'bot',
        cite: 'script:base/server/player.cs:1362 (%obj.schedule(1000, playAudio, 0, PlayerExplosionSound) in Armor::onDisabled; playDeathCry at :1353 plays `DeathCrySound`, which no script defines)',
        delayMs: 1000,
        profile: 'PlayerExplosionSound'
      }
    ]
  },
  spawned: {
    cues: [],
    silent:
      'no sound call in script:base/server/player.cs for a spawn (Armor::onAdd and the respawn path play none)'
  },
  turnStarted: {
    cues: [],
    silent:
      'script:base/client/game.cs:1-4 clientCmdStartTurn only sets the clock; script:base/server/game.cs:273 sends StartTurn with no sound'
  },
  weaponEquipped: {
    cues: [
      {
        anchor: 'bot',
        cite: 'script:base/server/weapon.cs:51-52 (`Weapon::onUse` plays it only when the image it mounts is not the mounted one); the sim emits the event at `equip_item` when `mounted_weapon` changes to a weapon. The mount at match start is the same `EquipItem` command, so it plays there too (`docs/research/sim-core.md` "First weapon mount"); an unequip goes through `unmountImage` and is silent',
        delayMs: 0,
        profile: 'WeaponUseSound'
      }
    ]
  },
  windChanged: {
    cues: [],
    silent:
      'script:base/server/game.cs updateWind sets the wind with no sound; the wind loops are mission AudioEmitters, not events'
  }
} as const satisfies Record<
  Exclude<GameEvent['kind'], 'explosion' | 'shotFired'>,
  { readonly cues: readonly Cue[]; readonly silent?: string }
>;

/** The cues one event starts; empty for an event the original plays nothing for, or a weapon with no table row. */
export const cuesFor = (event: GameEvent): readonly Cue[] => {
  if (event.kind === 'shotFired' || event.kind === 'explosion') {
    const weapon = Object.hasOwn(WEAPON_SOUNDS, event.weaponId)
      ? WEAPON_SOUNDS[event.weaponId as keyof typeof WEAPON_SOUNDS]
      : undefined;

    if (weapon === undefined) {
      return [];
    }

    return event.kind === 'shotFired'
      ? [{ anchor: 'bot', delayMs: 0, ...weapon.fire }]
      : [{ anchor: 'explosion', delayMs: 0, ...weapon.explosion }];
  }

  return FIXED_EVENT_SOUNDS[event.kind].cues;
};
