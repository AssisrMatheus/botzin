// spec: docs/specs/ui/hud.md#motdarea
// The MOTD container on a real bus: each `motd/broadcast` event adds its line; the listener ends with the element.
import { flush, screen, setupUser } from '@botzin/ui-testing/render';
import { describe, expect, test } from 'bun:test';

import { m } from '../../../__generated__/paraglide/messages.js';
import {
  selectBackend,
  setRendererPreference
} from '../../engine/backends/backend.ts';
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

  // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
  test('on the WebGL 2 fallback the welcome does not point at the remastered settings', async () => {
    const getContext = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      'getContext'
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      /** A browser that has WebGL 2: the probe gets a context. */
      value: (kind: string) =>
        kind === 'webgl2'
          ? {
              /** No extension to lose the scratch context with. */
              getExtension: () => null
            }
          : null
    });
    setRendererPreference('webgl2');
    expect(await selectBackend()).toBe('webgl2');
    const motd = createMotd(undefined, [m.menu_motd()]);
    const view = renderHud(() => (
      <MotdContext value={motd}>
        <MotdContainer bus={busInMatch()} />
      </MotdContext>
    ));
    try {
      expect(screen.getByRole('log')).toHaveTextContent('alpha');
      expect(screen.getByRole('log')).not.toHaveTextContent('remastered');
    } finally {
      view.unmount();
      setRendererPreference('auto');
      if (getContext === undefined) {
        Reflect.deleteProperty(HTMLCanvasElement.prototype, 'getContext');
      } else {
        Object.defineProperty(
          HTMLCanvasElement.prototype,
          'getContext',
          getContext
        );
      }
    }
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

describe('MotdContainer server messages dialog', () => {
  const WELCOME = 'Welcome to [color=#ff0000]Botzin!!![/color] on the web.';
  const SAFE = '[the site](https://example.org/path)';
  const UNSAFE = '[bad](javascript:alert(1))';

  test('the Server messages button opens a dialog with the full bulletin, safe links and welcome markup', async () => {
    const motd = createMotd();
    motd.append(WELCOME);
    motd.append(`Read ${SAFE} and ${UNSAFE}`);
    const bus = busInMatch();
    renderHud(() => (
      <MotdContext value={motd}>
        <MotdContainer bus={bus} />
      </MotdContext>
    ));
    expect(
      screen.queryByRole('dialog', { name: 'Server messages' })
    ).toBeNull();

    const user = setupUser();
    await user.click(screen.getByRole('button', { name: 'Server messages' }));

    const dialog = screen.getByRole('dialog', { name: 'Server messages' });
    expect(dialog).toHaveTextContent(
      'Read the site and [bad](javascript:alert(1))'
    );
    const brand = Array.from(dialog.querySelectorAll('span')).find(
      (span) => span.textContent === 'Botzin!!!'
    );
    expect(brand).toBeDefined();
    expect(dialog).not.toHaveTextContent('[color=');
    const link = dialog.querySelector('a');
    expect(link).toHaveAttribute('href', 'https://example.org/path');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    expect(dialog.querySelectorAll('a')).toHaveLength(1);
  });

  test('lines broadcast while the dialog is open appear in it', async () => {
    const motd = createMotd();
    const bus = busInMatch();
    renderHud(() => (
      <MotdContext value={motd}>
        <MotdContainer bus={bus} />
      </MotdContext>
    ));
    const user = setupUser();
    await user.click(screen.getByRole('button', { name: 'Server messages' }));
    expect(
      screen.getByRole('dialog', { name: 'Server messages' })
    ).not.toHaveTextContent('Live line');

    bus.emit({ text: 'Live line', type: 'motd/broadcast' });
    flush();

    expect(
      screen.getByRole('dialog', { name: 'Server messages' })
    ).toHaveTextContent('Live line');
    expect(motd.lines()).toEqual(['Live line']);
  });

  test('closing the dialog keeps the match and the bulletin listening', async () => {
    const motd = createMotd();
    const bus = busInMatch();
    const view = renderHud(() => (
      <MotdContext value={motd}>
        <MotdContainer bus={bus} />
      </MotdContext>
    ));
    const user = setupUser();
    await user.click(screen.getByRole('button', { name: 'Server messages' }));
    await user.keyboard('{Escape}');

    expect(
      screen.queryByRole('dialog', { name: 'Server messages' })
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Server messages' })
    ).toBeInTheDocument();

    bus.emit({ text: 'After close', type: 'motd/broadcast' });
    flush();

    expect(
      screen.getByRole('log', { name: 'Server messages' })
    ).toHaveTextContent('After close');
    expect(motd.lines()).toEqual(['After close']);
    view.unmount();
  });
});
