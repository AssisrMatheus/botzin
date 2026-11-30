/**
 * The ADR 0062 award table for the TypeScript workers (T-528): marshals one match into the fixed little-endian layout
 * of `botzin_progression_award` (`packages/progression-wasm/src/lib.rs`, `decode`) and reads the awards back. Every
 * value comes from the Rust table in `botzin-progression`; this module computes nothing (ADR 0062, "Where the rules
 * run").
 */
// spec: docs/adr/0062-ranked-points-and-progression.md#5-where-the-rules-run

/** Match-level facts for the eligibility check (ADR 0062 section 1). */
export type MatchFacts = {
  readonly clientCount: number;
  readonly everyHumanFired: boolean;
  readonly hasCpuSeat: boolean;
  readonly reachedRoundTwo: boolean;
  readonly replaysDisagree: boolean;
  readonly servicesReachable: boolean;
  readonly verdictReached: boolean;
};

/** One account seat's award. */
export type SeatAward = {
  readonly bonus: number;
  readonly credits: number;
  readonly seat: number;
};

/** One human seat's facts (ADR 0062 section 2). */
export type SeatFacts = {
  readonly alive: number;
  readonly decayIndex: number;
  readonly dropped: boolean;
  readonly hasAccount: boolean;
  readonly kills: number;
  /** Committed level 1 to 3; a guest is 1. */
  readonly level: number;
  /** The seat (client id); echoed in the award. */
  readonly seat: number;
  readonly team: number;
  readonly won: boolean;
};

/** The exports of `botzin_progression_wasm.wasm`. */
type Exports = {
  readonly botzin_progression_alloc: (length: number) => number;
  readonly botzin_progression_award: (
    pointer: number,
    length: number
  ) => number;
  readonly botzin_progression_dealloc: (
    pointer: number,
    length: number
  ) => void;
  readonly botzin_progression_out_ptr: () => number;
  readonly memory: WebAssembly.Memory;
};

const HEADER_BYTES = 16;
const SEAT_BYTES = 24;
const AWARD_BYTES = 12;
const MALFORMED = 0xff_ff_ff_ff;

/** Instances by module: one per isolate, reused by every call. */
const instances = new WeakMap<WebAssembly.Module, Exports>();

/** The instance of `module`, made once. */
const exportsOf = (module: WebAssembly.Module): Exports => {
  const known = instances.get(module);
  if (known) return known;
  const made = new WebAssembly.Instance(module, {})
    .exports as unknown as Exports;
  instances.set(module, made);
  return made;
};

/** A count or level as one byte; out of range is refused, never wrapped. */
const byte = (value: number, what: string) => {
  if (!Number.isInteger(value) || value < 0 || value > 0xff)
    throw new RangeError(`${what} is not a byte`);
  return value;
};

/** A count as an unsigned 32-bit word; out of range is refused. */
const word = (value: number, what: string) => {
  if (!Number.isInteger(value) || value < 0 || value > 0xff_ff_ff_ff)
    throw new RangeError(`${what} is not a u32`);
  return value;
};

/** Encodes the match in the module's input layout. */
const encode = (
  facts: MatchFacts,
  room: number,
  botsPerClient: number,
  seats: readonly SeatFacts[]
) => {
  const bytes = new Uint8Array(HEADER_BYTES + SEAT_BYTES * seats.length);
  const view = new DataView(bytes.buffer);
  bytes.set(
    [
      facts.verdictReached,
      facts.hasCpuSeat,
      facts.reachedRoundTwo,
      facts.everyHumanFired,
      facts.servicesReachable,
      facts.replaysDisagree
    ].map(Number)
  );
  view.setUint8(6, byte(room, 'room'));
  view.setUint8(7, byte(seats.length, 'seat count'));
  view.setUint32(8, word(facts.clientCount, 'client count'), true);
  view.setUint32(12, word(botsPerClient, 'bots per client'), true);
  for (const [index, seat] of seats.entries()) {
    const at = HEADER_BYTES + index * SEAT_BYTES;
    view.setUint32(at, word(seat.seat, 'seat'), true);
    view.setUint32(at + 4, word(seat.team, 'team'), true);
    view.setUint32(at + 8, word(seat.kills, 'kills'), true);
    view.setUint32(at + 12, word(seat.alive, 'alive'), true);
    view.setUint32(at + 16, word(seat.decayIndex, 'decay index'), true);
    view.setUint8(at + 20, Number(seat.hasAccount));
    view.setUint8(at + 21, byte(seat.level, 'level'));
    view.setUint8(at + 22, Number(seat.dropped));
    view.setUint8(at + 23, Number(seat.won));
  }
  return bytes;
};

/**
 * Awards one match with `botzin_progression::award`: nothing when it is not eligible, one award per account seat
 * otherwise. `module` is the compiled `botzin_progression_wasm.wasm` (a Worker imports it as a module; a test compiles
 * the file).
 */
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
export const award = (
  module: WebAssembly.Module,
  facts: MatchFacts,
  room: number,
  botsPerClient: number,
  seats: readonly SeatFacts[]
): SeatAward[] => {
  const exported = exportsOf(module);
  const input = encode(facts, room, botsPerClient, seats);
  const pointer = exported.botzin_progression_alloc(input.length);
  new Uint8Array(exported.memory.buffer, pointer, input.length).set(input);
  const count = exported.botzin_progression_award(pointer, input.length);
  exported.botzin_progression_dealloc(pointer, input.length);
  if (count === MALFORMED) throw new Error('award input refused');
  const out = new DataView(
    exported.memory.buffer,
    exported.botzin_progression_out_ptr(),
    count * AWARD_BYTES
  );
  return Array.from({ length: count }, (_, index) => ({
    bonus: out.getInt32(index * AWARD_BYTES + 4, true),
    credits: out.getInt32(index * AWARD_BYTES + 8, true),
    seat: out.getUint32(index * AWARD_BYTES, true)
  }));
};
