import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import {
  extensionOf,
  INSPECTED_FORMATS,
  inspectFile,
  isInspected,
  listFiles,
  loadContext
} from './inspect.ts';
import { movieToJson } from './mv-json.ts';
import { decodeMv, type InspectContext } from './mv.ts';
import { AssetParseError, createReader } from './reader.ts';
import { summarise, table } from './render.ts';

const HELP = `# asset-headers: read Torque and Botzin asset headers

synopsis: asset-headers <scan|file> <path> [options]

## Commands

- scan <dir>: inspect every DTS, DSQ, DIF, TER, MV and FNF file under <dir>, print versions per file (MV is decoded to the last byte)
- file <path>: inspect one file and print every field the reader found
- movie <file.mv>: decode a movie path and write it as JSON for the port to --out (T-110)

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| --limit <n> | 50 | Rows of the per-file table to print (scan) |
| --all | off | Print every row of the per-file table (scan) |
| --out <file> | none | Also write the full per-file table to <file> (scan); the JSON file to write (movie, required) |
| --exe <path> | work/unpacked/botzin.patch.exe | Unpacked game executable; MV string keys read the engine Huffman table from it |
| --help | | Print this help |

Exit code is 1 when any inspected file fails to parse.

## Example

pnpm --filter @botzin/asset-headers start scan work/assets --all
`;

const DEFAULT_LIMIT = 50;
const DEFAULT_EXECUTABLE = 'work/unpacked/botzin.patch.exe';
const SUMMARY_FIELDS = 6;

/** Finds the repository root so printed paths are repository-relative whatever the working directory. */
const findRoot = (from: string) => {
  let directory = from;

  while (!existsSync(resolve(directory, 'pnpm-workspace.yaml'))) {
    const parent = dirname(directory);

    if (parent === directory) {
      return from;
    }

    directory = parent;
  }

  return directory;
};

const invocationDirectory = process.env.INIT_CWD ?? process.cwd();
const root = findRoot(invocationDirectory);

/** Prints a repository-relative path. */
const shown = (path: string) => relative(root, path);

/** Prints the `## Error` block the tooling contract requires, then exits non-zero. */
const exitWithError = (what: string, input: string, next: string) => {
  console.log(`## Error\n\nwhat: ${what}\ninput: ${input}\nnext: ${next}`);
  process.exit(1);
};

/** Inspects every file under a directory and prints the summary, version table and per-file table. */
const scan = (
  directory: string,
  limit: number,
  out: string | undefined,
  context: InspectContext
) => {
  const files = listFiles(directory);
  const entries = files.flatMap((path) => {
    const extension = extensionOf(path);

    return isInspected(extension)
      ? [{ extension, path, ...inspectFile(path, context) }]
      : [];
  });
  const otherCounts = Map.groupBy(
    files.filter((path) => !isInspected(extensionOf(path))),
    extensionOf
  );
  const failures = entries.filter(
    (entry) => entry.result instanceof AssetParseError
  );
  const perFormat = INSPECTED_FORMATS.map((format) => {
    const group = entries.filter((entry) => entry.extension === format);
    const ok = group.filter(
      (entry) => !(entry.result instanceof AssetParseError)
    );

    return `${format} ${String(ok.length)}/${String(group.length)}`;
  });
  const versionRows = [
    ...Map.groupBy(
      entries.filter((entry) => !(entry.result instanceof AssetParseError)),
      (entry) =>
        entry.result instanceof AssetParseError
          ? ''
          : `${entry.result.format}\t${entry.result.version}\t${String(entry.result.fields.exporter ?? '')}`
    )
  ]
    .toSorted(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
    .map(([key, group]) => [...key.split('\t'), String(group.length)]);
  const rows = entries.map((entry) =>
    entry.result instanceof AssetParseError
      ? [
          shown(entry.path),
          entry.extension,
          'ERROR',
          String(entry.bytes),
          entry.result.message
        ]
      : [
          shown(entry.path),
          entry.result.format,
          entry.result.version,
          String(entry.bytes),
          summarise(entry.result.fields, SUMMARY_FIELDS)
        ]
  );
  const header = ['Path', 'Format', 'Version', 'Bytes', 'Fields'];
  const shownRows = out === undefined ? rows.slice(0, limit) : rows;

  if (out !== undefined) {
    mkdirSync(dirname(resolve(invocationDirectory, out)), { recursive: true });
    writeFileSync(
      resolve(invocationDirectory, out),
      `${table(header, rows)}\n`
    );
  }

  const lines = [
    `# asset-headers scan: ${shown(directory)}`,
    '',
    `input: ${shown(directory)}`,
    `files: ${String(files.length)} (inspected ${String(entries.length)}, not inspected ${String(files.length - entries.length)})`,
    `result: ${failures.length === 0 ? 'PASS' : 'FAIL'} ${perFormat.join(', ')} files parsed`,
    ...(out === undefined
      ? []
      : [`full table: ${shown(resolve(invocationDirectory, out))}`]),
    '',
    '## Versions',
    '',
    table(['Format', 'Version', 'Exporter', 'Files'], versionRows),
    '',
    ...(failures.length === 0
      ? []
      : [
          '## Failures',
          '',
          table(
            ['Path', 'Code', 'Offset', 'Message'],
            failures.flatMap((entry) =>
              entry.result instanceof AssetParseError
                ? [
                    [
                      shown(entry.path),
                      entry.result.code,
                      String(entry.result.offset),
                      entry.result.message
                    ]
                  ]
                : []
            )
          ),
          ''
        ]),
    '## Files',
    '',
    table(header, shownRows),
    ...(shownRows.length < rows.length
      ? [
          '',
          `Showing ${String(shownRows.length)} of ${String(rows.length)}. Use --limit, --all or --out.`
        ]
      : []),
    '',
    '## Not inspected (by extension)',
    '',
    table(
      ['Extension', 'Files'],
      [...otherCounts]
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([extension, group]) => [
          extension || '(none)',
          String(group.length)
        ])
    )
  ];

  console.log(lines.join('\n'));

  return failures.length === 0 ? 0 : 1;
};

