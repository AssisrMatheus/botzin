import { CALL_TYPE, type Expr, type ObjectDecl, type Stmt } from './ast.ts';
import { KEYWORDS } from './lexer.ts';

/** A tree the printer cannot express as TorqueScript text. */
export class ScriptPrintError extends Error {
  readonly code = 'script-print' as const;
  readonly name = 'ScriptPrintError';
}

/** Marks a soft line break inside printed text; the next character encodes the indent level. */
const SOFT_BREAK = '';

/** Binding strength of each construct, matching the stock grammar's precedence list (higher binds tighter). */
const PRECEDENCE: Readonly<Record<string, number>> = {
  '!$=': 10,
  '!=': 8,
  '$=': 10,
  '%': 13,
  '&': 7,
  '&&': 4,
  '*': 13,
  '+': 12,
  '-': 12,
  '/': 13,
  '<': 9,
  '<<': 11,
  '<=': 9,
  '==': 8,
  '>': 9,
  '>=': 9,
  '>>': 11,
  '@': 10,
  '^': 6,
  '|': 5,
  '||': 3
};

/** Precedence of assignments, the loosest construct. */
const ASSIGN_PRECEDENCE = 1;

/** Precedence of the ternary operator. */
const TERNARY_PRECEDENCE = 2;

/** Precedence of the prefix operators. */
const UNARY_PRECEDENCE = 14;

/** Precedence of primaries and postfix forms (`.field`, calls). */
const PRIMARY_PRECEDENCE = 15;

/** Words that cannot stand as bare identifiers because the scanner makes them something else. */
const RESERVED_WORDS: ReadonlySet<string> = new Set([
  ...KEYWORDS,
  'false',
  'NL',
  'SPC',
  'TAB',
  'true'
]);

/** Whether the scanner reads `text` as one `IDENT` token. */
const isPlainIdent = (text: string) =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(text) && !RESERVED_WORDS.has(text);

/** Whether the scanner reads `text` as one `VAR` token. */
const isVariable = (text: string) =>
  /^[$%][A-Za-z_][:A-Za-z0-9_]*$/.test(text) && !text.endsWith(':');

/** Renders a character code as the escape the stock scanner reads back. */
const escapeChar = (code: number, quote: string) => {
  const char = String.fromCharCode(code);

  if (char === quote || char === '\\') {
    return `\\${char}`;
  }

  if (char === '\n') {
    return '\\n';
  }

  if (char === '\r') {
    return '\\r';
  }

  if (char === '\t') {
    return '\\t';
  }

  if (code < 32 || code > 126) {
    return `\\x${code.toString(16).toUpperCase().padStart(2, '0')}`;
  }

  return char;
};

/** Quotes a string constant (or, with `'`, a tagged string). */
export const quote = (text: string, mark: "'" | '"' = '"') =>
  `${mark}${Array.from(text, (char) => escapeChar(char.charCodeAt(0), mark)).join('')}${mark}`;

/** Renders a signed 32-bit integer literal: decimal when non-negative, hexadecimal otherwise (the scanner has no `-5`). */
const intText = (value: number) =>
  value >= 0 ? String(value) : `0x${(value >>> 0).toString(16).toUpperCase()}`;

/** Renders a float literal the scanner reads as a float token (digits, a dot and more digits, or an exponent). */
const floatText = (value: number) => {
  if (!Number.isFinite(value) || value < 0 || Object.is(value, -0)) {
    throw new ScriptPrintError(`float ${String(value)} has no literal form`);
  }

  const text = String(value);

  return /^\d+$/.test(text) ? `${text}.0` : text;
};

/** Precedence of an expression node as the printer renders it. */
const precedenceOf = (expr: Expr): number => {
  switch (expr.kind) {
    case 'assign':
    case 'assignOp':
    case 'object':
    case 'slotAssign':
    case 'slotAssignOp':
      return ASSIGN_PRECEDENCE;
    case 'comma':
      return 0;
    case 'cond':
      return TERNARY_PRECEDENCE;
    case 'fbin':
    case 'ibin':
      return PRECEDENCE[expr.op] ?? 0;
    case 'fneg':
    case 'inot':
      return UNARY_PRECEDENCE;
    case 'strcat':
      return PRECEDENCE['@'] ?? 0;
    case 'streq':
      return PRECEDENCE[expr.eq ? '$=' : '!$='] ?? 0;
    default:
      return PRIMARY_PRECEDENCE;
  }
};

