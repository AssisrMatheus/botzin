/**
 * The stepped validator of `botzin_validator.wasm` (`packages/validator/src/entry.rs`, T-528, T-530): `open` decodes the
 * replay (from the start, or from a state an earlier step persisted), each `step` does at most a budget of work in units
 * of one re-simulated tick (the document hashes, the signatures, the creation of the match, the ticks; no pacing: the
 * sim runs as fast as it can), `export` writes the whole resumable state for the Durable Object to persist, and the
 * verdict carries the outcome the awards come from. One instance per Durable Object.
 */
// spec: docs/specs/networking/match-validator.md#re-simulation

/** The exports this module reads. */
type Exports = {
  readonly botzin_validator_alloc: (length: number) => number;
  readonly botzin_validator_build_len: () => number;
  readonly botzin_validator_build_ptr: () => number;
  readonly botzin_validator_dealloc: (pointer: number, length: number) => void;
  readonly botzin_validator_export: () => number;
  readonly botzin_validator_open: (...arguments_: number[]) => number;
  readonly botzin_validator_open_recovered: (...arguments_: number[]) => number;
  readonly botzin_validator_outcome_len: () => number;
  readonly botzin_validator_outcome_ptr: () => number;
  readonly botzin_validator_report_len: () => number;
  readonly botzin_validator_report_ptr: () => number;
  readonly botzin_validator_simulating: () => number;
  readonly botzin_validator_spent: () => number;
  readonly botzin_validator_state_len: () => number;
  readonly botzin_validator_state_ptr: () => number;
  readonly botzin_validator_step: (budget: number) => number;
  readonly botzin_validator_tick: () => number;
  readonly memory: WebAssembly.Memory;
};

/** What the stepped calls return while ticks remain. */
const RUNNING = 0xff_ff_ff_ff;

/** What `open` returns when a persisted state cannot be resumed (`entry.rs` `NOT_RESUMED`). */
const NOT_RESUMED = 22;

/** The three derived documents and the manifest that names them. */
export type Documents = {
  content: Uint8Array;
  manifest: Uint8Array;
  shapes: Uint8Array;
  terrain: Uint8Array;
};

/** A valid match's result (`Outcome::to_json`). */
export type Outcome = {
  botsPerClient: number;
  cpuSeats: number;
  finalHash: string;
  round: number;
  seats: OutcomeSeat[];
  signed: boolean;
  ticks: number;
  winnerTeam: null | number;
};

/** One human seat of a valid match, from the validator's own final state and the signed header. */
export type OutcomeSeat = {
  account: null | string;
  alive: number;
  client: number;
  dropped: boolean;
  fired: boolean;
  kills: number;
  level: number;
  team: number;
  won: boolean;
};

/** A stepped re-simulation over one validator instance. */
export type Resimulator = {
  /** The sim build the validator embeds: a replay must name it. */
  readonly build: string;
  /** The whole resumable state of the running validation (a copy), to persist after a step. */
  export(): Uint8Array;
  /**
   * Opens a ranked validation from the start (`state` null) or from a persisted state: `null` when it runs, its verdict
   * when a header check already failed, `'not-resumed'` when the state cannot be resumed (open again without it).
   */
  open(
    documents: Documents,
    replay: Uint8Array,
    state: null | Uint8Array,
    evidence?: Uint8Array
  ): 'not-resumed' | null | Verdict;
  /** Whether the match is created (a resume in the re-simulation recreated it, the costliest open). */
  simulating(): boolean;
  /** Units of work the last step spent (one unit is one re-simulated tick). */
  spent(): number;
  /** Does at most `budget` more units of work; the verdict once the match ends, else `null`. */
  step(budget: number): null | Verdict;
  /** The last tick simulated. */
  tick(): number;
};

/** A verdict: code 0 with the outcome, else the reason code; the tick and the one-line report either way. */
export type Verdict = {
  code: number;
  outcome: null | Outcome;
  report: string;
  tick: number;
};

/** A fresh validator instance of `module` (`botzin_validator.wasm`). */
export const resimulator = (module: WebAssembly.Module): Resimulator => {
  const exported = new WebAssembly.Instance(module, {})
    .exports as unknown as Exports;
  /** UTF-8 text out of the instance's memory. */
  const text = (pointer: number, length: number) =>
    new TextDecoder().decode(
      new Uint8Array(exported.memory.buffer, pointer, length)
    );
  /** The verdict of `code`, or `null` while running. */
  const verdict = (raw: number): null | Verdict => {
    // A u32 export comes back as a signed i32.
    const code = raw >>> 0;
    if (code === RUNNING) return null;
    const outcome = text(
      exported.botzin_validator_outcome_ptr(),
      exported.botzin_validator_outcome_len()
    );
    return {
      code,
      outcome: outcome === '' ? null : (JSON.parse(outcome) as Outcome),
      report: text(
        exported.botzin_validator_report_ptr(),
        exported.botzin_validator_report_len()
      ),
      tick: exported.botzin_validator_tick()
    };
  };
  /** Copies `bytes` into a fresh buffer of the instance. */
  const put = (bytes: Uint8Array) => {
    const pointer = exported.botzin_validator_alloc(bytes.length);
    new Uint8Array(exported.memory.buffer, pointer, bytes.length).set(bytes);
    return [pointer, bytes.length] as const;
  };
  return {
    build: text(
      exported.botzin_validator_build_ptr(),
      exported.botzin_validator_build_len()
    ),
    /** The whole resumable state of the running validation (a copy). */
    export() {
      if (exported.botzin_validator_export() !== 0)
        throw new Error('no validation state to export');
      return new Uint8Array(
        exported.memory.buffer,
        exported.botzin_validator_state_ptr(),
        exported.botzin_validator_state_len()
      ).slice();
    },
    /** Opens a ranked validation, fresh or from `state`. */
    open(documents, replay, state, evidence) {
      const buffers = [
        documents.manifest,
        documents.content,
        documents.terrain,
        documents.shapes,
        replay,
        state ?? new Uint8Array(0),
        ...(evidence ? [evidence] : [])
      ].map((bytes) => put(bytes));
      const open = evidence
        ? exported.botzin_validator_open_recovered
        : exported.botzin_validator_open;
      const raw = open(1, ...buffers.flat()) >>> 0;
      // The validator keeps copies of what it still needs.
      for (const [pointer, length] of buffers)
        exported.botzin_validator_dealloc(pointer, length);
      return raw === NOT_RESUMED && state ? 'not-resumed' : verdict(raw);
    },
    /** Whether the match is created. */
    simulating: () => exported.botzin_validator_simulating() !== 0,
    /** Units of work the last step spent. */
    spent: () => exported.botzin_validator_spent(),
    /** Does at most `budget` more units of work; the verdict once the match ends. */
    step: (budget) => verdict(exported.botzin_validator_step(budget)),
    /** The last tick simulated. */
    tick: () => exported.botzin_validator_tick()
  };
};
