// spec: docs/specs/ui/testing.md#server-rendering
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import { roomCardArt } from './room-fixtures.ts';
import { RoomAddCpu } from './RoomAddCpu.tsx';
test('RoomAddCpu renders its card as a button with the label', async () => {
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
  const card = view.container.querySelector('.classic-room-add-cpu-trigger');
  expect(card?.tagName).toBe('BUTTON');
  expect(card?.textContent).toBe('Add CPU');
  expect(card?.getAttribute('aria-haspopup')).toBe('menu');

  await checkAccessibility(view.container);
  expect(
    await checkServerRendering(new URL('RoomAddCpu.cases.tsx', import.meta.url))
  ).toEqual(['initial', 'open']);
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
  flush();
  expect(
    screen.getAllByRole('menuitem').map((item) => item.textContent)
  ).toEqual(['Novice', 'Advanced', 'Pro']);
  await user.click(screen.getByRole('menuitem', { name: 'Pro' }));
  flush();
  expect(chosen).toEqual(['pro']);
});

/** The card with the three difficulties, reporting choices into `chosen`. */
const card = (chosen: string[]) => (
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
);

// spec: docs/specs/game/cpu-players.md#room-screen
test('the rows replace the caption inside the same card, with no popup', async () => {
  const user = setupUser();
  const view = renderGame(() => card([]));
  const slot = view.container.querySelector('.classic-room-add-cpu');

  await user.click(screen.getByRole('button', { name: 'Add CPU' }));
  flush();
  expect(screen.queryByRole('button', { name: 'Add CPU' })).toBeNull();
  expect(slot?.querySelector('[role=menu]')).not.toBeNull();
  expect(slot?.querySelectorAll('[role=menuitem]').length).toBe(3);
  expect(slot?.hasAttribute('data-open')).toBe(true);
});

// spec: docs/specs/game/cpu-players.md#room-screen
test('the keyboard walks the rows, chooses with Enter and leaves with Escape', async () => {
  const user = setupUser();
  const chosen: string[] = [];
  renderGame(() => card(chosen));

  await user.click(screen.getByRole('button', { name: 'Add CPU' }));
  flush();
  await Promise.resolve();
  expect(document.activeElement?.textContent).toBe('Novice');
  await user.keyboard('{ArrowDown}');
  expect(document.activeElement?.textContent).toBe('Advanced');
  await user.keyboard('{ArrowUp}{ArrowUp}');
  expect(document.activeElement?.textContent).toBe('Pro');
  await user.keyboard('{Escape}');
  flush();
  expect(screen.queryAllByRole('menuitem')).toEqual([]);
  expect(chosen).toEqual([]);

  await user.click(screen.getByRole('button', { name: 'Add CPU' }));
  flush();
  await Promise.resolve();
  await user.keyboard('{End}{Enter}');
  flush();
  expect(chosen).toEqual(['pro']);
  expect(screen.getByRole('button', { name: 'Add CPU' })).not.toBeNull();
});

// spec: docs/specs/game/cpu-players.md#room-screen
test('hovering a row lights the same row the keyboard would', async () => {
  const user = setupUser();
  renderGame(() => card([]));

  await user.click(screen.getByRole('button', { name: 'Add CPU' }));
  flush();
  await user.hover(screen.getByRole('menuitem', { name: 'Advanced' }));
  expect(document.activeElement?.textContent).toBe('Advanced');
});
