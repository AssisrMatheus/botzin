// The one store and event bus between the React HUD and the renderer (INV-DATA-001: state is plain data). It is
// the only channel across that boundary (docs/specs/game/shell.md, "One bus"): the HUD writes settings, the
// renderer and the viewport tracker write what they observe, and one-shot happenings are events.
import type { TrayView, TurnPhase } from '@botzin/snapshot/types';

import type { Prints } from './hud/center-print.ts';

import { hudScale, stepUserScale } from './hud-scale.ts';

/** Every way the state changes. */
export type GameAction =
  | {
      readonly backend: string;
      readonly sceneTerrain: boolean;
      readonly type: 'renderer/ready';
    }
  | { readonly direction: -1 | 1; readonly type: 'hud/step-scale' }
  | { readonly match: MatchHud; readonly type: 'match/update' }
  | {
      readonly message: string;
      readonly status: 'error' | 'unsupported';
      readonly type: 'renderer/failed';
    }
  | { readonly net: NetHud; readonly type: 'net/update' }
  | { readonly status: 'loading'; readonly type: 'renderer/loading' }
  | { readonly type: 'hud/toggle-labels' }
  | { readonly type: 'hud/toggle-paused' }
  | { readonly type: 'viewport/set'; readonly viewport: Viewport };

/** One-shot happenings; they never change state by themselves. */
export type GameEvent =
  | { readonly lap: number; readonly type: 'object/lap' }
  | { readonly type: 'scene/reset' };

/** Everything the HUD and the renderer share. Plain data, replaced (never mutated) on every change. */
export type GameState = {
  /** Name of the three.js backend, `WebGPUBackend` when the renderer is up. */
  readonly backend: null | string;
  /** The match HUD values, or null outside a match (the demo scene). */
  readonly match: MatchHud | null;
  /** Human-readable failure for `error` and `unsupported`. */
  readonly message: string;
  /** The rollback session's status and counters, or null outside a match played over the network. */
  readonly net: NetHud | null;
  /** Whether the dev-only terrain is part of the demo scene. */
  readonly sceneTerrain: boolean;
  /** HUD-owned settings the renderer obeys or the HUD itself uses. */
  readonly settings: {
    readonly labels: boolean;
    readonly paused: boolean;
    /** The user's multiplier on the fitted HUD scale. */
    readonly userScale: number;
  };
  readonly status: GameStatus;
  readonly viewport: Viewport;
};

/** Renderer lifecycle as the DOM shows it. */
export type GameStatus =
  'booting' | 'error' | 'loading' | 'ready' | 'unsupported';

/**
 * What the match HUD shows, from the latest simulated tick: the turn phase and clock, each bot's health and the
 * active bot's charge and ammunition. Every value is the simulation's (`RenderSnapshot.hud` and the bots' `health` of the entity table);
 * the shell derives nothing from rules. It changes at tick rate, never per frame.
 */
