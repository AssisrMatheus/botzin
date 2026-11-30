/**
 * The stepped validator of `botzin_validator.wasm` (`packages/validator/src/entry.rs`, T-528): `begin` makes the checks
 * that need no simulation and starts the match, each `step` re-simulates at most a budget of ticks back to back (no
 * pacing: the sim runs as fast as it can), and the verdict carries the outcome the awards come from. One instance per
 * Durable Object: the stepped match lives in the instance's memory between steps.
 */
// spec: docs/specs/networking/match-validator.md#re-simulation

/** The exports this module reads. */
type Exports = {
  readonly botzin_validator_alloc: (length: number) => number;
  readonly botzin_validator_begin: (...arguments_: number[]) => number;
  readonly botzin_validator_build_len: () => number;
  readonly botzin_validator_build_ptr: () => number;
  readonly botzin_validator_dealloc: (pointer: number, length: number) => void;
  readonly botzin_validator_outcome_len: () => number;
  readonly botzin_validator_outcome_ptr: () => number;
  readonly botzin_validator_report_len: () => number;
  readonly botzin_validator_report_ptr: () => number;
  readonly botzin_validator_step: (budget: number) => number;
  readonly botzin_validator_tick: () => number;
  readonly memory: WebAssembly.Memory;
};

/** What the stepped calls return while ticks remain. */
const RUNNING = 0xff_ff_ff_ff;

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
  /** Starts a ranked validation; the verdict when a check already failed, else `null`. */
  begin(documents: Documents, replay: Uint8Array): null | Verdict;
  /** The sim build the validator embeds: a replay must name it. */
  readonly build: string;
  /** Re-simulates at most `budget` more ticks; the verdict once the match ends, else `null`. */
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
  return {
    /** Starts a ranked validation; the verdict when a check already failed, else `null`. */
    begin(documents, replay) {
      const buffers = [
        documents.manifest,
        documents.content,
        documents.terrain,
        documents.shapes,
        replay
      ].map((bytes) => {
        const pointer = exported.botzin_validator_alloc(bytes.length);
        new Uint8Array(exported.memory.buffer, pointer, bytes.length).set(
          bytes
        );
        return [pointer, bytes.length] as const;
      });
      const raw = exported.botzin_validator_begin(1, ...buffers.flat());
      // The match owns what it needs once created.
      for (const [pointer, length] of buffers)
        exported.botzin_validator_dealloc(pointer, length);
      return verdict(raw);
    },
    build: text(
      exported.botzin_validator_build_ptr(),
      exported.botzin_validator_build_len()
    ),
    /** Re-simulates at most `budget` more ticks; the verdict once the match ends. */
    step: (budget) => verdict(exported.botzin_validator_step(budget)),
    /** The last tick simulated. */
    tick: () => exported.botzin_validator_tick()
  };
};
