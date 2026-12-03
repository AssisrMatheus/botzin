// spec: docs/specs/ui/classic-menu.md#rank
import { flush, render } from '@botzin/ui-testing/render';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import type { AccountResult, RankingPage } from '../../account/account-api.ts';

import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import { RankContainer } from './RankContainer.tsx';

const TOTAL = 120;
const VIEWPORT = 354;
const ROW = 60;
let restore: (() => void)[] = [];

beforeEach(() => {
  void setLocale('en', { reload: false });
  // The test DOM has no layout: give every element the list's size so the virtualizer sees a window.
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

/** A fake account service (a test double: the real one is the Rust worker): 120 players, 1000 - index points. */
const fakeService = (options: { failFirst?: boolean; user?: string } = {}) => {
  const calls: string[] = [];
  let fail = options.failFirst === true;
  /** One page of the fake ranking from `offset`. */
  const page = (offset: number): RankingPage => ({
    entries: Array.from(
      { length: Math.max(0, Math.min(50, TOTAL - offset)) },
      (_, i) => ({
        level: 2,
        losses: 4,
        matches: 12,
        patent: 4,
        points: 1000 - (offset + i),
        position: offset + i + 1,
        username: `player${String(offset + i + 1).padStart(3, '0')}`,
        wins: 6
      })
    ),
    offset,
    pageSize: 50,
    total: TOTAL
  });
  /** Answers one request, failing the first when asked to. */
  const answer = (offset: number): Promise<AccountResult<RankingPage>> => {
    if (fail) {
      fail = false;
      return Promise.resolve({ kind: 'offline' });
    }
    return Promise.resolve({ kind: 'ok', value: page(offset) });
  };
  // eslint-disable-next-line solid/no-unused-signal -- AccountSession.user is a signal accessor; the double never changes it
  const [user] = createSignal(options.user);
  const account = {
    /** Records the page asked for. */
    ranking: (offset: number) => {
      calls.push(`ranking ${String(offset)}`);
      return answer(offset);
    },
    /** The page holding player056 (index 55) with the viewer block. */
    rankingAround: (): Promise<AccountResult<RankingPage>> => {
      calls.push('around');
      return answer(50).then((result) =>
        result.kind === 'ok'
          ? {
              kind: 'ok',
              value: {
                ...result.value,
                viewer: {
                  index: 55,
                  level: 2,
                  nextPatent: { patent: 5, points: 1000 },
                  patent: 4,
                  points: 945,
                  position: 56,
                  username: 'Player056'
                }
              }
            }
          : result
      );
    },
    /** The page holding player056 (index 55) with the viewer block. */
    standing: () => undefined,
    user
  };
  return { account, calls };
};

/** Lets the promise chains and the zero-length debounce run. */
const settle = async () => {
  for (let i = 0; i < 4; i += 1) {
    await Bun.sleep(0);
    flush();
  }
};

test('a signed-in player opens centred on their row with their badge, position and next badge', async () => {
  const { account, calls } = fakeService({ user: 'Player056' });
  const view = render(() => (
    <RankContainer account={account} artRoot="/art" debounceMs={0} />
  ));
  await settle();
  expect(calls[0]).toBe('around');
  const list = view.getByRole('listbox', { name: 'Ranking' });
  expect(list.scrollTop).toBe(55 * ROW + ROW / 2 - VIEWPORT / 2);
  expect(view.getByRole('option', { name: /player056/ })).toHaveAttribute(
    'data-self'
  );
  expect(view.getByRole('option', { name: /player056/ }).textContent).toContain(
    '12 matches · 6 wins · 4 losses · 60.0% win rate · Results since tracking began'
  );
  const panel = view.container.querySelector('[data-rank-self]');
  expect(panel?.textContent).toContain('56');
  expect(panel?.textContent).toContain('945 points');
  expect(panel?.querySelector('img')?.getAttribute('src')).toBe(
    '/art/lobby/level_04.png'
  );
  expect(view.container.querySelector('[data-rank-next]')?.textContent).toBe(
    '55 points to the next badge'
  );
  // The rows kept ready above the view (41 to 49) are on page 0, so it loads ahead of the scroll; nothing below does.
  expect(calls).toEqual(['around', 'ranking 0']);
});

test('scrolling up and down loads the neighbouring pages lazily', async () => {
  const { account, calls } = fakeService({ user: 'Player056' });
  const view = render(() => (
    <RankContainer account={account} artRoot="/art" debounceMs={0} />
  ));
  await settle();
  const list = view.getByRole('listbox');
  expect(view.queryByText('player001')).toBeNull();
  list.scrollTop = 0;
  list.dispatchEvent(new Event('scroll'));
  await settle();
  expect(calls).toContain('ranking 0');
  expect(view.getByText('player001')).toBeInTheDocument();
  list.scrollTop = TOTAL * ROW;
  list.dispatchEvent(new Event('scroll'));
  await settle();
  // The last page (rows 100 to 119) is the only one past the first loaded; each page was asked for once.
  expect(calls.filter((call) => call === 'ranking 100')).toHaveLength(1);
  expect(view.getByText('player120')).toBeInTheDocument();
  expect(calls.filter((call) => call === 'ranking 0')).toHaveLength(1);
});

test('a guest reads the top of the ranking with no standing', async () => {
  const { account, calls } = fakeService();
  const view = render(() => (
    <RankContainer account={account} artRoot="/art" debounceMs={0} />
  ));
  await settle();
  expect(calls).toEqual(['ranking 0']);
  expect(view.getByText('player001')).toBeInTheDocument();
  expect(view.container.querySelector('[data-rank-self]')?.textContent).toBe(
    'Log in to be ranked'
  );
  expect(view.container.querySelector('[data-rank-next]')).toBeNull();
});

test('a failed first load shows the failure and Try again loads the ranking', async () => {
  const { account, calls } = fakeService({
    failFirst: true,
    user: 'Player056'
  });
  const view = render(() => (
    <RankContainer account={account} artRoot="/art" debounceMs={0} />
  ));
  await settle();
  expect(view.getByRole('status').textContent).toContain(
    'Could not load the ranking'
  );
  view.getByRole('button', { name: 'Try again' }).click();
  await settle();
  expect(calls.filter((call) => call === 'around')).toHaveLength(2);
  expect(view.queryByRole('status')).toBeNull();
  expect(view.getByRole('option', { name: /player056/ })).toBeInTheDocument();
});

test('without an account service the board says it could not load', async () => {
  const view = render(() => <RankContainer artRoot="/art" debounceMs={0} />);
  await settle();
  expect(view.getByRole('status').textContent).toContain(
    'Could not load the ranking'
  );
});
