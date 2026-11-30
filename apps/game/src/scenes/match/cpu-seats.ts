// The match shell's view of CPU seats (ADR 0061). The simulation plays a CPU seat by itself and rolls its loadout; the
// shell only (1) addresses people on the network, never a CPU seat, and (2) draws the loadout the simulation rolled.
//
// Link slots and client ids: a launch roster lists the people first, then the CPU seats (spec: cpu-players.md, "Rooms"),
// and a client's id is its roster index (`hotSeatSetup`). So the people hold client ids `0..people-1`, the link's seats
// are exactly those ids (a person's link slot is its client id), and the CPU seats hold the ids after them, which no
// link ever names. Every peer builds the same list from the same roster, so they agree with the simulation.
import type { CpuLoadout } from './sim/sim-wasm.ts';

/** The fields of a setup client this module reads and rewrites. */
type SeatClient = {
  readonly attributes?: unknown;
  readonly botDef: string;
  readonly cpu?: string;
  readonly id: number;
  readonly items: readonly string[];
};

/** A setup as this module reads it: its clients. */
type SeatSetup = { readonly clients: readonly SeatClient[] };

/**
 * The client ids of the people of a setup (the seats without `cpu`), in setup order.
 * @param setup the match setup
 * @returns the ids the keyboard, the link and the driver may address
 */
// spec: docs/specs/game/cpu-players.md#seat
export const personIdsOf = (setup: SeatSetup): readonly number[] =>
  setup.clients
    .filter((client) => client.cpu === undefined)
    .map((client) => client.id);

/**
 * Whether a setup has a CPU seat.
 * @param setup the match setup
 * @returns true when the simulation plays one of its clients
 */
export const hasCpuSeats = (setup: SeatSetup) =>
  setup.clients.some((client) => client.cpu !== undefined);

/**
 * The client this page plays in a local match, for the camera and the HUD: the lone person of a match with CPU seats
 * (the CPU's turn then looks like another player's), or null when one machine plays every person (hot seat) or nobody
 * (a match of CPUs only, which the page just watches).
 * @param setup the match setup
 * @returns the person's client id, or null
 */
// spec: docs/specs/game/cpu-players.md#seat
export const localPersonOf = (setup: SeatSetup): null | number => {
  if (!hasCpuSeats(setup)) return null;
  const people = personIdsOf(setup);

  return people.length === 1 ? (people[0] ?? null) : null;
};

/**
 * The clients the shell lets this page play in a match (the bus's `localSeats`): the people of a local match with CPU
 * seats, none when it has no person (the page only watches), and null otherwise (a network match names its client, a
 * hot seat plays every client), so the HUD shows a CPU's turn as a remote player's.
 * @param setup the match setup
 * @param local whether the match is local
 * @returns the person client ids, or null
 */
// spec: docs/specs/game/cpu-players.md#in-the-match-shell
export const localSeatsOf = (
  setup: SeatSetup,
  local: boolean
): null | readonly number[] =>
  local && hasCpuSeats(setup) ? personIdsOf(setup) : null;

/**
 * The setup with each CPU seat's placeholder bot, items and attributes replaced by the loadout the simulation rolled,
 * for everything the shell draws from a seat's kit (bot models, the warm-up stage, the blow-up table). The document the
 * simulation reads stays the launch setup: it rolls the same loadout from it on every peer.
 * @param setup the launch setup
 * @param loadouts the simulation's `cpuLoadouts()`
 * @returns the setup the shell draws from (the same object when there is no CPU seat)
 */
// spec: docs/specs/game/cpu-players.md#loadout
export const withCpuLoadouts = <Setup extends SeatSetup>(
  setup: Setup,
  loadouts: readonly CpuLoadout[]
): Setup => {
  if (loadouts.length === 0) return setup;

  return {
    ...setup,
    clients: setup.clients.map((client) => {
      const rolled = loadouts.find((entry) => entry.clientId === client.id);

      return client.cpu === undefined || rolled === undefined
        ? client
        : {
            ...client,
            attributes: rolled.attributes,
            botDef: rolled.botDef,
            items: rolled.items
          };
    })
  };
};

/**
 * Reads the CPU loadouts a setup rolls: opens a throwaway session of the setup (the roll happens at `start_match`, from
 * the seed and the seat), reads `cpuLoadouts()` and frees it. Nothing is opened without a CPU seat.
 * @param setup the launch setup
 * @param open opens a session of the setup, or returns its failure
 * @returns the rolled loadouts, or the failure to open the session
 */
// spec: docs/specs/game/cpu-players.md#loadout
export const readCpuLoadouts = (
  setup: SeatSetup,
  open: () =>
    | Error
    | {
        readonly cpuLoadouts: () => readonly CpuLoadout[];
        readonly free: () => void;
      }
): Error | readonly CpuLoadout[] => {
  if (!hasCpuSeats(setup)) return [];
  const session = open();

  if (session instanceof Error) return session;
  try {
    return session.cpuLoadouts();
  } finally {
    session.free();
  }
};