/** Prints an expression, wrapping it in parentheses when it binds looser than `minimum`. */
export const printExpr = (
  expr: Expr,
  minimum: number,
  indent: number
): string => {
  const text = printBare(expr, indent);

  return precedenceOf(expr) < minimum ? `(${text})` : text;
};

/** Prints the index of `name[...]`: a comma chain prints with `, `. */
const printIndex = (index: Expr, indent: number): string =>
  index.kind === 'comma'
    ? `${printIndex(index.left, indent)}, ${printExpr(index.right, 1, indent)}`
    : printExpr(index, 1, indent);

/** Prints `[index]` or nothing. */
const printSubscript = (index: Expr | undefined, indent: number) =>
  index ? `[${printIndex(index, indent)}]` : '';

/** Prints the argument list of a call. */
const printArguments = (args: readonly Expr[], indent: number) =>
  args.map((arg) => printExpr(arg, 1, indent)).join(', ');

/** Prints a binary expression with left-associative grouping. */
const printBinary = (
  left: Expr,
  op: string,
  right: Expr,
  precedence: number,
  indent: number
) =>
  `${printExpr(left, precedence, indent)} ${op} ${printExpr(right, precedence + 1, indent)}`;

/** The printed operator of a string concatenation (`@`, `SPC`, `TAB`, `NL`). */
const concatOperator = (appendChar: number) =>
  appendChar === 0
    ? '@'
    : appendChar === 32
      ? 'SPC'
      : appendChar === 9
        ? 'TAB'
        : appendChar === 10
          ? 'NL'
          : null;

/** Prints one expression without surrounding parentheses. */
const printBare = (expr: Expr, indent: number): string => {
  switch (expr.kind) {
    case 'assign':
      return `${printName(expr.name)}${printSubscript(expr.index, indent)} = ${printExpr(expr.expr, ASSIGN_PRECEDENCE, indent)}`;
    case 'assignOp': {
      if (
        (expr.op === '+' || expr.op === '-') &&
        expr.expr.kind === 'float' &&
        expr.expr.value === 1
      ) {
        return `${printName(expr.name)}${printSubscript(expr.index, indent)}${expr.op}${expr.op}`;
      }

      return `${printName(expr.name)}${printSubscript(expr.index, indent)} ${expr.op}= ${printExpr(expr.expr, ASSIGN_PRECEDENCE, indent)}`;
    }
    case 'call': {
      if (expr.callType === CALL_TYPE.method) {
        const [object, ...rest] = expr.args;

        if (!object) {
          throw new ScriptPrintError('method call without an object');
        }

        return `${printExpr(object, PRIMARY_PRECEDENCE, indent)}.${printFunctionName(expr.name)}(${printArguments(rest, indent)})`;
      }

      const prefix =
        expr.namespace === null ? '' : `${printFunctionName(expr.namespace)}::`;

      return `${prefix}${printFunctionName(expr.name)}(${printArguments(expr.args, indent)})`;
    }
    case 'comma':
      return `${printExpr(expr.left, 1, indent)}, ${printExpr(expr.right, 1, indent)}`;
    case 'cond':
      return `${printExpr(expr.test, TERNARY_PRECEDENCE + 1, indent)} ? ${printExpr(expr.then, ASSIGN_PRECEDENCE, indent)} : ${printExpr(expr.else, TERNARY_PRECEDENCE + 1, indent)}`;
    case 'fbin':
      return printBinary(
        expr.left,
        expr.op,
        expr.right,
        PRECEDENCE[expr.op] ?? 0,
        indent
      );
    case 'float':
      return floatText(expr.value);
    case 'fneg':
      return `-${printUnaryOperand(expr.expr, indent)}`;
    case 'ibin':
      return printBinary(
        expr.left,
        expr.op,
        expr.right,
        PRECEDENCE[expr.op] ?? 0,
        indent
      );
    case 'ident':
      if (!isPlainIdent(expr.value)) {
        throw new ScriptPrintError(
          `${JSON.stringify(expr.value)} cannot be written as a bare identifier`
        );
      }

      return expr.value;
    case 'inot':
      return `${expr.op}${printUnaryOperand(expr.expr, indent)}`;
    case 'int':
      return intText(expr.value);
    case 'object':
      return printObject(expr, indent);
    case 'slot':
      return `${printExpr(expr.object, PRIMARY_PRECEDENCE, indent)}.${printFieldName(expr.name)}${printSubscript(expr.array, indent)}`;
    case 'slotAssign':
      return `${printSlotTarget(expr, indent)} = ${printExpr(expr.value, ASSIGN_PRECEDENCE, indent)}`;
    case 'slotAssignOp': {
      const target = printSlotTarget(expr, indent);

      if (
        (expr.op === '+' || expr.op === '-') &&
        expr.value.kind === 'float' &&
        expr.value.value === 1
      ) {
        return `${target}${expr.op}${expr.op}`;
      }

      return `${target} ${expr.op}= ${printExpr(expr.value, ASSIGN_PRECEDENCE, indent)}`;
    }
    case 'str':
      return expr.tag ? quote(expr.value, "'") : quote(expr.value);
    case 'strcat': {
      const op = concatOperator(expr.appendChar);

      if (op === null) {
        throw new ScriptPrintError(
          `no operator appends character ${String(expr.appendChar)}`
        );
      }

      return printBinary(
        expr.left,
        op,
        expr.right,
        PRECEDENCE['@'] ?? 0,
        indent
      );
    }
    case 'streq':
      return printBinary(
        expr.left,
        expr.eq ? '$=' : '!$=',
        expr.right,
        PRECEDENCE['$='] ?? 0,
        indent
      );
    case 'var':
      return `${printName(expr.name)}${printSubscript(expr.index, indent)}`;
  }
};

