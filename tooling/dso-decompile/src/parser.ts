import {
  type AssignOperator,
  CALL_TYPE,
  type Expr,
  type FloatBinaryOperator,
  type IntBinaryOperator,
  type ObjectDecl,
  type Stmt
} from './ast.ts';
import { ScriptSyntaxError, type Token, tokenize } from './lexer.ts';

/** Binding strength of each binary operator, from the stock grammar's `%left` list (higher binds tighter). */
const BINARY_PRECEDENCE: Readonly<Record<string, number>> = {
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

/** Precedence of the ternary operator: below every binary operator, above assignment. */
const TERNARY_PRECEDENCE = 2;

/** Compound assignment tokens mapped to the operator they apply. */
const ASSIGN_OPERATORS: Readonly<Record<string, AssignOperator>> = {
  '%=': '%',
  '&=': '&',
  '*=': '*',
  '+=': '+',
  '-=': '-',
  '/=': '/',
  '<<=': '<<',
  '>>=': '>>',
  '^=': '^',
  '|=': '|'
};

/** Operators that become float arithmetic nodes. */
const FLOAT_OPERATORS: ReadonlySet<string> = new Set(['*', '+', '-', '/']);

/** Expression kinds that may stand alone as a statement (`stmt_expr` in the grammar). */
const STATEMENT_EXPRESSIONS: ReadonlySet<Expr['kind']> = new Set([
  'assign',
  'assignOp',
  'call',
  'object',
  'slotAssign',
  'slotAssignOp'
]);

/** The token `peek` returns past the end of the list. */
const EOF_TOKEN: Token = { kind: 'eof', line: 1, number: 0, text: '' };

/** Parses a script into top-level statements, or returns the syntax error. */
export const parseScript = (source: string) => {
  try {
    return { ok: true as const, statements: parseTokens(tokenize(source)) };
  } catch (error) {
    if (error instanceof ScriptSyntaxError) {
      return error;
    }

    throw error;
  }
};

/** Runs the recursive-descent parser over a token list. */
const parseTokens = (tokens: readonly Token[]) => {
  let position = 0;

  /** The token under the cursor (the last token is always `eof`). */
  const peek = (offset = 0) =>
    tokens[Math.min(position + offset, tokens.length - 1)] ?? EOF_TOKEN;

  /** Consumes and returns the current token. */
  const next = () => {
    const token = peek();

    position = Math.min(position + 1, tokens.length - 1);

    return token;
  };

  /** The line of the most recently consumed token. */
  const lastLine = () => tokens[Math.max(position - 1, 0)]?.line ?? 1;

  /** Raises a syntax error at the current token. */
  const fail = (detail: string): never => {
    throw new ScriptSyntaxError(peek().line, detail);
  };

  /** Whether the current token is this punctuation. */
  const isPunct = (text: string, offset = 0) => {
    const token = peek(offset);

    return token.kind === 'punct' && token.text === text;
  };

  /** Whether the current token is this keyword. */
  const isKeyword = (text: string) => {
    const token = peek();

    return token.kind === 'keyword' && token.text === text;
  };

  /** Consumes the punctuation or fails. */
  const expectPunct = (text: string) => {
    if (!isPunct(text)) {
      fail(`expected '${text}', found '${peek().text}'`);
    }

    return next();
  };

  /** Consumes the keyword or fails. */
  const expectKeyword = (text: string) => {
    if (!isKeyword(text)) {
      fail(`expected '${text}', found '${peek().text}'`);
    }

    return next();
  };

  /** Consumes an identifier and returns its text. */
  const expectIdent = () => {
    const token = peek();

    if (token.kind !== 'ident') {
      fail(`expected an identifier, found '${token.text}'`);
    }

    return next().text;
  };

  /** Parses `expr (',' expr)*` as the stock grammar's `expr_list`. */
  const parseExpressionList = () => {
    const list = [parseExpression()];

    while (isPunct(',')) {
      next();
      list.push(parseExpression());
    }

    return list;
  };

  /** Parses the index of `$a[i, j]`: comma-separated expressions join with `_`. */
  const parseArrayIndex = () => {
    let index = parseExpression();

    while (isPunct(',')) {
      next();
      index = { kind: 'comma', left: index, right: parseExpression() };
    }

    expectPunct(']');

    return index;
  };

  /** Parses `( expr_list? )`. */
  const parseArguments = () => {
    expectPunct('(');

    const args = isPunct(')') ? [] : parseExpressionList();

    expectPunct(')');

    return args;
  };

  /** Parses the assignment tail after a variable or slot, when there is one. */
  const parseAssignTail = (target: {
    array?: Expr;
    index?: Expr;
    name: string;
    object?: Expr;
    type: 'slot' | 'var';
  }) => {
    const token = peek();

    if (token.kind !== 'punct') {
      return null;
    }

    const base =
      target.type === 'var' ? { index: target.index, name: target.name } : {};
    const slotBase = {
      array: target.array,
      name: target.name,
      object: target.object
    };

    if (token.text === '=') {
      next();

      if (target.type === 'var') {
        return { expr: parseExpression(), kind: 'assign', ...base } as Expr;
      }

      return {
        kind: 'slotAssign',
        value: parseExpression(),
        ...slotBase
      } as Expr;
    }

    const op = Object.hasOwn(ASSIGN_OPERATORS, token.text)
      ? ASSIGN_OPERATORS[token.text]
      : undefined;

    if (op !== undefined) {
      next();

      return target.type === 'var'
        ? ({ expr: parseExpression(), kind: 'assignOp', op, ...base } as Expr)
        : ({
            kind: 'slotAssignOp',
            op,
            value: parseExpression(),
            ...slotBase
          } as Expr);
    }

    if (token.text === '++' || token.text === '--') {
      next();

      const one: Expr = { kind: 'float', value: 1 };
      const stepOp = token.text === '++' ? '+' : '-';

      return target.type === 'var'
        ? ({ expr: one, kind: 'assignOp', op: stepOp, ...base } as Expr)
        : ({
            kind: 'slotAssignOp',
            op: stepOp,
            value: one,
            ...slotBase
          } as Expr);
    }

    return null;
  };

  /** Parses `new Class(name : parent, args) { slots and sub-objects }`; the `new` is already consumed. */
  const parseObject = (): ObjectDecl => {
    let className: Expr;

    if (isPunct('(')) {
      next();
      className = parseExpression();
      expectPunct(')');
    } else {
      className = { kind: 'ident', value: expectIdent() };
    }

    expectPunct('(');

    const name: Expr =
      isPunct(')') || isPunct(':') || isPunct(',')
        ? { kind: 'str', tag: false, value: '' }
        : parseExpression();
    let parent = '';

    if (isPunct(':')) {
      next();
      parent = expectIdent();
    }

    let args: readonly Expr[] = [];

    if (isPunct(',')) {
      next();
      args = parseExpressionList();
    }

    expectPunct(')');

    const slots: Extract<Expr, { kind: 'slotAssign' }>[] = [];
    const subObjects: ObjectDecl[] = [];

    if (isPunct('{')) {
      next();

      while (!isPunct('}')) {
        if (isKeyword('new')) {
          next();
          subObjects.push(parseObject());
          expectPunct(';');
        } else if (subObjects.length > 0) {
          fail('a field assignment cannot follow a sub-object');
        } else {
          slots.push(parseSlotAssign());
        }
      }

      next();
    }

    return {
      args,
      className,
      datablock: false,
      kind: 'object',
      name,
      parent,
      slots,
      subObjects
    };
  };

  /** Parses `name = expr;`, `name[index] = expr;` or `datablock = expr;` inside an object body. */
  const parseSlotAssign = () => {
    const token = peek();
    const name = isKeyword('datablock') ? next().text : expectIdent();
    let array: Expr | undefined;

    if (token.kind === 'ident' && isPunct('[')) {
      next();
      array = parseArrayIndex();
    }

    expectPunct('=');

    const value = parseExpression();

    expectPunct(';');

    return { array, kind: 'slotAssign', name, value } as Extract<
      Expr,
      { kind: 'slotAssign' }
    >;
  };

  /** Parses one primary expression with its postfix `.field`, `.method()` and assignment forms. */
  const parsePostfix = () => {
    const token = peek();
    let expr: Expr;

    if (token.kind === 'int') {
      next();
      expr = { kind: 'int', value: token.number };
    } else if (token.kind === 'float') {
      next();
      expr = { kind: 'float', value: token.number };
    } else if (token.kind === 'str' || token.kind === 'tag') {
      next();
      expr = { kind: 'str', tag: token.kind === 'tag', value: token.text };
    } else if (token.kind === 'var') {
      next();

      let index: Expr | undefined;

      if (isPunct('[')) {
        next();
        index = parseArrayIndex();
      }

      const assigned = parseAssignTail({
        index,
        name: token.text,
        type: 'var'
      });

      expr = assigned ?? { index, kind: 'var', name: token.text };
    } else if (token.kind === 'ident') {
      next();

      if (isPunct('::')) {
        next();

        const name = expectIdent();

        expr = {
          args: parseArguments(),
          callType:
            token.text.toLowerCase() === 'parent'
              ? CALL_TYPE.parent
              : CALL_TYPE.function,
          kind: 'call',
          name,
          namespace: token.text
        };
      } else if (isPunct('(')) {
        expr = {
          args: parseArguments(),
          callType: CALL_TYPE.function,
          kind: 'call',
          name: token.text,
          namespace: null
        };
      } else {
        expr = { kind: 'ident', value: token.text };
      }
    } else if (token.kind === 'keyword' && token.text === 'break') {
      next();
      expr = { kind: 'ident', value: 'break' };
    } else if (token.kind === 'keyword' && token.text === 'new') {
      next();
      expr = parseObject();
    } else if (isPunct('(')) {
      next();
      expr = parseExpression();
      expectPunct(')');
    } else {
      return fail(`unexpected '${token.text}'`);
    }

    while (isPunct('.')) {
      next();

      const name = expectIdent();

      if (isPunct('(')) {
        expr = {
          args: [expr, ...parseArguments()],
          callType: CALL_TYPE.method,
          kind: 'call',
          name,
          namespace: null
        };
      } else {
        let array: Expr | undefined;

        if (isPunct('[')) {
          next();
          array = parseArrayIndex();
        }

        expr = parseAssignTail({ array, name, object: expr, type: 'slot' }) ?? {
          array,
          kind: 'slot',
          name,
          object: expr
        };
      }
    }

    return expr;
  };

  /** Parses a unary expression: `-`, `!` and `~` bind tighter than any binary operator. */
  const parseUnary = (): Expr => {
    if (isPunct('-')) {
      next();

      return { expr: parseUnary(), kind: 'fneg' };
    }

    if (isPunct('!') || isPunct('~')) {
      const op = next().text as '!' | '~';

      return { expr: parseUnary(), kind: 'inot', op };
    }

    return parsePostfix();
  };

  /** Builds the node for one binary operator token. */
  const binaryNode = (token: Token, left: Expr, right: Expr): Expr => {
    const op = token.text;

    if (op === '@') {
      return { appendChar: token.number, kind: 'strcat', left, right };
    }

    if (op === '$=' || op === '!$=') {
      return { eq: op === '$=', kind: 'streq', left, right };
    }

    if (FLOAT_OPERATORS.has(op)) {
      return { kind: 'fbin', left, op: op as FloatBinaryOperator, right };
    }

    return { kind: 'ibin', left, op: op as IntBinaryOperator, right };
  };

  /** Precedence-climbing parse of binary operators at or above `minimum`, then the left-associative `?:`. */
  const parseBinary = (minimum: number): Expr => {
    let left = parseUnary();

    for (;;) {
      const token = peek();
      const precedence =
        token.kind === 'punct' && Object.hasOwn(BINARY_PRECEDENCE, token.text)
          ? (BINARY_PRECEDENCE[token.text] ?? 0)
          : 0;

      if (precedence >= minimum && precedence > 0) {
        next();
        left = binaryNode(token, left, parseBinary(precedence + 1));
      } else if (isPunct('?') && minimum <= TERNARY_PRECEDENCE) {
        next();

        const then = parseExpression();

        expectPunct(':');
        left = {
          else: parseBinary(TERNARY_PRECEDENCE + 1),
          kind: 'cond',
          test: left,
          then
        };
      } else {
        return left;
      }
    }
  };

  /** Parses a full expression. */
  function parseExpression(): Expr {
    return parseBinary(TERNARY_PRECEDENCE);
  }

  /** Parses `{ statements }` or a single statement. */
  const parseBlock = () => {
    if (isPunct('{')) {
      next();

      const body = parseStatementsUntilBrace();

      expectPunct('}');

      return body;
    }

    return [parseStatement()];
  };

  /** Parses statements until the next `}` (not consumed). */
  const parseStatementsUntilBrace = () => {
    const body: Stmt[] = [];

    while (!isPunct('}')) {
      if (peek().kind === 'eof') {
        fail("expected '}'");
      }

      body.push(parseStatement());
    }

    return body;
  };

  /** Parses the `case ...` chain of a `switch` into nested `if` statements (before the switch value is added). */
  const parseCases = (
    left: Expr,
    string: boolean
  ): Extract<Stmt, { kind: 'if' }> => {
    const caseLine = expectKeyword('case').line;
    const tests = [parseExpression()];

    while (isKeyword('or')) {
      next();
      tests.push(parseExpression());
    }

    expectPunct(':');

    const then = parseCaseStatements();
    /** Compares the switch value with one case value. */
    const comparison = (right: Expr): Expr =>
      string
        ? { eq: true, kind: 'streq', left, right }
        : { kind: 'ibin', left, op: '==', right };
    /** Joins the case values of one `case a or b:` into a right-nested `||` chain of comparisons. */
    const orChain = (list: readonly Expr[]): Expr =>
      list.reduceRight<Expr | null>((chain, item) => {
        const test = comparison(item);

        return chain === null
          ? test
          : { kind: 'ibin', left: test, op: '||', right: chain };
      }, null) ?? fail('a case needs a value');
    let elseBlock: null | Stmt[] = null;

    if (isKeyword('default')) {
      next();
      expectPunct(':');
      elseBlock = parseCaseStatements();
    } else if (isKeyword('case')) {
      elseBlock = [parseCases(left, string)];
    }

    return {
      else: elseBlock,
      kind: 'if',
      line: caseLine,
      test: orChain(tests),
      then
    };
  };

  /** Parses statements until `case`, `default` or `}`. */
  const parseCaseStatements = () => {
    const body: Stmt[] = [];

    while (!isKeyword('case') && !isKeyword('default') && !isPunct('}')) {
      if (peek().kind === 'eof') {
        fail("expected '}'");
      }

      body.push(parseStatement());
    }

    return body;
  };

  /** Parses `datablock Class(Name : Parent) { fields };`. */
  const parseDatablock = (): Stmt => {
    expectKeyword('datablock');

    const className = expectIdent();

    expectPunct('(');

    const name = expectIdent();
    let parent = '';

    if (isPunct(':')) {
      next();
      parent = expectIdent();
    }

    expectPunct(')');
    expectPunct('{');

    const slots: Extract<Expr, { kind: 'slotAssign' }>[] = [];

    do {
      slots.push(parseSlotAssign());
    } while (!isPunct('}'));

    next();
    expectPunct(';');

    return {
      expr: {
        args: [],
        className: { kind: 'ident', value: className },
        datablock: true,
        kind: 'object',
        name: { kind: 'ident', value: name },
        parent,
        slots,
        subObjects: []
      },
      kind: 'expr',
      line: lastLine()
    };
  };

  /** Parses one statement (not a function or package, which only appear at the top level). */
  function parseStatement(): Stmt {
    const token = peek();

    if (token.kind === 'keyword') {
      if (token.text === 'if') {
        next();
        expectPunct('(');

        const test = parseExpression();

        expectPunct(')');

        const then = parseBlock();
        let elseBlock: null | readonly Stmt[] = null;

        if (isKeyword('else')) {
          next();
          elseBlock = parseBlock();
        }

        return { else: elseBlock, kind: 'if', line: token.line, test, then };
      }

      if (token.text === 'while') {
        next();
        expectPunct('(');

        const test = parseExpression();

        expectPunct(')');

        return {
          body: parseBlock(),
          end: null,
          init: null,
          kind: 'loop',
          line: token.line,
          test
        };
      }

      if (token.text === 'for') {
        next();
        expectPunct('(');

        const init = parseExpression();

        expectPunct(';');

        const test = parseExpression();

        expectPunct(';');

        const end = parseExpression();

        expectPunct(')');

        return {
          body: parseBlock(),
          end,
          init,
          kind: 'loop',
          line: token.line,
          test
        };
      }

      if (token.text === 'switch' || token.text === 'switch$') {
        next();
        expectPunct('(');

        const left = parseExpression();

        expectPunct(')');
        expectPunct('{');

        const chain = parseCases(left, token.text === 'switch$');

        expectPunct('}');

        return chain;
      }

      if (token.text === 'datablock') {
        return parseDatablock();
      }

      if (token.text === 'break' && isPunct(';', 1)) {
        next();
        next();

        return { kind: 'break', line: lastLine() };
      }

      if (token.text === 'continue') {
        next();
        expectPunct(';');

        return { kind: 'continue', line: lastLine() };
      }

      if (token.text === 'return') {
        next();

        const expr = isPunct(';') ? null : parseExpression();

        expectPunct(';');

        return { expr, kind: 'return', line: lastLine() };
      }
    }

    const expr = parseExpression();

    if (!STATEMENT_EXPRESSIONS.has(expr.kind)) {
      fail('this expression cannot be used as a statement');
    }

    expectPunct(';');

    return { expr, kind: 'expr', line: lastLine() };
  }

  /** Parses `function name(%a, %b) { ... }` or `function Namespace::name(...) { ... }`. */
  const parseFunction = (packageName: null | string): Stmt => {
    expectKeyword('function');

    const first = expectIdent();
    let name = first;
    let namespace: null | string = null;

    if (isPunct('::')) {
      next();
      namespace = first;
      name = expectIdent();
    }

    expectPunct('(');

    const args: string[] = [];

    while (!isPunct(')')) {
      const variable = next();

      if (variable.kind !== 'var') {
        fail('expected a parameter name');
      }

      args.push(variable.text);

      if (isPunct(',')) {
        next();
      } else if (!isPunct(')')) {
        fail("expected ',' or ')'");
      }
    }

    next();
    expectPunct('{');

    const body = parseStatementsUntilBrace();

    expectPunct('}');

    return {
      args,
      body,
      kind: 'function',
      name,
      namespace,
      package: packageName
    };
  };

  const statements: Stmt[] = [];

  while (peek().kind !== 'eof') {
    if (isKeyword('function')) {
      statements.push(parseFunction(null));
    } else if (isKeyword('package')) {
      next();

      const packageName = expectIdent();

      expectPunct('{');

      do {
        statements.push(parseFunction(packageName));
      } while (!isPunct('}'));

      next();
      expectPunct(';');
    } else {
      statements.push(parseStatement());
    }
  }

  return statements;
};
