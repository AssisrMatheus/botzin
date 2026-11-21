// spec: docs/specs/game/engine/effects.md#kits-and-triggers
import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { readDatablocks } from '../../../render-kit/stack/features/emissive/emissive-scan.ts';
import { cuesFor } from './audio-table.ts';
import { DEBRIS, EMITTERS, EXPLOSIONS, PARTICLES } from './datablocks.ts';
import { projectileShapeOf } from './image-animation-table.ts';
import {
  WEAPON_DEBRIS,
  WEAPON_EMITTERS,
  WEAPON_EXPLOSIONS,
  WEAPON_PARTICLES
} from './weapon-effect-blocks.ts';
import {
  FLIGHT_SOUNDS,
  impactBlock,
  namedBlock,
  WEAPON_PROFILES,
  WEAPON_PROJECTILES
} from './weapon-presentation.ts';

const originals = join(import.meta.dir, '../../../../../../originals');
const blocks = readDatablocks(join(originals, 'scripts/decompiled/base'));
const explosions = { ...EXPLOSIONS, ...WEAPON_EXPLOSIONS };
const emitters = { ...EMITTERS, ...WEAPON_EMITTERS };
const particles = { ...PARTICLES, ...WEAPON_PARTICLES };
const debris = { ...DEBRIS, ...WEAPON_DEBRIS };
const scripts = new Map(blocks.map((block) => [block.name, block]));
const weapons = blocks.filter((block) =>
  block.evidence.replaceAll('\\', '/').includes('/weapons/')
);
const point = [0, 0, 0] as const;

test('each original projectile resolves its trail, splash, flight sound and both impact paths', () => {
  const projectiles = weapons.filter((block) =>
    block.kind.endsWith('ProjectileData')
  );
  expect(projectiles).toHaveLength(Object.keys(WEAPON_PROJECTILES).length);
  for (const { fields, name } of projectiles) {
    const id = name.endsWith('SubProjectile')
      ? name
      : name.replace(/Projectile$/u, '');
    const row = namedBlock(WEAPON_PROJECTILES, id);
    expect(projectileShapeOf(id)).toBe(
      fields.projectileshapename
        ?.replace('~/data/shapes/', '')
        .replace(/\.dts$/u, '')
    );
    expect<string | undefined>(row?.dry).toBe(fields.particleemitter ?? '');
    expect<string | undefined>(row?.wet).toBe(
      fields.particlewateremitter ?? ''
    );
    expect<string | undefined>(row?.splash).toBe(fields.splash ?? '');
    expect<string | undefined>(namedBlock(FLIGHT_SOUNDS, id)).toBe(
      fields.sound
    );
    for (const wet of [false, true]) {
      const impact = wet
        ? (fields.underwaterexplosion ?? fields.explosion ?? '')
        : (fields.explosion ?? '');
      expect<string>(impactBlock(id, wet)).toBe(impact);
      if (impact !== '') expect(Object.hasOwn(explosions, impact)).toBe(true);
      const sound = scripts.get(impact)?.fields.soundprofile;
      const cues = cuesFor(
        { kind: 'explosion', normal: point, position: point, weaponId: id },
        wet
      );
      expect<string[]>(cues.map((cue) => cue.profile)).toEqual(
        sound === undefined ? [] : [sound]
      );
    }
  }
});

test('every image Fire state and the scripted DecoyProducer fire use their original audio files and descriptions', () => {
  for (const { fields, name } of weapons.filter(
    (block) => block.kind === 'ShapeBaseImageData'
  )) {
    const weaponId = name.replace(/Image$/u, '');
    // DecoyProducerImage::onFire plays the cue before testing placement (decoyproducer.cs:212).
    const sound =
      fields['statesound[4]'] ??
      (weaponId === 'DecoyProducer' ? 'DecoyProducerFireSound' : undefined);
    expect<string[]>(
      cuesFor({ botId: 1, kind: 'shotFired', weaponId }).map(
        (cue) => cue.profile
      )
    ).toEqual(sound ? [sound] : []);
  }
  for (const [name, profile] of Object.entries(WEAPON_PROFILES)) {
    const fields = scripts.get(name)?.fields;
    const source = fields?.filename?.replace('~/data/sound/', '');
    expect<string | undefined>(profile.file).toBe(
      source?.replace(/\.wav$/u, '.ogg')
    );
    expect<string | undefined>(profile.description).toBe(fields?.description);
    expect(
      existsSync(join(originals, 'game/base/data/sound', source ?? ''))
    ).toBe(true);
  }
});

test('weapon explosions resolve inherited bursts, sub-explosions and debris; all emitter particles have original textures', () => {
  for (const [name, { data }] of Object.entries(WEAPON_EXPLOSIONS)) {
    const fields = scripts.get(name)?.fields;
    expect(fields).toBeDefined();
    /** The consecutive Torque array fields set on an inherited datablock. */
    const indexed = (key: string) =>
      Array.from(
        { length: 8 },
        (_, index) => fields?.[`${key}[${String(index)}]`]
      ).filter(Boolean);
    expect<readonly (string | undefined)[]>(data.emitters).toEqual(
      indexed('emitter')
    );
    expect<readonly (string | undefined)[]>(data.subExplosions).toEqual(
      indexed('subexplosion')
    );
    expect<null | string>(data.debris).toBe(fields?.debris ?? null);
    expect<null | string>(data.particleEmitter).toBe(
      fields?.particleemitter ?? null
    );
    expect<number>(data.particleDensity).toBe(
      Number(fields?.particledensity ?? 10)
    );
    for (const sub of data.subExplosions)
      expect(Object.hasOwn(explosions, sub)).toBe(true);
    for (const emitter of data.emitters)
      expect(Object.hasOwn(emitters, emitter)).toBe(true);
    if (data.particleEmitter)
      expect(Object.hasOwn(emitters, data.particleEmitter)).toBe(true);
    if (data.debris) expect(Object.hasOwn(debris, data.debris)).toBe(true);
  }
  for (const [name, block] of Object.entries(WEAPON_EMITTERS)) {
    expect<string | undefined>(block.particles).toBe(
      scripts.get(name)?.fields.particles
    );
    const field = scripts.get(block.particles)?.fields.texturename;
    const texture = particles[block.particles].texture;
    const path = texture.includes('/')
      ? texture
      : `shapes/particles/${texture}`;
    expect(field).toBe(`~/data/${path}`);
  }
});

test('spawnTeleportEffect plays the delayed 3D profile separately for each transform', () => {
  expect(cuesFor({ kind: 'teleportEffect', position: point })).toMatchObject([
    {
      anchor: 'explosion',
      delayMs: 64,
      profile: 'GuidedTeleportExplosionSound'
    }
  ]);
});