/** Prints the operand of a prefix operator; a nested prefix gets parentheses so `--` is never formed. */
const printUnaryOperand = (operand: Expr, indent: number) =>
  operand.kind === 'fneg' || operand.kind === 'inot'
    ? `(${printBare(operand, indent)})`
    : printExpr(operand, UNARY_PRECEDENCE, indent);

/** Prints a variable name, which the scanner must read as one `VAR` token. */
const printName = (name: string) => {
  if (!isVariable(name)) {
    throw new ScriptPrintError(
      `${JSON.stringify(name)} is not a variable name`
    );
  }

  return name;
};

/** Prints a function, namespace or method name. */
const printFunctionName = (name: string) => {
  if (!isPlainIdent(name)) {
    throw new ScriptPrintError(
      `${JSON.stringify(name)} is not a function name`
    );
  }

  return name;
};

/** Prints a field name after a dot. */
const printFieldName = (name: string) => {
  if (!isPlainIdent(name)) {
    throw new ScriptPrintError(`${JSON.stringify(name)} is not a field name`);
  }

  return name;
};

/** Prints the `object.field[index]` target of a slot assignment. */
const printSlotTarget = (
  expr: Extract<Expr, { kind: 'slotAssign' | 'slotAssignOp' }>,
  indent: number
) => {
  if (!expr.object) {
    throw new ScriptPrintError(
      'a field assignment outside a `new` block needs an object'
    );
  }

  return `${printExpr(expr.object, PRIMARY_PRECEDENCE, indent)}.${printFieldName(expr.name)}${printSubscript(expr.array, indent)}`;
};

/** Prints the `name = value;` lines of a `new` block, each after a soft break. */
const printSlots = (object: ObjectDecl, indent: number) =>
  object.slots
    .map((slot) => {
      const field =
        slot.name === 'datablock' ? 'datablock' : printFieldName(slot.name);

      return `${SOFT_BREAK}${String.fromCharCode(indent + 1)}${field}${printSubscript(slot.array, indent + 1)} = ${printExpr(slot.value, 1, indent + 1)};`;
    })
    .join('');

/** Prints a `new` or `datablock` declaration without the trailing semicolon. */
const printObject = (object: ObjectDecl, indent: number): string => {
  if (object.datablock) {
    if (
      object.className.kind !== 'ident' ||
      object.name.kind !== 'ident' ||
      object.args.length > 0 ||
      object.subObjects.length > 0
    ) {
      throw new ScriptPrintError('this datablock needs the `new` form');
    }

    return `datablock ${printFunctionName(object.className.value)}(${printFunctionName(object.name.value)}${object.parent ? ` : ${printFunctionName(object.parent)}` : ''}) {${printSlots(object, indent)}${SOFT_BREAK}${String.fromCharCode(indent)}}`;
  }

  const className =
    object.className.kind === 'ident'
      ? printFunctionName(object.className.value)
      : `(${printExpr(object.className, 1, indent)})`;
  const hasName = !(
    object.name.kind === 'str' &&
    object.name.value === '' &&
    !object.name.tag
  );
  const name = hasName
    ? object.name.kind === 'ident'
      ? printFunctionName(object.name.value)
      : printExpr(object.name, TERNARY_PRECEDENCE + 1, indent)
    : '';
  const parent = object.parent ? ` : ${printFunctionName(object.parent)}` : '';
  const args =
    object.args.length > 0 ? `, ${printArguments(object.args, indent)}` : '';
  const header = `new ${className}(${name}${parent}${args})`;

  if (object.slots.length === 0 && object.subObjects.length === 0) {
    return header;
  }

  const subs = object.subObjects
    .map(
      (sub) =>
        `${SOFT_BREAK}${String.fromCharCode(indent + 1)}${printObject(sub, indent + 1)};`
    )
    .join('');

  return `${header} {${printSlots(object, indent)}${subs}${SOFT_BREAK}${String.fromCharCode(indent)}}`;
};