/** Inspects one file and prints every field the reader found. */
const single = (path: string, context: InspectContext) => {
  const { bytes, result } = inspectFile(path, context);

  if (result instanceof AssetParseError) {
    exitWithError(
      `${result.code}: ${result.message} (offset ${String(result.offset)})`,
      shown(path),
      'Check the format with research/asset-formats.md'
    );
  }

  const fields = result instanceof AssetParseError ? {} : result.fields;

  console.log(
    [
      `# asset-headers file: ${shown(path)}`,
      '',
      `input: ${shown(path)}`,
      `size: ${String(bytes)} bytes`,
      `format: ${result instanceof AssetParseError ? '?' : result.format}`,
      `version: ${result instanceof AssetParseError ? '?' : result.version}`,
      '',
      '## Fields',
      '',
      table(
        ['Field', 'Value'],
        Object.entries(fields).map(([key, value]) => [key, String(value)])
      )
    ].join('\n')
  );

  return 0;
};

/** Decodes one `.mv` and writes the JSON the renderer plays (`dirigible2.mv` is world_1's blimp). */
const movie = (
  path: string,
  out: string | undefined,
  context: InspectContext
) => {
  if (out === undefined) {
    return exitWithError(
      'movie needs --out <file.json>',
      shown(path),
      'Pass --out'
    );
  }

  const tracks = decodeMv(createReader(readFileSync(path)), context);

  if (tracks instanceof AssetParseError) {
    return exitWithError(
      `${tracks.code}: ${tracks.message} (offset ${String(tracks.offset)})`,
      shown(path),
      'Check the format with research/asset-formats.md'
    );
  }

  const target = resolve(invocationDirectory, out);

  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(
    target,
    `${JSON.stringify(movieToJson(tracks, shown(path)), null, 1)}\n`
  );
  console.log(
    [
      `# asset-headers movie: ${shown(path)}`,
      '',
      `input: ${shown(path)}`,
      `output: ${shown(target)}`,
      `result: PASS ${String(tracks.length)} actor record(s), ${String(
        tracks.reduce((total, track) => total + track.keys.length, 0)
      )} keys`
    ].join('\n')
  );

  return 0;
};

/** Parses the command line and dispatches to a subcommand. */
const main = () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    args: Bun.argv.slice(2),
    options: {
      all: { type: 'boolean' },
      exe: { default: DEFAULT_EXECUTABLE, type: 'string' },
      help: { type: 'boolean' },
      limit: { default: String(DEFAULT_LIMIT), type: 'string' },
      out: { type: 'string' }
    }
  });
  const [command, target] = positionals;

  if (values.help || !command) {
    console.log(HELP);

    return 0;
  }

  if (!target) {
    return exitWithError(
      `${command} needs a path argument`,
      command,
      'Run with --help'
    );
  }

  const path = resolve(invocationDirectory, target);

  if (!existsSync(path)) {
    return exitWithError(
      'path does not exist',
      shown(path),
      'Pass a path under work/assets/ (copy the originals first)'
    );
  }

  const context = loadContext(resolve(root, values.exe));
  const limit = values.all ? Number.POSITIVE_INFINITY : Number(values.limit);

  if (command === 'scan') {
    return scan(path, limit, values.out, context);
  }

  if (command === 'file') {
    return single(path, context);
  }

  if (command === 'movie') {
    return movie(path, values.out, context);
  }

  return exitWithError(
    `unknown command ${command}`,
    command,
    'Use scan, file or movie'
  );
};

process.exitCode = main();
