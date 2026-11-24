// The original's audio data for the MVP events, as data with its citations (T-079). Nothing here decides a game rule: it
// says which `AudioProfile` the original plays for an event the simulation reports, and with which `AudioDescription`
// (3D or 2D, volume, looping, distances). Paths are `script:` under `work/scripts/decompiled/` (the decompiled game
// scripts), `tge:` under `vendor/tge14/$HWNDPARENT/engine/` (stock Torque 1.4, read only, no code copied).
import type { GameEvent } from '@botzin/snapshot/types';

import {
  FIRE_SOUNDS,
  IMPACT_SOUNDS,
  impactBlock,
  namedBlock,
  WEAPON_PROFILES
} from './weapon-presentation.ts';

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
  AudioClosest3d: {
    channel: 'sim',
    cite: 'script:base/server/audioProfiles.cs:29-36 (volume 1, isLooping 0, is3D 1, referenceDistance 5, maxDistance 15, type $SimAudioType)',
    isLooping: false,
    maxDistance: 15,
    positional: true,
    referenceDistance: 5,
    volume: 1
  },
  AudioClosestLooping3d: {
    channel: 'sim',
    cite: 'script:base/server/audioProfiles.cs:53-60',
    isLooping: true,
    maxDistance: 15,
    positional: true,
    referenceDistance: 5,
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
  },
  AudioThunder3d: {
    channel: 'sim',
    cite: 'script:base/server/environment.cs:12-20 (volume 1, isLooping 0, is3D 1, referenceDistance 500, maxDistance 8000, type $SimAudioType)',
    isLooping: false,
    maxDistance: 8000,
    positional: true,
    referenceDistance: 500,
    volume: 1
  }
} as const satisfies Record<string, Description>;

