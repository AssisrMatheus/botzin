import { type Dso } from './dso.ts';
import { OP_FUNC_DECL, opcodeEntry, type OperandKind } from './opcodes.ts';

/** `OP_RETURN` ends every function body and the whole code stream. */
const OP_RETURN = 13;

/** One decoded instruction: where it starts, what it is, and each operand word with its kind. */
export type Instruction = {
  readonly inFunction: boolean;
  readonly ip: number;
  readonly name: string;
  readonly opcode: number;
  readonly operands: readonly {
    readonly kind: OperandKind;
    readonly value: number;
  }[];
};

/** One range or structure violation found while decoding. */
export type Problem = { readonly ip: number; readonly message: string };

/** Whether `offset` starts a NUL-terminated string inside `table`. */
const startsString = (table: Uint8Array, offset: number) =>
  offset < table.length &&
  (offset === 0 || table[offset - 1] === 0) &&
  table.includes(0, offset);

/** Reads the NUL-terminated string at `offset`, or an empty string when out of range. */
export const stringAt = (table: Uint8Array, offset: number) => {
  const end = table.indexOf(0, offset);

  return offset < table.length && end !== -1
    ? new TextDecoder('latin1').decode(table.subarray(offset, end))
    : '';
};

/**
 * Decodes the code stream linearly from ip 0 with the frozen opcode table and checks every operand: string and
 * float indices against the global or function table, jump targets against instruction boundaries, ident slots
 * against the ident table, function bodies against their end ip. Stops at the first undecodable instruction.
 */
