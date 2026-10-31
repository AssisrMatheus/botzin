import { OPCODE_TABLE } from '@botzin/dso-disasm/src/opcodes.ts';

import {
  type AssignOperator,
  CALL_TYPE,
  type Expr,
  type ObjectDecl,
  preferredType,
  type Stmt,
  type TypeReq
} from './ast.ts';
import { parseScript } from './parser.ts';

/**
 * The DSO version 33 writer: TorqueScript text in, compiled bytes out. It follows the structure of the stock
 * compiler (a precompile pass that fills the string and float tables in tree order, then a code pass), and takes
 * its opcode numbers from the frozen table. Its only input is script text: it never reads a DSO or a disassembly,
 * which is what makes the round trip an oracle (T-003).
 */

/** Version word written first (`FUN_0043bb40` stores 0x21). */
const DSO_VERSION = 33;

/** A code word at or above this value is written as `0xFF` plus four bytes. */
const WIDE_WORD = 0xff;

/** Tag strings are allocated at least this long; the unwritten tail keeps whatever the allocator held. */
const TAG_MIN_LENGTH = 7;

/**
 * Byte found after the NUL of the one short tag string in the corpus (`Kick`, `kickPlayerDlg.gui.dso`): `0xCE`.
 * `HYPOTHESIS`: it is the original build's allocator fill, so every padded tag gets it.
 */
const TAG_PADDING_BYTE = 0xce;

/** Opcode names the compiler emits. */
const OPCODE_NAMES = [
  'ADD',
  'ADD_OBJECT',
  'ADVANCE_STR',
  'ADVANCE_STR_APPENDCHAR',
  'ADVANCE_STR_COMMA',
  'ADVANCE_STR_NUL',
  'BITAND',
  'BITOR',
  'CALLFUNC',
  'CALLFUNC_RESOLVE',
  'CMPEQ',
  'CMPGE',
  'CMPGR',
  'CMPLE',
  'CMPLT',
  'CMPNE',
  'COMPARE_STR',
  'CREATE_OBJECT',
  'DIV',
  'END_OBJECT',
  'FLT_TO_NONE',
  'FLT_TO_STR',
  'FLT_TO_UINT',
  'FUNC_DECL',
  'JMP',
  'JMPIF',
  'JMPIFF',
  'JMPIFFNOT',
  'JMPIFNOT',
  'JMPIFNOT_NP',
  'JMPIF_NP',
  'LOADFIELD_FLT',
  'LOADFIELD_STR',
  'LOADFIELD_UINT',
  'LOADIMMED_FLT',
  'LOADIMMED_IDENT',
  'LOADIMMED_STR',
  'LOADIMMED_UINT',
  'LOADVAR_FLT',
  'LOADVAR_STR',
  'LOADVAR_UINT',
  'MOD',
  'MUL',
  'NEG',
  'NOT',
  'NOTF',
  'ONESCOMPLEMENT',
  'PUSH',
  'PUSH_FRAME',
  'RETURN',
  'REWIND_STR',
  'SAVEFIELD_FLT',
  'SAVEFIELD_STR',
  'SAVEFIELD_UINT',
  'SAVEVAR_FLT',
  'SAVEVAR_STR',
  'SAVEVAR_UINT',
  'SETCURFIELD',
  'SETCURFIELD_ARRAY',
  'SETCUROBJECT',
  'SETCUROBJECT_NEW',
  'SETCURVAR',
  'SETCURVAR_ARRAY',
  'SETCURVAR_ARRAY_CREATE',
  'SETCURVAR_CREATE',
  'SHL',
  'SHR',
  'STR_TO_FLT',
  'STR_TO_NONE',
  'STR_TO_UINT',
  'SUB',
  'TAG_TO_STR',
  'TERMINATE_REWIND_STR',
  'UINT_TO_FLT',
  'UINT_TO_NONE',
  'UINT_TO_STR',
  'XOR'
] as const;

/** Name of an opcode the compiler emits. */
type OpName = (typeof OPCODE_NAMES)[number];

/** Opcode numbers by name, read from the frozen table (a missing name is a broken table, so it throws at load). */
const OP = Object.fromEntries(
  OPCODE_NAMES.map((name) => {
    const entry = OPCODE_TABLE.opcodes.find((row) => row.name === `OP_${name}`);

    if (!entry) {
      throw new Error(`frozen opcode table has no OP_${name}`);
    }

    return [name, entry.opcode] as const;
  })
) as Readonly<Record<OpName, number>>;

/** The jump slots of `break` and `continue` statements inside one loop, patched when the loop ends. */
type LoopContext = { readonly breaks: number[]; readonly continues: number[] };

/** One string table: entries in insertion order, each at a running offset. */
type StringTable = {
  readonly entries: {
    readonly len: number;
    readonly start: number;
    readonly string: string;
    readonly tag: boolean;
  }[];
  total: number;
};

