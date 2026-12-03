// spec: docs/specs/game/i18n.md#messages
// The status overlays show the `port_status_*` messages in the page's locale: rendered under `pt-BR`, an overlay holds
// the Portuguese message and none of the English, so a literal in `OVERLAYS` fails here.
import { renderToString } from '@solidjs/web';
import { afterEach, describe, expect, test } from 'bun:test';

import type { GameStatus, MatchHud } from './game-bus.ts';

import { m } from '../../__generated__/paraglide/messages.js';
import { setLocale } from '../../__generated__/paraglide/runtime.js';
import { PureHud } from './PureHud.tsx';

/** Ignores a HUD intent. */
const noop = () => undefined;

/**
 * The HUD's markup for one page status, outside a match.
 * @param status the page's status
 * @param loading the reported loading fraction, when known
 * @returns the markup
 */
const renderStatus = (status: GameStatus, loading?: number) =>
  renderToString(() => (
    <PureHud
      backend={null}
      device=""
      labels={false}
      laps={0}
      loading={loading ?? null}
      match={null}
      message="detail"
      net={null}
      onReturnHome={noop}
      onReset={noop}
      onStepScale={noop}
      onToggleLabels={noop}
      onTogglePaused={noop}
      paused={false}
      scale={1}
      status={status}
      terrain={false}
    />
  ));

/** Each status with an overlay and its message. */
const OVERLAY_MESSAGES = [
  ['booting', m.port_status_booting],
  ['error', m.port_status_error],
  ['loading', m.port_status_loading],
  ['unsupported', m.port_status_unsupported]
] as const;

afterEach(() => {
  void setLocale('en', { reload: false });
});

describe('the status overlays', () => {
  test.each(OVERLAY_MESSAGES)(
    '%s shows its message in the page locale, never the English literal',
    (status, message) => {
      const english = message({}, { locale: 'en' });
      const portuguese = message({}, { locale: 'pt-BR' });

      // The two wordings differ, so the check below can tell a message from a literal.
      expect(portuguese).not.toBe(english);

      void setLocale('pt-BR', { reload: false });
      const html = renderStatus(status);

      expect(html).toContain('data-testid="hud-overlay"');
      expect(html).toContain('data-testid="hud-status"');
      expect(html).toMatch(/<div[^>]*class="debug"[^>]*hidden/u);
      expect(html).toContain(portuguese);
      expect(html).not.toContain(english);
    }
  );

  test.each([0, 0.5, 1])(
    'loading exposes the reported fraction %s',
    (value) => {
      void setLocale('pt-BR', { reload: false });
      const html = renderStatus('loading', value);
      expect(html).toContain('role="progressbar"');
      expect(html).toContain(`aria-valuenow="${String(value)}"`);
      expect(html).toContain(`aria-label="${m.port_status_loading()}"`);
      expect(html).toContain('--game-mask-meter-stripes');
    }
  );

  test.each(['booting', 'loading'] as const)(
    '%s without a reported fraction shows the indeterminate power gauge',
    (status) => {
      const html = renderStatus(status);
      expect(html).toContain('match-loading-fill');
      expect(html).not.toContain('loading-activity');
      expect(html).toContain('--gui-gauge-fraction:1');
      const bar = /<div[^>]*role="progressbar"[^>]*>/u.exec(html);
      expect(bar).not.toBeNull();
      expect(bar?.[0]).not.toContain('aria-valuenow');
    }
  );

  test('an error overlay shows the failure reason and recovery action', () => {
    const message = m.port_status_error({}, { locale: 'en' });

    expect(renderStatus('error')).toContain(message);
    expect(renderStatus('error')).toContain('detail');
    expect(renderStatus('error')).toContain(m.menu_ok());
  });

  test('ready shows no overlay', () => {
    expect(renderStatus('ready')).not.toContain('hud-overlay');
  });
});

/** A match HUD with nothing happening, enough for the panels to render. */
const MATCH: MatchHud = {
  ammo: null,
  clients: [],
  clockRemainingMs: null,
  health: [],
  lastEvent: null,
  phase: 'pending',
  playerList: false,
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
};

/**
 * The HUD's markup during a match.
 * @param debugControls the `debugControls` prop, or absent
 * @returns the markup
 */
const renderMatch = (debugControls?: boolean) =>
  renderToString(() => (
    <PureHud
      backend={null}
      debugControls={debugControls}
      device=""
      labels={false}
      laps={0}
      match={MATCH}
      message=""
      net={null}
      onReturnHome={noop}
      onReset={noop}
      onStepScale={noop}
      onToggleLabels={noop}
      onTogglePaused={noop}
      paused={false}
      scale={1}
      status="ready"
      terrain={false}
    />
  ));

describe('the Debug tab', () => {
  test('a direct match shows it by default and when asked', () => {
    expect(renderMatch()).toContain('data-testid="hud-debug-toggle"');
    expect(renderMatch(true)).toContain('data-testid="hud-debug-toggle"');
  });

  test('a menu-launched match without ?debug hides it; the collapsed panels stay for the harness', () => {
    const html = renderMatch(false);

    expect(html).not.toContain('hud-debug-toggle');
    expect(html).toContain('class="debug"');
  });
});