export type MatchHud = {
  readonly ammo: null | number;
  /** Each client's score line (`HudView.clients`): the in-game score element shows these (T-141). */
  readonly clients: readonly {
    readonly connected: boolean;
    readonly id: number;
    readonly isAdmin: boolean;
    readonly kills: number;
    readonly name: string;
    readonly numPlayers: number;
    readonly order: number;
    readonly score: number;
    readonly team: number;
  }[];
  readonly clockRemainingMs: null | number;
  /**
   * The crosshair's inputs (T-176, `hud/hud-overlays.ts`), absent until the match layer feeds them: whether first
   * person is held (`controls.view().firstPerson`), `$pref::TrajectoryMode` (0 at start) and, when a named shape is under the
   * aim, its remaining health share. Absent means third person, mode 0 and no target: no crosshair, as the original's frames.
   */
  readonly crosshair?:
    | undefined
    | {
        readonly firstPerson: boolean;
        readonly mode: 0 | 1 | 2;
        readonly targetHealth: null | number;
      };
  readonly health: readonly {
    readonly botId: number;
    readonly max: number;
    readonly remaining: number;
  }[];
  /** Whether the connection is lagging (`now - lastPacket > 400 ms`, never for a local one); absent: no lag icon (T-176). */
  readonly lagging?: boolean | undefined;
  /** The `kind` of the latest game event the simulation reported, if any. */
  readonly lastEvent: null | string;
  readonly phase: TurnPhase;
  /** The active bot's pitch and yaw in radians (the `GuiAngleHud` values, T-141); held while a shot is followed. */
  readonly pitch: number;
  /** `togglePlayerList` state (`F2`): whether the player list is pushed (T-161). */
  readonly playerList: boolean;
  readonly power: number;
  /** The center and bottom print dialogs' messages (T-168, `shell/hud/center-print.ts`); `null` dialogs are hidden. */
  readonly prints?: Prints | undefined;
  readonly roundNum: number;
  readonly simMs: number;
  /** Team 1 and team 2 totals (`HudView.teamScores`). */
  readonly teamScores: readonly [number, number];
  readonly tick: number;
  /** The active bot's weapon tray in slot order (`HudView.tray`, T-213); the Classic HUD draws one slot each. */
  readonly tray: readonly TrayView[];
  readonly turnClient: null | number;
  readonly turnNum: number;
  /** The active bot's mounted weapon key (its inventory icon), or null. */
  readonly weapon: null | string;
  /** The sim time (ms) until which `MountedName` shows: 2000 ms after the mounted weapon changes (T-163). */
  readonly weaponNameUntilMs?: number | undefined;
  readonly windDirection: readonly [number, number, number];
  readonly windSpeed: number;
  readonly yaw: number;
};

/**
 * What the network panel shows of a rollback match (ADR 0006, ADR 0010): the module's own counters, copied. `status`
 * is `waiting` until the other peer joins, then `playing`, then `left` if it departs.
 */
export type NetHud = {
  readonly client: null | number;
  readonly confirmedTick: number;
  readonly delay: number;
  readonly desync: boolean;
  readonly predicted: number;
  readonly rollbacks: number;
  readonly stalls: number;
  readonly status: 'failed' | 'left' | 'playing' | 'waiting';
};

/** What the shell knows about the game area. `device*` are canvas backing pixels; `css*` are layout pixels. */
export type Viewport = {
  readonly cssHeight: number;
  readonly cssWidth: number;
  readonly deviceHeight: number;
  readonly deviceWidth: number;
  readonly dpr: number;
};

/** The state before anything has been measured or booted. */
export const INITIAL_STATE = {
  backend: null,
  match: null,
  message: '',
  net: null,
  sceneTerrain: false,
  settings: { labels: true, paused: false, userScale: 1 },
  status: 'booting',
  viewport: {
    cssHeight: 0,
    cssWidth: 0,
    deviceHeight: 0,
    deviceWidth: 0,
    dpr: 1
  }
} as const satisfies GameState;

/** The effective CSS `zoom` for the HUD, derived from the viewport and the user's setting, never stored. */
export const selectHudScale = (state: GameState) =>
  hudScale(
    state.viewport.cssWidth,
    state.viewport.cssHeight,
    state.settings.userScale
  );

