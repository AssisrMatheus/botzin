// spec: docs/specs/game/shell.md#layers
// Presentational HUD: props in, markup and intent callbacks out. It never touches the bus, so the markup can be
// rendered from a literal props object. All lengths come from `--unit` (rem) so `zoom` scales them as a whole.
import { Gauge, GaugeFill, GaugeTrack } from '@botzin/ui/gauge';
import {
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Repeat,
  Show,
  untrack
} from 'solid-js';

import type { GameStatus, MatchHud, NetHud } from './game-bus.ts';
import type { LiveKey, LiveText } from './live-text.ts';

import { m } from '../../__generated__/paraglide/messages.js';
import { getLocale } from '../../__generated__/paraglide/runtime.js';
import { menuArtRoot } from './classic-menu/menu-assets.ts';
import { clockText, powerText, TICK_DIGITS, writeDigits } from './live-text.ts';
import { LoadingActivity } from './LoadingActivity.tsx';
import { useHotkey } from './shortcuts/bindings.ts';

/** Everything the HUD shows. */
export type PureHudProps = {
  readonly backend: null | string;
  /**
   * Whether the match shows the `Debug` tab and binds F9 to it. Absent: shown. A match the classic menu launched hides
   * both unless the page is a `?debug` session; the panels stay in the DOM, collapsed.
   */
  readonly debugControls?: boolean | undefined;
  readonly device: string;
  readonly labels: boolean;
  readonly laps: number;
  /** Writes the clock, power and tick text from the live values; absent, the panel shows the `match` values it was given. */
  readonly live?: LiveText | undefined;
  readonly loading?: null | number;
  readonly match: MatchHud | null;
  readonly message: string;
  readonly net: NetHud | null;
  /** The boot check's notice to the player, empty when none. */
  readonly notice?: string;
  readonly onReset: () => void;
  readonly onReturnHome: () => void;
  readonly onStepScale: (direction: -1 | 1) => void;
  readonly onToggleLabels: () => void;
  readonly onTogglePaused: () => void;
  readonly paused: boolean;
  readonly scale: number;
  readonly status: GameStatus;
  readonly terrain: boolean;
};

// spec: docs/specs/game/i18n.md#messages
/**
 * The full-viewport status overlays and the message each shows; `ready` shows none. The text is a message, called at
 * render time, so it follows the page's locale (`port_status_*`).
 */
const OVERLAYS = {
  booting: { role: 'status', text: m.port_status_booting },
  error: { role: 'alert', text: m.port_status_error },
  loading: { role: 'status', text: m.port_status_loading },
  ready: undefined,
  unsupported: { role: 'alert', text: m.port_status_unsupported }
} as const satisfies Record<
  GameStatus,
  undefined | { readonly role: 'alert' | 'status'; readonly text: () => string }
>;

/**
 * A value that changes every tick (T-331): with `live`, its text follows the live values, whose cached strings leave the
 * text node alone while the number behind them has not moved; without, it shows `value`.
 */
const LiveField = (props: {
  readonly label: string;
  readonly live: LiveText | undefined;
  readonly liveKey: LiveKey;
  readonly testId: string;
  readonly value: string;
}) => {
  // The live text is a source of its own, fixed for the panel's life (the container makes it once per bus).
  const { live, liveKey } = untrack(() => ({
    live: props.live,
    liveKey: props.liveKey
  }));
  const [text, setText] = createSignal(live?.read(liveKey) ?? '');

  if (live !== undefined) {
    onCleanup(
      live.subscribe(() => {
        setText(live.read(liveKey));
      })
    );
  }

  return (
    <>
      <dt>{props.label}</dt>
      <dd data-testid={props.testId}>
        {live === undefined ? props.value : text()}
      </dd>
    </>
  );
};

/**
 * The tick counter: ten digit spans written from `live.tick()` after each bus change, with constant one-character strings
 * (`writeDigits`), so a tick builds no string. The `dd`'s `textContent` is the number, as a single text node's would be.
 * The spans hold no Solid content: only `writeDigits` writes them.
 */
const LiveDigits = (props: {
  readonly label: string;
  readonly live: LiveText | undefined;
  readonly testId: string;
}) => {
  const live = untrack(() => props.live);
  const spans: (HTMLElement | null)[] = Array.from(
    { length: TICK_DIGITS },
    () => null
  );

  // After the spans exist: write the current tick, then every change; the subscription ends with the panel.
  onSettled(() => {
    if (live === undefined) {
      return undefined;
    }

    const shown = new Uint8Array(TICK_DIGITS).fill(255);
    /** Writes the current tick into the spans. */
    const write = () => {
      writeDigits(spans, shown, live.tick());
    };

    write();

    return live.subscribe(write);
  });

  return (
    <>
      <dt>{props.label}</dt>
      <dd data-testid={props.testId}>
        <Repeat count={TICK_DIGITS}>
          {(index) => (
            <span
              ref={(node) => {
                spans[index] = node;
              }}
            />
          )}
        </Repeat>
      </dd>
    </>
  );
};