/** Failure of the compiler itself (a tree it cannot express in version 33). */
export class ScriptCompileError extends Error {
  readonly code = 'script-compile' as const;
  readonly name = 'ScriptCompileError';
}

/** Lower-cases ASCII only, as the C `stricmp` of the original does. */
const asciiLower = (text: string) =>
  text.replaceAll(/[A-Z]/g, (letter) => letter.toLowerCase());

/** Adds a string unless an entry of the same tag-ness and text exists; returns its offset (stock `CompilerStringTable::add`). */
const addString = (
  table: StringTable,
  text: string,
  caseSensitive = true,
  tag = false
) => {
  const wanted = caseSensitive ? text : asciiLower(text);
  const found = table.entries.find(
    (entry) =>
      entry.tag === tag &&
      (caseSensitive ? entry.string : asciiLower(entry.string)) === wanted
  );

  if (found) {
    return found.start;
  }

  const start = table.total;
  let len = text.length + 1;

  if (tag && len < TAG_MIN_LENGTH) {
    len = TAG_MIN_LENGTH;
  }

  table.entries.push({ len, start, string: text, tag });
  table.total += len;

  return start;
};

/** `printf("%g")` of a double, as the stock compiler renders a float constant used as a string. */
export const formatG = (value: number) => {
  if (value === 0) {
    return Object.is(value, -0) ? '-0' : '0';
  }

  if (!Number.isFinite(value)) {
    return Number.isNaN(value) ? 'nan' : value > 0 ? 'inf' : '-inf';
  }

  const exponential = value.toExponential(5);
  const [mantissaText = '', exponentText = '0'] = exponential.split('e');
  const exponent = Number.parseInt(exponentText, 10);

  if (exponent < -4 || exponent >= 6) {
    const mantissa = mantissaText.includes('.')
      ? mantissaText.replace(/0+$/, '').replace(/\.$/, '')
      : mantissaText;
    const sign = exponent < 0 ? '-' : '+';

    return `${mantissa}e${sign}${String(Math.abs(exponent)).padStart(2, '0')}`;
  }

  const fixed = value.toFixed(Math.max(0, 5 - exponent));

  return fixed.includes('.')
    ? fixed.replace(/0+$/, '').replace(/\.$/, '')
    : fixed;
};

/** Parses a number the way the stock `consoleStringToNumber` does for a string used as a number. */
const stringToNumber = (text: string) => {
  const match =
    /^\s*[+-]?(?:\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)/.exec(text);
  const value = match ? Number.parseFloat(match[0]) : 0;

  if (value !== 0) {
    return value;
  }

  return asciiLower(text) === 'true' ? 1 : 0;
};

/** Operand of `OP_JMP`-style instructions and similar: maps a compound assignment operator to its opcode. */
const ASSIGN_OPCODES = {
  '%': 'MOD',
  '&': 'BITAND',
  '*': 'MUL',
  '+': 'ADD',
  '-': 'SUB',
  '/': 'DIV',
  '<<': 'SHL',
  '>>': 'SHR',
  '^': 'XOR',
  '|': 'BITOR'
} as const satisfies Partial<Record<AssignOperator, OpName>>;

/** Opcode and operand type of each integer or comparison operator (`getSubTypeOperand`). */
const INT_BINARY = {
  '!=': ['CMPNE', 'float'],
  '%': ['MOD', 'uint'],
  '&': ['BITAND', 'uint'],
  '&&': ['AND', 'uint'],
  '<': ['CMPLT', 'float'],
  '<<': ['SHL', 'uint'],
  '<=': ['CMPLE', 'float'],
  '==': ['CMPEQ', 'float'],
  '>': ['CMPGR', 'float'],
  '>=': ['CMPGE', 'float'],
  '>>': ['SHR', 'uint'],
  '^': ['XOR', 'uint'],
  '|': ['BITOR', 'uint'],
  '||': ['OR', 'uint']
} as const;

/** Opcode of each float arithmetic operator. */
const FLOAT_BINARY = {
  '*': 'MUL',
  '+': 'ADD',
  '-': 'SUB',
  '/': 'DIV'
} as const;

/** Conversion opcode from one stack type to another (`conversionOp`). */
const CONVERSIONS = {
  float: { none: 'FLT_TO_NONE', string: 'FLT_TO_STR', uint: 'FLT_TO_UINT' },
  string: { float: 'STR_TO_FLT', none: 'STR_TO_NONE', uint: 'STR_TO_UINT' },
  uint: { float: 'UINT_TO_FLT', none: 'UINT_TO_NONE', string: 'UINT_TO_STR' }
} as const;

/** Compiles TorqueScript text to a version 33 DSO, or returns the syntax or compile error. */
export const compileScript = (source: string) => {
  const parsed = parseScript(source);

  if (!('ok' in parsed)) {
    return parsed;
  }

  return compileProgram(parsed.statements);
};

