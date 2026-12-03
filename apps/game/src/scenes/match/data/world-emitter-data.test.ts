// T-225: the world emitters' datablocks are read from the content, with no per-emitter constant: every value equals the
// decompiled script's (`work/scripts/decompiled/base/server/chimneyfire.cs`, skipped when it is not on disk, spec: docs/specs/release/versions.md#static-release-staging),
// or the stock constructor's default for a field the script leaves out (`particleEngine.cc:137`, `:456`).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { clientLifetime } from '../singlecannon-effects.ts';
import { readWorldEmitters, WorldEmitterError } from './world-emitter-data.ts';

const ROOT = join(import.meta.dir, '../../../../../..');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
const SCRIPT = join(ROOT, 'work/scripts/decompiled/base/server/chimneyfire.cs');
const content: unknown = JSON.parse(readFileSync(CONTENT, 'utf8'));
const scriptPresent = existsSync(SCRIPT);
const script = scriptPresent ? readFileSync(SCRIPT, 'utf8') : '';

/** A map's emitters, which must read. */
const emittersOf = (mapId: string) => {
  const read = readWorldEmitters(content, mapId);

  if (read instanceof Error) throw read;

  return read;
};

/** The fields of `datablock <type>(<name>) { ... };` in the script, `colors["0"]`-style keys kept whole. */
const scriptFields = (type: string, name: string) => {
  const start = script.indexOf(`datablock ${type}(${name})`);
  const end = script.indexOf('\n};', start);
  const found = new Map<string, string>();

  for (const match of script
    .slice(start, end)
    .matchAll(/^\s+([\w"[\]]+)\s*=\s*"?([^";]*)"?;/gm)) {
    found.set((match[1] ?? '').toLowerCase(), (match[2] ?? '').trim());
  }

  return found;
};

describe('the maps that place emitters (counts from the missions)', () => {
  test.each([
    ['world_1', 0, 0],
    ['iceland', 0, 0],
    ['Islands', 0, 0],
    ['deadcolony', 0, 0],
    ['world_3', 10, 1],
    ['world_4', 5, 2],
    ['world_5', 5, 2],
    ['swamp', 4, 1],
    ['metalworld_2', 4, 1]
  ] as const)(
    '%s has %d nodes over %d emitter datablocks',
    (map, nodes, blocks) => {
      const read = emittersOf(map);

      expect(read.nodes).toHaveLength(nodes);
      expect(read.blocks).toHaveLength(blocks);
    }
  );

  test('a map the content does not have is an error', () => {
    expect(readWorldEmitters(content, 'nowhere')).toBeInstanceOf(
      WorldEmitterError
    );
  });
});

describe('swampSmoke and swampSmokeEmitter (chimneyfire.cs:101-135)', () => {
  const [block] = emittersOf('swamp').blocks;

  test('the emitter fields are the script values, the rest the stock defaults', () => {
    expect(block?.name).toBe('swampSmokeEmitter');
    expect(block?.emitter).toMatchObject({
      ejectionOffset: 100,
      ejectionPeriodMs: 190,
      ejectionVelocity: 2,
      lifetimeMs: 0,
      lifetimeVarianceMs: 0,
      overrideAdvance: false,
      periodVarianceMs: 2,
      phiReferenceVel: 0,
      phiVariance: 360,
      thetaMax: 25,
      thetaMin: 0,
      velocityVariance: 0
    });
  });

  test('the particle: three keys, the fourth the stock default, lifetimes as the client holds them', () => {
    expect(block?.emitter.particle).toEqual({
      colors: [
        [0.5, 0.5, 0.5, 0.1],
        [0.5, 0.5, 0.5, 0.08],
        [0.5, 0.5, 0.5, 0],
        [1, 1, 1, 1]
      ],
      constantAcceleration: 0,
      // `dragCoeffiecient = "0"` is not a field of the engine's table: the default stays.
      dragCoefficient: 0,
      gravityCoefficient: -0.3,
      inheritedVelFactor: 0,
      lifetimeMs: 6976,
      lifetimeVarianceMs: 224,
      sizes: [30, 40, 50, 1],
      spinRandomMax: 0,
      spinRandomMin: 0,
      spinSpeed: 0,
      times: [0, 0.5, 1, 2],
      windCoefficient: 1
    });
    expect(block?.texture).toBe('smoke');
    expect(block?.useInverseAlpha).toBe(false);
  });
});

describe.skipIf(!scriptPresent)('every value equals the script', () => {
  const blockNames = [
    ['VolcanoSmokeEmitter', 'world_4'],
    ['MagmaSmokeEmitter', 'world_4'],
    ['AcidSmokeEmitter', 'world_5'],
    ['swampSmokeEmitter', 'swamp'],
    ['BubblesEmitter', 'world_3']
  ] as const;

  test.each(blockNames)('%s', (name, map) => {
    const block = emittersOf(map).blocks.find((found) => found.name === name);

    expect(block).toBeDefined();

    const emitter = scriptFields('ParticleEmitterData', name);
    const particles = emitter.get('particles') ?? '';
    const particle = scriptFields('ParticleData', particles);
    /** A number field of the script datablock, or the stock default. */
    const number = (
      fields: Map<string, string>,
      key: string,
      fallback: number
    ) => {
      const text = fields.get(key.toLowerCase());

      return text === undefined ? fallback : Number(text);
    };
    const data = block?.emitter;

    expect(data?.ejectionPeriodMs).toBe(
      number(emitter, 'ejectionPeriodMS', 100)
    );
    expect(data?.periodVarianceMs).toBe(number(emitter, 'periodVarianceMS', 0));
    expect(data?.ejectionVelocity).toBe(number(emitter, 'ejectionVelocity', 2));
    expect(data?.velocityVariance).toBe(number(emitter, 'velocityVariance', 1));
    expect(data?.ejectionOffset).toBe(number(emitter, 'ejectionOffset', 0));
    expect(data?.thetaMin).toBe(number(emitter, 'thetaMin', 0));
    expect(data?.thetaMax).toBe(number(emitter, 'thetaMax', 90));
    expect(data?.particle.gravityCoefficient).toBe(
      number(particle, 'gravityCoefficient', 0)
    );
    expect(data?.particle.windCoefficient).toBe(
      number(particle, 'windCoefficient', 1)
    );
    expect(data?.particle.lifetimeMs).toBe(
      clientLifetime(number(particle, 'lifetimeMS', 1000))
    );
    expect(data?.particle.lifetimeVarianceMs).toBe(
      clientLifetime(number(particle, 'lifetimeVarianceMS', 0))
    );
    for (let index = 0; index < 3; index += 1) {
      expect(data?.particle.sizes[index]).toBe(
        number(particle, `sizes["${String(index)}"]`, 1)
      );
      expect(data?.particle.times[index]).toBe(
        number(particle, `times["${String(index)}"]`, [0, 1, 2][index] ?? 2)
      );
      expect([...(data?.particle.colors[index] ?? [])]).toEqual(
        (particle.get(`colors["${String(index)}"]`) ?? '1 1 1 1')
          .split(' ')
          .map(Number)
      );
    }
    expect(block?.texture).toBe(
      (particle.get('texturename') ?? '').split('/').pop() ?? null
    );
    expect(block?.useInverseAlpha).toBe(
      number(particle, 'useInvAlpha', 0) !== 0
    );
  });
});

describe('the nodes', () => {
  test('world_3 rotates two bubbles about the vertical (`Bubbles_3`), every node moves at velocity 1 with timeMultiple 1', () => {
    const { nodes } = emittersOf('world_3');
    const turned = nodes.filter((node) => node.degrees !== 0);

    expect(turned).toHaveLength(4);
    expect(turned[0]).toMatchObject({
      axis: [0, 0, -1],
      degrees: 72.1927,
      emitter: 'BubblesEmitter',
      name: 'Bubbles_3',
      point: [-228.893, 292.296, 132.876],
      speed: 1,
      timeMultiple: 1
    });
    expect(nodes.every((node) => node.speed === 1)).toBe(true);
  });

  test('world_4 names two emitter datablocks over its five nodes', () => {
    const { blocks, nodes } = emittersOf('world_4');

    expect(blocks.map((found) => found.name)).toEqual([
      'VolcanoSmokeEmitter',
      'MagmaSmokeEmitter'
    ]);
    expect(
      nodes.filter((node) => node.emitter === 'MagmaSmokeEmitter')
    ).toHaveLength(4);
    expect(nodes[0]?.point).toEqual([42.7028, -255.98, 259.195]);
  });

  test('a node whose emitter datablock is missing is refused (`ParticleEmitterNode::onAdd` fails without one)', () => {
    const broken = {
      environments: {
        m: {
          datablocks: [],
          objects: [
            {
              children: [],
              class: 'ParticleEmitterNode',
              fields: {
                dataBlock: 'X',
                emitter: 'Y',
                position: '0 0 0',
                rotation: '1 0 0 0'
              },
              name: 'n'
            }
          ]
        }
      }
    };

    expect(readWorldEmitters(broken, 'm')).toBeInstanceOf(WorldEmitterError);
  });
});

describe('what the port does not draw is refused, not guessed', () => {
  /** A one-node map whose emitter datablock has `extra` fields. */
  const mapWith = (extra: Record<string, string>) => ({
    environments: {
      m: {
        datablocks: [
          {
            children: [],
            class: 'ParticleEmitterNodeData',
            fields: {},
            name: 'D'
          },
          {
            children: [],
            class: 'ParticleEmitterData',
            fields: { particles: 'P', ...extra },
            name: 'E'
          },
          { children: [], class: 'ParticleData', fields: {}, name: 'P' }
        ],
        objects: [
          {
            children: [],
            class: 'ParticleEmitterNode',
            fields: {
              dataBlock: 'D',
              emitter: 'E',
              position: '1 2 3',
              rotation: '0 0 1 0'
            },
            name: 'n'
          }
        ]
      }
    }
  });

  test('a plain datablock takes every stock default', () => {
    const read = readWorldEmitters(mapWith({}), 'm');

    expect(read).not.toBeInstanceOf(Error);
    if (read instanceof Error) return;
    expect(read.blocks[0]?.emitter).toMatchObject({
      ejectionOffset: 0,
      ejectionPeriodMs: 100,
      ejectionVelocity: 2,
      thetaMax: 90,
      velocityVariance: 1
    });
    // `ParticleData`: lifetime 1000 (quantised 992), windCoefficient 1, times 0, 1, 2, 2.
    expect(read.blocks[0]?.emitter.particle).toMatchObject({
      lifetimeMs: 992,
      times: [0, 1, 2, 2],
      windCoefficient: 1
    });
    expect(read.nodes[0]?.speed).toBe(1);
    expect(read.nodes[0]?.timeMultiple).toBe(1);
  });

  test('orientParticles, useEmitterColors, a particle list', () => {
    expect(
      readWorldEmitters(mapWith({ orientParticles: '1' }), 'm')
    ).toBeInstanceOf(WorldEmitterError);
    expect(
      readWorldEmitters(mapWith({ useEmitterColors: '1' }), 'm')
    ).toBeInstanceOf(WorldEmitterError);
    expect(
      readWorldEmitters(mapWith({ particles: 'P\tP' }), 'm')
    ).toBeInstanceOf(WorldEmitterError);
  });
});
