// spec: docs/specs/ui/hud.md#motdarea
// The MOTD container on a real bus: each `motd/broadcast` event adds its line; the listener ends with the element.
import { flush, screen } from '@botzin/ui-testing/render';
import { describe, expect, test } from 'bun:test';

import { m } from '../../../__generated__/paraglide/messages.js';
import { createMotd, MotdContext } from '../motd.ts';
import { busInMatch, renderHud } from './hud-test-support.tsx';
import { MotdContainer } from './MotdContainer.tsx';

describe('MotdContainer', () => {
  test('disconnect replaces the entire bulletin and reconnect restores it', () => {
    let status: string | undefined;
    const motd = createMotd(() => status);
    motd.append('First bulletin');
    status = 'Reconnecting';
    motd.append('Second bulletin');
    flush();
    expect(motd.lines()).toEqual(['Reconnecting']);
    status = undefined;
    expect(motd.lines()).toEqual(['First bulletin', 'Second bulletin']);
  });

  test('a menu-launched match reads and updates the page bulletin', () => {
    const motd = createMotd();
    expect(motd.lines()).toEqual([]);
    motd.append('First');
    const bus = busInMatch();
    const view = renderHud(() => (
      <MotdContext value={motd}>
        <MotdContainer bus={bus} />
      </MotdContext>
    ));
    expect(screen.getByRole('log')).toHaveTextContent('First');
    bus.emit({ text: 'Second', type: 'motd/broadcast' });
    flush();
    view.unmount();
    expect(motd.lines()).toEqual(['First', 'Second']);
  });

  test('initial lines seed the bulletin and localized menu_motd styles only Botzin!!! red', () => {
    const en = m.menu_motd({}, { locale: 'en' });
    const pt = m.menu_motd({}, { locale: 'pt-BR' });
    for (const copy of [en, pt]) {
      expect(copy).toContain('[color=#ff0000]Botzin!!![/color]');
      expect(copy.match(/\[color=/gu)).toHaveLength(1);
    }
    let status: string | undefined;
    const motd = createMotd(() => status, [en]);
    expect(motd.lines()).toEqual([en]);
    status = 'Reconnecting';
    expect(motd.lines()).toEqual(['Reconnecting']);
    status = undefined;
    expect(motd.lines()).toEqual([en]);
  });

  test('empty offline; a broadcast event adds its line; unmounting stops listening', () => {
    const bus = busInMatch();
    const view = renderHud(() => <MotdContainer bus={bus} />);
    const log = screen.getByRole('log', { name: 'Server messages' });
    expect(log.firstElementChild?.children).toHaveLength(0);
    bus.emit({ text: 'Welcome to Botzin - good luck', type: 'motd/broadcast' });
    flush();
    expect(log).toHaveTextContent('Welcome to Botzin - good luck');
    view.unmount();
    bus.emit({ text: 'after', type: 'motd/broadcast' });
    expect(log).not.toHaveTextContent('after');
  });
});