/** Pure, deterministic and exhaustive over the action union; returns the same object when nothing changed. */
export const reduce = (state: GameState, action: GameAction): GameState => {
  switch (action.type) {
    case 'hud/step-scale': {
      const userScale = stepUserScale(
        state.settings.userScale,
        action.direction
      );

      return userScale === state.settings.userScale
        ? state
        : { ...state, settings: { ...state.settings, userScale } };
    }
    case 'hud/toggle-labels':
      return {
        ...state,
        settings: { ...state.settings, labels: !state.settings.labels }
      };
    case 'hud/toggle-paused':
      return {
        ...state,
        settings: { ...state.settings, paused: !state.settings.paused }
      };
    case 'match/update':
      return sameMatch(state.match, action.match)
        ? state
        : { ...state, match: action.match };
    case 'net/update':
      return sameNet(state.net, action.net)
        ? state
        : { ...state, net: action.net };
    case 'renderer/failed':
      return { ...state, message: action.message, status: action.status };
    case 'renderer/loading':
      return { ...state, status: action.status };
    case 'renderer/ready':
      return {
        ...state,
        backend: action.backend,
        sceneTerrain: action.sceneTerrain,
        status: 'ready'
      };
    case 'viewport/set':
      return sameViewport(state.viewport, action.viewport)
        ? state
        : { ...state, viewport: action.viewport };
  }
};

/** Compares two match HUDs field by field, so a tick that changed nothing the HUD shows is not a change. */
const sameMatch = (a: MatchHud | null, b: MatchHud) =>
  a !== null &&
  a.ammo === b.ammo &&
  a.clockRemainingMs === b.clockRemainingMs &&
  a.lastEvent === b.lastEvent &&
  a.phase === b.phase &&
  a.power === b.power &&
  a.roundNum === b.roundNum &&
  a.simMs === b.simMs &&
  a.tick === b.tick &&
  a.turnClient === b.turnClient &&
  a.turnNum === b.turnNum &&
  a.health.length === b.health.length &&
  a.health.every(
    (row, index) =>
      row.botId === b.health[index]?.botId &&
      row.max === b.health[index].max &&
      row.remaining === b.health[index].remaining
  );

/** Compares two viewports field by field, so a repeated measurement is not a change. */
const sameViewport = (a: Viewport, b: Viewport) =>
  a.cssHeight === b.cssHeight &&
  a.cssWidth === b.cssWidth &&
  a.deviceHeight === b.deviceHeight &&
  a.deviceWidth === b.deviceWidth &&
  a.dpr === b.dpr;

/**
 * Creates the bus for one mounted shell. Two mounted shells never share one, so it is made in the composition
 * root, not at module level.
 */
export const createGameBus = (initial: GameState = INITIAL_STATE) => {
  let state = initial;
  const stateListeners = new Set<() => void>();
  const eventListeners = new Set<(event: GameEvent) => void>();

  /** Applies an action and tells state subscribers when it changed something. */
  const dispatch = (action: GameAction) => {
    const next = reduce(state, action);

    if (next === state) {
      return;
    }

    state = next;

    for (const listener of [...stateListeners]) {
      listener();
    }
  };

  /** Delivers a one-shot event to every listener, in subscription order. */
  const emit = (event: GameEvent) => {
    for (const listener of [...eventListeners]) {
      listener(event);
    }
  };

  /** Reads the current state; the object is replaced on change, so identity is a valid change check. */
  const getState = () => state;

  /** Subscribes to events; returns the unsubscribe function. */
  const onEvent = (listener: (event: GameEvent) => void) => {
    eventListeners.add(listener);

    return () => {
      eventListeners.delete(listener);
    };
  };

  /** Subscribes to state changes; the shape `useSyncExternalStore` expects. */
  const subscribe = (listener: () => void) => {
    stateListeners.add(listener);

    return () => {
      stateListeners.delete(listener);
    };
  };

  return { dispatch, emit, getState, onEvent, subscribe };
};

/** The bus type, shared by the HUD, the viewport tracker and the renderer. */
export type GameBus = ReturnType<typeof createGameBus>;

/** Compares two network panels field by field, so counters that did not move are not a change. */
const sameNet = (a: NetHud | null, b: NetHud) =>
  a !== null &&
  a.client === b.client &&
  a.confirmedTick === b.confirmedTick &&
  a.delay === b.delay &&
  a.desync === b.desync &&
  a.predicted === b.predicted &&
  a.rollbacks === b.rollbacks &&
  a.stalls === b.stalls &&
  a.status === b.status;
