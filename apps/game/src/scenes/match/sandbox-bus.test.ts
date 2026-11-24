import type { RenderSnapshot } from '@botzin/snapshot/types';

import { describe, expect, test } from 'bun:test';

import type { SandboxCommand } from '../../shell/sandbox-events.ts';
import type { DebugOutcome } from './sim/sim-wasm.ts';

import { createGameBus, type GameEvent } from '../../shell/game-bus.ts';
import {
  bindSandboxBus,
  commandJson,
  createSandboxRoute
} from './sandbox-bus.ts';

const CONTENT = {
  bots: { Bot01Shape: {}, Bot02Shape: {} },
  fieldItems: { defs: { HealthPack: {} } },
  weapons: { SingleCannon: {} }
};

/** A snapshot with one living and one dead bot and one disconnected client. */
const SNAPSHOT = {
  entities: [
    {
      curr: { position: [1, 2, 3] },
      id: 7,
      kind: 'bot',
      life: 'alive',
      name: 'Ann',
      team: 1
    },
    {
      curr: { position: [0, 0, 0] },
      id: 8,
      kind: 'bot',
      life: 'dead',
      name: 'Bob',
      team: 2
    },
    {
      curr: { position: [0, 0, 0] },
      id: 9,
      kind: 'item',
      life: 'alive',
      name: '',
      team: null
    }
  ],
  hud: {
    clients: [
      { connected: true, id: 0, name: 'Ann' },
      { connected: false, id: 1, name: 'Bob' }
    ]
  }
} as unknown as RenderSnapshot;

/** A session double that records what it was sent and reports a scripted outcome. */
const fakeSession = () => {
  const sent: string[] = [];
  let outcome: DebugOutcome | null = null;

  return {
    /** Sets the next outcome the session reports. */
    complete: (next: DebugOutcome) => {
      outcome = next;
    },
    /** Records the command and queues it. */
    debug: (command: string) => {
      sent.push(command);

      return undefined;
    },
    /** The scripted outcome. */
    debugOutcome: () => outcome,
    sent
  };
};

// spec: docs/specs/game/scenes/match.md#sandbox-controls
describe('sandbox bus', () => {
  test('a command crosses as the schema JSON of its known fields only, and nonsense never crosses', () => {
    expect(
      JSON.parse(
        commandJson({
          botDef: 'Bot02Shape',
          extra: 'dropped',
          kind: 'addBot',
          team: 2
        } as SandboxCommand)
      )
    ).toEqual({ botDef: 'Bot02Shape', kind: 'addBot', team: 2 });
    expect(
      JSON.parse(commandJson({ clientId: null, kind: 'loopTurn' }))
    ).toEqual({ clientId: null, kind: 'loopTurn' });
    for (const bad of [
      { botId: 1, destroy: true, kind: 'kill' },
      { botId: 1, kind: 'placeBot', position: [0, 0, 0] },
      { clientId: 1.5, kind: 'forceTurn' },
      { botId: 1, kind: 'giveWeapon', weapon: '' },
      { item: 'HealthPack', kind: 'spawnItem', position: [0, Number.NaN, 0] },
      { item: 'HealthPack', kind: 'spawnItem', position: [0, 0] }
    ]) {
      expect(
        commandJson(bad as unknown as SandboxCommand).startsWith('{')
      ).toBe(false);
    }
  });

  test('a query and a command answer with a view of the content, the living bots and the connected players', () => {
    const bus = createGameBus();
    const session = fakeSession();
    const views: Extract<GameEvent, { type: 'sandbox/view' }>['view'][] = [];

    bus.onEvent((event) => {
      if (event.type === 'sandbox/view') views.push(event.view);
    });
    const unbind = bindSandboxBus({
      bus,
      content: CONTENT,
      route: createSandboxRoute({
        /** The local session double. */
        local: () => session,
        /** No rollback session in a local match. */
        net: () => undefined,
        networked: false
      }),
      /** The fixed snapshot. */
      snapshot: () => SNAPSHOT
    });

    bus.emit({ type: 'sandbox/query' });
    expect(views[0]).toEqual({
      botDefs: ['Bot01Shape', 'Bot02Shape'],
      bots: [{ id: 7, name: 'Ann', position: [1, 2, 3], team: 1 }],
      clients: [{ id: 0, name: 'Ann' }],
      items: ['HealthPack'],
      status: 'Ready',
      weapons: ['SingleCannon']
    });

    bus.emit({
      command: { botId: 7, kind: 'giveWeapon', weapon: 'SingleCannon' },
      type: 'sandbox/command'
    });
    expect(session.sent).toEqual([
      '{"botId":7,"kind":"giveWeapon","weapon":"SingleCannon"}'
    ]);
    expect(views.at(-1)?.status).toBe('Queued');

    bus.emit({
      command: { item: 'HealthPack', kind: 'spawnItem', position: [0, 0] },
      type: 'sandbox/command'
    });
    expect(session.sent).toHaveLength(1);
    expect(views.at(-1)?.status).toBe(
      'Position needs three finite coordinates'
    );

    session.complete({ applied: false, message: 'bot 7 is dead', sequence: 1 });
    bus.emit({ type: 'sandbox/query' });
    expect(views.at(-1)?.status).toBe('bot 7 is dead');

    const count = views.length;

    unbind();
    bus.emit({ type: 'sandbox/query' });
    expect(views).toHaveLength(count);
  });

  test('a networked sandbox commands only the rollback session, never the local waiting one', () => {
    const local = fakeSession();
    const net = fakeSession();
    let joined = false;
    const route = createSandboxRoute({
      /** The local waiting session. */
      local: () => local,
      /** The rollback session, once joined. */
      net: () => (joined ? net : undefined),
      networked: true
    });

    expect(route.send('{"clientId":0,"kind":"forceTurn"}')).toContain(
      'Waiting for the other player'
    );
    joined = true;
    expect(route.send('{"clientId":0,"kind":"forceTurn"}')).toBeUndefined();
    expect(local.sent).toEqual([]);
    expect(net.sent).toHaveLength(1);
  });
});
