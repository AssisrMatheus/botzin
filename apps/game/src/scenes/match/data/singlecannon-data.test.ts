// T-150: every datablock value the effects use equals the decompiled script's (`work/scripts/decompiled/base/server`), with
// the stock constructor's default for a field the script leaves out. Skipped when the decompiled scripts are not on disk
// (spec: docs/specs/release/versions.md#static-release-staging: they are not committed). A value that differs here is a bug in `datablocks.ts`, never in the test.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type {
  DebrisBlock,
  EmitterBlock,
  ExplosionBlock,
  ParticleBlock,
  ProjectileBlock,
  SplashBlock
} from './datablocks.ts';

import {
  DEBRIS,
  DEBRIS_SHAPE_DIRS,
  EMITTERS,
  EXPLOSIONS,
  PARTICLES,
  PROJECTILES,
  SPLASHES
} from './datablocks.ts';

const ROOT = join(import.meta.dir, '../../../../../..');
const SERVER = join(ROOT, 'work/scripts/decompiled/base/server');
const present = existsSync(join(SERVER, 'fxdata.cs'));
/** The script file each explosion datablock lives in (T-183 adds the bot's and the booby trap's). */
const EXPLOSION_FILES: Readonly<Record<string, string>> = {
  BoobyTrapExplosion: 'item.cs',
  BotG1Explosion: 'player.cs',
  BotG2Explosion: 'player.cs',
  SingleCannonExplosion: 'weapons/singlecannon.cs',
  SingleCannonWaterExplosion: 'weapons/singlecannon.cs'
};
const fx = present ? readFileSync(join(SERVER, 'fxdata.cs'), 'utf8') : '';
const cannon = present
  ? readFileSync(join(SERVER, 'weapons/singlecannon.cs'), 'utf8')
  : '';
/** The script file a particle or emitter block is cited to: the bot's water ones (T-184) are `player.cs`, the rest `fxdata.cs`. */
const fileOf = (cite: string) =>
  cite.startsWith('script:base/server/player.cs') ? 'player.cs' : 'fxdata.cs';
/** The text of a script under the decompiled server folder, or none when they are absent. */
const scriptText = (file: string) =>
  present ? readFileSync(join(SERVER, file), 'utf8') : '';

