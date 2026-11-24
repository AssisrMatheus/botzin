// The sandbox match's operator seam (INV-STRUCTURE-005: no game rule here). It routes a sandbox command to the session
// that owns the match, local or rollback, and answers the operator panel over the game bus: `sandbox/query` and
// `sandbox/command` in, `sandbox/view` out. The simulation checks the session type fixed at startup and validates every
// command at its tick, on both peers alike; this module narrows the panel's untrusted payload to the six operator
// commands before it crosses into the module.
import type { RenderSnapshot } from '@botzin/snapshot/types';

import type { GameEvent } from '../../shell/game-bus.ts';
import type {
  SandboxCommand,
  SandboxView
} from '../../shell/sandbox-events.ts';
import type { DebugOutcome } from './sim/sim-wasm.ts';

/** Where sandbox commands go: the local session, or the rollback session once the opponent has joined. */
export type SandboxRoute = {
  /** The latest outcome of this peer's own commands, or null before the first. */
  readonly outcome: () => DebugOutcome | null;
  /** Queues a command (JSON of the schema's `DebugCommand`); returns the refusal text, or undefined when queued. */
  readonly send: (command: string) => string | undefined;
};

/** The calls of a session that takes sandbox commands (`sim-wasm.ts`, `sandboxCommands`). */
export type SandboxSession = {
  readonly debug: (command: string) => Error | undefined;
  readonly debugOutcome?: () => DebugOutcome | null;
};

/** The module's refusal codes as an operator reads them (`botzin_sim_debug`). */
const REFUSALS: Readonly<Record<number, string>> = {
  6: 'The simulation refused a malformed command',
  9: 'No match is running',
  12: 'This match is not a sandbox',
  15: 'This match is not a sandbox',
  17: 'Too many sandbox commands are waiting; try again'
};

/** The refusal text of a session error. */
const refusalOf = (error: Error) => {
  const reason = (error as Error & { reason?: unknown }).reason;

  return typeof reason === 'number'
    ? (REFUSALS[reason] ?? error.message)
    : error.message;
};

// spec: docs/specs/game/scenes/match.md#sandbox-controls
/**
 * Routes sandbox commands. A networked sandbox sends only to the rollback session, which shares each command with the
 * peer: before the opponent joins there is nothing to command, and the local waiting session is never touched.
 */
export const createSandboxRoute = ({
  local,
  net,
  networked
}: {
  readonly local: () => SandboxSession | undefined;
  readonly net: () => SandboxSession | undefined;
  readonly networked: boolean;
}): SandboxRoute => {
  /** The session commands reach now. */
  const target = () => (networked ? net() : local());

  return {
    /** The latest outcome of this peer's own commands, from the session commands reach now. */
    outcome: () => target()?.debugOutcome?.() ?? null,
    /** Queues a command on the session commands reach now; returns the refusal text, or undefined when queued. */
    send: (command) => {
      const session = target();

      if (session === undefined) {
        return networked
          ? 'Waiting for the other player: the shared sandbox starts when both are in'
          : 'No match is running';
      }

      const refused = session.debug(command);

      return refused === undefined ? undefined : refusalOf(refused);
    }
  };
};

/** Whether `value` is a whole number. */
const isInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value);

/** Whether `value` is non-empty text of a content key's length. */
const isKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 64;

/**
 * The command as the schema's `DebugCommand` JSON, rebuilt from the known fields only, or the reason it cannot be
 * sent. The bus carries a typed value, but a panel is UI code: nothing it sends is trusted.
 */
