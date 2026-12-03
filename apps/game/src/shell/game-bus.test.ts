import { renderToString } from '@solidjs/web';
import { describe, expect, test } from 'bun:test';

import {
  bindRenderer,
  type RendererPort
} from '../renderer/renderer-binding.ts';
import {
  createGameBus,
  INITIAL_STATE,
  reduce,
  selectHudScale
} from './game-bus.ts';
import { matchAt } from './match-hud/hud-test-support.tsx';
import { makeViewport } from './viewport.ts';

/** A renderer port that records what the bus told it. */
const fakePort = () => {
  const calls: string[] = [];
  const port = {
    /** Records a reset. */
    reset: () => calls.push('reset'),
    /** Records the label visibility. */
    setLabelsVisible: (visible: boolean) =>
      calls.push(`labels:${String(visible)}`),
    /** Records the pause state. */
    setPaused: (paused: boolean) => calls.push(`paused:${String(paused)}`)
  } satisfies RendererPort;

  return { calls, port };
};

describe('reduce', () => {
  test('returns the same state when nothing changed', () => {
    const viewport = makeViewport(1280, 720, 1);
    const state = reduce(INITIAL_STATE, { type: 'viewport/set', viewport });

    expect(
      reduce(state, { type: 'viewport/set', viewport: { ...viewport } })
    ).toBe(state);
    expect(reduce(state, { direction: -1, type: 'hud/step-scale' })).not.toBe(
      state
    );
  });

  test('never mutates the state it was given', () => {
    const before = structuredClone(INITIAL_STATE);

    reduce(INITIAL_STATE, { type: 'hud/toggle-labels' });
    expect(INITIAL_STATE).toEqual(before);
  });
});

// spec: docs/specs/game/cpu-players.md#in-the-match-shell
describe('the local seats of a match with CPU seats', () => {
  test('are set, kept when the same list comes again, and cleared', () => {
    const bus = createGameBus();
    let changes = 0;
    bus.subscribe(() => {
      changes += 1;
    });
    expect(bus.getState().localSeats).toBeNull();
    bus.dispatch({ seats: [0], type: 'match/local-seats' });
    bus.dispatch({ seats: [0], type: 'match/local-seats' });
    expect(bus.getState().localSeats).toEqual([0]);
    bus.dispatch({ seats: [], type: 'match/local-seats' });
    expect(bus.getState().localSeats).toEqual([]);
    bus.dispatch({ seats: null, type: 'match/local-seats' });
    expect(bus.getState().localSeats).toBeNull();
    expect(changes).toBe(3);
  });
});

describe('the bus connects the HUD side and the renderer side', () => {
  test('HUD actions reach the renderer port, and renderer state reaches the HUD selectors', () => {
    const bus = createGameBus();
    const { calls, port } = fakePort();
    const detach = bindRenderer(bus, port);

    expect(calls).toEqual(['labels:true', 'paused:false']);

    // HUD to renderer: a setting change, and a one-shot event.
    bus.dispatch({ type: 'hud/toggle-labels' });
    bus.dispatch({ type: 'hud/toggle-paused' });
    bus.emit({ type: 'scene/reset' });
    expect(calls.slice(2)).toEqual(['labels:false', 'paused:true', 'reset']);

    // Renderer side to HUD: what the renderer and the tracker publish is what the HUD derives from.
    const seen: string[] = [];
    const stop = bus.subscribe(() => seen.push(bus.getState().status));

    bus.dispatch({
      backend: 'WebGPUBackend',
      sceneTerrain: false,
      type: 'renderer/ready'
    });
    bus.dispatch({
      type: 'viewport/set',
      viewport: makeViewport(1920, 1080, 2)
    });
    expect(seen).toEqual(['ready', 'ready']);
    expect(bus.getState().backend).toBe('WebGPUBackend');
    expect(selectHudScale(bus.getState())).toBe(1.5);

    // HUD scale setting multiplies the fitted scale.
    bus.dispatch({ direction: -1, type: 'hud/step-scale' });
    expect(selectHudScale(bus.getState())).toBe(1.25);

    stop();
    detach();
    bus.dispatch({ type: 'hud/toggle-labels' });
    expect(calls.length).toBe(5);
  });

  test('events from the renderer reach HUD listeners until they unsubscribe', () => {
    const bus = createGameBus();
    const laps: number[] = [];
    const stop = bus.onEvent((event) => {
      if (event.type === 'object/lap') laps.push(event.lap);
    });

    bus.emit({ lap: 1, type: 'object/lap' });
    stop();
    bus.emit({ lap: 2, type: 'object/lap' });
    expect(laps).toEqual([1]);
  });

  test('two buses never share state', () => {
    const a = createGameBus();
    const b = createGameBus();

    a.dispatch({ type: 'hud/toggle-paused' });
    expect(b.getState().settings.paused).toBe(false);
  });
});