/** Compiles a parsed program to DSO bytes. */
export const compileProgram = (statements: readonly Stmt[]) => {
  const globalStrings: StringTable = { entries: [], total: 0 };
  const functionStrings: StringTable = { entries: [], total: 0 };
  const globalFloats: number[] = [];
  const functionFloats: number[] = [];
  const identTable: { ips: number[]; offset: number }[] = [];
  const lineBreaks: { ip: number; line: number }[] = [];
  const code: number[] = [];
  let strings = globalStrings;
  let floats = globalFloats;
  let inFunction = false;

  /** Adds an identifier to the global string table at precompile time (case-sensitive). */
  const precompileIdent = (ident: null | string) => {
    if (ident !== null) {
      addString(globalStrings, ident);
    }
  };

  /** Adds a float to the current float table; returns its index. */
  const addFloat = (value: number) => {
    const found = floats.indexOf(value);

    if (found !== -1) {
      return found;
    }

    floats.push(value);

    return floats.length - 1;
  };

  /** Writes an identifier operand: the word stays 0, the ident table remembers where (stock `STEtoU32`). */
  const emitIdent = (ident: null | string, at: number) => {
    if (ident === null) {
      return;
    }

    const offset = addString(globalStrings, ident, false);
    const entry = identTable.find((candidate) => candidate.offset === offset);

    if (entry) {
      entry.ips.splice(1, 0, at);
    } else {
      identTable.unshift({ ips: [at], offset });
    }
  };

  /** Looks up the offset of a string the precompile pass already added to the current table. */
  const stringIndex = (text: string, tag = false) => {
    const before = strings.total;
    const offset = addString(strings, text, true, tag);

    if (strings.total !== before) {
      throw new ScriptCompileError(
        `string ${JSON.stringify(text)} was not precompiled`
      );
    }

    return offset;
  };

  /** Precompiles a statement list. */
  const precompileBlock = (block: readonly Stmt[], loopDepth: number) => {
    for (const statement of block) {
      precompileStatement(statement, loopDepth);
    }
  };

  /** Fills the tables for one statement, in the order the stock precompile visits its nodes. */
  const precompileStatement = (statement: Stmt, loopDepth: number) => {
    switch (statement.kind) {
      case 'break':
      case 'continue':
        return;
      case 'expr':
        precompile(statement.expr, 'none');

        return;
      case 'function': {
        strings = functionStrings;
        floats = functionFloats;
        precompileIdent(statement.name);
        precompileIdent(statement.namespace);
        precompileIdent(statement.package);
        precompileBlock(statement.body, 0);
        strings = globalStrings;
        floats = globalFloats;

        return;
      }
      case 'if':
        precompile(statement.test, testType(statement.test));
        precompileBlock(statement.then, loopDepth);

        if (statement.else) {
          precompileBlock(statement.else, loopDepth);
        }

        return;
      case 'loop':
        if (statement.init) {
          precompile(statement.init, 'none');
        }

        precompile(statement.test, testType(statement.test));
        precompileBlock(statement.body, loopDepth + 1);

        if (statement.end) {
          precompile(statement.end, 'none');
        }

        return;
      case 'return':
        if (statement.expr) {
          precompile(statement.expr, 'string');
        }
    }
  };

  /** The type a test expression is compiled at: unsigned when it prefers it, else float. */
  const testType = (test: Expr): TypeReq =>
    preferredType(test) === 'uint' ? 'uint' : 'float';

  /** Fills the tables for an expression compiled at `type`. */
  const precompile = (expr: Expr, type: TypeReq): void => {
    switch (expr.kind) {
      case 'assign': {
        const sub = assignType(expr.expr, type);

        precompile(expr.expr, sub);
        precompileIdent(expr.name);

        if (expr.index) {
          precompile(expr.index, 'string');
        }

        return;
      }
      case 'assignOp': {
        precompileIdent(expr.name);
        precompile(expr.expr, assignOpType(expr.op));

        if (expr.index) {
          precompile(expr.index, 'string');
        }

        return;
      }
      case 'call':
        precompileIdent(expr.name);
        precompileIdent(expr.namespace);

        for (const arg of expr.args) {
          precompile(arg, 'string');
        }

        return;
      case 'comma':
      case 'strcat':
      case 'streq':
        precompile(expr.left, 'string');
        precompile(expr.right, 'string');

        return;
      case 'cond': {
        precompile(expr.test, testType(expr.test));
        precompile(expr.then, type);
        precompile(expr.else, type);

        return;
      }
      case 'fbin':
        precompile(expr.left, 'float');
        precompile(expr.right, 'float');

        return;
      case 'float':
        if (type === 'string') {
          addString(strings, formatG(expr.value));
        } else if (type === 'float') {
          addFloat(expr.value);
        }

        return;
      case 'fneg':
        precompile(expr.expr, 'float');

        return;
      case 'ibin': {
        const [, operandType] = INT_BINARY[expr.op];

        precompile(expr.left, operandType);
        precompile(expr.right, operandType);

        return;
      }
      case 'ident':
        if (type === 'string') {
          precompileIdent(expr.value);
        } else if (type === 'float') {
          addFloat(stringToNumber(expr.value));
        }

        return;
      case 'inot': {
        const integer = unaryIsInteger(expr);

        precompile(expr.expr, integer ? 'uint' : 'float');

        return;
      }
      case 'int':
        if (type === 'string') {
          addString(strings, String(expr.value | 0));
        } else if (type === 'float') {
          addFloat(expr.value);
        }

        return;
      case 'object':
        precompileObject(expr);

        return;
      case 'slot':
        if (type === 'none') {
          return;
        }

        precompileIdent(expr.name);

        if (expr.array) {
          precompile(expr.array, 'string');
        }

        precompile(expr.object, 'string');

        return;
      case 'slotAssign':
        precompileIdent(expr.name);
        precompile(expr.value, 'string');

        if (expr.object) {
          precompile(expr.object, 'string');
        }

        if (expr.array) {
          precompile(expr.array, 'string');
        }

        return;
      case 'slotAssignOp':
        precompileIdent(expr.name);
        precompile(expr.value, assignOpType(expr.op));

        if (expr.array) {
          precompile(expr.array, 'string');
        }

        precompile(expr.object, 'string');

        return;
      case 'str':
        if (type === 'string') {
          addString(strings, expr.value, true, expr.tag);
        } else if (type === 'float') {
          addFloat(stringToNumber(expr.value));
        }

        return;
      case 'var':
        if (type === 'none') {
          return;
        }

        precompileIdent(expr.name);

        if (expr.index) {
          precompile(expr.index, 'string');
        }
    }
  };

  /** Whether `!` and `~` run on the integer stack (the stock rule keeps `!` of a float on the float stack). */
  const unaryIsInteger = (expr: Extract<Expr, { kind: 'inot' }>) => {
    const preferred = preferredType(expr.expr);

    return !(
      (expr.op === '!' && preferred === 'float') ||
      preferred === 'string'
    );
  };

  /** The type an assignment evaluates its right-hand side at. */
  const assignType = (value: Expr, type: TypeReq): TypeReq => {
    const preferred = preferredType(value);
    const sub = preferred === 'none' ? type : preferred;

    return sub === 'none' ? 'string' : sub;
  };

  /** The type of a compound assignment: float for `+ - * /`, else unsigned. */
  const assignOpType = (op: AssignOperator): TypeReq =>
    op === '+' || op === '-' || op === '*' || op === '/' ? 'float' : 'uint';

  /** Fills the tables for an object declaration (the arguments are visited before the class name). */
  const precompileObject = (object: ObjectDecl) => {
    precompileIdent(object.parent);

    for (const arg of object.args) {
      precompile(arg, 'string');
    }

    precompile(object.className, 'string');
    precompile(object.name, 'string');

    for (const slot of object.slots) {
      precompile(slot, 'none');
    }

    for (const sub of object.subObjects) {
      precompileObject(sub);
    }
  };

  /** Emits a conversion from `from` to `to` when they differ. */
  const convert = (from: TypeReq, to: TypeReq, ip: number) => {
    if (from === to) {
      return ip;
    }

    if (from === 'none') {
      throw new ScriptCompileError('a value of type none cannot be converted');
    }

    code[ip] = OP[CONVERSIONS[from][to as Exclude<TypeReq, typeof from>]];

    return ip + 1;
  };

  /** Emits the code of a statement list. */
  const compileBlock = (
    block: readonly Stmt[],
    start: number,
    loop: LoopContext | null
  ) => {
    let ip = start;

    for (const statement of block) {
      ip = compileStatement(statement, ip, loop);
    }

    return ip;
  };

  /** Records a line-break pair for a statement; only function bodies carry them. */
  const addBreakLine = (line: number, ip: number) => {
    if (inFunction) {
      lineBreaks.push({ ip, line });
    }
  };

  /** Emits one statement. */
  const compileStatement = (
    statement: Stmt,
    start: number,
    loop: LoopContext | null
  ): number => {
    let ip = start;

    switch (statement.kind) {
      case 'break':
      case 'continue':
        // Outside a loop the stock compiler emits nothing (and records no line).
        if (loop) {
          addBreakLine(statement.line, ip);
          code[ip++] = OP.JMP;
          (statement.kind === 'break' ? loop.breaks : loop.continues).push(ip);
          code[ip++] = 0;
        }

        return ip;
      case 'expr':
        addBreakLine(statement.line, ip);

        return compile(statement.expr, ip, 'none');
      case 'function': {
        code[ip++] = OP.FUNC_DECL;
        emitIdent(statement.name, ip);
        code[ip++] = 0;
        emitIdent(statement.namespace, ip);
        code[ip++] = 0;
        emitIdent(statement.package, ip);
        code[ip++] = 0;
        code[ip++] = statement.body.length > 0 ? 1 : 0;

        const endSlot = ip++;

        code[ip++] = statement.args.length;

        for (const arg of statement.args) {
          emitIdent(arg, ip);
          code[ip++] = 0;
        }

        inFunction = true;
        strings = functionStrings;
        floats = functionFloats;
        ip = compileBlock(statement.body, ip, null);
        inFunction = false;
        strings = globalStrings;
        floats = globalFloats;
        code[ip++] = OP.RETURN;
        code[endSlot] = ip;

        return ip;
      }
      case 'if': {
        addBreakLine(statement.line, ip);

        const integer = testType(statement.test) === 'uint';

        ip = compile(statement.test, ip, integer ? 'uint' : 'float');
        code[ip++] = integer ? OP.JMPIFNOT : OP.JMPIFFNOT;

        const elseSlot = ip++;

        ip = compileBlock(statement.then, ip, loop);

        if (statement.else && statement.else.length > 0) {
          code[ip++] = OP.JMP;

          const endSlot = ip++;

          code[elseSlot] = ip;
          ip = compileBlock(statement.else, ip, loop);
          code[endSlot] = ip;
        } else {
          code[elseSlot] = ip;
        }

        return ip;
      }
      case 'loop': {
        // while/for: init; test; JMPIFNOT break; body; (continue:) end; test; JMPIF body.
        addBreakLine(statement.line, ip);

        const integer = testType(statement.test) === 'uint';
        const inner: LoopContext = { breaks: [], continues: [] };

        if (statement.init) {
          ip = compile(statement.init, ip, 'none');
        }

        ip = compile(statement.test, ip, integer ? 'uint' : 'float');
        code[ip++] = integer ? OP.JMPIFNOT : OP.JMPIFFNOT;

        const breakSlot = ip++;
        const bodyStart = ip;

        ip = compileBlock(statement.body, ip, inner);

        const continuePoint = ip;

        if (statement.end) {
          ip = compile(statement.end, ip, 'none');
        }

        ip = compile(statement.test, ip, integer ? 'uint' : 'float');
        code[ip++] = integer ? OP.JMPIF : OP.JMPIFF;
        code[ip++] = bodyStart;
        code[breakSlot] = ip;

        for (const slot of inner.breaks) {
          code[slot] = ip;
        }

        for (const slot of inner.continues) {
          code[slot] = continuePoint;
        }

        return ip;
      }
      case 'return':
        addBreakLine(statement.line, ip);

        if (statement.expr) {
          ip = compile(statement.expr, ip, 'string');
        }

        code[ip++] = OP.RETURN;

        return ip;
    }
  };

  /** Emits an expression compiled at `type`; returns the next ip. */
  const compile = (expr: Expr, start: number, type: TypeReq): number => {
    let ip = start;

    switch (expr.kind) {
      case 'assign': {
        const sub = assignType(expr.expr, type);

        ip = compile(expr.expr, ip, sub);

        if (expr.index) {
          if (sub === 'string') {
            code[ip++] = OP.ADVANCE_STR;
          }

          code[ip++] = OP.LOADIMMED_IDENT;
          emitIdent(expr.name, ip);
          code[ip++] = 0;
          code[ip++] = OP.ADVANCE_STR;
          ip = compile(expr.index, ip, 'string');
          code[ip++] = OP.REWIND_STR;
          code[ip++] = OP.SETCURVAR_ARRAY_CREATE;

          if (sub === 'string') {
            code[ip++] = OP.TERMINATE_REWIND_STR;
          }
        } else {
          code[ip++] = OP.SETCURVAR_CREATE;
          emitIdent(expr.name, ip);
          code[ip++] = 0;
        }

        code[ip++] =
          OP[
            sub === 'string'
              ? 'SAVEVAR_STR'
              : sub === 'uint'
                ? 'SAVEVAR_UINT'
                : 'SAVEVAR_FLT'
          ];

        return convert(sub, type, ip);
      }
      case 'assignOp': {
        const sub = assignOpType(expr.op);

        ip = compile(expr.expr, ip, sub);

        if (expr.index) {
          code[ip++] = OP.LOADIMMED_IDENT;
          emitIdent(expr.name, ip);
          code[ip++] = 0;
          code[ip++] = OP.ADVANCE_STR;
          ip = compile(expr.index, ip, 'string');
          code[ip++] = OP.REWIND_STR;
          code[ip++] = OP.SETCURVAR_ARRAY_CREATE;
        } else {
          code[ip++] = OP.SETCURVAR_CREATE;
          emitIdent(expr.name, ip);
          code[ip++] = 0;
        }

        code[ip++] = sub === 'float' ? OP.LOADVAR_FLT : OP.LOADVAR_UINT;
        code[ip++] = OP[ASSIGN_OPCODES[expr.op as keyof typeof ASSIGN_OPCODES]];
        code[ip++] = sub === 'float' ? OP.SAVEVAR_FLT : OP.SAVEVAR_UINT;

        return convert(sub, type, ip);
      }
      case 'call': {
        code[ip++] = OP.PUSH_FRAME;

        for (const arg of expr.args) {
          ip = compile(arg, ip, 'string');
          code[ip++] = OP.PUSH;
        }

        code[ip++] =
          expr.callType === CALL_TYPE.function
            ? OP.CALLFUNC_RESOLVE
            : OP.CALLFUNC;
        emitIdent(expr.name, ip);
        code[ip++] = 0;
        emitIdent(expr.namespace, ip);
        code[ip++] = 0;
        code[ip++] = expr.callType;

        return convert('string', type, ip);
      }
      case 'comma':
        ip = compile(expr.left, ip, 'string');
        code[ip++] = OP.ADVANCE_STR_COMMA;
        ip = compile(expr.right, ip, 'string');
        code[ip++] = OP.REWIND_STR;

        if (type === 'uint') {
          code[ip++] = OP.STR_TO_UINT;
        } else if (type === 'float') {
          code[ip++] = OP.STR_TO_FLT;
        }

        return ip;
      case 'cond': {
        const integer = testType(expr.test) === 'uint';

        ip = compile(expr.test, ip, integer ? 'uint' : 'float');
        code[ip++] = integer ? OP.JMPIFNOT : OP.JMPIFFNOT;

        const elseSlot = ip++;

        ip = compile(expr.then, ip, type);
        code[ip++] = OP.JMP;

        const endSlot = ip++;

        code[elseSlot] = ip;
        ip = compile(expr.else, ip, type);
        code[endSlot] = ip;

        return ip;
      }
      case 'fbin':
        ip = compile(expr.right, ip, 'float');
        ip = compile(expr.left, ip, 'float');
        code[ip++] = OP[FLOAT_BINARY[expr.op]];

        return convert('float', type, ip);
      case 'float':
        if (type === 'uint') {
          code[ip++] = OP.LOADIMMED_UINT;
          code[ip++] = toUint(expr.value);
        } else if (type === 'string') {
          code[ip++] = OP.LOADIMMED_STR;
          code[ip++] = stringIndex(formatG(expr.value));
        } else if (type === 'float') {
          code[ip++] = OP.LOADIMMED_FLT;
          code[ip++] = addFloat(expr.value);
        }

        return ip;
      case 'fneg':
        ip = compile(expr.expr, ip, 'float');
        code[ip++] = OP.NEG;

        return convert('float', type, ip);
      case 'ibin': {
        const [opName, operandType] = INT_BINARY[expr.op];

        if (opName === 'OR' || opName === 'AND') {
          ip = compile(expr.left, ip, operandType);
          code[ip++] = opName === 'OR' ? OP.JMPIF_NP : OP.JMPIFNOT_NP;

          const jumpSlot = ip++;

          ip = compile(expr.right, ip, operandType);
          code[jumpSlot] = ip;
        } else {
          ip = compile(expr.right, ip, operandType);
          ip = compile(expr.left, ip, operandType);
          code[ip++] = OP[opName];
        }

        return convert('uint', type, ip);
      }
      case 'ident':
        if (type === 'string') {
          code[ip++] = OP.LOADIMMED_IDENT;
          emitIdent(expr.value, ip);
          code[ip++] = 0;
        } else if (type === 'uint') {
          code[ip++] = OP.LOADIMMED_UINT;
          code[ip++] = toUint(stringToNumber(expr.value));
        } else if (type === 'float') {
          code[ip++] = OP.LOADIMMED_FLT;
          code[ip++] = addFloat(stringToNumber(expr.value));
        }

        return ip;
      case 'inot': {
        const integer = unaryIsInteger(expr);

        ip = compile(expr.expr, ip, integer ? 'uint' : 'float');
        code[ip++] =
          expr.op === '!' ? (integer ? OP.NOT : OP.NOTF) : OP.ONESCOMPLEMENT;

        return convert('uint', type, ip);
      }
      case 'int':
        if (type === 'uint') {
          code[ip++] = OP.LOADIMMED_UINT;
          code[ip++] = expr.value >>> 0;
        } else if (type === 'string') {
          code[ip++] = OP.LOADIMMED_STR;
          code[ip++] = stringIndex(String(expr.value | 0));
        } else if (type === 'float') {
          code[ip++] = OP.LOADIMMED_FLT;
          code[ip++] = addFloat(expr.value);
        }

        return ip;
      case 'object':
        code[ip++] = OP.LOADIMMED_UINT;
        code[ip++] = 0;
        ip = compileObject(expr, ip, true);

        return convert('uint', type, ip);
      case 'slot':
        if (type === 'none') {
          return ip;
        }

        if (expr.array) {
          ip = compile(expr.array, ip, 'string');
          code[ip++] = OP.ADVANCE_STR;
        }

        ip = compile(expr.object, ip, 'string');
        code[ip++] = OP.SETCUROBJECT;
        code[ip++] = OP.SETCURFIELD;
        emitIdent(expr.name, ip);
        code[ip++] = 0;

        if (expr.array) {
          code[ip++] = OP.TERMINATE_REWIND_STR;
          code[ip++] = OP.SETCURFIELD_ARRAY;
        }

        code[ip++] =
          OP[
            type === 'uint'
              ? 'LOADFIELD_UINT'
              : type === 'float'
                ? 'LOADFIELD_FLT'
                : 'LOADFIELD_STR'
          ];

        return ip;
      case 'slotAssign':
        ip = compile(expr.value, ip, 'string');
        code[ip++] = OP.ADVANCE_STR;

        if (expr.array) {
          ip = compile(expr.array, ip, 'string');
          code[ip++] = OP.ADVANCE_STR;
        }

        if (expr.object) {
          ip = compile(expr.object, ip, 'string');
          code[ip++] = OP.SETCUROBJECT;
        } else {
          code[ip++] = OP.SETCUROBJECT_NEW;
        }

        code[ip++] = OP.SETCURFIELD;
        emitIdent(expr.name, ip);
        code[ip++] = 0;

        if (expr.array) {
          code[ip++] = OP.TERMINATE_REWIND_STR;
          code[ip++] = OP.SETCURFIELD_ARRAY;
        }

        code[ip++] = OP.TERMINATE_REWIND_STR;
        code[ip++] = OP.SAVEFIELD_STR;

        return convert('string', type, ip);
      case 'slotAssignOp': {
        const sub = assignOpType(expr.op);

        ip = compile(expr.value, ip, sub);

        if (expr.array) {
          ip = compile(expr.array, ip, 'string');
          code[ip++] = OP.ADVANCE_STR;
        }

        ip = compile(expr.object, ip, 'string');
        code[ip++] = OP.SETCUROBJECT;
        code[ip++] = OP.SETCURFIELD;
        emitIdent(expr.name, ip);
        code[ip++] = 0;

        if (expr.array) {
          code[ip++] = OP.TERMINATE_REWIND_STR;
          code[ip++] = OP.SETCURFIELD_ARRAY;
        }

        code[ip++] = sub === 'float' ? OP.LOADFIELD_FLT : OP.LOADFIELD_UINT;
        code[ip++] = OP[ASSIGN_OPCODES[expr.op as keyof typeof ASSIGN_OPCODES]];
        code[ip++] = sub === 'float' ? OP.SAVEFIELD_FLT : OP.SAVEFIELD_UINT;

        return convert(sub, type, ip);
      }
      case 'str':
        if (type === 'string') {
          code[ip++] = expr.tag ? OP.TAG_TO_STR : OP.LOADIMMED_STR;
          code[ip++] = stringIndex(expr.value, expr.tag);
        } else if (type === 'uint') {
          code[ip++] = OP.LOADIMMED_UINT;
          code[ip++] = toUint(stringToNumber(expr.value));
        } else if (type === 'float') {
          code[ip++] = OP.LOADIMMED_FLT;
          code[ip++] = addFloat(stringToNumber(expr.value));
        }

        return ip;
      case 'strcat':
        ip = compile(expr.left, ip, 'string');

        if (expr.appendChar) {
          code[ip++] = OP.ADVANCE_STR_APPENDCHAR;
          code[ip++] = expr.appendChar;
        } else {
          code[ip++] = OP.ADVANCE_STR;
        }

        ip = compile(expr.right, ip, 'string');
        code[ip++] = OP.REWIND_STR;

        if (type === 'uint') {
          code[ip++] = OP.STR_TO_UINT;
        } else if (type === 'float') {
          code[ip++] = OP.STR_TO_FLT;
        }

        return ip;
      case 'streq':
        ip = compile(expr.left, ip, 'string');
        code[ip++] = OP.ADVANCE_STR_NUL;
        ip = compile(expr.right, ip, 'string');
        code[ip++] = OP.COMPARE_STR;

        if (!expr.eq) {
          code[ip++] = OP.NOT;
        }

        return convert('uint', type, ip);
      case 'var':
        if (type === 'none') {
          return ip;
        }

        code[ip++] = expr.index ? OP.LOADIMMED_IDENT : OP.SETCURVAR;
        emitIdent(expr.name, ip);
        code[ip++] = 0;

        if (expr.index) {
          code[ip++] = OP.ADVANCE_STR;
          ip = compile(expr.index, ip, 'string');
          code[ip++] = OP.REWIND_STR;
          code[ip++] = OP.SETCURVAR_ARRAY;
        }

        code[ip++] =
          OP[
            type === 'uint'
              ? 'LOADVAR_UINT'
              : type === 'float'
                ? 'LOADVAR_FLT'
                : 'LOADVAR_STR'
          ];

        return ip;
    }
  };

  /** Emits one object declaration (root or sub-object); `failOffset` is the ip after its `END_OBJECT`. */
  const compileObject = (
    object: ObjectDecl,
    start: number,
    root: boolean
  ): number => {
    let ip = start;

    code[ip++] = OP.PUSH_FRAME;
    ip = compile(object.className, ip, 'string');
    code[ip++] = OP.PUSH;
    ip = compile(object.name, ip, 'string');
    code[ip++] = OP.PUSH;

    for (const arg of object.args) {
      ip = compile(arg, ip, 'string');
      code[ip++] = OP.PUSH;
    }

    code[ip++] = OP.CREATE_OBJECT;
    emitIdent(object.parent, ip);
    code[ip++] = 0;
    code[ip++] = object.datablock ? 1 : 0;

    const failSlot = ip++;

    for (const slot of object.slots) {
      ip = compile(slot, ip, 'none');
    }

    code[ip++] = OP.ADD_OBJECT;
    code[ip++] = root ? 1 : 0;

    for (const sub of object.subObjects) {
      ip = compileObject(sub, ip, false);
    }

    code[ip++] = OP.END_OBJECT;
    code[ip++] = root || object.datablock ? 1 : 0;
    code[failSlot] = ip;

    return ip;
  };

  precompileBlock(statements, 0);

  // The stock compiler writes the global string table before it emits code; identifiers added to it while
  // emitting (function parameters, for example) get offsets past the written end and are loaded as "".
  const writtenGlobalStrings = structuredClone(globalStrings);
  const writtenGlobalFloats = [...globalFloats];
  const writtenFunctionStrings = structuredClone(functionStrings);
  const writtenFunctionFloats = [...functionFloats];
  const end = compileBlock(statements, 0, null);

  code[end] = OP.RETURN;

  return {
    bytes: writeDso({
      code: code.slice(0, end + 1),
      functionFloats: writtenFunctionFloats,
      functionStrings: writtenFunctionStrings,
      globalFloats: writtenGlobalFloats,
      globalStrings: writtenGlobalStrings,
      identTable,
      lineBreaks
    }),
    ok: true as const
  };
};

