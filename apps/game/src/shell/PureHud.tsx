// Presentational HUD: props in, markup and intent callbacks out. It never touches the bus, so the markup can be
// rendered from a literal props object. All lengths come from `--unit` (rem) so `zoom` scales them as a whole.
import { type CSSProperties, memo, useEffect, useRef, useState } from 'react';

import type { GameStatus, MatchHud, NetHud } from './game-bus.ts';
import type { LiveKey, LiveText } from './live-text.ts';

import { clockText, powerText, TICK_DIGITS, writeDigits } from './live-text.ts';

/** Everything the HUD shows. */
export type PureHudProps = {
  readonly backend: null | string;
  readonly device: string;
  readonly labels: boolean;
  readonly laps: number;
  /** Writes the clock, power and tick text straight into the DOM; absent, the panel shows the `match` values it was rendered with. */
  readonly live?: LiveText | undefined;
  readonly match: MatchHud | null;
  readonly message: string;
  readonly net: NetHud | null;
  /** The boot check's notice to the player, empty when none. */
  readonly notice?: string;
  readonly onReset: () => void;
  readonly onStepScale: (direction: -1 | 1) => void;
  readonly onToggleLabels: () => void;
  readonly onTogglePaused: () => void;
  readonly paused: boolean;
  readonly scale: number;
  readonly status: GameStatus;
  readonly terrain: boolean;
};

/** Copy for the full-viewport status overlays; `ready` and `booting` show none. */
const OVERLAYS = {
  booting: { role: 'status', text: 'Starting' },
  error: { role: 'alert', text: 'The game could not start.' },
  loading: { role: 'status', text: 'Loading' },
  ready: undefined,
  unsupported: {
    role: 'alert',
    text: 'This browser does not support WebGPU, which Botzin needs. Try a current Chrome, Edge or Safari.'
  }
} as const satisfies Record<
  GameStatus,
  undefined | { readonly role: 'alert' | 'status'; readonly text: string }
>;

/**
 * A value that changes every tick: rendered once with `value`, then its text is replaced from `live` after each bus
 * change, so a tick makes no React render (T-331).
 */
const LiveField = memo(
  ({
    label,
    live,
    liveKey,
    testId,
    value
  }: {
    readonly label: string;
    readonly live: LiveText | undefined;
    readonly liveKey: LiveKey;
    readonly testId: string;
    readonly value: string;
  }) => {
    const node = useRef<HTMLElement | null>(null);

    useEffect(() => {
      if (live === undefined) {
        return undefined;
      }

      /** Replaces the text when it differs from what the element shows (a render may have set a newer one). */
      const write = () => {
        const text = live.read(liveKey);

        if (node.current !== null && node.current.textContent !== text) {
          node.current.textContent = text;
        }
      };

      write();

      return live.subscribe(write);
    }, [live, liveKey]);

    return (
      <>
        <dt>{label}</dt>
        <dd data-testid={testId} ref={node}>
          {value}
        </dd>
      </>
    );
  }
);

/**
 * The tick counter: ten digit spans written from `live.tick()` after each bus change, with constant one-character strings
 * (`writeDigits`), so a tick builds no string. The `dd`'s `textContent` is the number, as the single text node's was.
 */
const LiveDigits = memo(
  ({
    label,
    live,
    testId
  }: {
    readonly label: string;
    readonly live: LiveText | undefined;
    readonly testId: string;
  }) => {
    const spans = useRef<(HTMLElement | null)[]>([]);

    useEffect(() => {
      if (live === undefined) {
        return undefined;
      }

      const shown = new Uint8Array(TICK_DIGITS).fill(255);
      /** Writes the current tick into the spans. */
      const write = () => {
        writeDigits(spans.current, shown, live.tick());
      };

      write();

      return live.subscribe(write);
    }, [live]);

    return (
      <>
        <dt>{label}</dt>
        <dd data-testid={testId}>
          {Array.from({ length: TICK_DIGITS }, (_, index) => (
            <span
              key={index}
              ref={(node) => {
                spans.current[index] = node;
              }}
            />
          ))}
        </dd>
      </>
    );
  }
);

