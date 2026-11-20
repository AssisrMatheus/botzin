// spec: docs/specs/game/i18n.md#messages
// The status overlays show the `port_status_*` messages in the page's locale: rendered under `pt-BR`, an overlay holds
// the Portuguese message and none of the English, so a literal in `OVERLAYS` fails here.
import { renderToString } from '@solidjs/web';
import { afterEach, describe, expect, test } from 'bun:test';

import type { GameStatus } from './game-bus.ts';

import { m } from '../../__generated__/paraglide/messages.js';
import { setLocale } from '../../__generated__/paraglide/runtime.js';
import { PureHud } from './PureHud.tsx';

/** Ignores a HUD intent. */
const noop = () => undefined;

/**
 * The HUD's markup for one page status, outside a match.
 * @param status the page's status
 * @returns the markup
 */
const renderStatus = (status: GameStatus) =>
  renderToString(() => (
    <PureHud
      backend={null}
      device=""
      labels={false}
      laps={0}
      match={null}
      message="detail"
      net={null}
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
      expect(html).toContain(portuguese);
      expect(html).not.toContain(english);
    }
  );

  test('an error overlay appends the error detail to the message', () => {
    const message = m.port_status_error({}, { locale: 'en' });

    expect(renderStatus('error')).toContain(message.concat(' detail'));
  });

  test('ready shows no overlay', () => {
    expect(renderStatus('ready')).not.toContain('hud-overlay');
  });
});
