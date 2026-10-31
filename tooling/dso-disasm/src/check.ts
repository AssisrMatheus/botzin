import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { disassemble, type Problem } from './disasm.ts';
import { readDso } from './dso.ts';
import { OPCODE_TABLE } from './opcodes.ts';

/** Lowest and highest address the interpreter function and its handlers can occupy (`0x435f70` to its jump table). */
const HANDLER_RANGE = { high: 0x437790, low: 0x435f70 } as const;

/** Lists every `.dso` under `root`, sorted so output is stable across runs. */
export const listDsos = (root: string) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.dso'))
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted();

/** Checks the frozen table itself: 83 rows, numbered in order, each citing a handler inside the interpreter. */
export const checkTable = () => {
  const problems: string[] = [];
  const { dispatch, opcodes } = OPCODE_TABLE;

  if (opcodes.length !== dispatch.entries) {
    problems.push(
      `table has ${String(opcodes.length)} rows, dispatch has ${String(dispatch.entries)}`
    );
  }

  for (const [index, entry] of opcodes.entries()) {
    const handler = Number.parseInt(entry.handler, 16);

    if (entry.opcode !== index) {
      problems.push(`row ${String(index)} is numbered ${String(entry.opcode)}`);
    }

    if (!(handler >= HANDLER_RANGE.low && handler < HANDLER_RANGE.high)) {
      problems.push(
        `${entry.name} cites handler ${entry.handler}, outside the interpreter`
      );
    }
  }

  return problems;
};

/** One file's outcome: its problems (read or decode) and the opcodes it used. */
export type FileResult = {
  readonly file: string;
  readonly instructions: number;
  readonly opcodes: ReadonlyMap<number, number>;
  readonly problems: readonly Problem[];
};

/** Reads and decodes one file, turning a parse failure into a problem at word 0. */
export const checkFile = (file: string): FileResult => {
  const dso = readDso(readFileSync(file));

  if (!dso.ok) {
    return {
      file,
      instructions: 0,
      opcodes: new Map(),
      problems: [
        { ip: 0, message: `byte ${String(dso.offset)}: ${dso.message}` }
      ]
    };
  }

  const result = disassemble(dso);
  const opcodes = new Map<number, number>();

  for (const { opcode } of result.instructions) {
    opcodes.set(opcode, (opcodes.get(opcode) ?? 0) + 1);
  }

  return {
    file,
    instructions: result.instructions.length,
    opcodes,
    problems: result.problems
  };
};
