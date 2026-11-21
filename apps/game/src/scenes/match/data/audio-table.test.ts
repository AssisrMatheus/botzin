import type { GameEvent } from '@botzin/snapshot/types';

import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  cuesFor,
  DESCRIPTIONS,
  FIXED_EVENT_SOUNDS,
  FOOTSTEP_CUE,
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
      normal: [0, 0, 1],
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
    expect(
      cuesFor({ botId: 1, killerClient: 0, kind: 'killed', victimClient: 1 })
    ).toEqual([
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
      {
        amount: 5,
        botId: 1,
        damageKind: 'direct',
        damageType: 'x',
        kind: 'damaged'
      },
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

  test('T-142: a booby trap explosion starts BoobyTrapExplosionSound at the item, 3D AudioDefault3d, at once', () => {
    expect(
      cuesFor({ itemId: 900, kind: 'boobyTrapExploded', position })
    ).toEqual([
      expect.objectContaining({
        anchor: 'explosion',
        delayMs: 0,
        profile: 'BoobyTrapExplosionSound'
      })
    ]);
    expect(PROFILES.BoobyTrapExplosionSound.description).toBe('AudioDefault3d');
    expect(PROFILES.BoobyTrapExplosionSound.file).toBe(
      'weapons/singlecannon_explosion.ogg'
    );
  });

  test('T-142: a footstep is FootLightHardSound, 3D AudioClose3d, on the bot', () => {
    expect(FOOTSTEP_CUE).toMatchObject({
      anchor: 'bot',
      delayMs: 0,
      profile: 'FootLightHardSound'
    });
    expect(PROFILES.FootLightHardSound.file).toBe('player/footfall.ogg');
    expect(PROFILES.FootLightHardSound.description).toBe('AudioClose3d');
  });

  test('T-150: equipping a weapon starts WeaponUseSound on the bot, 3D AudioClose3d, at once', () => {
    expect(
      cuesFor({ botId: 2, kind: 'weaponEquipped', weaponId: 'SingleCannon' })
    ).toEqual([
      expect.objectContaining({
        anchor: 'bot',
        delayMs: 0,
        profile: 'WeaponUseSound'
      })
    ]);
    expect(PROFILES.WeaponUseSound.file).toBe('weapons/weapon_switch.ogg');
    expect(PROFILES.WeaponUseSound.description).toBe('AudioClose3d');
    expect(PROFILES.WeaponUseSound.cite).toContain('weapon.cs:1-5');
  });
});

const SCRIPTS = join(
  import.meta.dir,
  '../../../../../../work/scripts/decompiled/base/server'
);
const scriptsPresent = existsSync(join(SCRIPTS, 'weapon.cs'));

describe.skipIf(!scriptsPresent)(
  'T-150: the sounds SingleCannon plays, from the scripts',
  () => {
    const cannon = scriptsPresent
      ? readFileSync(join(SCRIPTS, 'weapons/singlecannon.cs'), 'utf8')
      : '';
    const weapon = scriptsPresent
      ? readFileSync(join(SCRIPTS, 'weapon.cs'), 'utf8')
      : '';

    test('only the Fire state names a sound (stateSound["4"]); the dry-fire state and every other state are silent', () => {
      const sounds = [
        ...cannon.matchAll(/stateSound\["(\d+)"\] = (\w+);/g)
      ].map((match) => [match[1], match[2]]);

      expect(sounds).toEqual([['4', 'SingleCannonFireSound']]);
      expect(cannon).toContain('stateName["4"] = "Fire"');
      // `SingleCannonFireEmptySound` is declared and no state uses it (the NoAmmo and DryFire states have no `stateSound`).
      expect(cannon).toContain('AudioProfile(SingleCannonFireEmptySound)');
      expect(cannon.match(/SingleCannonFireEmptySound/g)).toHaveLength(1);
    });

    test('the projectile has no flight loop and the datablocks name one explosion sound, the same for the water explosion', () => {
      expect(cannon).not.toMatch(/ProjectileData[\s\S]*sound\s*=/);
      expect(
        [...cannon.matchAll(/soundProfile = (\w+);/g)].map((match) => match[1])
      ).toEqual(['SingleCannonExplosionSound', 'SingleCannonExplosionSound']);
      expect(WEAPON_SOUNDS.SingleCannon.explosion.profile).toBe(
        'SingleCannonExplosionSound'
      );
    });

    test('Weapon::onUse plays WeaponUseSound only when the image it mounts is not the mounted one, then mounts', () => {
      expect(weapon).toContain('datablock AudioProfile(WeaponUseSound)');
      expect(weapon).toMatch(
        /if \(%obj\.getMountedImage\("0"\) != %data\.image\.getId\(\)\) \{\s*serverPlay3D\(WeaponUseSound, %obj\.getTransform\(\)\);\s*%obj\.mountImage\(%data\.image, "0"\);/
      );
    });
  }
);

describe('gesture sounds (player.cs:1401-1412, 215-254)', () => {
  test('G2 gestures resolve the original profile before the shared samples for gestures 1, 4 and 6', () => {
    const names = [
      'gr1',
      'grg202',
      'grg203',
      'gr4',
      'grg205',
      'gr6',
      'grg207',
      'grg208'
    ];
    for (const [index, name] of names.entries()) {
      const [cue] = cuesFor(
        { botId: 7, kind: 'gestureStarted', number: index + 1 },
        false,
        2
      );
      expect(String(cue?.profile)).toBe(`PlayerGRV20${String(index + 1)}`);
      if (!cue) throw new Error('missing gesture');
      const file: string = PROFILES[cue.profile].file;
      expect(file).toBe(`player/${name}.ogg`);
    }
    expect(
      cuesFor({ botId: 7, kind: 'gestureStarted', number: 9 }, false, 2)
    ).toEqual([]);
  });

  test('gestures 1 to 8 play PlayerGR0n on the bot as a closest 3D sound; 9 and 10 name no profile', () => {
    for (let number = 1; number <= 8; number++) {
      const [cue] = cuesFor({ botId: 4, kind: 'gestureStarted', number });

      expect(cue).toMatchObject({
        anchor: 'bot',
        delayMs: 0,
        profile: `PlayerGR0${String(number)}`
      });
      const file: string = PROFILES[cue?.profile ?? 'PlayerGR01'].file;

      expect(file).toBe(`player/gr${String(number)}.ogg`);
    }
    for (const number of [0, 9, 10]) {
      expect(cuesFor({ botId: 4, kind: 'gestureStarted', number })).toEqual([]);
    }
    expect(DESCRIPTIONS.AudioClosest3d).toMatchObject({
      maxDistance: 15,
      referenceDistance: 5
    });
  });
});
