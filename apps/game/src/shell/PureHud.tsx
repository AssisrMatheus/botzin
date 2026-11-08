// Presentational HUD: props in, markup and intent callbacks out. It never touches the bus, so the markup can be
// rendered from a literal props object. All lengths come from `--unit` (rem) so `zoom` scales them as a whole.
import { type CSSProperties, memo, useEffect, useState } from 'react';

import type { GameStatus, MatchHud, NetHud } from './game-bus.ts';

/** Everything the HUD shows. */
export type PureHudProps = {
  readonly backend: null | string;
  readonly device: string;
  readonly labels: boolean;
  readonly laps: number;
  readonly match: MatchHud | null;
  readonly message: string;
  readonly net: NetHud | null;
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

/** The clock as seconds with one decimal, or a dash when the turn clock does not run. */
const clockText = (milliseconds: null | number) =>
  milliseconds === null ? '-' : (milliseconds / 1000).toFixed(1);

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
const MatchPanel = ({ match }: { readonly match: MatchHud }) => (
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
      <Field
        label="Clock"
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
      <Field label="Power" testId="hud-power" value={match.power.toFixed(2)} />
      <Field label="Tick" testId="hud-tick" value={match.tick} />
      <Field
        label="Event"
        testId="hud-last-event"
        value={match.lastEvent ?? '-'}
      />
    </dl>
  </section>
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
      {props.match === null ? null : <MatchPanel match={props.match} />}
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
