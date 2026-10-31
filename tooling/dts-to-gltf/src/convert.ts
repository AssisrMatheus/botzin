import { AssetParseError } from '@botzin/asset-headers/reader';
import { NodeIO } from '@gltf-transform/core';
import {
  EXTTextureAVIF,
  EXTTextureWebP,
  KHRMaterialsUnlit
} from '@gltf-transform/extensions';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  posix,
  relative,
  resolve,
  sep
} from 'node:path';

import { type ConstructorIndex } from './constructors.ts';
import { type Dsq, parseDsq } from './dsq.ts';
import { buildDocument, type ExternalSequences } from './gltf.ts';
import { parseShape, type Shape } from './shape.ts';
import { type TextureFormat } from './textures.ts';

/** Why a DSQ was not applied to a shape, as a value. */
export class SequenceMismatchError extends Error {
  readonly name = 'SequenceMismatchError';

  /** Creates the failure for one DSQ node name the shape lacks. */
  constructor(
    readonly file: string,
    readonly nodeName: string
  ) {
    super(`${file}: node "${nodeName}" is not in the shape`);
  }
}

/**
 * Maps each DSQ node to the shape node with the same name, as stock `importSequences` does: the first occurrence of
 * a name maps to the first node of that name, the second to the second, and a missing node fails the whole file.
 */
const mapNodes = (shape: Shape, dsq: Dsq, file: string) => {
  const seen = new Map<string, number>();
  const map: number[] = [];

  for (const name of dsq.nodeNames) {
    const key = name.toLowerCase();
    const occurrence = seen.get(key) ?? 0;
    const matches = shape.tables.nodes.flatMap((node, index) =>
      node.name.toLowerCase() === key ? [index] : []
    );
    const target = matches[occurrence];

    if (target === undefined) {
      return new SequenceMismatchError(file, name);
    }

    seen.set(key, occurrence + 1);
    map.push(target);
  }

  return map;
};

/** Everything one DTS conversion produced besides the bytes. */
export type ShapeConversion = {
  readonly applied: readonly string[];
  readonly bytes: Uint8Array;
  /** Sequences that took the name the shape's `TSShapeConstructor` gives them. */
  readonly renamed: number;
  readonly report: Awaited<ReturnType<typeof buildDocument>>['report'];
  readonly skipped: readonly SequenceMismatchError[];
};

/**
 * Converts one DTS and the DSQ files beside it that fit, returning the `.glb` bytes. `sequenceNames` maps a
 * lowercase DSQ file name to the name the shape's `TSShapeConstructor` gives it: stock `TSShapeConstructor::
 * preloadShape` imports the file and renames the last sequence it added (`tsShapeConstruct.cc:78-99`, TGE 1.4).
 */