describe('PureHud', () => {
  test('shows a visible connection failure', async () => {
    const { PureHud } = await import('./PureHud.tsx');
    /** Ignores a HUD intent. */
    const noop = () => undefined;
    const html = renderToString(() =>
      PureHud({
        backend: 'WebGPUBackend',
        device: '',
        labels: false,
        laps: 0,
        match: null,
        message: '',
        net: {
          client: null,
          confirmedTick: 0,
          delay: 0,
          desync: false,
          predicted: 0,
          rollbacks: 0,
          stalls: 0,
          status: 'failed'
        },
        onReset: noop,
        onReturnHome: noop,
        onStepScale: noop,
        onToggleLabels: noop,
        onTogglePaused: noop,
        paused: false,
        scale: 1,
        status: 'ready',
        terrain: true
      })
    );
    expect(html).toContain('Connection failed');
  });

  test('renders the bus state as markup, with the scale as a custom property', async () => {
    const { PureHud } = await import('./PureHud.tsx');
    /** Ignores an intent. */
    const noop = () => undefined;
    const html = renderToString(() =>
      PureHud({
        backend: 'WebGPUBackend',
        device: '2560x1440 @2x',
        labels: true,
        laps: 3,
        match: null,
        message: '',
        net: null,
        onReset: noop,
        onReturnHome: noop,
        onStepScale: noop,
        onToggleLabels: noop,
        onTogglePaused: noop,
        paused: false,
        scale: 1.5,
        status: 'ready',
        terrain: false
      })
    );

    expect(html).toContain('--ui-scale:1.5');
    expect(html).toContain('WebGPUBackend');
    expect(html).toContain('aria-pressed="true"');
    expect(html).not.toContain('hud-overlay');
    expect(html).not.toContain('hud-match');
  });

  test('shows the match phase, clock and both bots health from the bus state', async () => {
    const { PureHud } = await import('./PureHud.tsx');
    const bus = createGameBus();

    bus.dispatch({
      match: {
        ammo: 5,
        clients: [
          {
            connected: true,
            id: 1,
            isAdmin: true,
            kills: 0,
            name: 'Player',
            numPlayers: 1,
            order: 0,
            score: 0,
            team: 1
          }
        ],
        clockRemainingMs: 14_984,
        health: [
          { botId: 1, max: 100, remaining: 100 },
          { botId: 2, max: 100, remaining: 60 }
        ],
        lastEvent: 'turnStarted',
        phase: 'active',
        playerList: true,
        power: 0.25,
        roundNum: 1,
        simMs: 6016,
        teamScores: [0, 0],
        tick: 188,
        tray: [],
        turnClient: 1,
        turnNum: 1,
        weapon: null,
        windDirection: [0, 0, 0],
        windSpeed: 0
      },
      type: 'match/update'
    });
    /** Ignores an intent. */
    const noop = () => undefined;
    const html = renderToString(() =>
      PureHud({
        backend: 'webgpu',
        device: '',
        labels: true,
        laps: 0,
        match: bus.getState().match,
        message: '',
        net: null,
        onReset: noop,
        onReturnHome: noop,
        onStepScale: noop,
        onToggleLabels: noop,
        onTogglePaused: noop,
        paused: false,
        scale: 1,
        status: 'ready',
        terrain: true
      })
    );

    expect(html).toContain('data-testid="hud-phase">active<');
    expect(html).toContain('data-testid="hud-clock">15.0<');
    expect(html).toContain('data-testid="hud-hp-1">100/100<');
    expect(html).toContain('data-testid="hud-hp-2">60/100<');
  });

  test('an identical match update is not a change, so a tick that shows nothing new does not re-render', () => {
    const bus = createGameBus();
    const match = {
      ammo: null,
      clients: [],
      clockRemainingMs: null,
      health: [],
      lastEvent: null,
      phase: 'pending',
      playerList: true,
      power: 0,
      roundNum: 0,
      simMs: 0,
      teamScores: [0, 0],
      tick: 0,
      tray: [],
      turnClient: null,
      turnNum: 0,
      weapon: null,
      windDirection: [0, 0, 0],
      windSpeed: 0
    } as const;

    bus.dispatch({ match, type: 'match/update' });

    const first = bus.getState();

    bus.dispatch({ match: { ...match, health: [] }, type: 'match/update' });
    expect(bus.getState()).toBe(first);
  });

  test('a live listener that unsubscribes itself mid-tick ends cleanly and the others still run', () => {
    const bus = createGameBus();
    const seen: string[] = [];
    const stop = bus.subscribeLive(() => {
      seen.push('once');
      stop();
    });
    bus.subscribeLive(() => seen.push('always'));
    const match = matchAt();
    bus.dispatch({ match, type: 'match/update' });
    bus.dispatch({ match, type: 'match/update' });
    expect(seen).toEqual(['once', 'always', 'always']);
  });

  test('shows an alert instead of a blank canvas when WebGPU is unsupported', async () => {
    const { PureHud } = await import('./PureHud.tsx');
    /** Ignores an intent. */
    const noop = () => undefined;
    const html = renderToString(() =>
      PureHud({
        backend: null,
        device: '',
        labels: true,
        laps: 0,
        match: null,
        message: '',
        net: null,
        onReset: noop,
        onReturnHome: noop,
        onStepScale: noop,
        onToggleLabels: noop,
        onTogglePaused: noop,
        paused: false,
        scale: 1,
        status: 'unsupported',
        terrain: false
      })
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('WebGPU');
  });
});

// spec: docs/specs/game/engine/engine-and-scene.md#the-ui-boundary
describe('loading progress', () => {
  test('only moves forward, starts indeterminate on loading and clears on ready (T-364)', () => {
    const loading = reduce(INITIAL_STATE, {
      status: 'loading',
      type: 'renderer/loading'
    });

    expect(loading.loading).toBeNull();
    expect(
      reduce(loading, { loaded: 0, total: 0, type: 'assets/progress' })
    ).toBe(loading);
    expect(
      reduce(loading, { loaded: 0, total: 100, type: 'assets/progress' })
        .loading
    ).toBe(0);

    const half = reduce(loading, {
      loaded: 50,
      total: 100,
      type: 'assets/progress'
    });

    expect(half.loading).toBe(0.5);
    // A later manifest raises the total: the shown share does not fall back.
    expect(
      reduce(half, { loaded: 50, total: 200, type: 'assets/progress' })
    ).toBe(half);
    expect(
      reduce(half, { loaded: 150, total: 200, type: 'assets/progress' }).loading
    ).toBe(0.75);
    expect(reduce(half, { loaded: 0, total: 0, type: 'assets/progress' })).toBe(
      half
    );
    expect(
      reduce(half, {
        backend: 'webgpu',
        sceneTerrain: true,
        type: 'renderer/ready'
      }).loading
    ).toBe(null);
  });
});