/** One label and value of a panel; skipped while the value is unchanged (T-158: the HUD re-renders every tick). */
const Field = memo(
  ({
    label,
    testId,
    value
  }: {
    readonly label: string;
    readonly testId: string;
    readonly value: number | string;
  }) => (
    <>
      <dt>{label}</dt>
      <dd data-testid={testId}>{value}</dd>
    </>
  )
);

/** One bot's health row. */
const HealthRow = memo(
  ({
    botId,
    max,
    remaining
  }: {
    readonly botId: number;
    readonly max: number;
    readonly remaining: number;
  }) => (
    <div className="row">
      <dt>HP {botId}</dt>
      <dd data-testid={`hud-hp-${String(botId)}`}>
        {remaining}/{max}
      </dd>
    </div>
  )
);

/** The match panel: the turn phase and clock, each bot's health, and the active bot's charge and ammunition. */
const MatchPanel = memo(
  ({
    live,
    match
  }: {
    readonly live: LiveText | undefined;
    readonly match: MatchHud;
  }) => (
    <section aria-label="Match" className="panel match" data-testid="hud-match">
      <h2>Match</h2>
      <dl>
        <Field label="Phase" testId="hud-phase" value={match.phase} />
        <Field label="Turn" testId="hud-turn" value={match.turnNum} />
        <Field
          label="Active"
          testId="hud-turn-client"
          value={match.turnClient ?? '-'}
        />
        <LiveField
          label="Clock"
          live={live}
          liveKey="clock"
          testId="hud-clock"
          value={clockText(match.clockRemainingMs)}
        />
        {match.health.map((bot) => (
          <HealthRow
            botId={bot.botId}
            key={bot.botId}
            max={bot.max}
            remaining={bot.remaining}
          />
        ))}
        <Field label="Ammo" testId="hud-ammo" value={match.ammo ?? '-'} />
        <LiveField
          label="Power"
          live={live}
          liveKey="power"
          testId="hud-power"
          value={powerText(match.power)}
        />
        <LiveDigits label="Tick" live={live} testId="hud-tick" />
        <Field
          label="Event"
          testId="hud-last-event"
          value={match.lastEvent ?? '-'}
        />
      </dl>
    </section>
  )
);

/** The network panel of a rollback match: the module's status and counters. */
const NetPanel = ({ net }: { readonly net: NetHud }) => (
  <section aria-label="Network" className="panel net" data-testid="hud-net">
    <h2>Network</h2>
    <dl>
      <dt>Link</dt>
      <dd data-testid="hud-net-status">
        {net.status === 'failed' ? 'Connection failed' : net.status}
      </dd>
      <dt>Client</dt>
      <dd data-testid="hud-net-client">{net.client ?? '-'}</dd>
      <dt>Delay</dt>
      <dd data-testid="hud-net-delay">{net.delay}</dd>
      <dt>Confirmed</dt>
      <dd data-testid="hud-net-confirmed">{net.confirmedTick}</dd>
      <dt>Rollbacks</dt>
      <dd data-testid="hud-net-rollbacks">{net.rollbacks}</dd>
      <dt>Stalls</dt>
      <dd data-testid="hud-net-stalls">{net.stalls}</dd>
      <dt>Predicted</dt>
      <dd data-testid="hud-net-predicted">{net.predicted}</dd>
      <dt>Desync</dt>
      <dd data-testid="hud-net-desync">{net.desync ? 'yes' : 'no'}</dd>
    </dl>
  </section>
);