/** The fields of `datablock <type>(<name>) { ... };`, `colors["0"]`-style keys kept whole. */
const fields = (text: string, type: string, name: string) => {
  const start = text.indexOf(`datablock ${type}(${name}) {`);
  const end = text.indexOf('\n};', start);
  const found = new Map<string, string>();

  for (const match of text
    .slice(start, end)
    .matchAll(/^\s+([\w"[\]]+)\s*=\s*"?([^";]*)"?;/gm)) {
    found.set(match[1] ?? '', (match[2] ?? '').trim());
  }

  return { found, line: text.slice(0, start).split('\n').length };
};

/** A number list. */
const list = (value: string | undefined, fallback: number[]) =>
  value === undefined ? fallback : value.split(/\s+/).map(Number);

/** A number, or the default (`-0.0` is the number 0: adding 0 drops the sign). */
const num = (value: string | undefined, fallback: number) =>
  value === undefined ? fallback : Number(value) + 0;

describe.skipIf(!present)('the particle datablocks equal fxdata.cs', () => {
  for (const [name, block] of Object.entries<ParticleBlock>(PARTICLES)) {
    test(name, () => {
      const { found, line } = fields(
        scriptText(fileOf(block.cite)),
        'ParticleData',
        name
      );
      const data = block.data;
      /** The datablock's `key["i"]` fields, by index. */
      const keyed = (key: string, count: number) =>
        Array.from({ length: count }, (_, index) =>
          found.get(`${key}["${String(index)}"]`)
        );

      expect(block.cite).toBe(
        `script:base/server/${fileOf(block.cite)}:${String(line)}`
      );
      expect(data.colors as readonly (readonly number[])[]).toEqual(
        keyed('colors', 4).map((value) => list(value, [1, 1, 1, 1]))
      );
      expect(data.sizes).toEqual(keyed('sizes', 4).map((v) => num(v, 1)));
      expect(data.times).toEqual(
        keyed('times', 4).map((v, index) => num(v, [0, 1, 2, 2][index] ?? 0))
      );
      expect(data.constantAcceleration).toBe(
        num(found.get('constantAcceleration'), 0)
      );
      // `dragCoefficient` only: the script's `dragCoeffiecient` is not an engine field.
      expect(data.dragCoefficient).toBe(num(found.get('dragCoefficient'), 0));
      expect(data.gravityCoefficient).toBe(
        num(found.get('gravityCoefficient'), 0)
      );
      expect(data.inheritedVelFactor).toBe(
        num(found.get('inheritedVelFactor'), 0)
      );
      expect(data.lifetimeMs).toBe(num(found.get('lifetimeMS'), 1000));
      expect(data.lifetimeVarianceMs).toBe(
        num(found.get('lifetimeVarianceMS'), 0)
      );
      expect(data.spinRandomMax).toBe(num(found.get('spinRandomMax'), 0));
      expect(data.spinRandomMin).toBe(num(found.get('spinRandomMin'), 0));
      expect(data.spinSpeed).toBe(num(found.get('spinSpeed'), 0));
      expect(data.windCoefficient).toBe(num(found.get('windCoefficient'), 1));
      expect(block.useInverseAlpha).toBe(found.get('useInvAlpha') === '1');
      expect(block.texture).toBe(
        found.get('textureName')?.split('/').pop() ?? null
      );
    });
  }
});

describe.skipIf(!present)('the emitter datablocks equal fxdata.cs', () => {
  for (const [name, block] of Object.entries<EmitterBlock>(EMITTERS)) {
    test(name, () => {
      const { found, line } = fields(
        scriptText(fileOf(block.cite)),
        'ParticleEmitterData',
        name
      );
      const data = block.data;

      expect(block.cite).toBe(
        `script:base/server/${fileOf(block.cite)}:${String(line)}`
      );
      expect(data.ejectionOffset).toBe(num(found.get('ejectionOffset'), 0));
      expect(data.ejectionPeriodMs).toBe(
        num(found.get('ejectionPeriodMS'), 100)
      );
      expect(data.ejectionVelocity).toBe(num(found.get('ejectionVelocity'), 2));
      expect(data.lifetimeMs).toBe(num(found.get('lifetimeMS'), 0));
      expect(data.lifetimeVarianceMs).toBe(
        num(found.get('lifetimeVarianceMS'), 0)
      );
      // `overrideAdvance` only: the script's `overrideAdvances` is not an engine field.
      expect(data.overrideAdvance).toBe(found.get('overrideAdvance') === '1');
      expect(data.periodVarianceMs).toBe(num(found.get('periodVarianceMS'), 0));
      expect(data.phiReferenceVel).toBe(num(found.get('phiReferenceVel'), 0));
      expect(data.phiVariance).toBe(num(found.get('phiVariance'), 360));
      expect(data.thetaMax).toBe(num(found.get('thetaMax'), 90));
      expect(data.thetaMin).toBe(num(found.get('thetaMin'), 0));
      expect(data.velocityVariance).toBe(num(found.get('velocityVariance'), 1));
      expect(block.orientParticles).toBe(found.get('orientParticles') === '1');
      expect(block.particles).toBe(
        found.get('particles')?.replace(/"/g, '') ?? ''
      );
      expect(Object.hasOwn(PARTICLES, block.particles)).toBe(true);
    });
  }
});

describe.skipIf(!present)('the explosion datablocks equal the scripts', () => {
  for (const [name, block] of Object.entries<ExplosionBlock>(EXPLOSIONS)) {
    test(name, () => {
      const file = EXPLOSION_FILES[name] ?? 'fxdata.cs';
      const { found, line } = fields(scriptText(file), 'ExplosionData', name);
      const data = block.data;
      /** The datablock's `key["i"]` fields that exist, by index. */
      const indexed = (key: string) =>
        Array.from({ length: 8 }, (_, index) =>
          found.get(`${key}["${String(index)}"]`)
        ).filter((value): value is string => value !== undefined);

      expect(block.cite).toBe(`script:base/server/${file}:${String(line)}`);
      expect(data.emitters).toEqual(indexed('emitter'));
      expect(data.subExplosions).toEqual(indexed('subExplosion'));
      expect(data.explosionShape).toBe(
        found.get('explosionShape')?.split('/').pop() ?? null
      );
      expect(data.playSpeed).toBe(num(found.get('playSpeed'), 1));
      expect(data.lifetimeMs).toBe(num(found.get('lifetimeMS'), 1000));
      expect(data.lifetimeVarianceMs).toBe(
        num(found.get('lifetimeVariance'), 0)
      );
      expect(data.delayMs).toBe(num(found.get('delayMS'), 0));
      expect(data.delayVarianceMs).toBe(num(found.get('delayVariance'), 0));
      expect(data.offset).toBe(num(found.get('offset'), 0));
      expect(data.particleDensity).toBe(num(found.get('particleDensity'), 10));
      expect(data.particleRadius).toBe(num(found.get('particleRadius'), 1));
      expect(data.particleEmitter).toBe(found.get('particleEmitter') ?? null);
      expect(data.soundProfile).toBe(found.get('soundProfile') ?? null);
      expect(data.debris).toBe(found.get('Debris') ?? null);
      expect(data.debrisNum).toBe(num(found.get('debrisNum'), 1));
      expect(data.debrisNumVariance).toBe(
        num(found.get('debrisNumVariance'), 0)
      );
      expect(data.debrisThetaMin).toBe(num(found.get('debrisThetaMin'), 0));
      expect(data.debrisThetaMax).toBe(num(found.get('debrisThetaMax'), 90));
      expect(data.debrisPhiMin).toBe(num(found.get('debrisPhiMin'), 0));
      expect(data.debrisPhiMax).toBe(num(found.get('debrisPhiMax'), 360));
      expect(data.debrisVelocity).toBe(num(found.get('debrisVelocity'), 2));
      expect(data.debrisVelocityVariance).toBe(
        num(found.get('debrisVelocityVariance'), 0)
      );
      expect(data.shake).toEqual({
        amp: list(found.get('camShakeAmp'), [1, 1, 1]),
        duration: num(found.get('camShakeDuration'), 1.5),
        enabled: found.get('shakeCamera') === '1',
        falloff: num(found.get('camShakeFalloff'), 10),
        freq: list(found.get('camShakeFreq'), [10, 10, 10]),
        radius: num(found.get('camShakeRadius'), 10)
      });
      expect(data.light).toEqual({
        endColor: list(found.get('lightEndColor'), [0, 0, 0]),
        endRadius: num(found.get('lightEndRadius'), 0),
        startColor: list(found.get('lightStartColor'), [0, 0, 0]),
        startRadius: num(found.get('lightStartRadius'), 0)
      });
      expect(data.times).toEqual(
        Array.from({ length: 3 }, (_, i) =>
          num(found.get(`times["${String(i)}"]`), 1)
        )
      );
      expect(data.sizes).toEqual(
        Array.from({ length: 3 }, (_, i) =>
          list(found.get(`sizes["${String(i)}"]`), [1, 1, 1])
        )
      );
    });
  }
});

describe.skipIf(!present)(
  'debris, splash and projectile equal the scripts',
  () => {
    for (const [name, block] of Object.entries<DebrisBlock>(DEBRIS)) {
      test(name, () => {
        const { found } = fields(fx, 'DebrisData', name);
        const data = block.data;

        expect(found.get('shapeFile')?.split('/').at(-2)).toBe(
          DEBRIS_SHAPE_DIRS[name as keyof typeof DEBRIS_SHAPE_DIRS]
        );
        expect(data.shapeFile).toBe(
          found.get('shapeFile')?.split('/').pop() ?? ''
        );
        expect([...data.emitters]).toEqual([
          found.get('emitters')?.replace(/"/g, '') ?? ''
        ]);
        expect(data.explosion).toBe(found.get('Explosion') ?? '');
        for (const key of [
          'elasticity',
          'friction',
          'numBounces',
          'bounceVariance',
          'minSpinSpeed',
          'maxSpinSpeed',
          'lifetime',
          'lifetimeVariance',
          'velocity',
          'velocityVariance',
          'baseRadius',
          'gravModifier',
          'terminalVelocity'
        ] as const) {
          expect(data[key]).toBe(Number(found.get(key)));
        }
        for (const key of [
          'explodeOnMaxBounce',
          'staticOnMaxBounce',
          'fade',
          'useRadiusMass',
          'ignoreWater'
        ] as const) {
          expect(data[key]).toBe(found.get(key) === '1');
        }
      });
    }

    test('WeaponSplash1', () => {
      const { found } = fields(fx, 'SplashData', 'WeaponSplash1');
      const data: SplashBlock['data'] = SPLASHES.WeaponSplash1.data;

      expect(data.numSegments).toBe(Number(found.get('numSegments')));
      expect(data.ejectionFreq).toBe(Number(found.get('ejectionFreq')));
      expect(data.ejectionAngle).toBe(Number(found.get('ejectionAngle')));
      expect(data.ringLifetime).toBe(Number(found.get('ringLifetime')));
      expect(data.lifetimeMs).toBe(Number(found.get('lifetimeMS')));
      expect(data.velocity).toBe(Number(found.get('velocity')));
      expect(data.startRadius).toBe(Number(found.get('startRadius')));
      expect(data.acceleration).toBe(Number(found.get('acceleration')));
      expect(data.texWrap).toBe(Number(found.get('texWrap')));
      expect(data.texture).toBe(found.get('Texture')?.split('/').pop() ?? '');
      expect([...data.emitters]).toEqual([
        found.get('emitter["0"]') ?? '',
        found.get('emitter["1"]') ?? ''
      ]);
      expect(data.colors).toEqual(
        [0, 1, 2, 3].map((i) => list(found.get(`colors["${String(i)}"]`), []))
      );
      expect(data.times).toEqual(
        [0, 1, 2, 3].map((i) => Number(found.get(`times["${String(i)}"]`)))
      );
    });

    test('SingleCannonProjectile', () => {
      const { found } = fields(
        cannon,
        'ProjectileData',
        'SingleCannonProjectile'
      );
      const data: ProjectileBlock['data'] =
        PROJECTILES.SingleCannonProjectile.data;

      expect(data.shape).toBe(
        found.get('projectileShapeName')?.split('/').pop() ?? ''
      );
      expect(data.explosion).toBe(found.get('Explosion') ?? '');
      expect(data.underwaterExplosion).toBe(
        found.get('underwaterExplosion') ?? ''
      );
      expect(data.particleEmitter).toBe(found.get('particleEmitter') ?? '');
      expect(data.particleWaterEmitter).toBe(
        found.get('particleWaterEmitter') ?? ''
      );
      expect(data.splash).toBe(found.get('Splash') ?? '');
      expect(data.lifetimeMs).toBe(Number(found.get('lifetime')));
      expect(data.fadeDelayMs).toBe(Number(found.get('fadeDelay')));
      expect(data.hasLight).toBe(found.get('hasLight') === '1');
      expect(data.lightRadius).toBe(Number(found.get('lightRadius')));
      expect(data.lightColor).toEqual(list(found.get('lightColor'), []));
      expect(data.hasWaterLight).toBe(found.get('hasWaterLight') === '1');
      expect(data.waterLightColor).toEqual(
        list(found.get('waterLightColor'), [])
      );
    });
  }
);

describe('the values the oracle names', () => {
  const main = EXPLOSIONS.SingleCannonExplosion.data;

  test('the explosion: shockwave shape, 6 1 6 scale, density 75 in radius 2, 6 +- 2 debris, light 6 to 3', () => {
    expect(main.explosionShape).toBe('shockwave.dts');
    expect(main.sizes[0]).toEqual([6, 1, 6]);
    expect(main.playSpeed).toBe(2);
    expect(main.lifetimeMs).toBe(1200);
    expect(main.particleDensity).toBe(75);
    expect(main.particleRadius).toBe(2);
    expect(main.emitters).toEqual([
      'WeaponExplosionSmokeEmitter8',
      'WeaponExplosionSmokeEmitter3',
      'WeaponExplosionSparkEmitter2'
    ]);
    expect(main.subExplosions).toEqual([
      'WeaponSubExplosion3',
      'WeaponSubExplosion4'
    ]);
    expect(main.debrisNum).toBe(6);
    expect(main.debrisNumVariance).toBe(2);
    expect(main.light).toEqual({
      endColor: [0, 0, 0],
      endRadius: 3,
      startColor: [0.5, 0.5, 0],
      startRadius: 6
    });
    expect(main.shake).toMatchObject({
      duration: 0.5,
      enabled: true,
      radius: 10
    });
  });

  test('the water explosion: no shape, density 375, shake 3 amplitude for 1.3 s over 20', () => {
    const water = EXPLOSIONS.SingleCannonWaterExplosion.data;

    expect(water.explosionShape).toBeNull();
    expect(water.particleDensity).toBe(375);
    expect(water.shake).toMatchObject({
      amp: [3, 3, 3],
      duration: 1.3,
      radius: 20
    });
    expect(water.light.startColor).toEqual([0, 0.5, 0.5]);
  });

  test('the projectile: light radius 4, colour 0.5 0.5 0.25, water colour 0 0.5 0.5, flight time 15 s', () => {
    const data = PROJECTILES.SingleCannonProjectile.data;

    expect(data.lightRadius).toBe(4);
    expect(data.lightColor).toEqual([0.5, 0.5, 0.25]);
    expect(data.waterLightColor).toEqual([0, 0.5, 0.5]);
    expect(data.lifetimeMs).toBe(15_000);
  });
});
