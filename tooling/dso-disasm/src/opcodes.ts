import table from './opcode-table.json' with { type: 'json' };

/** One frozen row of the version 33 opcode table. */
export type OpcodeEntry = {
  readonly advanceAt?: readonly string[];
  readonly handler: string;
  readonly jumpTakenAt?: string;
  readonly name: string;
  readonly note?: string;
  readonly opcode: number;
  readonly operands: readonly OperandKind[];
  /** `ident*argc`: that many trailing ident words follow the fixed operands. */
  readonly tail?: string;
};

/** How the interpreter uses one operand word, from the handler that reads it. */
export type OperandKind =
  'argc' | 'char' | 'flag' | 'float' | 'ident' | 'jump' | 'string' | 'uint';

/** The frozen table with its provenance (binary hash, interpreter and dispatch addresses, evidence ids). */
export const OPCODE_TABLE = table as unknown as {
  readonly binarySha256: string;
  readonly dispatch: {
    readonly bound: string;
    readonly entries: number;
    readonly indirectJump: string;
    readonly jumpTable: string;
  };
  readonly evidence: Readonly<Record<string, readonly string[] | string>>;
  readonly interpreter: string;
  readonly opcodes: readonly OpcodeEntry[];
  readonly version: number;
};

/** Looks an opcode up by its number, or returns `undefined` when the interpreter would reject it. */
export const opcodeEntry = (opcode: number) => OPCODE_TABLE.opcodes[opcode];

/** Opcode number of `OP_FUNC_DECL`, the only variable-length instruction. */
export const OP_FUNC_DECL = 0;
