// The world's particle emitters as the mission and its datablocks write them (T-225): every `ParticleEmitterNode` of a map
// with the `ParticleEmitterData` and `ParticleData` it names, read from the content pack (`environments.<map>.objects` and
// `.datablocks`, `content-import`, T-224). Nothing here is a per-emitter constant: a field the script leaves out takes the
// stock constructor's default (`vendor/tge14/$HWNDPARENT/engine/game/fx/particleEngine.cc:137` for the emitter, `:456` for
// the particle, `particleEmitter.cc:18` and `:81` for the node and its datablock), which Botzin's datablocks share
// (T-150, `datablocks.ts`). A field the script spells wrongly (`dragCoeffiecient`) is not a field of the engine's table
// (`datablocks.ts` header), so it is ignored and the default stays.
//
// The datablocks reach the client over the network, which sends the lifetimes as `lifetimeMS >> 5` (`clientLifetime`,
// `bin:0x506e6c`, `0x50719a`, `0x508f9d`, `0x509849`); they are restored here the same way for the emitter and the particle.
// Not applied (`HYPOTHESIS`, each below one part in a hundred of the value): the other fields' packing, colours in 7 bits,
// sizes in 14, key times in 8, velocities in hundredths (`ParticleData::packData`, `particleEngine.cc:528`).
import type {
  EmitterDataInput,
  ParticleDataInput
} from '@botzin/movie/movie-wasm';

import type { MissionObjectData } from '../../../render-kit/world/map-environment.ts';

import { clientLifetime } from '../singlecannon-effects.ts';

/** One distinct `ParticleEmitterData` with the one `ParticleData` it names and how it draws. */
export type WorldEmitterBlock = {
  /** What the Rust emitter reads (lifetimes as the client holds them). */
  readonly emitter: EmitterDataInput;
  /** The emitter datablock's name. */
  readonly name: string;
  /** The particle datablock's name (the emitter's `particles`), which the emissive decisions are keyed by (T-463). */
  readonly particle: string;
  /** The particle datablock's texture, its file name without folder or extension. */
  readonly texture: null | string;
  /** `ParticleData::useInvAlpha`: the blend `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` instead of the additive one. */
  readonly useInverseAlpha: boolean;
};

/** One `ParticleEmitterNode` of the mission. */
export type WorldEmitterNode = {
  /** Its `rotation`: an axis and an angle in degrees. */
  readonly axis: readonly [number, number, number];
  readonly degrees: number;
  /** The emitter datablock it names (`emitter`). */
  readonly emitter: string;
  /** The mission object's name. */
  readonly name: null | string;
  /** Its `position` (Torque axes). */
  readonly point: readonly [number, number, number];
  /** Its `velocity` field (`mVelocity`, default 1). */
  readonly speed: number;
  /** `ParticleEmitterNodeData::timeMultiple` of the node's `dataBlock`. */
  readonly timeMultiple: number;
};

/** Everything a map's world emitters need. */
export type WorldEmitters = {
  readonly blocks: readonly WorldEmitterBlock[];
  readonly nodes: readonly WorldEmitterNode[];
};

/** A world emitter's data could not be read or is not drawn by the port. */
export class WorldEmitterError extends Error {
  readonly code = 'world-emitter' as const;
  readonly name = 'WorldEmitterError';
}

/** The record at `key` of a value, or `undefined`. */
const recordAt = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined;

/** Whether a value has the shape of a content `MissionObject`. */
const isObject = (value: unknown): value is MissionObjectData =>
  typeof value === 'object' &&
  value !== null &&
  typeof recordAt(value, 'class') === 'string' &&
  typeof recordAt(value, 'fields') === 'object';

/** A case-insensitive field table (Torque field names are). */
const table = (object: MissionObjectData) =>
  new Map(
    Object.entries(object.fields).map(([key, value]) => [
      key.toLowerCase(),
      value
    ])
  );

type Fields = ReturnType<typeof table>;

/** The numbers of a field (`dAtof`/`dAtoi` read each token), or `undefined` when it is absent or not numeric. */
const numbersOf = (fields: Fields, key: string, count: number) => {
  const text = fields.get(key.toLowerCase());

  if (text === undefined) return undefined;

  const values = text.trim().split(/\s+/).slice(0, count).map(Number);

  return values.length === count && values.every(Number.isFinite)
    ? values
    : new WorldEmitterError(
        `field ${key} is not ${String(count)} numbers: ${text}`
      );
};

/** A number field with a default; an unreadable one is an error. */
const numberOr = (fields: Fields, key: string, fallback: number) => {
  const found = numbersOf(fields, key, 1);

  if (found === undefined) return fallback;
  if (found instanceof Error) return found;

  return found[0] ?? fallback;
};

/** A flag field (`dAtob`: `true` or a non-zero number), `fallback` when absent. */
const flagOr = (fields: Fields, key: string, fallback: boolean) => {
  const text = fields.get(key.toLowerCase());

  return text === undefined
    ? fallback
    : text.toLowerCase() === 'true' || (Number.parseFloat(text) || 0) !== 0;
};

