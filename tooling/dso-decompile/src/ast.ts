/**
 * The TorqueScript syntax tree shared by the parser, the compiler, the printer and the decompiler. It is plain data:
 * nothing in it knows about bytecode or about a DSO file, so the decompiler and the compiler cannot share state
 * through it.
 */

/** Operators of the compound assignments (`+=` and friends), named by their arithmetic part. */
export type AssignOperator = FloatBinaryOperator | IntBinaryOperator;

/** Binary operators that compile to float arithmetic. */
export type FloatBinaryOperator = '*' | '+' | '-' | '/';

/** Binary operators that compile to integer or comparison instructions. */
export type IntBinaryOperator =
  | '!='
  | '%'
  | '&&'
  | '&'
  | '<'
  | '<<'
  | '<='
  | '=='
  | '>'
  | '>='
  | '>>'
  | '^'
  | '|'
  | '||';

/** The call kinds, numbered as the call-type operand of `OP_CALLFUNC`. */
export const CALL_TYPE = { function: 0, method: 1, parent: 2 } as const;

/** One of the three call kinds. */
export type CallType = (typeof CALL_TYPE)[keyof typeof CALL_TYPE];

/** An expression node. */
export type Expr =
  | ObjectDecl
  | {
      /** 0 for `@`, else the separator character code (`SPC`, `TAB`, `NL`). */
      readonly appendChar: number;
      readonly kind: 'strcat';
      readonly left: Expr;
      readonly right: Expr;
    }
  | {
      /** For a method call the first argument is the object the method runs on. */
      readonly args: readonly Expr[];
      readonly callType: CallType;
      readonly kind: 'call';
      readonly name: string;
      readonly namespace: null | string;
    }
  | {
      readonly array?: Expr;
      readonly kind: 'slot';
      readonly name: string;
      readonly object: Expr;
    }
  | {
      readonly array?: Expr;
      readonly kind: 'slotAssign';
      readonly name: string;
      /** Absent inside the braces of a `new` declaration. */
      readonly object?: Expr;
      readonly value: Expr;
    }
  | {
      readonly array?: Expr;
      readonly kind: 'slotAssignOp';
      readonly name: string;
      readonly object: Expr;
      readonly op: AssignOperator;
      readonly value: Expr;
    }
  | {
      readonly else: Expr;
      readonly kind: 'cond';
      readonly test: Expr;
      readonly then: Expr;
    }
  | {
      readonly eq: boolean;
      readonly kind: 'streq';
      readonly left: Expr;
      readonly right: Expr;
    }
  | {
      readonly expr: Expr;
      readonly index?: Expr;
      readonly kind: 'assign';
      readonly name: string;
    }
  | {
      readonly expr: Expr;
      readonly index?: Expr;
      readonly kind: 'assignOp';
      readonly name: string;
      readonly op: AssignOperator;
    }
  | {
      readonly expr: Expr;
      readonly kind: 'fneg';
    }
  | {
      readonly expr: Expr;
      readonly kind: 'inot';
      readonly op: '!' | '~';
    }
  | {
      readonly index?: Expr;
      readonly kind: 'var';
      readonly name: string;
    }
  | {
      readonly kind: 'comma';
      readonly left: Expr;
      readonly right: Expr;
    }
  | {
      readonly kind: 'fbin';
      readonly left: Expr;
      readonly op: FloatBinaryOperator;
      readonly right: Expr;
    }
  | {
      readonly kind: 'float';
      readonly value: number;
    }
  | {
      readonly kind: 'ibin';
      readonly left: Expr;
      readonly op: IntBinaryOperator;
      readonly right: Expr;
    }
  | {
      readonly kind: 'ident';
      readonly value: string;
    }
  | {
      readonly kind: 'int';
      readonly value: number;
    }
  | {
      readonly kind: 'str';
      readonly tag: boolean;
      readonly value: string;
    };

/** A `new` or `datablock` declaration; sub-objects are nested declarations. */
export type ObjectDecl = {
  readonly args: readonly Expr[];
  readonly className: Expr;
  /** `datablock Class(Name : Parent) { ... }`, which needs plain identifiers for class and name. */
  readonly datablock: boolean;
  readonly kind: 'object';
  readonly name: Expr;
  /** The parent object's name; the empty string when there is none (the compiler stores `""` then). */
  readonly parent: string;
  readonly slots: readonly Extract<Expr, { kind: 'slotAssign' }>[];
  readonly subObjects: readonly ObjectDecl[];
};

/** A statement node; `line` is the source line the line-break table records for it. */
export type Stmt =
  | {
      readonly args: readonly string[];
      readonly body: readonly Stmt[];
      readonly kind: 'function';
      readonly name: string;
      readonly namespace: null | string;
      readonly package: null | string;
    }
  | {
      readonly body: readonly Stmt[];
      readonly end: Expr | null;
      readonly init: Expr | null;
      readonly kind: 'loop';
      readonly line: number;
      readonly test: Expr;
    }
  | {
      readonly else: null | readonly Stmt[];
      readonly kind: 'if';
      readonly line: number;
      readonly test: Expr;
      readonly then: readonly Stmt[];
    }
  | {
      readonly expr: Expr;
      readonly kind: 'expr';
      readonly line: number;
    }
  | {
      readonly expr: Expr | null;
      readonly kind: 'return';
      readonly line: number;
    }
  | {
      readonly kind: 'break';
      readonly line: number;
    }
  | {
      readonly kind: 'continue';
      readonly line: number;
    };

/** The type a parent asks of a child expression when it compiles. */
export type TypeReq = 'float' | 'none' | 'string' | 'uint';

/** The type an expression yields when its parent does not force one (the `getPreferredType` of each node). */
export const preferredType = (expr: Expr): TypeReq => {
  switch (expr.kind) {
    case 'assign':
      return preferredType(expr.expr);
    case 'assignOp':
      return assignOpType(expr.op);
    case 'call':
    case 'comma':
    case 'ident':
    case 'slotAssign':
    case 'str':
    case 'strcat':
      return 'string';
    case 'cond':
      return preferredType(expr.then);
    case 'fbin':
    case 'float':
    case 'fneg':
      return 'float';
    case 'ibin':
    case 'inot':
    case 'int':
    case 'object':
    case 'streq':
      return 'uint';
    case 'slot':
    case 'var':
      return 'none';
    case 'slotAssignOp':
      return assignOpType(expr.op);
  }
};

/** The type a compound assignment's right-hand side and arithmetic use: float for `+ - * /`, else unsigned. */
export const assignOpType = (op: AssignOperator): TypeReq =>
  op === '+' || op === '-' || op === '*' || op === '/' ? 'float' : 'uint';
