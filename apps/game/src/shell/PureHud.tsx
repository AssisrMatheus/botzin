// Presentational HUD: props in, markup and intent callbacks out. It never touches the bus, so the markup can be
// rendered from a literal props object. All lengths come from `--unit` (rem) so `zoom` scales them as a whole.
import type { CSSProperties } from 'react';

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

/** The match panel: the turn phase and clock, each bot's health, and the active bot's charge and ammunition. */
const MatchPanel = ({ match }: { readonly match: MatchHud }) => (
  <section aria-label="Match" className="panel match" data-testid="hud-match">
    <h2>Match</h2>
    <dl>
      <dt>Phase</dt>
      <dd data-testid="hud-phase">{match.phase}</dd>
      <dt>Turn</dt>
      <dd data-testid="hud-turn">{match.turnNum}</dd>
      <dt>Active</dt>
      <dd data-testid="hud-turn-client">{match.turnClient ?? '-'}</dd>
      <dt>Clock</dt>
      <dd data-testid="hud-clock">{clockText(match.clockRemainingMs)}</dd>
      {match.health.map((bot) => (
        <div className="row" key={bot.botId}>
          <dt>HP {bot.botId}</dt>
          <dd data-testid={`hud-hp-${String(bot.botId)}`}>
            {bot.remaining}/{bot.max}
          </dd>
        </div>
      ))}
      <dt>Ammo</dt>
      <dd data-testid="hud-ammo">{match.ammo ?? '-'}</dd>
      <dt>Power</dt>
      <dd data-testid="hud-power">{match.power.toFixed(2)}</dd>
      <dt>Tick</dt>
      <dd data-testid="hud-tick">{match.tick}</dd>
      <dt>Event</dt>
      <dd data-testid="hud-last-event">{match.lastEvent ?? '-'}</dd>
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

/** The HUD root: a scaled subtree over the canvas, with a panel and the status overlay. */
export const PureHud = (props: PureHudProps) => {
  const overlay = OVERLAYS[props.status];

  return (
    <div
      className="hud"
      data-scale={props.scale}
      data-testid="hud"
      style={{ '--ui-scale': props.scale } as CSSProperties}
    >
      <section
        aria-label="Shell panel"
        className="panel"
        data-testid="hud-panel"
      >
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
      {props.match === null ? null : <MatchPanel match={props.match} />}
      {props.net === null ? null : <NetPanel net={props.net} />}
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
