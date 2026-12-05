import type { TrayView, TurnPhase } from '@botzin/snapshot/types';
import type { SeatPresence } from '@botzin/transport/classic-room';

import { stepUserScale } from '@botzin/ui-behaviours/scale';

// The one store and event bus between the Solid HUD and the renderer (INV-DATA-001: state is plain data). It is
// the only channel across that boundary (docs/specs/game/shell.md, "One bus"): the HUD writes settings, the
// renderer and the viewport tracker write what they observe, and one-shot happenings are events.
import type { Prints } from './hud/center-print.ts';
import type { SandboxEvent } from './sandbox-events.ts';

import { matchSame } from './hud-same.ts';
import { hudScale } from './hud-scale.ts';

/** The active bot's aim in radians, as the sim reports it each tick (the `GuiAngleHud` values, T-141). */
export type AimValues = {
  /** The pitch, up-positive. */
  readonly pitch: number;
  /** The heading, counter-clockwise. */
  readonly yaw: number;
};

/** One human seat's values at the verdict, as this peer saw them: optimistic only (the contract's `claim`). */
export type ClaimSeat = {
  readonly alive: number;
  readonly dropped: boolean;
  readonly kills: number;
  readonly seat: number;
  readonly won: boolean;
};

/** Every way the state changes. */
export type GameAction =
  /** A tick's HUD values; `aim` (the match feed's) goes to `live` with the other per-tick values (T-421). */
  | {
      readonly aim?: AimValues;
      readonly match: MatchHud;
      readonly type: 'match/update';
    }
  | {
      readonly backend: string;
      readonly sceneTerrain: boolean;
      readonly type: 'renderer/ready';
    }
  /** Steps the user's UI multiplier up, down, or back to 1 (`0`): the A-/A+ buttons and, in Classic, the zoom keys. */
  | { readonly direction: -1 | 0 | 1; readonly type: 'hud/step-scale' }
  | {
      readonly loaded: number;
      readonly total: number;
      readonly type: 'assets/progress';
    }
  | {
      readonly message: string;
      readonly status: 'error' | 'unsupported';
      readonly type: 'renderer/failed';
    }
  | { readonly message: string; readonly type: 'versions/notice' }
  | { readonly net: NetHud; readonly type: 'net/update' }
  /** The clients this page plays in a local match with CPU seats; null otherwise (see `GameState.localSeats`). */
  | {
      readonly seats: null | readonly number[];
      readonly type: 'match/local-seats';
    }
  | {
      readonly spectator: SpectatorHud;
      readonly type: 'spectator/view';
    }
  | { readonly status: 'loading'; readonly type: 'renderer/loading' }
  | { readonly type: 'hud/toggle-labels' }
  | { readonly type: 'hud/toggle-paused' }
  | { readonly type: 'viewport/set'; readonly viewport: Viewport };

/**
 * One-shot happenings; they never change state by themselves. The renderer, the scenes and the HUD containers emit and
 * listen on the same bus. The HUD events (`aim/set`, `clock/set`, `power/charge-start`, `power/charge-end`,
 * `weapon/name-shown`, `motd/broadcast`) are the sim glue's report of a change, never a per-frame value: an element
 * tweens between the states they name on its own clock (INV-UI-001, `docs/specs/ui/hud.md#events`, ADR 0040). A sender
 * may reuse one event object, so a listener copies what it keeps.
 */
export type GameEvent =
  | HudEvent
  | SandboxEvent
  | {
      /** An expired seat and its removal tick chosen by the current host. */
      readonly seat: number;
      readonly tick: number;
      readonly type: 'match/drop-expired';
    }
  | {
      /** The directory's elected host and stable launch slots. */
      readonly host: number;
      readonly seats: readonly SeatPresence[];
      readonly type: 'match/seat-presence';
    }
  | {
      /** The local seat's confirmed input frontier before its own connection went away. */
      readonly frontier: number;
      readonly type: 'match/rank-recover';
    }
  | {
      /** The signed replay and claim a ranked match exported at its confirmed verdict (T-528, ADR 0062). */
      readonly report: RankedReport;
      readonly type: 'match/report';
    }
  | {
      /** This seat's per-match key, seed commitment and match id, to register with the room directory (T-528). */
      readonly registration: RankKeyRegistration;
      readonly type: 'match/rank-key';
    }
  | {
      readonly bytes?: Uint8Array;
      readonly seat: number;
      readonly tick: number;
      readonly type: 'match/player-departed';
    }
  | {
      readonly bytes?: Uint8Array;
      readonly tick: number;
      readonly type: 'match/left-round';
    }
  | {
      readonly epoch: number;
      readonly from: number;
      readonly seat: number;
      readonly type: 'match/rank-loss';
    }
  | {
      readonly epoch: number;
      readonly key: string;
      readonly seat: number;
      readonly type: 'match/rank-epoch-key';
    }
  | {
      readonly epoch: number;
      readonly key?: string;
      readonly to: number;
      readonly type: 'match/rank-resume';
    }
  | { readonly lap: number; readonly type: 'object/lap' }
  | { readonly type: 'match/leave-round' }
  | { readonly type: 'scene/reset' };