/** A piece of output: text, or a line break (hard when `line` is set, soft otherwise). */
type Piece =
  | { readonly indent: number; readonly kind: 'break'; readonly line: number }
  | { readonly kind: 'text'; readonly text: string };

/** Replaces soft breaks with spaces: inside a function a statement stays on one line, because the line table pins it. */
const flatten = (text: string, inFunction: boolean) =>
  inFunction ? text.replaceAll(new RegExp(`${SOFT_BREAK}.`, 'g'), ' ') : text;

/** Turns statements into pieces. */
const statementPieces = (
  statements: readonly Stmt[],
  indent: number,
  inFunction: boolean
): Piece[] =>
  statements.flatMap((statement) =>
    statementPiece(statement, indent, inFunction)
  );

/** The break before a statement: hard when it has a recorded line, soft otherwise. */
const lead = (indent: number, line: number): Piece => ({
  indent,
  kind: 'break',
  line
});

/** Turns one statement into pieces. */
const statementPiece = (
  statement: Stmt,
  indent: number,
  inFunction: boolean
): Piece[] => {
  switch (statement.kind) {
    case 'break':
    case 'continue':
      return [
        lead(indent, statement.line),
        { kind: 'text', text: `${statement.kind};` }
      ];
    case 'expr':
      return [
        lead(indent, statement.line),
        {
          kind: 'text',
          text: flatten(`${printExpr(statement.expr, 0, indent)};`, inFunction)
        }
      ];
    case 'function': {
      const name = `${statement.namespace === null ? '' : `${printFunctionName(statement.namespace)}::`}${printFunctionName(statement.name)}`;
      const args = statement.args.map(printName).join(', ');

      return [
        lead(indent, 0),
        { kind: 'text', text: `function ${name}(${args}) {` },
        ...statementPieces(statement.body, indent + 1, true),
        lead(indent, 0),
        { kind: 'text', text: '}' }
      ];
    }
    case 'if':
      return ifPieces(statement, indent, '', inFunction);
    case 'loop': {
      // `for` needs all three expressions; `0` compiles to nothing at statement level, so it stands in for a missing one.
      const braced = !isSimpleBlock(statement.body);
      const head =
        statement.init || statement.end
          ? `for (${statement.init ? printExpr(statement.init, 0, indent) : '0'}; ${printExpr(statement.test, 0, indent)}; ${statement.end ? printExpr(statement.end, 0, indent) : '0'})`
          : `while (${printExpr(statement.test, 0, indent)})`;

      return [
        lead(indent, statement.line),
        { kind: 'text', text: braced ? `${head} {` : head },
        ...statementPieces(statement.body, indent + 1, inFunction),
        ...(braced
          ? [lead(indent, 0), { kind: 'text', text: '}' } as const]
          : [])
      ];
    }
    case 'return':
      return [
        lead(indent, statement.line),
        {
          kind: 'text',
          text: statement.expr
            ? flatten(
                `return ${printExpr(statement.expr, 0, indent)};`,
                inFunction
              )
            : 'return;'
        }
      ];
  }
};

/** Whether a block is one plain statement, which prints without braces (the grammar's `stmt_block: stmt`). */
const isSimpleBlock = (body: readonly Stmt[]) =>
  body.length === 1 &&
  ['break', 'continue', 'expr', 'return'].includes(body[0]?.kind ?? '');

/**
 * Pieces of an `if`. `prefix` is what the text starts with when this `if` continues a chain (`else ` or `} else `);
 * an `else if` keeps its keywords on the nested `if`'s own line.
 */
