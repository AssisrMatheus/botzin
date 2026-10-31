import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { checkFile, checkTable, listDsos } from './check.ts';
import { disassemble, formatInstruction } from './disasm.ts';
import { readDso } from './dso.ts';
import { OPCODE_TABLE } from './opcodes.ts';

const HELP = `# dso-disasm: disassemble Torque DSO version 33 and check every operand

synopsis: dso-disasm <check|dump|table> [path] [options]

## Commands

- check <dir>: T-021 oracle. Decode every .dso under <dir> to EOF with the frozen table; every operand must be in range.
  Prints PASS or FAIL first, then a per-opcode usage table that cites each opcode's handler address
- dump <file>: print the header sizes and the disassembly of one .dso, then any problems
- table: print the frozen opcode table (handler address, operands, evidence)

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| --limit <n> | 20 | Failing files and problems per file to print (check) |
| --help | | Print this help |

Exit code is 1 when check fails or dump finds a problem. Paths resolve from the directory pnpm was run in.

## Example

pnpm --filter @botzin/dso-disasm start check work/scripts/embedded
`;

const DEFAULT_LIMIT = 20;
const invocationDirectory = process.env.INIT_CWD ?? process.cwd();

/** Prints text and returns the exit code. */
const out = (text: string, code = 0) => {
  console.log(text);

  return code;
};

/** Renders the frozen table as markdown. */
const renderTable = () =>
  [
    `# DSO v${String(OPCODE_TABLE.version)} opcode table`,
    '',
    `binary sha256 ${OPCODE_TABLE.binarySha256}; interpreter ${OPCODE_TABLE.interpreter}; jump table ${OPCODE_TABLE.dispatch.jumpTable}; bound check ${OPCODE_TABLE.dispatch.bound}`,
    '',
    '| opcode | name | handler | operands |',
    '| --- | --- | --- | --- |',
    ...OPCODE_TABLE.opcodes.map(
      (entry) =>
        `| ${String(entry.opcode)} | ${entry.name} | ${entry.handler} | ${[...entry.operands, ...(entry.tail ? [entry.tail] : [])].join(', ') || '-'} |`
    )
  ].join('\n');

/** Runs the T-021 oracle over a directory. */
const runCheck = (directory: string, limit: number) => {
  const files = listDsos(directory);
  const results = files.map(checkFile);
  const tableProblems = checkTable();
  const failed = results.filter((result) => result.problems.length > 0);
  const totals = new Map<number, number>();

  for (const result of results) {
    for (const [opcode, count] of result.opcodes) {
      totals.set(opcode, (totals.get(opcode) ?? 0) + count);
    }
  }

  const unused = OPCODE_TABLE.opcodes.filter(
    (entry) => !totals.has(entry.opcode)
  );
  const pass =
    files.length > 0 && failed.length === 0 && tableProblems.length === 0;
  const instructions = results.reduce(
    (sum, result) => sum + result.instructions,
    0
  );
  const lines = [
    `${pass ? 'PASS' : 'FAIL'} ${String(files.length - failed.length)}/${String(files.length)} DSOs decode to EOF with every operand in range; ${String(instructions)} instructions, ${String(totals.size)}/${String(OPCODE_TABLE.opcodes.length)} opcodes seen; table: ${String(tableProblems.length)} problems`,
    '',
    ...tableProblems.map((problem) => `table: ${problem}`),
    ...failed
      .slice(0, limit)
      .flatMap((result) => [
        `## ${relative(directory, result.file).replaceAll('\\', '/')}`,
        ...result.problems
          .slice(0, limit)
          .map((problem) => `- ip ${String(problem.ip)}: ${problem.message}`)
      ]),
    '',
    '| opcode | name | handler | uses |',
    '| --- | --- | --- | --- |',
    ...OPCODE_TABLE.opcodes.map(
      (entry) =>
        `| ${String(entry.opcode)} | ${entry.name} | ${entry.handler} | ${String(totals.get(entry.opcode) ?? 0)} |`
    ),
    '',
    unused.length === 0
      ? 'every opcode is used by at least one DSO'
      : `opcodes with no use in this corpus (operand layout checked only by the handler): ${unused.map((entry) => entry.name).join(', ')}`
  ];

  return out(lines.join('\n'), pass ? 0 : 1);
};

/** Prints one file's disassembly. */
const runDump = (file: string) => {
  const dso = readDso(readFileSync(file));

  if (!dso.ok) {
    return out(`FAIL byte ${String(dso.offset)}: ${dso.message}`, 1);
  }

  const result = disassemble(dso);

  return out(
    [
      `${result.ok ? 'PASS' : 'FAIL'} ${String(result.instructions.length)} instructions, ${String(dso.code.length)} code words`,
      `global strings ${String(dso.globalStrings.length)} bytes, floats ${String(dso.globalFloats.length)}; function strings ${String(dso.functionStrings.length)} bytes, floats ${String(dso.functionFloats.length)}; idents ${String(dso.identTable.length)}; line pairs ${String(dso.lineBreaks.length)}`,
      '',
      ...result.instructions.map((instruction) =>
        formatInstruction(dso, instruction)
      ),
      ...result.problems.map(
        (problem) => `problem at ip ${String(problem.ip)}: ${problem.message}`
      )
    ].join('\n'),
    result.ok ? 0 : 1
  );
};

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    help: { default: false, type: 'boolean' },
    limit: { default: String(DEFAULT_LIMIT), type: 'string' }
  }
});
const [command, target] = positionals;
const limit = Number.parseInt(values.limit, 10);

process.exitCode =
  values.help || !command
    ? out(HELP)
    : command === 'table'
      ? out(renderTable())
      : target === undefined
        ? out(`FAIL ${command} needs a path\n\n${HELP}`, 1)
        : command === 'check'
          ? runCheck(resolve(invocationDirectory, target), limit)
          : command === 'dump'
            ? runDump(resolve(invocationDirectory, target))
            : out(`FAIL unknown command ${command}\n\n${HELP}`, 1);