export const disassemble = (dso: Dso) => {
  const { code } = dso;
  const instructions: Instruction[] = [];
  const problems: Problem[] = [];
  const identAt = new Map<number, number>();
  const identSlots = new Set<number>();
  const jumps: { from: number; target: number }[] = [];
  let ip = 0;
  let functionEnd = -1;
  let stopped = false;

  for (const entry of dso.identTable) {
    for (const slot of entry.ips) {
      identAt.set(slot, entry.offset);
    }
  }

  /** Records a violation at `at`. */
  const problem = (at: number, message: string) => {
    problems.push({ ip: at, message });
  };

  /** Checks one operand word and queues jump and ident bookkeeping. */
  const checkOperand = (
    at: number,
    kind: OperandKind,
    value: number,
    slot: number,
    inFunction: boolean
  ) => {
    const strings = inFunction ? dso.functionStrings : dso.globalStrings;
    const floats = inFunction ? dso.functionFloats : dso.globalFloats;

    if (kind === 'ident') {
      identSlots.add(slot);

      const offset = identAt.get(slot);

      if (offset === undefined && value !== 0) {
        problem(
          at,
          `ident slot ${String(slot)} is ${String(value)} but not in the ident table`
        );
      } else if (
        offset !== undefined &&
        offset < dso.globalStrings.length &&
        !startsString(dso.globalStrings, offset)
      ) {
        problem(
          at,
          `ident slot ${String(slot)}: offset ${String(offset)} is not a global string start`
        );
      }
    } else if (kind === 'string' && !startsString(strings, value)) {
      problem(
        at,
        `string offset ${String(value)} is outside the ${inFunction ? 'function' : 'global'} string table (${String(strings.length)} bytes)`
      );
    } else if (kind === 'float' && value >= floats.length) {
      problem(
        at,
        `float index ${String(value)} is outside the ${inFunction ? 'function' : 'global'} float table (${String(floats.length)})`
      );
    } else if (kind === 'flag' && value > 1) {
      problem(at, `flag operand is ${String(value)}`);
    } else if (kind === 'char' && value > 0xff) {
      problem(at, `char operand is ${String(value)}`);
    } else if (kind === 'jump') {
      jumps.push({ from: at, target: value });
    }
  };

  while (ip < code.length && !stopped) {
    if (functionEnd !== -1 && ip === functionEnd) {
      functionEnd = -1;
    }

    const inFunction = functionEnd !== -1;
    const opcode = code[ip] ?? 0;
    const entry = opcodeEntry(opcode);

    if (!entry) {
      problem(
        ip,
        `opcode ${String(opcode)} is outside the dispatch table (0..82)`
      );
      stopped = true;
    } else {
      const fixed = entry.operands.length;
      const argc =
        opcode === OP_FUNC_DECL ? (code[ip + 1 + fixed - 1] ?? 0) : 0;
      const kinds: OperandKind[] = [
        ...entry.operands,
        ...Array.from({ length: argc }, () => 'ident' as const)
      ];

      if (ip + 1 + kinds.length > code.length) {
        problem(
          ip,
          `${entry.name} needs ${String(kinds.length)} operands, only ${String(code.length - ip - 1)} words remain`
        );
        stopped = true;
      } else {
        const operands = kinds.map((kind, index) => ({
          kind,
          value: code[ip + 1 + index] ?? 0
        }));

        operands.forEach(({ kind, value }, index) => {
          checkOperand(ip, kind, value, ip + 1 + index, inFunction);
        });

        if (opcode === OP_FUNC_DECL) {
          const end = operands[4]?.value ?? 0;
          const bodyStart = ip + 1 + kinds.length;

          if (inFunction) {
            problem(ip, 'function declared inside a function body');
          } else if (end <= bodyStart || end > code.length) {
            problem(
              ip,
              `function end ${String(end)} is outside (${String(bodyStart)}, ${String(code.length)}]`
            );
          } else if (code[end - 1] !== OP_RETURN) {
            problem(
              ip,
              `function body does not end with OP_RETURN before ip ${String(end)}`
            );
          }

          functionEnd = end;
        }

        if (inFunction && ip + 1 + kinds.length > functionEnd) {
          problem(
            ip,
            `instruction runs past the function end ${String(functionEnd)}`
          );
        }

        instructions.push({
          inFunction,
          ip,
          name: entry.name,
          opcode,
          operands
        });
        ip += 1 + kinds.length;
      }
    }
  }

  if (!stopped) {
    if (ip !== code.length) {
      problem(
        ip,
        `decoding ended at ${String(ip)}, code has ${String(code.length)} words`
      );
    }

    if (functionEnd !== -1 && functionEnd !== ip) {
      problem(ip, `function end ${String(functionEnd)} was never reached`);
    }

    if (code[code.length - 1] !== OP_RETURN) {
      problem(code.length - 1, 'code does not end with OP_RETURN');
    }
  }

  const boundaries = new Set(instructions.map((instruction) => instruction.ip));

  if (!stopped) {
    for (const { from, target } of jumps) {
      if (!boundaries.has(target) && target !== code.length) {
        problem(
          from,
          `jump target ${String(target)} is not an instruction boundary`
        );
      }
    }

    for (const slot of identAt.keys()) {
      if (!identSlots.has(slot)) {
        problem(
          slot,
          `ident table points at word ${String(slot)}, which is not an ident operand`
        );
      }
    }

    for (const { ip: lineIp, line } of dso.lineBreaks) {
      if (!boundaries.has(lineIp)) {
        problem(
          lineIp,
          `line ${String(line)} starts at ip ${String(lineIp)}, which is not an instruction boundary`
        );
      }
    }
  }

  return { instructions, ok: problems.length === 0, problems };
};

/** Renders one instruction as an assembler line with identifiers, strings and floats resolved. */
export const formatInstruction = (dso: Dso, instruction: Instruction) => {
  const slotIdent = new Map(
    dso.identTable.flatMap((entry) =>
      entry.ips.map((slot) => [slot, entry.offset] as const)
    )
  );
  const strings = instruction.inFunction
    ? dso.functionStrings
    : dso.globalStrings;
  const floats = instruction.inFunction ? dso.functionFloats : dso.globalFloats;
  const rendered = instruction.operands.map(({ kind, value }, index) => {
    const slot = instruction.ip + 1 + index;

    if (kind === 'ident') {
      const offset = slotIdent.get(slot);

      return offset === undefined
        ? 'null'
        : `@${JSON.stringify(stringAt(dso.globalStrings, offset))}`;
    }

    return kind === 'string'
      ? JSON.stringify(stringAt(strings, value))
      : kind === 'float'
        ? String(floats[value])
        : kind === 'jump'
          ? `L${String(value)}`
          : String(value);
  });

  return `${String(instruction.ip).padStart(6, '0')}${instruction.inFunction ? ' |' : '  '} ${instruction.name.padEnd(26)} ${rendered.join(' ')}`.trimEnd();
};