/** One label and value of a panel. */
const Field = (props: {
  readonly label: string;
  readonly testId: string;
  readonly value: number | string;
}) => (
  <>
    <dt>{props.label}</dt>
    <dd data-testid={props.testId}>{props.value}</dd>
  </>
);

/** One bot's health row. */
const HealthRow = (props: {
  readonly botId: number;
  readonly max: number;
  readonly remaining: number;
}) => (
  <div class="row">
    <dt>HP {props.botId}</dt>
    <dd data-testid={`hud-hp-${String(props.botId)}`}>
      {props.remaining}/{props.max}
    </dd>
  </div>
);

/** The match panel: the turn phase and clock, each bot's health, and the active bot's charge and ammunition. */
const MatchPanel = (props: {
  readonly live: LiveText | undefined;
  readonly match: MatchHud;
}) => (
  <section
    aria-label={m.port_debug_match()}
    class="panel match"
    data-testid="hud-match"
  >
    <h2>{m.port_debug_match()}</h2>
    <dl>
      <Field
        label={m.port_debug_phase()}
        testId="hud-phase"
        value={props.match.phase}
      />
      <Field
        label={m.port_debug_turn()}
        testId="hud-turn"
        value={props.match.turnNum}
      />
      <Field
        label={m.port_debug_active()}
        testId="hud-turn-client"
        value={props.match.turnClient ?? '-'}
      />
      <LiveField
        label={m.port_debug_clock()}
        live={props.live}
        liveKey="clock"
        testId="hud-clock"
        value={clockText(props.match.clockRemainingMs)}
      />
      <For each={props.match.health} keyed={(bot) => bot.botId}>
        {(bot) => (
          <HealthRow
            botId={bot().botId}
            max={bot().max}
            remaining={bot().remaining}
          />
        )}
      </For>
      <Field
        label={m.port_debug_ammo()}
        testId="hud-ammo"
        value={props.match.ammo ?? '-'}
      />
      <LiveField
        label={m.port_debug_power()}
        live={props.live}
        liveKey="power"
        testId="hud-power"
        value={powerText(props.match.power)}
      />
      <LiveDigits
        label={m.port_debug_tick()}
        live={props.live}
        testId="hud-tick"
      />
      <Field
        label={m.port_debug_event()}
        testId="hud-last-event"
        value={props.match.lastEvent ?? '-'}
      />
    </dl>
  </section>
);

/** The network panel of a rollback match: the module's status and counters. */
const NetPanel = (props: { readonly net: NetHud }) => (
  <section
    aria-label={m.port_debug_network()}
    class="panel net"
    data-testid="hud-net"
  >
    <h2>{m.port_debug_network()}</h2>
    <dl>
      <dt>{m.port_debug_link()}</dt>
      <dd data-testid="hud-net-status">
        {props.net.status === 'failed'
          ? m.port_debug_connection_failed()
          : props.net.status === 'reconnecting'
            ? m.port_debug_reconnecting()
            : props.net.status}
      </dd>
      <dt>{m.port_debug_client()}</dt>
      <dd data-testid="hud-net-client">{props.net.client ?? '-'}</dd>
      <dt>{m.port_debug_delay()}</dt>
      <dd data-testid="hud-net-delay">{props.net.delay}</dd>
      <dt>{m.port_debug_confirmed()}</dt>
      <dd data-testid="hud-net-confirmed">{props.net.confirmedTick}</dd>
      <dt>{m.port_debug_rollbacks()}</dt>
      <dd data-testid="hud-net-rollbacks">{props.net.rollbacks}</dd>
      <dt>{m.port_debug_stalls()}</dt>
      <dd data-testid="hud-net-stalls">{props.net.stalls}</dd>
      <dt>{m.port_debug_predicted()}</dt>
      <dd data-testid="hud-net-predicted">{props.net.predicted}</dd>
      <dt>{m.port_debug_desync()}</dt>
      <dd data-testid="hud-net-desync">
        {props.net.desync ? m.port_debug_yes() : m.port_debug_no()}
      </dd>
    </dl>
  </section>
);

