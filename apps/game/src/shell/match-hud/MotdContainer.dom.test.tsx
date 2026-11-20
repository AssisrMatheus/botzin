// spec: docs/specs/ui/hud.md#motdarea
// The MOTD container on a real bus: each `motd/broadcast` event adds its line; the listener ends with the element.
import { flush, screen } from '@botzin/ui-testing/render';
import { describe, expect, test } from 'bun:test';

import { busInMatch, renderHud } from './hud-test-support.tsx';
import { MotdContainer } from './MotdContainer.tsx';

describe('MotdContainer', () => {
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
