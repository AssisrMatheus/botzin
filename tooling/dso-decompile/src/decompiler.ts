import {
  disassemble,
  type Instruction
} from '@botzin/dso-disasm/src/disasm.ts';
import { type Dso, readDso } from '@botzin/dso-disasm/src/dso.ts';
import { OPCODE_TABLE } from '@botzin/dso-disasm/src/opcodes.ts';

import {
  CALL_TYPE,
  type Expr,
  type FloatBinaryOperator,
  type IntBinaryOperator,
  type ObjectDecl,
  type Stmt
} from './ast.ts';

/** A DSO the decompiler cannot turn into script text; `ip` is the code word it gave up at. */
export class DecompileError extends Error {
  readonly code = 'decompile' as const;
  readonly name = 'DecompileError';

  /** Creates the failure for one code position. */
  constructor(
    readonly ip: number,
    detail: string
  ) {
    super(`ip ${String(ip)}: ${detail}`);
  }
}

/** Opcodes the control-flow decoding looks for by name. */
const CONTROL_OPCODES = [
  'ADD_OBJECT',
  'CREATE_OBJECT',
  'END_OBJECT',
  'FUNC_DECL',
  'JMP',
  'JMPIF',
  'JMPIFF',
  'JMPIFFNOT',
  'JMPIFNOT',
  'RETURN'
] as const;

/** Opcode numbers by short name, from the frozen table (a missing name is a broken table, so it throws at load). */
const OP = Object.fromEntries(
  CONTROL_OPCODES.map((name) => {
    const entry = OPCODE_TABLE.opcodes.find((row) => row.name === `OP_${name}`);

    if (!entry) {
      throw new Error(`frozen opcode table has no OP_${name}`);
    }

    return [name, entry.opcode] as const;
  })
) as Readonly<Record<(typeof CONTROL_OPCODES)[number], number>>;

/** The comparison opcodes and the operator each one is. */
const COMPARISONS: Readonly<Record<string, IntBinaryOperator>> = {
  CMPEQ: '==',
  CMPGE: '>=',
  CMPGR: '>',
  CMPLE: '<=',
  CMPLT: '<',
  CMPNE: '!='
};

/** Integer opcodes (operands on the unsigned stack) and their operators. */
const INT_OPERATORS: Readonly<Record<string, IntBinaryOperator>> = {
  BITAND: '&',
  BITOR: '|',
  MOD: '%',
  SHL: '<<',
  SHR: '>>',
  XOR: '^'
};

/** Float opcodes and their operators. */
const FLOAT_OPERATORS: Readonly<Record<string, FloatBinaryOperator>> = {
  ADD: '+',
  DIV: '/',
  MUL: '*',
  SUB: '-'
};

/** Operators a compound assignment can carry. */
const ASSIGN_OPERATORS: ReadonlySet<string> = new Set([
  '%',
  '&',
  '*',
  '+',
  '-',
  '/',
  '<<',
  '>>',
  '^',
  '|'
]);

/** Names the decompiler had to invent because the DSO holds only their length. */
export type SynthesizedName = {
  readonly name: string;
  readonly offset: number;
};

/** Walk state while decoding statements: the enclosing loop's jump targets. */
type BlockContext = {
  readonly loop: null | {
    readonly breakTarget: number;
    continueTarget: null | number;
  };
};

/** The tree and stack of one value a speculative evaluation produced. */
type Evaluated = { readonly expr: Expr; readonly stack: StackName };

/** What follows a string on the string stack: nothing yet, or the separator its `ADVANCE` instruction recorded. */
type Separator =
  | { readonly code: number; readonly kind: 'char' }
  | { readonly kind: 'comma' | 'nul' | 'plain' };

/** The three value stacks of the interpreter. */
type StackName = 'flt' | 'str' | 'uint';

/** What one instruction did: where to continue and, when a statement-level expression just ended, its tree. */
type Step = { readonly done?: Expr; readonly next: number };

/** One entry of the string stack: a finished value, or the open frame of a call being assembled. */
type StringSlot =
  | { args: Expr[]; readonly kind: 'frame' }
  | {
      readonly expr: Expr;
      readonly kind: 'value';
      separator: null | Separator;
    };

/** Decompiles one parsed DSO into statements, or returns why it cannot. */
export const decompileDso = (dso: Dso) => {
  try {
    return createDecompiler(dso).run();
  } catch (error) {
    if (error instanceof DecompileError) {
      return error;
    }

    throw error;
  }
};

/** Decompiles raw file bytes: parse, check the disassembly, then decompile. */
export const decompileBytes = (bytes: Uint8Array) => {
  const dso = readDso(bytes);

  if (!dso.ok) {
    return new DecompileError(dso.offset, dso.message);
  }

  return decompileDso(dso);
};