/** The first error among values, if any. */
const firstError = (values: readonly unknown[]) =>
  values.find((value): value is Error => value instanceof Error);

/** The stock `ParticleData` constructor's keys (`particleEngine.cc:487`): white, size 1, times 0, 1, 2, 2. */
const DEFAULT_COLOUR: readonly number[] = [1, 1, 1, 1];
const DEFAULT_TIMES = [0, 1, 2, 2] as const;

/** `colors["i"]`, `sizes["i"]` and `times["i"]` of a particle datablock. */
const keyed = (fields: Fields, base: string, index: number) =>
  fields.get(`${base}["${String(index)}"]`.toLowerCase());

/** Reads a `ParticleData` datablock with the stock defaults, and its texture and blend. */
const readParticle = (block: MissionObjectData) => {
  const fields = table(block);
  const colours: (readonly [number, number, number, number])[] = [];
  const sizes: number[] = [];
  const times: number[] = [];

  for (let index = 0; index < 4; index += 1) {
    const colourText = keyed(fields, 'colors', index);
    const colour =
      colourText === undefined
        ? DEFAULT_COLOUR
        : colourText.trim().split(/\s+/).map(Number);

    if (
      colour.length !== 4 ||
      colour.some((value) => !Number.isFinite(value))
    ) {
      return new WorldEmitterError(
        `${block.name ?? '?'}: colors[${String(index)}] is not four numbers: ${colourText ?? ''}`
      );
    }
    colours.push(colour as unknown as [number, number, number, number]);

    const sizeText = keyed(fields, 'sizes', index);
    const timeText = keyed(fields, 'times', index);
    const size = sizeText === undefined ? 1 : Number(sizeText);
    const time =
      timeText === undefined ? (DEFAULT_TIMES[index] ?? 2) : Number(timeText);

    if (!Number.isFinite(size) || !Number.isFinite(time)) {
      return new WorldEmitterError(
        `${block.name ?? '?'}: sizes[${String(index)}] or times[${String(index)}] is not a number`
      );
    }
    sizes.push(size);
    times.push(time);
  }

  const read = {
    constantAcceleration: numberOr(fields, 'constantAcceleration', 0),
    dragCoefficient: numberOr(fields, 'dragCoefficient', 0),
    gravityCoefficient: numberOr(fields, 'gravityCoefficient', 0),
    inheritedVelFactor: numberOr(fields, 'inheritedVelFactor', 0),
    lifetimeMs: numberOr(fields, 'lifetimeMS', 1000),
    lifetimeVarianceMs: numberOr(fields, 'lifetimeVarianceMS', 0),
    spinRandomMax: numberOr(fields, 'spinRandomMax', 0),
    spinRandomMin: numberOr(fields, 'spinRandomMin', 0),
    spinSpeed: numberOr(fields, 'spinSpeed', 0),
    windCoefficient: numberOr(fields, 'windCoefficient', 1)
  };
  const bad = firstError(Object.values(read));

  if (bad !== undefined) return bad;

  if (flagOr(fields, 'animateTexture', false)) {
    return new WorldEmitterError(
      `${block.name ?? '?'}: animateTexture is not drawn by the world emitters`
    );
  }

  const data = {
    ...(read as { [K in keyof typeof read]: number }),
    colors: colours,
    lifetimeMs: clientLifetime(read.lifetimeMs as number),
    lifetimeVarianceMs: clientLifetime(read.lifetimeVarianceMs as number),
    sizes,
    times
  } satisfies ParticleDataInput;
  const textureName = (fields.get('texturename') ?? '').split('\t')[0] ?? '';
  const file = textureName.split('/').pop() ?? '';

  return {
    data,
    texture: file === '' ? null : file,
    useInverseAlpha: flagOr(fields, 'useInvAlpha', false)
  };
};

/** Finds a datablock by class and name. */
const findBlock = (
  blocks: readonly MissionObjectData[],
  className: string,
  name: string
) =>
  blocks.find(
    (block) =>
      block.class === className &&
      (block.name ?? '').toLowerCase() === name.toLowerCase()
  );