/** Every `AudioProfile` the MVP events use. */
export const PROFILES = {
  ...WEAPON_PROFILES,
  AudioClockEnding: {
    cite: 'script:base/client/audioProfiles.cs:20-24',
    description: 'Audio2DClient',
    file: 'gui/timeout.ogg'
  },
  BoobyTrapExplosionSound: {
    cite: 'script:base/server/item.cs:133-137 (singlecannon_explosion.ogg, AudioDefault3d), named by `BoobyTrapExplosion.soundProfile` (:145), the `Explosion` of `BoobyTrap` (:181)',
    description: 'AudioDefault3d',
    file: 'weapons/singlecannon_explosion.ogg'
  },
  FootLightHardSound: {
    cite: 'script:base/server/player.cs:136-140 (footfall.ogg, AudioClose3d), `FootHardSound` of `DefaultShape` and so of `Bot01Shape` (:662); the engine plays it for a footstep on a surface with no material sound (stock `Player::playFootstepSound`, tge:game/player.cc:3988-4010)',
    description: 'AudioClose3d',
    file: 'player/footfall.ogg'
  },
  FootLightShallowSplashSound: {
    cite: 'script:base/server/player.cs:151-155 (footfall.ogg, AudioClose3d), `FootShallowSound` of `DefaultShape` (:665); a step with water coverage under `footstepSplashHeight` (T-187, `water-sounds.ts`)',
    description: 'AudioClose3d',
    file: 'player/footfall.ogg'
  },
  FootLightUnderwaterSound: {
    cite: 'script:base/server/player.cs:161-165 (footfall.ogg, AudioClosest3d), `FootUnderwaterSound` of `DefaultShape` (:667); a left step fully under water (T-187, `water-sounds.ts`)',
    description: 'AudioClosest3d',
    file: 'player/footfall.ogg'
  },
  FootLightWadingSound: {
    cite: 'script:base/server/player.cs:156-160 (footfall.ogg, AudioClose3d), `FootWadingSound` of `DefaultShape` (:666); a step with water coverage from `footstepSplashHeight` to under 1 (T-187, `water-sounds.ts`)',
    description: 'AudioClose3d',
    file: 'player/footfall.ogg'
  },
  FootSoundDefault_G2: {
    cite: 'script:base/server/player.cs:126-130',
    description: 'AudioClosest3d',
    file: 'player/footfall_g2.ogg'
  },
  PlayerExplosionSound: {
    cite: 'script:base/server/player.cs:111-115',
    description: 'AudioClose3d',
    file: 'player/bot_explosion.ogg'
  },
  PlayerGR01: {
    cite: 'script:base/server/player.cs:215-218 (gr1.ogg, AudioClosest3d)',
    description: 'AudioClosest3d',
    file: 'player/gr1.ogg'
  },
  PlayerGR02: {
    cite: 'script:base/server/player.cs:220-223 (gr2.ogg, AudioClosest3d)',
    description: 'AudioClosest3d',
    file: 'player/gr2.ogg'
  },
  PlayerGR03: {
    cite: 'script:base/server/player.cs:225-228 (gr3.ogg, AudioClosest3d)',
    description: 'AudioClosest3d',
    file: 'player/gr3.ogg'
  },
  PlayerGR04: {
    cite: 'script:base/server/player.cs:230-233 (gr4.ogg, AudioClosest3d)',
    description: 'AudioClosest3d',
    file: 'player/gr4.ogg'
  },
  PlayerGR05: {
    cite: 'script:base/server/player.cs:235-238 (gr5.ogg, AudioClosest3d)',
    description: 'AudioClosest3d',
    file: 'player/gr5.ogg'
  },
  PlayerGR06: {
    cite: 'script:base/server/player.cs:240-243 (gr6.ogg, AudioClosest3d)',
    description: 'AudioClosest3d',
    file: 'player/gr6.ogg'
  },
  PlayerGR07: {
    cite: 'script:base/server/player.cs:245-248 (gr7.ogg, AudioClosest3d)',
    description: 'AudioClosest3d',
    file: 'player/gr7.ogg'
  },
  PlayerGR08: {
    cite: 'script:base/server/player.cs:250-253 (gr8.ogg, AudioClosest3d)',
    description: 'AudioClosest3d',
    file: 'player/gr8.ogg'
  },
  PlayerGRV201: {
    cite: 'script:base/server/player.cs:255-259',
    description: 'AudioClosest3d',
    file: 'player/gr1.ogg'
  },
  PlayerGRV202: {
    cite: 'script:base/server/player.cs:260-264',
    description: 'AudioClosest3d',
    file: 'player/grg202.ogg'
  },
  PlayerGRV203: {
    cite: 'script:base/server/player.cs:265-269',
    description: 'AudioClosest3d',
    file: 'player/grg203.ogg'
  },
  PlayerGRV204: {
    cite: 'script:base/server/player.cs:270-274',
    description: 'AudioClosest3d',
    file: 'player/gr4.ogg'
  },
  PlayerGRV205: {
    cite: 'script:base/server/player.cs:275-279',
    description: 'AudioClosest3d',
    file: 'player/grg205.ogg'
  },
  PlayerGRV206: {
    cite: 'script:base/server/player.cs:280-284',
    description: 'AudioClosest3d',
    file: 'player/gr6.ogg'
  },
  PlayerGRV207: {
    cite: 'script:base/server/player.cs:285-289',
    description: 'AudioClosest3d',
    file: 'player/grg207.ogg'
  },
  PlayerGRV208: {
    cite: 'script:base/server/player.cs:290-294',
    description: 'AudioClosest3d',
    file: 'player/grg208.ogg'
  },
  SFX_Dirigible: {
    cite: 'script:base/server/audioProfiles.cs:132-137 (rockets_loop.ogg, AudioActorHalfLooping3d; `volume = "0.5"` is not an AudioProfile field in stock TGE, `tge:audio/audioDataBlock.cc:410-415` has filename, description and preload, HYPOTHESIS the same in Botzin)',
    description: 'AudioActorHalfLooping3d',
    file: 'levels/rockets_loop.ogg'
  },
  ThunderCrash1Sound: {
    cite: 'script:base/server/environment.cs:21-25 (thunder1.ogg, AudioThunder3d), named by `LightningStorm.thunderSounds[0]` (:44)',
    description: 'AudioThunder3d',
    file: 'environment/thunder1.ogg'
  },
  ThunderCrash2Sound: {
    cite: 'script:base/server/environment.cs:26-30 (thunder2.ogg, AudioThunder3d), named by `LightningStorm.thunderSounds[1]` (:45)',
    description: 'AudioThunder3d',
    file: 'environment/thunder2.ogg'
  },
  ThunderCrash3Sound: {
    cite: 'script:base/server/environment.cs:31-35 (thunder3.ogg, AudioThunder3d), named by `LightningStorm.thunderSounds[2]` (:46)',
    description: 'AudioThunder3d',
    file: 'environment/thunder3.ogg'
  },
  ThunderCrash4Sound: {
    cite: 'script:base/server/environment.cs:36-40 (thunder4.ogg, AudioThunder3d), named by `LightningStorm.thunderSounds[3]` (:47)',
    description: 'AudioThunder3d',
    file: 'environment/thunder4.ogg'
  },
  WeaponUseSound: {
    cite: 'script:base/server/weapon.cs:1-5 (weapon_switch.ogg, AudioClose3d), played by `serverPlay3D(WeaponUseSound, %obj.getTransform())` at :52',
    description: 'AudioClose3d',
    file: 'weapons/weapon_switch.ogg'
  }
} as const satisfies Record<string, Profile>;