/** The shell panel: the page's status, the canvas size, the HUD scale and the debug buttons. */
const ShellPanel = (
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
  <section
    aria-label={m.port_debug_shell_panel()}
    class="panel"
    data-testid="hud-panel"
  >
    <h1>{m.port_debug_botzin_shell()}</h1>
    <dl>
      <dt>{m.port_debug_status()}</dt>
      <dd data-testid="hud-status">{props.status}</dd>
      <dt>{m.port_debug_backend()}</dt>
      <dd data-testid="hud-backend">{props.backend ?? m.port_debug_none()}</dd>
      <dt>{m.port_debug_canvas()}</dt>
      <dd data-testid="hud-device">{props.device}</dd>
      <dt>{m.port_debug_hud_scale()}</dt>
      <dd data-testid="hud-scale">{props.scale}</dd>
      <dt>{m.port_debug_terrain()}</dt>
      <dd data-testid="hud-terrain">
        {props.terrain ? m.port_debug_dev_terrain() : m.port_debug_flat()}
      </dd>
      <dt>{m.port_debug_laps()}</dt>
      <dd data-testid="hud-laps">{props.laps}</dd>
    </dl>
    <div class="buttons">
      {/* `aria-pressed` is an enumerated attribute: Solid writes a boolean as presence, so the value is its text. */}
      <button
        aria-pressed={props.labels ? 'true' : 'false'}
        data-testid="hud-labels"
        onClick={() => {
          props.onToggleLabels();
        }}
        type="button"
      >
        {m.port_debug_labels()}
      </button>
      <button
        aria-pressed={props.paused ? 'true' : 'false'}
        data-testid="hud-pause"
        onClick={() => {
          props.onTogglePaused();
        }}
        type="button"
      >
        {m.port_debug_pause()}
      </button>
      <button
        data-testid="hud-reset"
        onClick={() => {
          props.onReset();
        }}
        type="button"
      >
        {m.port_debug_reset()}
      </button>
      <button
        aria-label={m.port_debug_hud_smaller()}
        data-testid="hud-smaller"
        onClick={() => {
          props.onStepScale(-1);
        }}
        type="button"
      >
        A-
      </button>
      <button
        aria-label={m.port_debug_hud_larger()}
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
);

/**
 * The debug panels. In a match they start collapsed (the markup stays in the DOM, hidden by CSS) so they never cover
 * the original's HUD or the game view; the tab or F9 opens them (owner request 2026-11-08, T-161). Outside a match
 * they are always shown. The open state is the panels' own: nothing reads it back (INV-UI-001).
 */
const DebugPanels = (props: PureHudProps) => {
  const [open, setOpen] = createSignal(false);

  /**
   * Whether this match offers the tab and F9.
   * @returns false only when the container asked to hide them
   */
  const controls = () => props.debugControls !== false;

  // F9 toggles the panels; the listener goes with the panels, and only where the tab is offered.
  onSettled(() =>
    untrack(controls)
      ? useHotkey(
          'F9',
          () => {
            if (props.status === 'ready') setOpen((value) => !value);
          },
          window
        )
      : undefined
  );

  return (
    <div
      class={open() ? 'debug open' : 'debug'}
      hidden={props.status !== 'ready'}
    >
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
      <Show when={props.match !== null && controls()}>
        <button
          aria-expanded={open() ? 'true' : 'false'}
          class="debug-tab"
          data-testid="hud-debug-toggle"
          onClick={() => {
            setOpen((value) => !value);
          }}
          type="button"
        >
          {m.port_debug_debug()}
        </button>
      </Show>
      <Show when={props.match}>
        {(match) => <MatchPanel live={props.live} match={match()} />}
      </Show>
      <Show when={props.net}>{(net) => <NetPanel net={net()} />}</Show>
    </div>
  );
};

/** The HUD root: a scaled subtree over the canvas, with a panel and the status overlay. */
export const PureHud = (props: PureHudProps) => {
  const overlay = createMemo(() => OVERLAYS[props.status]);

  return (
    <div
      class={props.match === null ? 'hud' : 'hud in-match'}
      data-blocking={overlay() ? '' : undefined}
      data-scale={props.scale}
      data-testid="hud"
      style={{ '--ui-scale': props.scale }}
    >
      <DebugPanels {...props} />
      <Show when={props.notice !== undefined && props.notice !== ''}>
        <p class="notice" data-testid="versions-notice" role="status">
          {props.notice}
        </p>
      </Show>
      <Show when={overlay()}>
        {(shown) => (
          <div class="overlay" data-testid="hud-overlay" role={shown().role}>
            <div
              class="match-status"
              data-loading={shown().role === 'status' ? '' : undefined}
              style={{
                'background-image': `url("${menuArtRoot(getLocale())}/common/popup/${shown().role === 'status' ? 'bg_loading' : 'bg_singlebutton'}.png")`
              }}
            >
              <span>
                {shown().text()}
                <Show when={shown().role === 'alert' && props.message}>
                  <br />
                  {props.message}
                </Show>
                <Show when={shown().role === 'status'}>
                  <LoadingActivity />
                </Show>
              </span>
              <Show when={shown().role === 'alert'}>
                <button
                  class="match-status-ok"
                  onClick={props.onReturnHome}
                  type="button"
                >
                  {m.menu_ok()}
                </button>
              </Show>
              <Show when={props.status === 'loading'}>
                <div
                  aria-label={m.port_status_loading()}
                  aria-valuemax={1}
                  aria-valuemin={0}
                  aria-valuenow={props.loading ?? undefined}
                  class="match-loading-meter"
                  data-game-ui=""
                  role="progressbar"
                >
                  <Gauge
                    aria-hidden="true"
                    // Hidden from the tree (the wrapper is the progressbar); the name keeps ui-sdk's Meter check quiet.
                    aria-label={m.port_status_loading()}
                    class="h-full w-full"
                    max={1}
                    min={0}
                    pattern="meter"
                    value={props.loading ?? 0}
                  >
                    <GaugeTrack>
                      <GaugeFill />
                    </GaugeTrack>
                  </Gauge>
                </div>
              </Show>
            </div>
          </div>
        )}
      </Show>
    </div>
  );
};
