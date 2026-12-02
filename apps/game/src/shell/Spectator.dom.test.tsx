// spec: docs/specs/networking/classic-directory.md#live-spectators
// A spectator's End game card: it shows when the verdict arrives, when the last player leaves mid-round, in either
// event order, and Back or the automatic kick return home as a player leaving the card does.
import { flush, render, screen } from '@botzin/ui-testing/render';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  test
} from 'bun:test';
import { onSettled } from 'solid-js';

import type { createObserverEnd } from '../classic-network/match-connection.ts';

import { createGameBus, type GameBus } from './game-bus.ts';
import { matchAt } from './match-hud/hud-test-support.tsx';

type ObserverEndOptions = Parameters<typeof createObserverEnd>[0];

let options: ObserverEndOptions | undefined;
let bus: GameBus | undefined;
const left: string[] = [];

const actual = {
  connection: { ...(await import('../classic-network/match-connection.ts')) },
  game: { ...(await import('./Game.tsx')) },
  proof: { ...(await import('../classic-network/round-proof.ts')) },
  setup: { ...(await import('../pages/_spectator-setup.ts')) }
};
const guard = { ...(await import('./leave-guard.ts')) };

void mock.module('../classic-network/match-connection.ts', () => ({
  /** Captures the observer end's callbacks. */
  createObserverEnd: (given: ObserverEndOptions) => {
    options = given;
    return {
      /** Needs no cleanup. */
      dispose: () => Promise.resolve(),
      /** Needs no handover. */
      requestHandover: () => undefined,
      /** Needs no chat. */
      sendChat: () => undefined
    };
  },
  /** Needs no transport. */
  enterMatchNetwork: () => ({})
}));
void mock.module('../classic-network/round-proof.ts', () => ({
  /** Needs no key. */
  roundVerifier: () => Promise.resolve({})
}));
void mock.module('../pages/_spectator-setup.ts', () => ({
  /** Any setup launches the match. */
  spectatorSetup: () => ({ match: 'x' })
}));
void mock.module('./leave-guard.ts', () => ({
  ...guard,
  /** Records the navigation. */
  replaceLocation: (url: string) => left.push(url)
}));
void mock.module('./Game.tsx', () => ({
  /** Gives the page's match owner the bus, as the real Game does. */
  Game: (props: { readonly attachBus: (bus: GameBus) => unknown }) => {
    onSettled(() => {
      bus = createGameBus();
      props.attachBus(bus);
    });
    return <canvas />;
  }
}));

const { Spectator } = await import('./Spectator.tsx');

const link = { key: 'a'.repeat(64) } as never;
const timers: { readonly fn: () => void; readonly ms: number }[] = [];
const originalHref = window.location.href;
const realSetTimeout = globalThis.setTimeout;

/** Mounts the spectator and delivers the setup. */
const mount = async () => {
  const view = render(() => <Spectator link={link} />);
  await Promise.resolve();
  await new Promise((done) => realSetTimeout(done, 0));
  options?.onSetup?.('raw', {} as never);
  flush();
  return view;
};
/** Puts a match on the spectator's bus. */
const feed = (phase: 'active' | 'over', score = 0) => {
  bus?.dispatch({
    aim: { pitch: 0, yaw: 0 },
    match: matchAt({
      clients: matchAt().clients.map((client) => ({ ...client, score })),
      phase
    }),
    type: 'match/update'
  });
  flush();
};

beforeEach(() => {
  window.history.replaceState(null, '', '/en/?match=round#watch=key');
  left.length = 0;
  timers.length = 0;
  options = undefined;
  bus = undefined;
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    if (ms === 10_000) timers.push({ fn, ms });
    return realSetTimeout(fn, ms);
  }) as never;
});
afterAll(() => {
  // Bun's module mocks outlive the file: put the real modules back for the rest of the run.
  void mock.module(
    '../classic-network/match-connection.ts',
    () => actual.connection
  );
  void mock.module('../classic-network/round-proof.ts', () => actual.proof);
  void mock.module('../pages/_spectator-setup.ts', () => actual.setup);
  void mock.module('./leave-guard.ts', () => guard);
  void mock.module('./Game.tsx', () => actual.game);
});
afterEach(() => {
  window.history.replaceState(null, '', originalHref);
  globalThis.setTimeout = realSetTimeout;
});

describe('Spectator End game card', () => {
  test('shows after the verdict, then the last player leaving changes nothing', async () => {
    await mount();
    feed('active');
    expect(screen.queryByRole('dialog')).toBeNull();
    feed('over', 7);
    expect(screen.getByRole('dialog')).toHaveTextContent('Player');
    options?.onEnd?.();
    flush();
    expect(screen.getByRole('dialog')).toBeDefined();
    expect(timers).toHaveLength(1);
    timers[0]?.fn();
    expect(left).toEqual([new URL('/en/', window.location.href).href]);
  });

  test('shows when the last player leaves mid-round and the verdict never comes', async () => {
    await mount();
    feed('active', 3);
    options?.onEnd?.();
    flush();
    expect(screen.getByRole('dialog')).toHaveTextContent('3');
  });

  test('Back returns home without the leave prompt', async () => {
    await mount();
    feed('over');
    screen.getByRole('link').click();
    expect(left).toEqual([new URL('/en/', window.location.href).href]);
  });
});