/** Converts a float constant to the unsigned word a `U32(value)` cast gives. */
const toUint = (value: number) =>
  Number.isFinite(value) ? Math.trunc(value) >>> 0 : 0;

/** The pieces of one compiled file, ready to serialise. */
type DsoParts = {
  readonly code: readonly number[];
  readonly functionFloats: readonly number[];
  readonly functionStrings: StringTable;
  readonly globalFloats: readonly number[];
  readonly globalStrings: StringTable;
  readonly identTable: readonly {
    readonly ips: readonly number[];
    readonly offset: number;
  }[];
  readonly lineBreaks: readonly {
    readonly ip: number;
    readonly line: number;
  }[];
};

/** Serialises the parts in the file's order: version, four tables, code, line pairs, identifiers. */
const writeDso = (parts: DsoParts) => {
  const bytes: number[] = [];

  /** Appends a little-endian 32-bit word. */
  const u32 = (value: number) => {
    bytes.push(
      value & 0xff,
      (value >>> 8) & 0xff,
      (value >>> 16) & 0xff,
      (value >>> 24) & 0xff
    );
  };

  /** Appends a string table: total length, then each entry's `len` bytes. */
  const writeStrings = (table: StringTable) => {
    u32(table.total);

    for (const entry of table.entries) {
      for (let index = 0; index < entry.len; index++) {
        bytes.push(
          index < entry.string.length
            ? entry.string.charCodeAt(index) & 0xff
            : index === entry.string.length
              ? 0
              : TAG_PADDING_BYTE
        );
      }
    }
  };

  /** Appends a float table: count, then 64-bit little-endian values. */
  const writeFloats = (values: readonly number[]) => {
    u32(values.length);

    const scratch = new DataView(new ArrayBuffer(8));

    for (const value of values) {
      scratch.setFloat64(0, value, true);

      for (let index = 0; index < 8; index++) {
        bytes.push(scratch.getUint8(index));
      }
    }
  };

  u32(DSO_VERSION);
  writeStrings(parts.globalStrings);
  writeFloats(parts.globalFloats);
  writeStrings(parts.functionStrings);
  writeFloats(parts.functionFloats);
  u32(parts.code.length);
  u32(parts.lineBreaks.length);

  for (const word of parts.code) {
    if (word < WIDE_WORD) {
      bytes.push(word);
    } else {
      bytes.push(WIDE_WORD);
      u32(word);
    }
  }

  for (const pair of parts.lineBreaks) {
    u32(pair.line);
    u32(pair.ip);
  }

  u32(parts.identTable.length);

  for (const entry of parts.identTable) {
    u32(entry.offset);
    u32(entry.ips.length);

    for (const ip of entry.ips) {
      u32(ip);
    }
  }

  return Uint8Array.from(bytes);
};
