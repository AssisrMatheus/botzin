// spec: docs/specs/ui/pre-match.md#checks
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { expectVariantAttributes, renderGame } from '../../test-support.tsx';
import { LobbyMotdCard } from './LobbyMotdCard.tsx';

describe('LobbyMotdCard', () => {
  test('renders nothing when motd is null or omitted', () => {
    const view = renderGame(() => <LobbyMotdCard motd={null} />);
    expect(view.container.querySelector('section')).toBeNull();
  });

  test('renders notice text, falls back to localized title, and fires onDismiss', async () => {
    let dismissed = 0;
    const view = renderGame(() => (
      <LobbyMotdCard
        motd={{ body: 'Maintenance at 03:00 UTC.' }}
        onDismiss={() => {
          dismissed += 1;
        }}
        preset="classic"
        theme="original"
      />
    ));
    const section = screen.getByRole('region', { name: 'Bulletin' });
    expectVariantAttributes(section, 'classic', 'original');
    expect(screen.getByText('Maintenance at 03:00 UTC.')).toBeInTheDocument();

    const user = setupUser();
    await user.click(screen.getByRole('button', { name: 'Dismiss notice' }));
    expect(dismissed).toBe(1);
    await checkAccessibility(view.container);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('LobbyMotdCard.cases.tsx', import.meta.url)
      )
    ).toEqual(['absent', 'withMotd']);
  });
});