/** Everything the HUD and the renderer share. Plain data, replaced (never mutated) on every change. */
export type GameState = {
  /** Name of the three.js backend, `WebGPUBackend` when the renderer is up. */
  readonly backend: null | string;
  /**
   * Share of the loading scene's blocking bundles that has arrived, 0 to 1, or null until a total is known or after loading. It only
   * moves forward: a manifest that raises the byte total never lowers the shown share.
   */
  // spec: docs/specs/game/engine/engine-and-scene.md#the-ui-boundary
  readonly loading: null | number;
  /**
   * The clients this page plays in a local match with CPU seats: its people, in client order, or none when it only
   * watches a match of CPUs. Null when a network match names this page's client (`net.client`) or one machine plays
   * every client (hot seat): the bot HUD then follows the turn client as before
   * (spec: docs/specs/game/cpu-players.md#in-the-match-shell).
   */
  readonly localSeats: null | readonly number[];
  /** The match HUD values, or null outside a match (the demo scene). */
  readonly match: MatchHud | null;
  /** Human-readable failure for `error` and `unsupported`. */
  readonly message: string;
  /** The rollback session's status and counters, or null outside a match played over the network. */
  readonly net: NetHud | null;
  /**
   * What the boot check tells the player without stopping the page, empty when nothing: an active-match record whose
   * client is no longer published was cleared, or the match needs its invite link (versions.md, "Opening the game
   * during a match").
   */
  // spec: docs/specs/release/versions.md#opening-the-game-during-a-match
  readonly notice: string;
  /** Whether the dev-only terrain is part of the demo scene. */
  readonly sceneTerrain: boolean;
  /** HUD-owned settings the renderer obeys or the HUD itself uses. */
  readonly settings: {
    readonly labels: boolean;
    readonly paused: boolean;
    /** The user's multiplier on the fitted HUD scale. */
    readonly userScale: number;
  };
  /** A live spectator's view controls as the HUD lists them; `null` for a player. */
  readonly spectator: null | SpectatorHud;
  readonly status: GameStatus;
  readonly viewport: Viewport;
};

/** Renderer lifecycle as the DOM shows it. */
export type GameStatus =
  'booting' | 'error' | 'loading' | 'ready' | 'unsupported';

// spec: docs/specs/ui/hud.md#events
/** The events the sim glue emits for the match HUD, and the HUD's own (`docs/specs/ui/hud.md#events`). */
export type HudEvent =
  /** The charge started rising: from `from` to `to` (the clamp, 1) in `durationMs` at the sim's rate. */
  | {
      readonly durationMs: number;
      readonly from: number;
      readonly to: number;
      readonly type: 'power/charge-start';
    }
  /**
   * The aim the HUD shows changed (T-421): it moves from the value it shows to `pitch` and `yaw` (radians) over
   * `durationMs`, the tick the change took; 0 sets it at once (another bot, the first tick, the exact resting value).
   */
  | {
      readonly durationMs: number;
      readonly pitch: number;
      readonly type: 'aim/set';
      readonly yaw: number;
    }
  /** The mounted weapon changed (`PlayGui::updateInv`): its name shows for `holdMs`. */
  | {
      readonly holdMs: number;
      readonly type: 'weapon/name-shown';
      readonly weapon: string;
    }
  /** The charge rests at `power` (held at the clamp, released, emptied or never started). */
  | { readonly power: number; readonly type: 'power/charge-end' }
  /** The turn clock was set (`clientCmdSetTurnClock`): it counts down from `remainingMs`, or shows 0 when null. */
  | { readonly remainingMs: null | number; readonly type: 'clock/set' }
  /** A server broadcast line (`infoInGameBroadCastList.addText`); none is sent offline. */
  | { readonly text: string; readonly type: 'motd/broadcast' };