/** Reads a `ParticleEmitterData` and the `ParticleData` its `particles` names (the first of the list). */
const readEmitter = (
  block: MissionObjectData,
  datablocks: readonly MissionObjectData[]
) => {
  const fields = table(block);
  const names = (fields.get('particles') ?? '').split('\t').filter(Boolean);

  if (names.length !== 1) {
    return new WorldEmitterError(
      `${block.name ?? '?'}: the Rust emitter takes one particle datablock, the list is "${fields.get('particles') ?? ''}"`
    );
  }

  const particleBlock = findBlock(datablocks, 'ParticleData', names[0] ?? '');

  if (particleBlock === undefined) {
    return new WorldEmitterError(
      `${block.name ?? '?'}: the content has no ParticleData ${names[0] ?? ''}`
    );
  }

  const particle = readParticle(particleBlock);

  if (particle instanceof Error) return particle;

  for (const unsupported of [
    'orientParticles',
    'useEmitterColors',
    'useEmitterSizes'
  ]) {
    if (flagOr(fields, unsupported, false)) {
      return new WorldEmitterError(
        `${block.name ?? '?'}: ${unsupported} is not drawn by the world emitters`
      );
    }
  }

  const read = {
    ejectionOffset: numberOr(fields, 'ejectionOffset', 0),
    ejectionPeriodMs: numberOr(fields, 'ejectionPeriodMS', 100),
    ejectionVelocity: numberOr(fields, 'ejectionVelocity', 2),
    lifetimeMs: numberOr(fields, 'lifetimeMS', 0),
    lifetimeVarianceMs: numberOr(fields, 'lifetimeVarianceMS', 0),
    periodVarianceMs: numberOr(fields, 'periodVarianceMS', 0),
    phiReferenceVel: numberOr(fields, 'phiReferenceVel', 0),
    phiVariance: numberOr(fields, 'phiVariance', 360),
    thetaMax: numberOr(fields, 'thetaMax', 90),
    thetaMin: numberOr(fields, 'thetaMin', 0),
    velocityVariance: numberOr(fields, 'velocityVariance', 1)
  };
  const bad = firstError(Object.values(read));

  if (bad !== undefined) return bad;

  const values = read as { [K in keyof typeof read]: number };

  return {
    emitter: {
      ...values,
      lifetimeMs: clientLifetime(values.lifetimeMs),
      lifetimeVarianceMs: clientLifetime(values.lifetimeVarianceMs),
      overrideAdvance: flagOr(fields, 'overrideAdvance', false),
      particle: particle.data
    } satisfies EmitterDataInput,
    particle: particleBlock.name ?? names[0] ?? '',
    texture: particle.texture,
    useInverseAlpha: particle.useInverseAlpha
  };
};

/**
 * Every `ParticleEmitterNode` of a map and the emitter datablocks they name, or the error naming what is missing. A map
 * without any gives empty lists (`world_1` and `iceland`).
 */
export const readWorldEmitters = (content: unknown, mapId: string) => {
  const environment = recordAt(recordAt(content, 'environments'), mapId);
  const objects = recordAt(environment, 'objects');
  const datablockList = recordAt(environment, 'datablocks');

  if (!Array.isArray(objects)) {
    return new WorldEmitterError(
      `the content has no environment named ${mapId}`
    );
  }

  const datablocks = Array.isArray(datablockList)
    ? datablockList.filter(isObject)
    : [];
  const blocks = new Map<string, WorldEmitterBlock>();
  const nodes: WorldEmitterNode[] = [];

  for (const object of objects
    .filter(isObject)
    .filter((candidate) => candidate.class === 'ParticleEmitterNode')) {
    const fields = table(object);
    const emitterName = fields.get('emitter') ?? '';
    const nodeDataName = fields.get('datablock') ?? '';
    // `ParticleEmitterNode::onAdd` fails without an emitter datablock (`particleEmitter.cc:107`: `mEmitterDatablock == NULL`).
    const emitterBlock = findBlock(
      datablocks,
      'ParticleEmitterData',
      emitterName
    );
    const nodeData = findBlock(
      datablocks,
      'ParticleEmitterNodeData',
      nodeDataName
    );

    if (emitterBlock === undefined || nodeData === undefined) {
      return new WorldEmitterError(
        `${object.name ?? 'ParticleEmitterNode'}: the content has no ${emitterBlock === undefined ? `ParticleEmitterData ${emitterName}` : `ParticleEmitterNodeData ${nodeDataName}`}`
      );
    }

    if (!blocks.has(emitterName)) {
      const read = readEmitter(emitterBlock, datablocks);

      if (read instanceof Error) return read;

      blocks.set(emitterName, { name: emitterName, ...read });
    }

    const position = numbersOf(fields, 'position', 3);
    const rotation = numbersOf(fields, 'rotation', 4);
    const speed = numberOr(fields, 'velocity', 1);
    const timeMultiple = numberOr(table(nodeData), 'timeMultiple', 1);

    for (const value of [position, rotation, speed, timeMultiple]) {
      if (value === undefined) {
        return new WorldEmitterError(
          `${object.name ?? 'ParticleEmitterNode'}: position or rotation is missing`
        );
      }
      if (value instanceof Error) return value;
    }

    const [px = 0, py = 0, pz = 0] = position as number[];
    const [ax = 0, ay = 0, az = 1, degrees = 0] = rotation as number[];

    nodes.push({
      axis: [ax, ay, az],
      degrees,
      emitter: emitterName,
      name: object.name,
      point: [px, py, pz],
      speed: speed as number,
      timeMultiple: timeMultiple as number
    });
  }

  return { blocks: [...blocks.values()], nodes } satisfies WorldEmitters;
};
