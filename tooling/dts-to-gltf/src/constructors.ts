import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, posix, sep } from 'node:path';

/** Constructors by the lowercase asset-relative path of their base shape. */
export type ConstructorIndex = ReadonlyMap<string, ShapeConstructor>;

/** One `sequenceN = "./file.dsq name";` property of a `TSShapeConstructor`. */
export type ConstructorSequence = {
  /** 1-based line of the property in the script. */
  readonly line: number;
  /** The name the shape gives the sequence the DSQ adds; `undefined` when the property has no name. */
  readonly name: string | undefined;
  /** The DSQ path as written in the script, for citations. */
  readonly path: string;
  /** Slash-separated lowercase path below the asset root (the script root with `base/` removed). */
  readonly resolved: string;
};

/** One `datablock TSShapeConstructor(Name) { ... }` block. */
export type ShapeConstructor = {
  readonly baseShape: string;
  readonly file: string;
  readonly name: string;
  readonly sequences: readonly ConstructorSequence[];
};

const BLOCK = /datablock\s+TSShapeConstructor\s*\(\s*(\w+)\s*\)\s*\{/gi;
const PROPERTY = /^\s*(\w+)\s*=\s*"([^"]*)"\s*;/;
const SEQUENCE_KEY = /^sequence\d+$/i;

/**
 * Resolves a script path against the script that names it. `./x` is relative to the script's directory, as stock
 * `Con::expandScriptFilename` does; `scriptFile` is a slash path below the scripts root, whose first segment is the
 * mod directory (`base`) that the asset root stands for.
 */
const resolveScriptPath = (scriptFile: string, path: string) => {
  const absolute = path.startsWith('./')
    ? posix.join(posix.dirname(scriptFile), path)
    : posix.normalize(path);
  const [mod, ...rest] = absolute.split('/');

  return (mod === 'base' ? rest : [mod, ...rest]).join('/').toLowerCase();
};

/**
 * Reads every `TSShapeConstructor` block of one script. `file` is the slash path of the script below the scripts
 * root. The grammar is the plain one the decompiler writes: one `key = "value";` per line.
 */
export const parseConstructors = (source: string, file: string) => {
  const found: ShapeConstructor[] = [];

  for (const match of source.matchAll(BLOCK)) {
    const start = match.index + match[0].length;
    const end = source.indexOf('};', start);
    const body = source.slice(start, end === -1 ? source.length : end);
    const firstLine = source.slice(0, start).split('\n').length;
    const sequences: ConstructorSequence[] = [];
    let baseShape = '';

    body.split('\n').forEach((text, offset) => {
      const property = PROPERTY.exec(text);
      const key = property?.[1];
      const value = property?.[2];

      if (key === undefined || value === undefined) {
        return;
      }

      if (key.toLowerCase() === 'baseshape') {
        baseShape = resolveScriptPath(file, value);
      } else if (SEQUENCE_KEY.test(key)) {
        // Stock splits at the first space or tab; the rest is the new name (tsShapeConstruct.cc:86).
        const [path = '', ...words] = value.trim().split(/[ \t]+/);

        sequences.push({
          line: firstLine + offset,
          name: words[0],
          path,
          resolved: resolveScriptPath(file, path)
        });
      }
    });

    found.push({
      baseShape,
      file,
      name: match[1] ?? '',
      sequences
    });
  }

  return found;
};

/** Reads every `.cs` under `scriptsRoot` and indexes its constructors by base shape. */
export const loadConstructors = (scriptsRoot: string) => {
  const index = new Map<string, ShapeConstructor>();
  const scripts = readdirSync(scriptsRoot, {
    encoding: 'utf8',
    recursive: true
  }).filter((entry) => extname(entry).toLowerCase() === '.cs');

  for (const script of scripts.toSorted()) {
    const file = script.split(sep).join('/');
    const source = readFileSync(join(scriptsRoot, script), 'utf8');

    for (const constructor of parseConstructors(source, file)) {
      if (constructor.baseShape !== '') {
        index.set(constructor.baseShape, constructor);
      }
    }
  }

  return index satisfies ConstructorIndex;
};