const ifPieces = (
  statement: Extract<Stmt, { kind: 'if' }>,
  indent: number,
  prefix: string,
  inFunction: boolean
): Piece[] => {
  const braced = !isSimpleBlock(statement.then);
  const head = `${prefix}if (${printExpr(statement.test, 0, indent)})${braced ? ' {' : ''}`;
  const pieces: Piece[] = [
    lead(indent, statement.line),
    { kind: 'text', text: head },
    ...statementPieces(statement.then, indent + 1, inFunction)
  ];
  const otherwise =
    statement.else && statement.else.length > 0 ? statement.else : null;

  if (!otherwise) {
    if (braced) {
      pieces.push(lead(indent, 0), { kind: 'text', text: '}' });
    }

    return pieces;
  }

  const closer = braced ? '} else' : 'else';
  const [only] = otherwise;

  if (otherwise.length === 1 && only?.kind === 'if') {
    pieces.push(...ifPieces(only, indent, `${closer} `, inFunction));

    return pieces;
  }

  const elseBraced = !isSimpleBlock(otherwise);

  pieces.push(
    lead(indent, 0),
    { kind: 'text', text: elseBraced ? `${closer} {` : closer },
    ...statementPieces(otherwise, indent + 1, inFunction)
  );

  if (elseBraced) {
    pieces.push(lead(indent, 0), { kind: 'text', text: '}' });
  }

  return pieces;
};

/** Pieces for the whole script; a package block groups consecutive functions that name the same package. */
const scriptPieces = (statements: readonly Stmt[]) => {
  const pieces: Piece[] = [];
  let index = 0;

  while (index < statements.length) {
    const statement = statements[index];

    if (statement?.kind === 'function' && statement.package !== null) {
      const name = statement.package;
      const group: Stmt[] = [];

      while (index < statements.length) {
        const candidate = statements[index];

        if (candidate?.kind !== 'function' || candidate.package !== name) {
          break;
        }

        group.push(candidate);
        index++;
      }

      pieces.push(
        lead(0, 0),
        { kind: 'text', text: `package ${printFunctionName(name)} {` },
        ...statementPieces(group, 1, true),
        lead(0, 0),
        { kind: 'text', text: '};' }
      );
    } else if (statement) {
      pieces.push(...statementPiece(statement, 0, false));
      index++;
    }
  }

  return pieces;
};

/** Spaces per indent level in printed output. */
const INDENT = '  ';

/**
 * Prints statements as script text and lays them out so each statement with a recorded line starts on exactly that
 * line. Returns the text and every statement whose line could not be honoured (a line that moved backwards).
 */
export const printScript = (statements: readonly Stmt[]) => {
  const pieces = scriptPieces(statements);
  const hardAfter = new Array<number>(pieces.length + 1).fill(
    Number.POSITIVE_INFINITY
  );

  for (let index = pieces.length - 1; index >= 0; index--) {
    const piece = pieces[index];

    hardAfter[index] =
      piece?.kind === 'break' && piece.line > 0
        ? piece.line
        : (hardAfter[index + 1] ?? Number.POSITIVE_INFINITY);
  }

  let out = '';
  let line = 1;
  const violations: string[] = [];

  /** Appends a break: newlines to reach a hard line, a newline when soft room remains, else a space. */
  const lineBreak = (indent: number, wanted: number, nextHard: number) => {
    if (wanted > 0) {
      if (wanted > line) {
        out += `${'\n'.repeat(wanted - line)}${INDENT.repeat(indent)}`;
        line = wanted;
      } else {
        if (wanted < line) {
          violations.push(
            `line ${String(wanted)} requested after line ${String(line)}`
          );
        }

        out += ' ';
      }
    } else if (nextHard > line && out !== '') {
      out += `\n${INDENT.repeat(indent)}`;
      line++;
    } else if (out !== '') {
      out += ' ';
    }
  };

  pieces.forEach((piece, index) => {
    if (piece.kind === 'break') {
      lineBreak(
        piece.indent,
        piece.line,
        hardAfter[index + 1] ?? Number.POSITIVE_INFINITY
      );

      return;
    }

    const parts = piece.text.split(SOFT_BREAK);

    out += parts[0] ?? '';

    for (const part of parts.slice(1)) {
      lineBreak(
        part.charCodeAt(0),
        0,
        hardAfter[index + 1] ?? Number.POSITIVE_INFINITY
      );
      out += part.slice(1);
    }
  });

  return { text: `${out}\n`, violations };
};