/** The shell panel: nothing in it changes with a tick, so it is skipped while its props are equal (T-158). */
const ShellPanel = memo(
  (
    props: Pick<
      PureHudProps,
      | 'backend'
      | 'device'
      | 'labels'
      | 'laps'
      | 'onReset'
      | 'onStepScale'
      | 'onToggleLabels'
      | 'onTogglePaused'
      | 'paused'
      | 'scale'
      | 'status'
      | 'terrain'
    >
  ) => (
    <section aria-label="Shell panel" className="panel" data-testid="hud-panel">
      <h1>Botzin shell</h1>
      <dl>
        <dt>Status</dt>
        <dd data-testid="hud-status">{props.status}</dd>
        <dt>Backend</dt>
        <dd data-testid="hud-backend">{props.backend ?? 'none'}</dd>
        <dt>Canvas</dt>
        <dd data-testid="hud-device">{props.device}</dd>
        <dt>HUD scale</dt>
        <dd data-testid="hud-scale">{props.scale}</dd>
        <dt>Terrain</dt>
        <dd data-testid="hud-terrain">
          {props.terrain ? 'dev terrain' : 'flat'}
        </dd>
        <dt>Laps</dt>
        <dd data-testid="hud-laps">{props.laps}</dd>
      </dl>
      <div className="buttons">
        <button
          aria-pressed={props.labels}
          data-testid="hud-labels"
          onClick={props.onToggleLabels}
          type="button"
        >
          Labels
        </button>
        <button
          aria-pressed={props.paused}
          data-testid="hud-pause"
          onClick={props.onTogglePaused}
          type="button"
        >
          Pause
        </button>
        <button data-testid="hud-reset" onClick={props.onReset} type="button">
          Reset
        </button>
        <button
          aria-label="Smaller HUD"
          data-testid="hud-smaller"
          onClick={() => {
            props.onStepScale(-1);
          }}
          type="button"
        >
          A-
        </button>
        <button
          aria-label="Larger HUD"
          data-testid="hud-larger"
          onClick={() => {
            props.onStepScale(1);
          }}
          type="button"
        >
          A+
        </button>
      </div>
    </section>
  )
);

/**
 * The debug panels. In a match they start collapsed (the markup stays in the DOM, hidden by CSS) so they never cover
 * the original's HUD or the game view; the tab or F9 opens them (owner request 2026-11-08, T-161). Outside a match
 * they are always shown.
 */
const DebugPanels = (props: PureHudProps) => {
  const [open, setOpen] = useState(false);
  const inMatch = props.match !== null;

  useEffect(() => {
    /** F9 toggles the panels. */
    const onKey = (event: KeyboardEvent) => {
      if (event.code === 'F9') {
        setOpen((value) => !value);
      }
    };

    window.addEventListener('keydown', onKey);

    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <div className={open ? 'debug open' : 'debug'}>
      <ShellPanel
        backend={props.backend}
        device={props.device}
        labels={props.labels}
        laps={props.laps}
        onReset={props.onReset}
        onStepScale={props.onStepScale}
        onToggleLabels={props.onToggleLabels}
        onTogglePaused={props.onTogglePaused}
        paused={props.paused}
        scale={props.scale}
        status={props.status}
        terrain={props.terrain}
      />
      {inMatch ? (
        <button
          aria-expanded={open}
          className="debug-tab"
          data-testid="hud-debug-toggle"
          onClick={() => {
            setOpen((value) => !value);
          }}
          type="button"
        >
          Debug
        </button>
      ) : null}
      {props.match === null ? null : (
        <MatchPanel live={props.live} match={props.match} />
      )}
      {props.net === null ? null : <NetPanel net={props.net} />}
    </div>
  );
};

/** The HUD root: a scaled subtree over the canvas, with a panel and the status overlay. */
export const PureHud = (props: PureHudProps) => {
  const overlay = OVERLAYS[props.status];

  return (
    <div
      className={props.match === null ? 'hud' : 'hud in-match'}
      data-scale={props.scale}
      data-testid="hud"
      style={{ '--ui-scale': props.scale } as CSSProperties}
    >
      <DebugPanels {...props} />
      {props.notice === undefined || props.notice === '' ? null : (
        <p className="notice" data-testid="versions-notice" role="status">
          {props.notice}
        </p>
      )}
      {overlay === undefined ? null : (
        <div className="overlay" data-testid="hud-overlay" role={overlay.role}>
          <p>
            {props.status === 'error'
              ? `${overlay.text} ${props.message}`
              : overlay.text}
          </p>
        </div>
      )}
    </div>
  );
};