/** Reads the NUL-terminated latin1 string at `offset`, or the empty string past the table. */
const readString = (table: Uint8Array, offset: number) => {
  if (offset >= table.length) {
    return '';
  }

  const end = table.indexOf(0, offset);
  let text = '';

  for (let index = offset; index < (end === -1 ? table.length : end); index++) {
    text += String.fromCharCode(table[index] ?? 0);
  }

  return text;
};

/** Builds the decoder for one DSO; everything it needs lives in this closure. */
const createDecompiler = (dso: Dso) => {
  const disassembly = disassemble(dso);

  if (!disassembly.ok) {
    throw new DecompileError(
      disassembly.problems[0]?.ip ?? 0,
      `does not decode: ${disassembly.problems[0]?.message ?? 'unknown problem'}`
    );
  }

  const { code } = dso;
  const instructions = new Map<number, Instruction>(
    disassembly.instructions.map((instruction) => [instruction.ip, instruction])
  );
  const identOffset = new Map<number, number>();

  for (const entry of dso.identTable) {
    for (const slot of entry.ips) {
      identOffset.set(slot, entry.offset);
    }
  }

  const synthesized = synthesizeNames(dso, [...identOffset.values()]);
  const lineAt = new Map<number, number>();

  for (const pair of dso.lineBreaks) {
    lineAt.set(pair.ip, pair.line);
  }

  // A while or for loop ends in a backward JMPIF; the JMPIFNOT before its body (at target - 2) jumps past it.
  const loopByTestJump = new Map<number, number>();

  for (const instruction of disassembly.instructions) {
    if (instruction.opcode === OP.JMPIF || instruction.opcode === OP.JMPIFF) {
      const bodyStart = instruction.operands[0]?.value ?? 0;
      const test = instructions.get(bodyStart - 2);

      if (
        test &&
        (test.opcode === OP.JMPIFNOT || test.opcode === OP.JMPIFFNOT) &&
        test.operands[0]?.value === instruction.ip + 2
      ) {
        loopByTestJump.set(test.ip, instruction.ip);
      }
    }
  }

  /** The instruction at `ip`, or a failure. */
  const at = (ip: number) => {
    const instruction = instructions.get(ip);

    if (!instruction) {
      throw new DecompileError(ip, 'no instruction starts here');
    }

    return instruction;
  };

  /** Raises a decompile failure. */
  const fail = (ip: number, detail: string): never => {
    throw new DecompileError(ip, detail);
  };

  // The compiler resolves an identifier to the first table entry that matches it ignoring case, which can be a
  // string constant spelled differently ("Ammo") ahead of the identifier's own entry ("ammo"). An entry no code word
  // reads as a string constant can only have been added for an identifier, so it gives the true spelling.
  const constantOffsets = new Set<number>();

  for (const instruction of disassembly.instructions) {
    if (!instruction.inFunction) {
      for (const operand of instruction.operands) {
        if (operand.kind === 'string') {
          constantOffsets.add(operand.value);
        }
      }
    }
  }

  const identEntries = new Map<string, number[]>();

  for (let offset = 0; offset < dso.globalStrings.length;) {
    const text = readString(dso.globalStrings, offset);
    const key = text.toLowerCase();

    identEntries.set(key, [...(identEntries.get(key) ?? []), offset]);
    offset += text.length + 1;
  }

  /** The spelling of the identifier whose first matching table entry is at `offset`. */
  const identText = (offset: number) => {
    const text = readString(dso.globalStrings, offset);
    const own = (identEntries.get(text.toLowerCase()) ?? []).find(
      (candidate) => !constantOffsets.has(candidate)
    );

    return own === undefined ? text : readString(dso.globalStrings, own);
  };

  /** The text of an identifier operand, or null when the code word is a null identifier. */
  const identOperand = (instruction: Instruction, index: number) => {
    const offset = identOffset.get(instruction.ip + 1 + index);

    if (offset === undefined) {
      return null;
    }

    return offset < dso.globalStrings.length
      ? identText(offset)
      : (synthesized.get(offset) ??
          fail(instruction.ip, `no name for ident offset ${String(offset)}`));
  };

  /** A non-null identifier operand. */
  const requiredIdent = (instruction: Instruction, index: number) =>
    identOperand(instruction, index) ??
    fail(instruction.ip, 'identifier operand is null');

  /** An operand's raw value. */
  const word = (instruction: Instruction, index: number) =>
    instruction.operands[index]?.value ?? 0;

  /** The ip after an instruction. */
  const after = (instruction: Instruction) =>
    instruction.ip + 1 + instruction.operands.length;

  /** Creates an empty evaluation machine: the three value stacks and the "current" registers. */
  const createMachine = () => {
    const uint: Expr[] = [];
    const flt: Expr[] = [];
    const str: StringSlot[] = [];
    let curVar: null | { id: number; index?: Expr; name: string } = null;
    let curObject: 'new' | Expr | null = null;
    let curField: null | { array?: Expr; id: number; name: string } = null;
    const loaded = new WeakMap<Expr, number>();
    let nextId = 1;

    /** Pops an expression off a typed stack. */
    const pop = (name: 'flt' | 'uint', ip: number) =>
      (name === 'uint' ? uint : flt).pop() ??
      fail(ip, `${name} stack is empty`);

    /** Pops a finished value off the string stack. */
    const popString = (ip: number) => {
      const slot = str.pop();

      if (slot?.kind !== 'value') {
        return fail(ip, 'string stack has no value on top');
      }

      return slot;
    };

    /** Pops the value of the stack a store or conversion reads. */
    const popOf = (name: StackName, ip: number) =>
      name === 'str' ? popString(ip).expr : pop(name, ip);

    /** Pushes a value on a stack. */
    const push = (name: StackName, expr: Expr) => {
      if (name === 'str') {
        str.push({ expr, kind: 'value', separator: null });
      } else {
        (name === 'uint' ? uint : flt).push(expr);
      }
    };

    /** Moves the top value from one stack to another (the conversion instructions). */
    const convert = (from: StackName, to: StackName, ip: number) => {
      push(to, popOf(from, ip));
    };

    /** Applies a binary arithmetic or comparison instruction: the top of the stack is the left operand. */
    const binary = (
      name: 'flt' | 'uint',
      ip: number,
      build: (left: Expr, right: Expr) => Expr,
      result: StackName
    ) => {
      const left = pop(name, ip);
      const right = pop(name, ip);

      push(result, build(left, right));
    };

    /** Evaluates one instruction. Instructions that move the cursor (jumps, objects) return where to continue. */
    const step = (instruction: Instruction): Step => {
      const { ip } = instruction;
      const name = (
        OPCODE_TABLE.opcodes[instruction.opcode]?.name ?? ''
      ).replace(/^OP_/, '');
      const next = after(instruction);
      const strings = instruction.inFunction
        ? dso.functionStrings
        : dso.globalStrings;
      const floats = instruction.inFunction
        ? dso.functionFloats
        : dso.globalFloats;

      /** Finishes a statement-level expression: every stack must be empty again. */
      const finish = (expr: Expr): Step => {
        if (uint.length + flt.length + str.length > 0) {
          return fail(ip, 'a statement left values on the stacks');
        }

        return { done: expr, next };
      };

      switch (name) {
        case 'ADD':
        case 'DIV':
        case 'MUL':
        case 'SUB':
          binary(
            'flt',
            ip,
            (left, right) => ({
              kind: 'fbin',
              left,
              op: FLOAT_OPERATORS[name] ?? '+',
              right
            }),
            'flt'
          );

          return { next };
        case 'ADVANCE_STR':
          topValue(ip).separator = { kind: 'plain' };

          return { next };
        case 'ADVANCE_STR_APPENDCHAR':
          topValue(ip).separator = { code: word(instruction, 0), kind: 'char' };

          return { next };
        case 'ADVANCE_STR_COMMA':
          topValue(ip).separator = { kind: 'comma' };

          return { next };
        case 'ADVANCE_STR_NUL':
          topValue(ip).separator = { kind: 'nul' };

          return { next };
        case 'BITAND':
        case 'BITOR':
        case 'MOD':
        case 'SHL':
        case 'SHR':
        case 'XOR':
          binary(
            'uint',
            ip,
            (left, right) => ({
              kind: 'ibin',
              left,
              op: INT_OPERATORS[name] ?? '%',
              right
            }),
            'uint'
          );

          return { next };
        case 'CALLFUNC':
        case 'CALLFUNC_RESOLVE': {
          const frame = str.pop();

          if (frame?.kind !== 'frame') {
            return fail(ip, 'call without an open frame');
          }

          const callType = word(instruction, 2);

          if (
            callType !== CALL_TYPE.function &&
            callType !== CALL_TYPE.method &&
            callType !== CALL_TYPE.parent
          ) {
            return fail(ip, `call type ${String(callType)}`);
          }

          push('str', {
            args: frame.args,
            callType: callType,
            kind: 'call',
            name: requiredIdent(instruction, 0),
            namespace: identOperand(instruction, 1)
          });

          return { next };
        }
        case 'CMPEQ':
        case 'CMPGE':
        case 'CMPGR':
        case 'CMPLE':
        case 'CMPLT':
        case 'CMPNE':
          binary(
            'flt',
            ip,
            (left, right) => ({
              kind: 'ibin',
              left,
              op: COMPARISONS[name] ?? '==',
              right
            }),
            'uint'
          );

          return { next };
        case 'COMPARE_STR': {
          const right = popString(ip).expr;
          const left = popString(ip);

          if (left.separator?.kind !== 'nul') {
            return fail(ip, 'COMPARE_STR without ADVANCE_STR_NUL');
          }

          push('uint', { eq: true, kind: 'streq', left: left.expr, right });

          return { next };
        }
        case 'CREATE_OBJECT': {
          const object = createObject(instruction, popFrame(ip), true);
          const placeholder = pop('uint', ip);

          if (placeholder.kind !== 'int' || placeholder.value !== 0) {
            return fail(ip, 'object declaration without its 0 placeholder');
          }

          push('uint', object.expr);

          return { next: object.next };
        }
        case 'FLT_TO_NONE':
          return finish(pop('flt', ip));
        case 'FLT_TO_STR':
          convert('flt', 'str', ip);

          return { next };
        case 'FLT_TO_UINT':
          convert('flt', 'uint', ip);

          return { next };
        case 'JMPIF_NP':
        case 'JMPIFNOT_NP': {
          const left = pop('uint', ip);
          const target = word(instruction, 0);
          const right = evaluate(next, target);

          if (right?.stack !== 'uint') {
            return fail(
              ip,
              'right side of a short-circuit operator is not one value'
            );
          }

          push('uint', {
            kind: 'ibin',
            left,
            op: name === 'JMPIF_NP' ? '||' : '&&',
            right: right.expr
          });

          return { next: target };
        }
        case 'JMPIFFNOT':
        case 'JMPIFNOT': {
          const test = pop(name === 'JMPIFNOT' ? 'uint' : 'flt', ip);
          const conditional = conditionalAt(instruction, test);

          if (!conditional) {
            return fail(
              ip,
              'conditional jump inside an expression is not a ?: expression'
            );
          }

          push(conditional.stack, conditional.expr);

          return { next: conditional.next };
        }
        case 'LOADFIELD_FLT':
        case 'LOADFIELD_STR':
        case 'LOADFIELD_UINT': {
          if (!curField || curObject === null || curObject === 'new') {
            return fail(ip, 'field load without an object and a field');
          }

          const expr: Expr = {
            array: curField.array,
            kind: 'slot',
            name: curField.name,
            object: curObject
          };

          loaded.set(expr, curField.id);
          push(
            name === 'LOADFIELD_FLT'
              ? 'flt'
              : name === 'LOADFIELD_UINT'
                ? 'uint'
                : 'str',
            expr
          );

          return { next };
        }
        case 'LOADIMMED_FLT':
          push('flt', {
            kind: 'float',
            value: floats[word(instruction, 0)] ?? 0
          });

          return { next };
        case 'LOADIMMED_IDENT':
          push('str', { kind: 'ident', value: requiredIdent(instruction, 0) });

          return { next };
        case 'LOADIMMED_STR':
          push('str', {
            kind: 'str',
            tag: false,
            value: readString(strings, word(instruction, 0))
          });

          return { next };
        case 'LOADIMMED_UINT':
          push('uint', { kind: 'int', value: word(instruction, 0) | 0 });

          return { next };
        case 'LOADVAR_FLT':
        case 'LOADVAR_STR':
        case 'LOADVAR_UINT': {
          if (!curVar) {
            return fail(ip, 'variable load without a current variable');
          }

          const expr: Expr = {
            index: curVar.index,
            kind: 'var',
            name: curVar.name
          };

          loaded.set(expr, curVar.id);
          push(
            name === 'LOADVAR_FLT'
              ? 'flt'
              : name === 'LOADVAR_UINT'
                ? 'uint'
                : 'str',
            expr
          );

          return { next };
        }
        case 'NEG':
          push('flt', { expr: pop('flt', ip), kind: 'fneg' });

          return { next };
        case 'NOT':
        case 'NOTF': {
          const operand = pop(name === 'NOT' ? 'uint' : 'flt', ip);

          push(
            'uint',
            name === 'NOT' && operand.kind === 'streq' && operand.eq
              ? { ...operand, eq: false }
              : { expr: operand, kind: 'inot', op: '!' }
          );

          return { next };
        }
        case 'ONESCOMPLEMENT':
          push('uint', { expr: pop('uint', ip), kind: 'inot', op: '~' });

          return { next };
        case 'PUSH': {
          const value = popString(ip);
          const frame = str[str.length - 1];

          if (frame?.kind !== 'frame') {
            return fail(ip, 'PUSH without an open frame');
          }

          frame.args.push(value.expr);

          return { next };
        }
        case 'PUSH_FRAME':
          str.push({ args: [], kind: 'frame' });

          return { next };
        case 'REWIND_STR': {
          const right = popString(ip).expr;
          const left = popString(ip);
          const { separator } = left;

          if (!separator || separator.kind === 'nul') {
            return fail(ip, 'REWIND_STR without a matching ADVANCE');
          }

          push(
            'str',
            separator.kind === 'comma'
              ? { kind: 'comma', left: left.expr, right }
              : {
                  appendChar: separator.kind === 'char' ? separator.code : 0,
                  kind: 'strcat',
                  left: left.expr,
                  right
                }
          );

          return { next };
        }
        case 'SAVEFIELD_FLT':
        case 'SAVEFIELD_STR':
        case 'SAVEFIELD_UINT': {
          if (!curField || curObject === null) {
            return fail(ip, 'field store without an object and a field');
          }

          const object = curObject === 'new' ? undefined : curObject;

          if (name === 'SAVEFIELD_STR') {
            push('str', {
              array: curField.array,
              kind: 'slotAssign',
              name: curField.name,
              object,
              value: popString(ip).expr
            });

            return { next };
          }

          const stack = name === 'SAVEFIELD_FLT' ? 'flt' : 'uint';
          const value = pop(stack, ip);

          if (
            !object ||
            (value.kind !== 'fbin' && value.kind !== 'ibin') ||
            !ASSIGN_OPERATORS.has(value.op) ||
            loaded.get(value.left) !== curField.id
          ) {
            return fail(
              ip,
              'numeric field store that is not a compound assignment'
            );
          }

          push(stack, {
            array: curField.array,
            kind: 'slotAssignOp',
            name: curField.name,
            object,
            op: value.op as FloatBinaryOperator,
            value: value.right
          });

          return { next };
        }
        case 'SAVEVAR_FLT':
        case 'SAVEVAR_STR':
        case 'SAVEVAR_UINT': {
          if (!curVar) {
            return fail(ip, 'variable store without a current variable');
          }

          const stack =
            name === 'SAVEVAR_FLT'
              ? 'flt'
              : name === 'SAVEVAR_UINT'
                ? 'uint'
                : 'str';
          const value = popOf(stack, ip);

          if (
            stack !== 'str' &&
            (value.kind === 'fbin' || value.kind === 'ibin') &&
            ASSIGN_OPERATORS.has(value.op) &&
            loaded.get(value.left) === curVar.id
          ) {
            push(stack, {
              expr: value.right,
              index: curVar.index,
              kind: 'assignOp',
              name: curVar.name,
              op: value.op as FloatBinaryOperator
            });
          } else {
            push(stack, {
              expr: value,
              index: curVar.index,
              kind: 'assign',
              name: curVar.name
            });
          }

          return { next };
        }
        case 'SETCURFIELD':
          curField = { id: nextId++, name: requiredIdent(instruction, 0) };

          return { next };
        case 'SETCURFIELD_ARRAY':
          if (!curField) {
            return fail(ip, 'array index without a current field');
          }

          curField = { ...curField, array: popString(ip).expr };

          return { next };
        case 'SETCUROBJECT':
          curObject = popString(ip).expr;

          return { next };
        case 'SETCUROBJECT_NEW':
          curObject = 'new';

          return { next };
        case 'SETCURVAR':
        case 'SETCURVAR_CREATE':
          curVar = { id: nextId++, name: requiredIdent(instruction, 0) };

          return { next };
        case 'SETCURVAR_ARRAY':
        case 'SETCURVAR_ARRAY_CREATE': {
          const joined = popString(ip).expr;

          if (
            joined.kind !== 'strcat' ||
            joined.appendChar !== 0 ||
            joined.left.kind !== 'ident'
          ) {
            return fail(ip, 'array variable name is not name @ index');
          }

          curVar = {
            id: nextId++,
            index: joined.right,
            name: joined.left.value
          };

          return { next };
        }
        case 'STR_TO_FLT':
          convert('str', 'flt', ip);

          return { next };
        case 'STR_TO_NONE':
          return finish(popString(ip).expr);
        case 'STR_TO_UINT':
          convert('str', 'uint', ip);

          return { next };
        case 'TAG_TO_STR':
          push('str', {
            kind: 'str',
            tag: true,
            value: readString(strings, word(instruction, 0))
          });

          return { next };
        case 'TERMINATE_REWIND_STR':
          return { next };
        case 'UINT_TO_FLT':
          convert('uint', 'flt', ip);

          return { next };
        case 'UINT_TO_NONE':
          return finish(pop('uint', ip));
        case 'UINT_TO_STR':
          convert('uint', 'str', ip);

          return { next };
        default:
          return fail(ip, `OP_${name} is not an expression instruction`);
      }
    };

    /** The value on top of the string stack, which an `ADVANCE` instruction marks. */
    const topValue = (ip: number) => {
      const slot = str[str.length - 1];

      if (slot?.kind !== 'value') {
        return fail(ip, 'ADVANCE without a value on the string stack');
      }

      return slot;
    };

    /** Pops the open call frame (the class, name and arguments of a `new`). */
    const popFrame = (ip: number) => {
      const slot = str.pop();

      if (slot?.kind !== 'frame') {
        return fail(ip, 'no open frame');
      }

      return slot;
    };

    /** Whether nothing is pending on any stack. */
    const isEmpty = () => uint.length + flt.length + str.length === 0;

    /** Whether the only pending value is `count` on the named stack (the test of a conditional jump). */
    const holdsOnly = (name: 'flt' | 'uint') =>
      (name === 'uint' ? uint.length : flt.length) === 1 &&
      (name === 'uint' ? flt.length : uint.length) === 0 &&
      str.length === 0;

    /** The single value of a speculative evaluation, when the machine holds exactly one. */
    const single = (): Evaluated | null => {
      const total = uint.length + flt.length + str.length;

      if (total !== 1) {
        return null;
      }

      const value =
        uint[0] ?? flt[0] ?? (str[0]?.kind === 'value' ? str[0].expr : null);

      return value
        ? {
            expr: value,
            stack: uint.length ? 'uint' : flt.length ? 'flt' : 'str'
          }
        : null;
    };

    return { holdsOnly, isEmpty, pop, popFrame, popOf, push, single, step };
  };

  /** Runs a fresh machine over `[from, to)` and returns the single value it leaves, or null if the code is not an expression. */
  const evaluate = (from: number, to: number): Evaluated | null => {
    try {
      const machine = createMachine();
      let ip = from;

      while (ip < to) {
        const result = machine.step(at(ip));

        if (result.done) {
          return null;
        }

        ip = result.next;
      }

      return ip === to ? machine.single() : null;
    } catch (error) {
      if (error instanceof DecompileError) {
        return null;
      }

      throw error;
    }
  };

  /** Recognises `test ? a : b` at a JMPIFNOT/JMPIFFNOT whose test was just popped; null when it is a statement. */
  const conditionalAt = (jump: Instruction, test: Expr) => {
    const elseStart = word(jump, 0);
    const skip = instructions.get(elseStart - 2);

    if (skip?.opcode !== OP.JMP) {
      return null;
    }

    const end = word(skip, 0);
    const first = evaluate(after(jump), skip.ip);
    const second = first ? evaluate(elseStart, end) : null;

    if (!first || second?.stack !== first.stack || end <= elseStart) {
      return null;
    }

    return {
      expr: { else: second.expr, kind: 'cond', test, then: first.expr } as Expr,
      next: end,
      stack: first.stack
    };
  };

  /** Builds a `new`/`datablock` node from its call frame and decodes the field and sub-object code after the instruction. */
  const createObject = (
    instruction: Instruction,
    frame: { readonly args: readonly Expr[] },
    root: boolean
  ): { readonly expr: ObjectDecl; readonly next: number } => {
    const [className, name, ...args] = frame.args;

    if (!className || !name) {
      return fail(
        instruction.ip,
        'object declaration without a class and a name'
      );
    }

    const isDatablock = word(instruction, 1) === 1;
    const failJump = word(instruction, 2);
    const slots: Extract<Expr, { kind: 'slotAssign' }>[] = [];
    let cursor = after(instruction);

    while (at(cursor).opcode !== OP.ADD_OBJECT) {
      const machine = createMachine();

      for (;;) {
        const result = machine.step(at(cursor));

        cursor = result.next;

        if (result.done) {
          if (result.done.kind !== 'slotAssign' || result.done.object) {
            return fail(cursor, 'an object field is not a plain assignment');
          }

          slots.push(result.done);
          break;
        }
      }
    }

    const add = at(cursor);

    if ((word(add, 0) === 1) !== root) {
      return fail(cursor, 'ADD_OBJECT root flag does not match the nesting');
    }

    cursor = after(add);

    const subObjects: ObjectDecl[] = [];

    while (at(cursor).opcode !== OP.END_OBJECT) {
      const machine = createMachine();

      while (at(cursor).opcode !== OP.CREATE_OBJECT) {
        const result = machine.step(at(cursor));

        if (result.done) {
          return fail(cursor, 'statement inside an object body');
        }

        cursor = result.next;
      }

      const sub = at(cursor);
      const header = createObject(sub, machine.popFrame(sub.ip), false);

      subObjects.push(header.expr);
      // The sub-object's own END_OBJECT ends at its fail jump, which is where the next sibling starts.
      cursor = header.next;
    }

    const end = at(cursor);

    if (after(end) !== failJump) {
      return fail(cursor, 'END_OBJECT is not at the declaration end');
    }

    if (word(end, 0) !== (root || isDatablock ? 1 : 0)) {
      return fail(
        cursor,
        'END_OBJECT flag does not match the declaration kind'
      );
    }

    return {
      expr: {
        args,
        className,
        datablock: isDatablock,
        kind: 'object',
        name,
        parent: identOperand(instruction, 0) ?? '',
        slots,
        subObjects
      },
      next: failJump
    };
  };

  return { run };

  /** Decodes every top-level statement and function. */
  function run() {
    const statements: Stmt[] = [];
    let ip = 0;
    const end = code.length - 1;

    while (ip < end) {
      const instruction = at(ip);

      if (instruction.opcode === OP.FUNC_DECL) {
        const decoded = decodeFunction(instruction);

        statements.push(decoded.stmt);
        ip = decoded.next;
      } else {
        const decoded = decodeStatement(ip, end, { loop: null }, false);

        statements.push(decoded.stmt);
        ip = decoded.next;
      }
    }

    return {
      ok: true as const,
      statements,
      synthesized: [...synthesized.entries()].map(([offset, name]) => ({
        name,
        offset
      }))
    };
  }

  /** Decodes a function declaration and its body. */
  function decodeFunction(instruction: Instruction) {
    const argc = word(instruction, 5);
    const args = Array.from({ length: argc }, (_, index) =>
      requiredIdent(instruction, 6 + index)
    );
    const endIp = word(instruction, 4);
    const bodyStart = after(instruction);
    const decoded = decodeBlock(bodyStart, endIp - 1, { loop: null }, true);

    if (decoded.stoppedAt !== endIp - 1) {
      return fail(
        decoded.stoppedAt,
        'function body does not end at its end ip'
      );
    }

    return {
      next: endIp,
      stmt: {
        args,
        body: decoded.stmts,
        kind: 'function',
        name: requiredIdent(instruction, 0),
        namespace: identOperand(instruction, 1),
        package: identOperand(instruction, 2)
      } as Stmt
    };
  }

  /**
   * Decodes statements in `[start, end)`. Inside a function every statement starts at a line-table entry, so a
   * position without one is the end expression of an enclosing `for` loop and stops the block.
   */
  function decodeBlock(
    start: number,
    end: number,
    context: BlockContext,
    inFunction: boolean
  ) {
    const stmts: Stmt[] = [];
    let ip = start;

    while (ip < end) {
      if (inFunction && !lineAt.has(ip)) {
        break;
      }

      const decoded = decodeStatement(ip, end, context, inFunction);

      stmts.push(decoded.stmt);
      ip = decoded.next;
    }

    return { stmts, stoppedAt: ip };
  }

  /** Whether a `for` loop's test follows `from` before any other statement starts (so what came before is its init). */
  function loopTestFollows(from: number, end: number) {
    const jump = Math.min(
      ...[...loopByTestJump.keys()].filter((key) => key >= from && key < end)
    );

    if (!Number.isFinite(jump)) {
      return false;
    }

    for (let ip = from + 1; ip <= jump; ip++) {
      if (lineAt.has(ip)) {
        return false;
      }
    }

    return true;
  }

  /** Decodes one statement that starts at `start`. */
  function decodeStatement(
    start: number,
    end: number,
    context: BlockContext,
    inFunction: boolean
  ): { next: number; stmt: Stmt } {
    const line = lineAt.get(start) ?? 0;
    const first = at(start);

    if (first.opcode === OP.JMP) {
      const target = word(first, 0);
      const loop = context.loop;

      if (!loop) {
        return fail(start, 'JMP outside a loop is not a break or continue');
      }

      if (target === loop.breakTarget) {
        return { next: after(first), stmt: { kind: 'break', line } };
      }

      loop.continueTarget ??= target;

      if (target !== loop.continueTarget) {
        return fail(start, 'JMP to an unknown loop target');
      }

      return { next: after(first), stmt: { kind: 'continue', line } };
    }

    let machine = createMachine();
    let init: Expr | null = null;
    let testStart = start;
    let cursor = start;

    for (;;) {
      if (cursor >= end) {
        return fail(cursor, 'statement runs past the end of its block');
      }

      const instruction = at(cursor);

      if (instruction.opcode === OP.RETURN) {
        if (machine.isEmpty()) {
          return {
            next: after(instruction),
            stmt: { expr: null, kind: 'return', line }
          };
        }

        return {
          next: after(instruction),
          stmt: { expr: machine.popOf('str', cursor), kind: 'return', line }
        };
      }

      if (
        instruction.opcode === OP.JMPIFNOT ||
        instruction.opcode === OP.JMPIFFNOT
      ) {
        const stack = instruction.opcode === OP.JMPIFNOT ? 'uint' : 'flt';

        // With only the test pending this starts a statement (if, while, for) or a `?:` at the start of an expression.
        if (machine.holdsOnly(stack)) {
          const test = machine.pop(stack, cursor);
          const loopClose = loopByTestJump.get(cursor);

          if (loopClose !== undefined) {
            return decodeLoop(
              instruction,
              loopClose,
              { init, line, test, testStart },
              context,
              inFunction
            );
          }

          const conditional = conditionalAt(instruction, test);

          if (!conditional) {
            return decodeIf(instruction, test, line, context, inFunction);
          }

          machine.push(conditional.stack, conditional.expr);
          cursor = conditional.next;
          continue;
        }
      }

      const result = machine.step(instruction);

      if (result.done) {
        if (
          inFunction &&
          result.next < end &&
          !lineAt.has(result.next) &&
          loopTestFollows(result.next, end)
        ) {
          init = result.done;
          testStart = result.next;
          machine = createMachine();
          cursor = result.next;
          continue;
        }

        return {
          next: result.next,
          stmt: { expr: result.done, kind: 'expr', line }
        };
      }

      cursor = result.next;
    }
  }

  /** Decodes an `if` (with optional `else`) whose test was just popped at `jump`. */
  function decodeIf(
    jump: Instruction,
    test: Expr,
    line: number,
    context: BlockContext,
    inFunction: boolean
  ): { next: number; stmt: Stmt } {
    const elseStart = word(jump, 0);
    const skip = instructions.get(elseStart - 2);
    const skipTarget = skip?.opcode === OP.JMP ? word(skip, 0) : 0;
    const loop = context.loop;
    const isStructuralJump =
      skip?.opcode === OP.JMP &&
      skipTarget > elseStart &&
      (inFunction
        ? !lineAt.has(skip.ip)
        : !loop ||
          (skipTarget !== loop.breakTarget &&
            skipTarget !== loop.continueTarget));
    const thenEnd = isStructuralJump ? elseStart - 2 : elseStart;
    const thenBlock = decodeBlock(after(jump), thenEnd, context, inFunction);

    if (thenBlock.stoppedAt !== thenEnd) {
      return fail(
        thenBlock.stoppedAt,
        'then block does not end at the else jump'
      );
    }

    if (!isStructuralJump) {
      return {
        next: elseStart,
        stmt: { else: null, kind: 'if', line, test, then: thenBlock.stmts }
      };
    }

    const elseBlock = decodeBlock(elseStart, skipTarget, context, inFunction);

    if (elseBlock.stoppedAt !== skipTarget) {
      return fail(elseBlock.stoppedAt, 'else block does not end at the if end');
    }

    return {
      next: skipTarget,
      stmt: {
        else: elseBlock.stmts,
        kind: 'if',
        line,
        test,
        then: thenBlock.stmts
      }
    };
  }

  /** Decodes a `while` or `for` loop: its test was popped at `jump`, and `closeIp` is the closing backward jump. */
  function decodeLoop(
    jump: Instruction,
    closeIp: number,
    head: { init: Expr | null; line: number; test: Expr; testStart: number },
    context: BlockContext,
    inFunction: boolean
  ): { next: number; stmt: Stmt } {
    const bodyStart = after(jump);
    const testLength = jump.ip - head.testStart;
    const bottomStart = closeIp - testLength;

    if (bottomStart < bodyStart) {
      return fail(jump.ip, 'loop test is longer than the loop');
    }

    const inner = {
      breakTarget: closeIp + 2,
      continueTarget: null as null | number
    };
    const body = decodeBlock(
      bodyStart,
      bottomStart,
      { loop: inner },
      inFunction
    );
    let end: Expr | null = null;

    if (body.stoppedAt !== bottomStart) {
      const result = evaluateStatement(body.stoppedAt, bottomStart);

      if (!result) {
        return fail(body.stoppedAt, 'loop end expression does not decode');
      }

      end = result;

      if (
        inner.continueTarget !== null &&
        inner.continueTarget !== body.stoppedAt
      ) {
        return fail(
          body.stoppedAt,
          'continue does not jump to the end expression'
        );
      }
    } else if (
      inner.continueTarget !== null &&
      inner.continueTarget !== bottomStart
    ) {
      return fail(bottomStart, 'continue does not jump to the closing test');
    }

    return {
      next: closeIp + 2,
      stmt: {
        body: body.stmts,
        end,
        init: head.init,
        kind: 'loop',
        line: head.line,
        test: head.test
      }
    };
  }

  /** Decodes `[from, to)` as exactly one statement-level expression. */
  function evaluateStatement(from: number, to: number) {
    const machine = createMachine();
    let ip = from;

    while (ip < to) {
      const result = machine.step(at(ip));

      if (result.done) {
        return result.next === to ? result.done : null;
      }

      ip = result.next;
    }

    return null;
  }
};

