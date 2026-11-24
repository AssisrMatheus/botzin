// Simulation debug commands (T-183, INV-LEVERS-001 and INV-LEVERS-002): `window.botzin.sim.*` on a `?match&type=sandbox&debug` page of a
// dev or debug build. An agent places a bot, spawns a booby trap and kills or destroys a bot by console call, never by
// clicking, to reproduce an effect on purpose (a death explosion, a booby trap, on land or in water). Each call is a
// `DebugCommand` of the schema (`packages/game-schema/src/input.rs`) queued into the local sim, applied after the next tick
// through the same rule code the original's path uses (`packages/sim/src/debug_commands.rs`), so the real events fire and the
// state stays deterministic; the sim logs every command with its tick. In a sandbox room the command goes to the rollback
// session, which applies it on both peers after the same tick; a normal match refuses them.
// `Game.tsx` imports this module behind the debug gate, so a production bundle has none of it.
import type { RenderSnapshot, Vec3 } from '@botzin/snapshot/types';

/** The commands `window.botzin.sim` offers; each returns the refusal message, or `'queued'`. */
export type SimCommands = {
  /** The bots now: id, client, life and position (Torque world coordinates). */
  readonly bots: () => {
    readonly client: null | number;
    readonly id: number;
    readonly life: string;
    readonly position: Vec3;
  }[];
  /** Destroys a bot at once: the kill, then `Destroyed` on the next tick (`blowUp`). */
  readonly destroy: (botId: number) => string;
  /** Kills a bot through `Armor::Damage`; its `Destroyed` follows 1000 ms later, as in a match. */
  readonly kill: (botId: number) => string;
  /** Puts a bot at a world position (`[x, y, z]`), with no velocity. */
  readonly placeBot: (botId: number, position: readonly number[]) => string;
  /** Spawns a field item (`BoobyTrap`, `HealthPack`, `DoubleDamage`) at a world position. */
  readonly spawnItem: (item: string, position: readonly number[]) => string;
  /** Spawns a field item `offset` (default `[3, 0, 0]`) from a bot. */
  readonly spawnItemNear: (
    botId: number,
    item: string,
    offset?: readonly number[]
  ) => string;
};

/** What the commands need of the match seam. */
export type SimDebugSeam = {
  /** Queues a command (JSON); returns the refusal message, or undefined when queued. */
  readonly simDebug?: (command: string) => string | undefined;
  /** The latest snapshot. */
  readonly snapshot: () => RenderSnapshot | undefined;
};

/** A point of three finite numbers, or the refusal. */
const point = (value: readonly number[], what: string): string | Vec3 => {
  const [x, y, z] = value;

  return value.length === 3 &&
    value.every((number) => Number.isFinite(number)) &&
    x !== undefined &&
    y !== undefined &&
    z !== undefined
    ? [x, y, z]
    : `${what} must be [x, y, z] of finite numbers`;
};

/** Builds the commands over the match seam. */
export const createSimCommands = (match: SimDebugSeam): SimCommands => {
  /** Queues one command. */
  const send = (command: object) => {
    if (match.simDebug === undefined) {
      return 'this build has no simulation debug commands';
    }

    return match.simDebug(JSON.stringify(command)) ?? 'queued';
  };
  /** A bot of the latest snapshot. */
  const botOf = (botId: number) =>
    match
      .snapshot()
      ?.entities.find((entity) => entity.kind === 'bot' && entity.id === botId);
  /** `placeBot`. */
  const placeBot: SimCommands['placeBot'] = (botId, position) => {
    const at = point(position, 'position');

    return typeof at === 'string'
      ? at
      : send({ botId, kind: 'placeBot', position: at });
  };
  /** `spawnItem`. */
  const spawnItem: SimCommands['spawnItem'] = (item, position) => {
    const at = point(position, 'position');

    return typeof at === 'string'
      ? at
      : send({ item, kind: 'spawnItem', position: at });
  };

  return {
    /** `bots`. */
    bots: () =>
      match
        .snapshot()
        ?.entities.filter((entity) => entity.kind === 'bot')
        .map((entity) => ({
          client: entity.team === null ? null : entity.team - 1,
          id: entity.id,
          life: entity.life,
          position: entity.curr.position
        })) ?? [],
    /** `destroy`. */
    destroy: (botId) => send({ botId, destroy: true, kind: 'kill' }),
    /** `kill`. */
    kill: (botId) => send({ botId, destroy: false, kind: 'kill' }),
    placeBot,
    spawnItem,
    /** `spawnItemNear`. */
    spawnItemNear: (botId, item, offset = [3, 0, 0]) => {
      const bot = botOf(botId);
      const by = point(offset, 'offset');

      if (bot === undefined) {
        return `no bot ${String(botId)}`;
      }

      return typeof by === 'string'
        ? by
        : spawnItem(item, [
            bot.curr.position[0] + by[0],
            bot.curr.position[1] + by[1],
            bot.curr.position[2] + by[2]
          ]);
    }
  };
};