/** The original MVP table exposed to the existing sound audit. The match resolves every weapon through the same profiles. */
export const WEAPON_SOUNDS = {
  AssaultRifle: {
    explosion: IMPACT_SOUNDS.AssaultRifleExplosion,
    fire: FIRE_SOUNDS.AssaultRifle
  },
  SingleCannon: {
    explosion: IMPACT_SOUNDS.SingleCannonExplosion,
    fire: FIRE_SOUNDS.SingleCannon
  }
} as const;

/** The event kinds that name no weapon: their cues, or the reason the original plays nothing. */
export const FIXED_EVENT_SOUNDS = {
  boobyTrapExploded: {
    cues: [
      {
        anchor: 'explosion',
        cite: 'script:base/server/item.cs:228 (`%obj.setDamageState("Destroyed")` in `BoobyTrap::onPickup`; stock `ShapeBase::blowUp` makes `mDataBlock->explosion` at the object, tge:game/shapeBase.cc:1414-1450), `BoobyTrapExplosion.soundProfile` (:145); the sim reports the event before the radius damage (:234)',
        delayMs: 0,
        profile: 'BoobyTrapExplosionSound'
      }
    ]
  },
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
  combatFeedback: {
    cues: [],
    silent: 'PushDisplay only draws text (base/client/game.cs:56-59)'
  },
  damaged: {
    cues: [],
    silent:
      'script:base/server/player.cs:1313 playPain() plays `PainCrySound`, which no script defines (no datablock of that name exists in the decompiled scripts), so no sound'
  },
  destroyed: {
    cues: [],
    silent:
      "script:base/server/player.cs:556-580 (`BotG1Explosion`, the blowUp datablock of `Bot01Shape`) has no `soundProfile`, nor do `WeaponSubExplosion1/2` (fxdata.cs:1773-1784); the destroyed bot's sound is `PlayerExplosionSound`, scheduled by `Armor::onDisabled` (player.cs:1362), which the `killed` cue plays 1000 ms after the death (T-183)"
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
  teleportEffect: {
    cues: [
      {
        anchor: 'explosion',
        cite: 'script:base/server/fxdata.cs:2454-2462 (RespawnTeleportExplosion.delayMS=50, soundProfile). Explosion::processTick starts it when age exceeds delay, on the second 32 ms tick.',
        delayMs: 64,
        profile: 'GuidedTeleportExplosionSound'
      }
    ]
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
  Exclude<GameEvent['kind'], 'explosion' | 'gestureStarted' | 'shotFired'>,
  { readonly cues: readonly Cue[]; readonly silent?: string }
>;

/**
 * The cue of a bot's footstep (not an event: the client plays it when the bot's action thread passes a foot trigger,
 * `footsteps.ts`). `Player::playFootstepSound` plays `FootHardSound` at the player's transform when there is no water
 * and the surface has no material sound (`tge:game/player.cc:3988-4010`; no `MaterialPropertyMap` exists in the scripts, so
 * `mMPMIndex` stays -1 and `sound` stays -1, `player.cc:2092-2105`). `HYPOTHESIS`: the ray to the ground (2 m, terrain,
 * interior, vehicle) always hits while the thread plays a move sequence, since the sim only picks one with ground contact.
 * This is the dry step; a bot in water steps with the shallow, wading or underwater profile (T-187, `water-sounds.ts`
 * `footstepProfiles`).
 */
export const FOOTSTEP_CUE = {
  anchor: 'bot',
  cite: 'tge:game/player.cc:2062-2150 (updateActionThread, ghost only), :3988-4010 (playFootstepSound); script:base/server/player.cs:662 (FootHardSound = FootLightHardSound)',
  delayMs: 0,
  profile: 'FootLightHardSound'
} as const satisfies Cue;

/**
 * `Player::playGrAnimation` plays `"PlayerGR" @ %anim` on the bot for a data block of `generation` 1 (`player.cs:1409-1412`;
 * `PlayerGRV2<nn>` for generation 2, `:1410`. `Bot01Shape` is generation 1,
 * `player.cs:751`). `PlayerGR01`..`PlayerGR08` exist (`:215-254`); gestures 9 and 10 name no `AudioProfile`, so
 * `playAudio` finds none and nothing plays. `HYPOTHESIS`: stock `ShapeBase::playAudio` ignores a missing datablock.
 */
export const GESTURE_PROFILES = [
  'PlayerGR01',
  'PlayerGR02',
  'PlayerGR03',
  'PlayerGR04',
  'PlayerGR05',
  'PlayerGR06',
  'PlayerGR07',
  'PlayerGR08'
] as const satisfies readonly (keyof typeof PROFILES)[];

/** The G2 branch of Player::playGrAnimation (player.cs:1409-1412). */
const G2_GESTURE_PROFILES = [
  'PlayerGRV201',
  'PlayerGRV202',
  'PlayerGRV203',
  'PlayerGRV204',
  'PlayerGRV205',
  'PlayerGRV206',
  'PlayerGRV207',
  'PlayerGRV208'
] as const;

/** The cues one event starts; empty for an event the original plays nothing for, or a weapon with no table row. */
export const cuesFor = (
  event: GameEvent,
  underwater = false,
  generation = 1
): readonly Cue[] => {
  if (event.kind === 'shotFired') {
    const cue = namedBlock(FIRE_SOUNDS, event.weaponId);
    return cue === undefined ? [] : [{ anchor: 'bot', delayMs: 0, ...cue }];
  }
  if (event.kind === 'explosion') {
    const cue = namedBlock(
      IMPACT_SOUNDS,
      impactBlock(event.weaponId, underwater)
    );
    return cue === undefined
      ? []
      : [{ anchor: 'explosion', delayMs: 0, ...cue }];
  }

  if (event.kind === 'gestureStarted') {
    const profile = (generation === 2 ? G2_GESTURE_PROFILES : GESTURE_PROFILES)[
      event.number - 1
    ];

    return profile === undefined
      ? []
      : [
          {
            anchor: 'bot',
            cite: 'script:base/server/player.cs:1401-1412 (`playAudio(0, "PlayerGR" @ %anim)` after `setActionThread`), reached by `serverCmdPlayGr` (`game.cs:1175`)',
            delayMs: 0,
            profile
          }
        ];
  }

  return FIXED_EVENT_SOUNDS[event.kind].cues;
};
