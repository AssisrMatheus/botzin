import { listDsos } from '@botzin/dso-disasm/src/check.ts';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { firstDifference } from './compare.ts';
import { compileScript } from './compiler.ts';
import { decompileBytes } from './decompiler.ts';
import { printScript } from './printer.ts';

/** The outcome for one file of the round trip. */
export type FileOutcome = {
  readonly detail: string;
  readonly file: string;
  readonly pass: boolean;
  readonly stage: 'compare' | 'compile' | 'decompile' | 'ok' | 'print';
};

/** Where the decompiled text of `file` goes: the same relative path under `outDir`, without `.dso`. */
export const scriptPathFor = (
  inputRoot: string,
  outDir: string,
  file: string
) => join(outDir, relative(inputRoot, file)).replace(/\.dso$/, '');

/** Decodes script text from a file: one character per byte (latin1), as the original scanner sees it. */
const readLatin1 = (path: string) => readFileSync(path).toString('latin1');

/** Decompiles one DSO and writes the script text; returns a failure or the number of invented names. */
const decompileOne = (inputRoot: string, outDir: string, file: string) => {
  const decompiled = decompileBytes(readFileSync(file));

  if (!('ok' in decompiled)) {
    return { detail: decompiled.message, stage: 'decompile' as const };
  }

  let printed: ReturnType<typeof printScript>;

  try {
    printed = printScript(decompiled.statements);
  } catch (error) {
    return {
      detail: error instanceof Error ? error.message : String(error),
      stage: 'print' as const
    };
  }

  const target = scriptPathFor(inputRoot, outDir, file);

  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, Buffer.from(printed.text, 'latin1'));

  return {
    detail:
      printed.violations.length > 0
        ? `layout: ${printed.violations[0] ?? ''}`
        : '',
    stage: 'ok' as const,
    synthesized: decompiled.synthesized.length
  };
};

/**
 * The round-trip oracle: decompile each DSO to a `.cs` file under `outDir`, then compile that file's text (read back
 * from disk, nothing else) with our own compiler and compare the bytes with the original DSO. The compile step never
 * sees the DSO; only the comparison does.
 */
export const roundTrip = (inputRoot: string, outDir: string) => {
  const files = listDsos(inputRoot);
  const staged = files.map((file) => ({
    file,
    result: decompileOne(inputRoot, outDir, file)
  }));

  return staged.map(({ file, result }): FileOutcome => {
    const name = relative(inputRoot, file).replaceAll('\\', '/');

    if (result.stage !== 'ok') {
      return {
        detail: result.detail,
        file: name,
        pass: false,
        stage: result.stage
      };
    }

    const compiled = compileScript(
      readLatin1(scriptPathFor(inputRoot, outDir, file))
    );

    if (!('ok' in compiled)) {
      return {
        detail: compiled.message,
        file: name,
        pass: false,
        stage: 'compile'
      };
    }

    const difference = firstDifference(readFileSync(file), compiled.bytes);

    if (difference) {
      return {
        detail: `${difference.section} +${String(difference.sectionOffset)} (file offset ${String(difference.offset)}): expected ${difference.expected}, got ${difference.actual}`,
        file: name,
        pass: false,
        stage: 'compare'
      };
    }

    return { detail: '', file: name, pass: true, stage: 'ok' };
  });
};

/** Renders the oracle report: the summary line first, then one line per file. */
export const renderReport = (
  outcomes: readonly FileOutcome[],
  priority: RegExp
) => {
  const passed = outcomes.filter((outcome) => outcome.pass).length;
  const mvp = outcomes.filter((outcome) => priority.test(outcome.file));
  const mvpPassed = mvp.filter((outcome) => outcome.pass).length;
  const classes = new Map<string, number>();

  for (const outcome of outcomes) {
    if (!outcome.pass) {
      const key = `${outcome.stage}: ${outcome.detail.replace(/\d+/g, 'N').slice(0, 70)}`;

      classes.set(key, (classes.get(key) ?? 0) + 1);
    }
  }

  return [
    `${passed === outcomes.length ? 'PASS' : 'FAIL'} round-trip (own compiler): ${String(passed)}/${String(outcomes.length)} files byte-identical; server/ and weapons/ ${String(mvpPassed)}/${String(mvp.length)}`,
    '',
    '## Failure classes',
    '',
    ...(classes.size === 0
      ? ['none']
      : [...classes.entries()]
          .toSorted((a, b) => b[1] - a[1])
          .map(([key, count]) => `- ${String(count)} x ${key}`)),
    '',
    '## Files',
    '',
    '| file | result | detail |',
    '| --- | --- | --- |',
    ...outcomes.map(
      (outcome) =>
        `| ${outcome.file} | ${outcome.pass ? 'PASS' : 'FAIL'} | ${outcome.pass ? '' : `${outcome.stage}: ${outcome.detail}`} |`
    )
  ].join('\n');
};
