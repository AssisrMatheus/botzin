// spec: docs/specs/game/scenes/match.md#sandbox-controls
/** Commands proposed by an operator in a shared sandbox; the simulation validates them at the agreed tick. */
export type SandboxCommand =
  | { botDef: string; kind: 'addBot'; team: number }
  | { botId: number; kind: 'giveWeapon'; weapon: string }
  | { botId: number; kind: 'killBot'; team: number }
  | { clientId: null | number; kind: 'loopTurn' }
  | { clientId: number; kind: 'forceTurn' }
  | { item: string; kind: 'spawnItem'; position: readonly number[] };

/** Requests and fresh results travel on the active match's bus. */
export type SandboxEvent =
  | { command: SandboxCommand; type: 'sandbox/command' }
  | { type: 'sandbox/query' }
  | { type: 'sandbox/view'; view: SandboxView };

/** Content and current targets published by the mounted sandbox scene. */
export type SandboxView = {
  botDefs: readonly string[];
  bots: readonly {
    id: number;
    name: string;
    position: readonly number[];
    team: number;
  }[];
  clients: readonly { id: number; name: string }[];
  items: readonly string[];
  status: string;
  weapons: readonly string[];
};
