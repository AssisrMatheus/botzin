// spec: docs/specs/ui/testing.md#server-rendering
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import { roomCardArt } from './room-fixtures.ts';
import { RoomAddCpu } from './RoomAddCpu.tsx';
test('RoomAddCpu renders its card as a menu trigger with the label', async () => {
  const view = renderGame(() => (
    <RoomAddCpu
      cardArtSrc={roomCardArt}
      label="Add CPU"
      onSelect={() => undefined}
      options={[
        { label: 'Novice', value: 'novice' },
        { label: 'Advanced', value: 'advanced' },
        { label: 'Pro', value: 'pro' }
      ]}
    />
  ));
  const card = view.container.querySelector('.classic-room-add-cpu');
  expect(card?.tagName).toBe('BUTTON');
  expect(card?.textContent).toBe('Add CPU');
  expect(card?.getAttribute('aria-haspopup')).toBe('menu');

  await checkAccessibility(view.container);
  expect(
    await checkServerRendering(new URL('RoomAddCpu.cases.tsx', import.meta.url))
  ).toEqual(['initial']);
});

// spec: docs/specs/game/cpu-players.md#room-screen
test('the card opens Novice, Advanced and Pro and reports the chosen value', async () => {
  const user = setupUser();
  const chosen: string[] = [];
  renderGame(() => (
    <RoomAddCpu
      cardArtSrc={roomCardArt}
      label="Add CPU"
      onSelect={(value) => chosen.push(value)}
      options={[
        { label: 'Novice', value: 'novice' },
        { label: 'Advanced', value: 'advanced' },
        { label: 'Pro', value: 'pro' }
      ]}
    />
  ));
  await user.click(screen.getByRole('button', { name: 'Add CPU' }));
  expect(
    screen.getAllByRole('menuitem').map((item) => item.textContent)
  ).toEqual(['Novice', 'Advanced', 'Pro']);
  await user.click(screen.getByRole('menuitem', { name: 'Pro' }));
  flush();
  expect(chosen).toEqual(['pro']);
});