/**
 * The match values that change on every simulation tick: the turn clock, the charge, the aim, the tick and the sim
 * time. They are not bus state (a state replaced per tick would render the HUD per tick): the match feed writes them in
 * place, the debug panel's text subscribes with `subscribeLive` and writes its own DOM (T-331), and a HUD container
 * reads them once at mount, then follows the HUD events (ADR 0040).
 */
export type LiveMatch = {
  clockMs: number;
  clockRunning: boolean;
  inMatch: boolean;
  /** The active bot's pitch in radians; held while a shot is followed (T-421: no longer in `MatchHud`). */
  pitch: number;
  power: number;
  simMs: number;
  tick: number;
  /** The active bot's heading in radians; held while a shot is followed. */
  yaw: number;
};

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
};

/**
 * What the network panel shows of a rollback match (ADR 0006, ADR 0010): the module's own counters, copied. `status`
 * is `waiting` until the other peer joins, then `playing`; `reconnecting` while the local device re-establishes its link, and `left` once the peer departs for good.
 */
export type NetHud = {
  /** Last shared frontier this seat can attest to the ranked directory. */
  readonly certifiedTick?: number;
  readonly client: null | number;
  readonly confirmedTick: number;
  readonly delay: number;
  readonly desync: boolean;
  readonly predicted: number;
  readonly rollbacks: number;
  readonly stalls: number;
  readonly status: 'failed' | 'left' | 'playing' | 'reconnecting' | 'waiting';
};

/**
 * What a seat reports at the confirmed verdict (`docs/specs/networking/match-report.md`, T-528): the bus's
 * `match/report` event carries it from the match scene to the menu, which sends it to the room directory.
 */
export type RankedReport = {
  readonly claim: {
    readonly botsPerClient: number;
    readonly seats: readonly ClaimSeat[];
  };
  readonly endedAtMs: number;
  readonly matchId: string;
  readonly replay: Uint8Array;
};

/**
 * What a seat of a ranked match registers with the room directory at launch, before tick 0 (`rankKey`,
 * `docs/specs/networking/classic-directory.md#ranked-key-registration`, T-528): its per-match Ed25519 public key, its
 * seed commitment and the match id, lower-case hex. The directory ranks only a replay carrying exactly the keys every
 * seat registered, so no seat can report a match it signed alone.
 */
export type RankKeyRegistration = {
  readonly commit: string;
  readonly key: string;
  readonly matchId: string;
};

/** The spectator's active view controls: the free camera and the trajectory preview. */
export type SpectatorHud = {
  readonly freeCamera: boolean;
  readonly trajectory: boolean;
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
  loading: null,
  localSeats: null,
  match: null,
  message: '',
  net: null,
  notice: '',
  sceneTerrain: false,
  settings: { labels: true, paused: false, userScale: 1 },
  spectator: null,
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
    case 'assets/progress': {
      // spec: docs/specs/game/engine/engine-and-scene.md#the-ui-boundary
      if (!(action.total > 0)) return state;
      const share = Math.min(1, action.loaded / action.total);
      const loading = Math.max(state.loading ?? 0, share);

      return loading === state.loading ? state : { ...state, loading };
    }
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
    case 'match/local-seats':
      return sameSeats(state.localSeats, action.seats)
        ? state
        : { ...state, localSeats: action.seats };
    case 'match/update':
      // The values that change every tick (`LiveMatch`) are not state; the match is replaced only when a value the HUD
      // draws changed (`hud-same.ts matchSame`). `action.match` may be one object its sender reuses, so it is copied.
      return matchSame(state.match, action.match)
        ? state
        : { ...state, match: { ...action.match } };
    case 'net/update':
      return sameNet(state.net, action.net)
        ? state
        : { ...state, net: action.net };
    case 'renderer/failed':
      return { ...state, message: action.message, status: action.status };
    case 'renderer/loading':
      return { ...state, loading: null, status: action.status };
    case 'renderer/ready':
      return {
        ...state,
        backend: action.backend,
        loading: null,
        sceneTerrain: action.sceneTerrain,
        status: 'ready'
      };
    case 'spectator/view':
      return state.spectator?.freeCamera === action.spectator.freeCamera &&
        state.spectator.trajectory === action.spectator.trajectory
        ? state
        : { ...state, spectator: { ...action.spectator } };
    case 'versions/notice':
      return { ...state, notice: action.message };
    case 'viewport/set':
      return sameViewport(state.viewport, action.viewport)
        ? state
        : { ...state, viewport: action.viewport };
  }
};