/**
 * Invents names for the identifiers the compiler added to its string table after writing it (function parameters
 * that the body never uses). Only their offsets survive in the file, so a name's length is the gap to the next such
 * offset; the last one's length is unknowable and gets a fixed guess.
 */
const synthesizeNames = (dso: Dso, offsets: readonly number[]) => {
  const unknown = [
    ...new Set(offsets.filter((offset) => offset >= dso.globalStrings.length))
  ].sort((a, b) => a - b);
  const used = new Set<string>();

  for (let offset = 0; offset < dso.globalStrings.length;) {
    const text = readString(dso.globalStrings, offset);

    used.add(text.toLowerCase());
    offset += text.length + 1;
  }

  const names = new Map<number, string>();

  unknown.forEach((offset, index) => {
    const nextOffset = unknown[index + 1];
    const length =
      nextOffset === undefined ? UNKNOWN_LAST_LENGTH : nextOffset - offset - 1;
    let counter = offset;
    let name = '';

    do {
      name = `%${`p${counter.toString(36)}`.padEnd(Math.max(length - 1, 1), '_').slice(0, Math.max(length - 1, 1))}`;
      counter += 1;
    } while (used.has(name.toLowerCase()) || name.length !== length);

    used.add(name.toLowerCase());
    names.set(offset, name);
  });

  return names;
};

/** Length guessed for the last invented name, whose size the file does not record. */
const UNKNOWN_LAST_LENGTH = 6;