export const commandJson = (command: SandboxCommand): string => {
  const raw: Readonly<Record<string, unknown>> = command;

  switch (raw.kind) {
    case 'addBot': {
      return isInteger(raw.team) && isKey(raw.botDef)
        ? JSON.stringify({ botDef: raw.botDef, kind: 'addBot', team: raw.team })
        : 'Choose a team and bot type';
    }
    case 'forceTurn': {
      return isInteger(raw.clientId)
        ? JSON.stringify({ clientId: raw.clientId, kind: 'forceTurn' })
        : 'Choose a player';
    }
    case 'giveWeapon': {
      return isInteger(raw.botId) && isKey(raw.weapon)
        ? JSON.stringify({
            botId: raw.botId,
            kind: 'giveWeapon',
            weapon: raw.weapon
          })
        : 'Choose a living bot and weapon';
    }
    case 'killBot': {
      return isInteger(raw.botId) && isInteger(raw.team)
        ? JSON.stringify({ botId: raw.botId, kind: 'killBot', team: raw.team })
        : 'Choose a living bot';
    }
    case 'loopTurn': {
      return raw.clientId === null || isInteger(raw.clientId)
        ? JSON.stringify({ clientId: raw.clientId, kind: 'loopTurn' })
        : 'Choose a player';
    }
    case 'spawnItem': {
      const position = raw.position;

      return isKey(raw.item) &&
        Array.isArray(position) &&
        position.length === 3 &&
        position.every((value) => Number.isFinite(value))
        ? JSON.stringify({
            item: raw.item,
            kind: 'spawnItem',
            position: [...(position as readonly number[])]
          })
        : 'Position needs three finite coordinates';
    }
    default: {
      return 'Unknown sandbox command';
    }
  }
};

/** A JSON dictionary, narrowed at the loaded content boundary. */
const dictionary = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

/** What {@link bindSandboxBus} answers from. */
export type SandboxBusOptions = {
  readonly bus: {
    readonly emit: (event: GameEvent) => void;
    readonly onEvent: (listener: (event: GameEvent) => void) => () => void;
  };
  /** The loaded content pack (its bot, weapon and field item tables). */
  readonly content: unknown;
  readonly route: SandboxRoute;
  /** The latest drawn snapshot. */
  readonly snapshot: () => RenderSnapshot | undefined;
};

// spec: docs/specs/game/scenes/match.md#sandbox-controls
/**
 * Answers the operator panel for one sandbox match: a `sandbox/query` gets a `sandbox/view` of the content and the
 * current targets, and a `sandbox/command` is queued and answered with a view whose status is the queue result. The
 * result of a command (applied, or the simulation's refusal) shows in the next view once its tick has run (confirmed,
 * in a networked sandbox). Returns the unbinding, which the scene runs before its session is freed.
 */
export const bindSandboxBus = ({
  bus,
  content,
  route,
  snapshot
}: SandboxBusOptions) => {
  const tables = dictionary(content);
  const botDefs = Object.keys(dictionary(tables.bots));
  const weapons = Object.keys(dictionary(tables.weapons));
  const items = Object.keys(dictionary(dictionary(tables.fieldItems).defs));
  let status = 'Ready';
  let seen = route.outcome()?.sequence;
  let bound = true;

  /** The view now, folding in a command result that arrived since the last view. */
  const view = (): SandboxView => {
    const outcome = route.outcome();

    if (outcome !== null && outcome.sequence !== seen) {
      seen = outcome.sequence;
      status = outcome.message;
    }

    const frame = snapshot();

    return {
      botDefs,
      bots: (frame?.entities ?? []).flatMap(
        ({ curr, id, kind, life, name, team }) =>
          kind === 'bot' && life === 'alive' && team !== null
            ? [{ id, name, position: [...curr.position], team }]
            : []
      ),
      clients: (frame?.hud.clients ?? [])
        .filter((client) => client.connected)
        .map(({ id, name }) => ({ id, name })),
      items,
      status,
      weapons
    };
  };

  /** Sends a fresh view to the panel. */
  const publish = () => {
    bus.emit({ type: 'sandbox/view', view: view() });
  };

  const stop = bus.onEvent((event) => {
    if (!bound) return;

    if (event.type === 'sandbox/query') {
      publish();
    } else if (event.type === 'sandbox/command') {
      const json = commandJson(event.command);

      status = json.startsWith('{') ? (route.send(json) ?? 'Queued') : json;
      publish();
    }
  });

  return () => {
    bound = false;
    stop();
  };
};
