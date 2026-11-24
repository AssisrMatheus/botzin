import { ROOM_CAPACITY } from '@botzin/transport/classic-room';

import type { MatchHud, NetHud } from '../game-bus.ts';

// spec: docs/specs/ui/classic-menu.md#local-player-profiles
import {
  readPlayerValue,
  writePlayerValue
} from '../../classic-network/profile-storage.ts';

/** The displayed facts from the Rust simulation's end-of-match scoreboard. */
export type ScoreRow = Pick<
  MatchHud['clients'][number],
  'id' | 'kills' | 'name' | 'score' | 'team'
>;

/** The player's seat and the scoreboard for one completed normal room round. */
type RoundRecord = {
  localSeat: number;
  round: string;
  rows: readonly ScoreRow[];
};

const limit = 32;

/** Waits until the network confirms the first tick carrying this final scoreboard. */
export function confirmedResult() {
  let terminal: null | { rows: readonly ScoreRow[]; tick: number } = null;
  return (
    match: null | Pick<MatchHud, 'clients' | 'phase' | 'tick'>,
    net: null | Pick<NetHud, 'client' | 'confirmedTick' | 'desync' | 'status'>
  ) => {
    if (
      match?.phase !== 'over' ||
      net?.status !== 'playing' ||
      net.desync ||
      net.client === null
    ) {
      terminal = null;
      return null;
    }
    if (
      !terminal ||
      match.tick < terminal.tick ||
      terminal.rows.length !== match.clients.length ||
      !match.clients.every((p, i) => {
        const row = terminal?.rows[i];
        return (
          row?.id === p.id &&
          row.kills === p.kills &&
          row.score === p.score &&
          row.team === p.team &&
          row.name === p.name
        );
      })
    ) {
      terminal = {
        rows: match.clients.map(({ id, kills, name, score, team }) => ({
          id,
          kills,
          name,
          score,
          team
        })),
        tick: match.tick
      };
    }
    return net.confirmedTick >= terminal.tick
      ? { localSeat: net.client, rows: terminal.rows }
      : null;
  };
}

/** A bounded, per-profile collection of normal match scoreboards; only the public launch id identifies a round. */
export function roundHistory(
  read: () => null | string = () => readPlayerValue('rounds.v1'),
  write: (json: string) => void = (json) => writePlayerValue('rounds.v1', json)
) {
  let records: RoundRecord[] = [];
  try {
    const decoded: unknown = JSON.parse(read() ?? '[]');
    if (Array.isArray(decoded))
      records = decoded.filter(isRecord).slice(-limit);
  } catch {
    // Browser storage can be unavailable or contain a damaged entry.
  }
  /** Returns this launch's scoreboard when the tab is reloaded on the results screen. */
  const find = (round: string) =>
    records.find((record) => record.round === round);
  return {
    find,
    /** A repeated finish notification or reload must preserve the first completed record. */
    save(record: RoundRecord) {
      if (!isRecord(record) || find(record.round)) return;
      records = [...records.slice(1 - limit), record];
      try {
        write(JSON.stringify(records));
      } catch {
        // Keep the current session's results when storage is full or unavailable.
      }
    }
  };
}

/** Looks up a complete, unambiguous scoreboard. */
function isRecord(value: unknown): value is RoundRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<RoundRecord>;
  return (
    typeof record.round === 'string' &&
    /^[\da-f]{32}$/u.test(record.round) &&
    typeof record.localSeat === 'number' &&
    Number.isInteger(record.localSeat) &&
    Array.isArray(record.rows) &&
    record.rows.length >= 2 &&
    record.rows.length <= ROOM_CAPACITY &&
    record.rows.every(isRow) &&
    new Set(record.rows.map((row) => row.id)).size === record.rows.length &&
    record.rows.some((row) => row.id === record.localSeat)
  );
}

/** Validates saved public result data before presenting it to the player. */
function isRow(value: unknown): value is ScoreRow {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<ScoreRow>;
  return (
    typeof row.id === 'number' &&
    Number.isInteger(row.id) &&
    row.id >= 0 &&
    row.id < ROOM_CAPACITY &&
    (row.team === 1 || row.team === 2) &&
    typeof row.name === 'string' &&
    row.name.length > 0 &&
    row.name.length <= 66 &&
    Number.isSafeInteger(row.score) &&
    Number.isSafeInteger(row.kills) &&
    Number(row.kills) >= 0
  );
}