export const convertShape = async (
  dtsPath: string,
  dsqPaths: readonly string[],
  format: TextureFormat,
  sequenceNames: ReadonlyMap<string, string> = new Map()
) => {
  const shape = parseShape(new Uint8Array(readFileSync(dtsPath)));

  if (shape instanceof AssetParseError) {
    return shape;
  }

  const external: ExternalSequences[] = [];
  const skipped: SequenceMismatchError[] = [];
  const renamed: { from: string; origin: string; to: string }[] = [];

  for (const dsqPath of dsqPaths.toSorted()) {
    const file = basename(dsqPath);
    const dsq = parseDsq(new Uint8Array(readFileSync(dsqPath)));

    if (dsq instanceof AssetParseError) {
      return dsq;
    }

    const map = mapNodes(shape, dsq, file);

    if (map instanceof SequenceMismatchError) {
      skipped.push(map);
      continue;
    }

    const given = sequenceNames.get(file.toLowerCase());
    const last = dsq.sequences.at(-1);

    if (given !== undefined && last !== undefined) {
      renamed.push({ from: last.name, origin: file, to: given });
    }

    external.push({
      origin: file,
      sequences: dsq.sequences.map(({ name, record }) => ({
        alignedScales: dsq.alignedScales,
        groundRotations: dsq.groundRotations,
        groundTranslations: dsq.groundTranslations,
        name: record === last?.record && given !== undefined ? given : name,
        /** Maps a DSQ node number to the matching shape node. */
        nodeIndexOf: (index: number) => map[index] ?? -1,
        nodeRotations: dsq.nodeRotations,
        nodeTranslations: dsq.nodeTranslations,
        objectVisibility: [],
        record,
        triggerWords: dsq.triggerWords,
        uniformScales: dsq.uniformScales
      }))
    });
  }

  const { document, report } = await buildDocument(shape, external, {
    directory: dirname(dtsPath),
    format,
    source: basename(dtsPath)
  });
  const io = new NodeIO().registerExtensions([
    EXTTextureAVIF,
    EXTTextureWebP,
    KHRMaterialsUnlit
  ]);

  /** The name the DSQ itself gives a sequence the constructor renamed. */
  const dsqName = (name: string, origin: string) =>
    renamed.find((entry) => entry.origin === origin && entry.to === name)?.from;
  const extras = document.getRoot().getExtras();

  document.getRoot().setExtras({
    ...extras,
    botzin: {
      ...(typeof extras.botzin === 'object' ? extras.botzin : {}),
      sequences: [
        ...shape.sequences.map((record) => ({
          duration: record.duration,
          name: record.name,
          origin: 'dts'
        })),
        ...external.flatMap((group) =>
          group.sequences.map((sequence) => ({
            duration: sequence.record.duration,
            name: sequence.name,
            origin: group.origin,
            ...(dsqName(sequence.name, group.origin) && {
              dsqName: dsqName(sequence.name, group.origin)
            })
          }))
        )
      ]
    }
  });

  return {
    applied: external.map((group) => group.origin),
    bytes: await io.writeBinary(document),
    renamed: renamed.length,
    report,
    skipped
  } satisfies ShapeConversion;
};

/** One planned conversion: a DTS and the DSQ files in its directory. */
export type ConversionPlan = {
  readonly dsqPaths: readonly string[];
  readonly dtsPath: string;
  readonly outPath: string;
  /** Constructor names by lowercase DSQ file name, for the DSQs beside the DTS; empty without a constructor. */
  readonly sequenceNames: ReadonlyMap<string, string>;
};

/**
 * Plans a conversion for every `.dts` under `inputRoot`; its DSQ candidates are the `.dsq` files beside it. A shape
 * that a `TSShapeConstructor` in `constructors` names as `baseShape` takes its sequence names from it.
 */
export const planConversions = (
  inputRoot: string,
  outputRoot: string,
  constructors: ConstructorIndex = new Map()
) => {
  const entries = readdirSync(inputRoot, {
    recursive: true,
    withFileTypes: true
  })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted();
  const byDirectory = Map.groupBy(
    entries.filter((path) => extname(path).toLowerCase() === '.dsq'),
    dirname
  );

  return entries
    .filter((path) => extname(path).toLowerCase() === '.dts')
    .map((dtsPath) => {
      const shown = relative(inputRoot, dtsPath).split(sep).join('/');
      const constructor = constructors.get(shown.toLowerCase());
      const directory = posix.dirname(shown).toLowerCase();

      return {
        dsqPaths: byDirectory.get(dirname(dtsPath)) ?? [],
        dtsPath,
        outPath: join(outputRoot, shown.replace(/\.dts$/i, '.glb')),
        sequenceNames: new Map(
          (constructor?.sequences ?? []).flatMap((sequence) =>
            sequence.name !== undefined &&
            posix.dirname(sequence.resolved) === directory
              ? [[posix.basename(sequence.resolved), sequence.name] as const]
              : []
          )
        )
      } satisfies ConversionPlan;
    });
};

/** Writes bytes, creating parent directories. */
export const writeOutput = (path: string, bytes: Uint8Array) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
};

/** Reports whether `path` is inside `parent` once both are resolved. */
export const isInside = (path: string, parent: string) => {
  const relation = relative(resolve(parent), resolve(path));

  return relation !== '' && !relation.startsWith('..') && !isAbsolute(relation);
};
