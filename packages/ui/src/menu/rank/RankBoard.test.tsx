// spec: docs/specs/ui/classic-menu.md#rank
import { flush, render, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { RANK_ROW_HEIGHT } from './rank.recipe.ts';
import { fixtureRow, guest, ready } from './RankBoard.cases.tsx';
import { RankBoard } from './RankBoard.tsx';

const VIEWPORT = 354;
let restore: (() => void)[] = [];

beforeEach(() => {
  // The test DOM has no layout: give every element the list's viewport so the virtualizer sees a window.
  for (const key of [
    'clientHeight',
    'clientWidth',
    'offsetHeight',
    'offsetWidth'
  ] as const) {
    const original = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      key
    );
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      /** Every element reports the list's size. */
      get: () => VIEWPORT
    });
    restore.push(() => {
      if (original) Object.defineProperty(HTMLElement.prototype, key, original);
      else Reflect.deleteProperty(HTMLElement.prototype, key);
    });
  }
});

afterEach(() => {
  for (const undo of restore) undo();
  restore = [];
});

test('renders on both client and server', async () => {
  const view = render(() => <RankBoard {...ready} />);
  expect(view.getByRole('listbox', { name: 'Ranking' })).toBeInTheDocument();
  expect(
    await checkServerRendering(new URL('RankBoard.cases.tsx', import.meta.url))
  ).toEqual(['failed', 'guest', 'initial']);
});

test('starts centred on the player and renders only the visible rows', () => {
  const view = render(() => <RankBoard {...ready} />);
  const list = view.getByRole('listbox');
  const options = view.getAllByRole('option');
  expect(options.length).toBeLessThan(40);
  expect(view.getByRole('option', { name: /player056/ })).toBeInTheDocument();
  // The player's row sits in the middle of the viewport, not at an edge.
  const centre = 55 * RANK_ROW_HEIGHT + RANK_ROW_HEIGHT / 2 - VIEWPORT / 2;
  expect(list.scrollTop).toBe(centre);
  expect(view.container.querySelector('[data-self]')).not.toBeNull();
});

test('shows the badge, position, points and the next badge on the left', () => {
  const view = render(() => <RankBoard {...ready} />);
  const panel = view.container.querySelector('[data-rank-self]');
  expect(panel?.textContent).toContain('56');
  expect(panel?.textContent).toContain('player056');
  expect(panel?.textContent).toContain('945 pts');
  expect(view.container.querySelector('[data-rank-next]')?.textContent).toBe(
    '55 points to go'
  );
});

test('a guest sees the first badge, the guest line and no next badge', () => {
  const view = render(() => <RankBoard {...guest} />);
  expect(view.container.querySelector('[data-rank-self]')?.textContent).toBe(
    'Guest'
  );
  expect(view.container.querySelector('[data-rank-next]')).toBeNull();
});

test('hover and focus show the room card with name and badge only', async () => {
  const user = setupUser();
  const view = render(() => <RankBoard {...ready} />);
  const slot = view.container.querySelector('[data-rank-card]');
  expect(slot?.textContent).toBe('');
  const row = view.getByRole('option', { name: /player056/ });
  await user.hover(row);
  expect(slot?.textContent).toBe('player056');
  expect(slot?.querySelectorAll('img')).toHaveLength(2);
  // No ready mark, ranking number or stats on the card.
  expect(slot?.querySelector('.classic-room-ready')).toBeNull();
  expect(slot?.querySelector('.classic-room-stat')).toBeNull();
  expect(slot?.querySelector('.classic-room-ranking')).toBeNull();
  await user.unhover(row);
  expect(slot?.textContent).toBe('');
  // Focus: the arrow keys move the active row and the card follows.
  await user.tab();
  expect(view.getByRole('listbox')).toHaveFocus();
  await user.keyboard('{ArrowDown}');
  expect(slot?.textContent).toBe('player057');
  expect(view.getByRole('listbox').getAttribute('aria-activedescendant')).toBe(
    'rank-row-56'
  );
});

test('asks for the rows in view plus the overscan and again after a scroll', () => {
  const onRange = mock<(first: number, last: number) => void>(() => undefined);
  const view = render(() => <RankBoard {...ready} onRange={onRange} />);
  const [first, last] = onRange.mock.calls.at(-1) ?? [];
  expect(first).toBeLessThanOrEqual(55);
  expect(last).toBeGreaterThanOrEqual(55);
  const list = view.getByRole('listbox');
  list.scrollTop = 0;
  list.dispatchEvent(new Event('scroll'));
  flush();
  const [top] = onRange.mock.calls.at(-1) ?? [];
  expect(top).toBe(0);
});

test('rows of pages still on the way are skeletons that fill in when the page lands', () => {
  const [loaded, setLoaded] = createSignal(false);
  const view = render(() => (
    <RankBoard
      {...ready}
      rowAt={(index) => (loaded() ? fixtureRow(index) : undefined)}
    />
  ));
  expect(
    view.container.querySelectorAll('[data-loading]').length
  ).toBeGreaterThan(0);
  setLoaded(true);
  flush();
  expect(view.container.querySelectorAll('[data-loading]')).toHaveLength(0);
  expect(view.getByRole('option', { name: /player056/ })).toBeInTheDocument();
});

test('shows the failure with a retry, and the empty state', async () => {
  const user = setupUser();
  const onRetry = mock(() => undefined);
  const failed = render(() => (
    <RankBoard {...ready} count={0} onRetry={onRetry} state="error" />
  ));
  expect(failed.getByRole('status').textContent).toContain('Could not load');
  await user.click(failed.getByRole('button', { name: 'Try again' }));
  expect(onRetry).toHaveBeenCalledTimes(1);
  failed.unmount();
  const empty = render(() => <RankBoard {...ready} count={0} state="empty" />);
  expect(empty.getByRole('status').textContent).toBe('Nobody is ranked yet');
  expect(empty.queryByRole('button')).toBeNull();
});