/** Whether two local-seat lists hold the same clients in the same order (null only equals null). */
const sameSeats = (a: null | readonly number[], b: null | readonly number[]) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.length === b.length &&
    a.every((seat, index) => seat === b[index]));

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
  const live: LiveMatch = {
    clockMs: 0,
    clockRunning: false,
    inMatch: false,
    pitch: 0,
    power: 0,
    simMs: 0,
    tick: 0,
    yaw: 0
  };
  const liveListeners = new Set<() => void>();
  let liveOrder: (() => void)[] | undefined;
  const stateListeners = new Set<() => void>();
  const eventListeners = new Set<(event: GameEvent) => void>();
  // Delivery runs over a copy, so a listener that unsubscribes mid-delivery is still reached once; the copy is made when
  // the set changes, not per delivery (T-331).
  let stateOrder: (() => void)[] | undefined;
  let eventOrder: ((event: GameEvent) => void)[] | undefined;

  /** Applies an action and tells state subscribers when it changed something. */
  const dispatch = (action: GameAction) => {
    if (action.type === 'match/update') {
      const { match } = action;

      live.inMatch = true;
      live.clockRunning = match.clockRemainingMs !== null;
      live.clockMs = match.clockRemainingMs ?? 0;
      live.power = match.power;
      live.simMs = match.simMs;
      live.tick = match.tick;

      if (action.aim !== undefined) {
        live.pitch = action.aim.pitch;
        live.yaw = action.aim.yaw;
      }
      liveOrder ??= [...liveListeners];
      // Held locally: a listener that unsubscribes mid-delivery clears `liveOrder`, and the loop keeps the copy.
      const order = liveOrder;

      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per tick (T-331)
      for (let index = 0; index < order.length; index += 1) {
        order[index]?.();
      }
    }

    const next = reduce(state, action);

    if (next === state) {
      return;
    }

    state = next;

    stateOrder ??= [...stateListeners];

    for (const listener of stateOrder) {
      listener();
    }
  };

  /** Delivers a one-shot event to every listener, in subscription order. */
  const emit = (event: GameEvent) => {
    eventOrder ??= [...eventListeners];

    for (const listener of eventOrder) {
      listener(event);
    }
  };

  /** Reads the current state; the object is replaced on change, so identity is a valid change check. */
  const getState = () => state;

  /** Subscribes to events; returns the unsubscribe function. */
  const onEvent = (listener: (event: GameEvent) => void) => {
    eventListeners.add(listener);
    eventOrder = undefined;

    return () => {
      eventListeners.delete(listener);
      eventOrder = undefined;
    };
  };

  /** Subscribes to the per-tick live values; returns the unsubscribe function. */
  const subscribeLive = (listener: () => void) => {
    liveListeners.add(listener);
    liveOrder = undefined;

    return () => {
      liveListeners.delete(listener);
      liveOrder = undefined;
    };
  };

  /** Subscribes to state changes; returns the unsubscribe function (`bus-signals.ts` feeds a signal from it). */
  const subscribe = (listener: () => void) => {
    stateListeners.add(listener);
    stateOrder = undefined;

    return () => {
      stateListeners.delete(listener);
      stateOrder = undefined;
    };
  };

  return { dispatch, emit, getState, live, onEvent, subscribe, subscribeLive };
};

/** The bus type, shared by the HUD, the viewport tracker and the renderer. */
export type GameBus = ReturnType<typeof createGameBus>;

/** Compares two network panels field by field, so counters that did not move are not a change. */
const sameNet = (a: NetHud | null, b: NetHud) =>
  a !== null &&
  a.client === b.client &&
  a.certifiedTick === b.certifiedTick &&
  a.confirmedTick === b.confirmedTick &&
  a.delay === b.delay &&
  a.desync === b.desync &&
  a.predicted === b.predicted &&
  a.rollbacks === b.rollbacks &&
  a.stalls === b.stalls &&
  a.status === b.status;
