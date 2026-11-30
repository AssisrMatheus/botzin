// spec: docs/specs/networking/match-report.md#results
import { flush, render } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import type { PendingAward } from '../../classic-network/match-report.ts';

import { MatchResults, pendingText } from './MatchResults.tsx';

const ROWS = [
  { id: 0, kills: 1, name: 'Ana', score: 300, team: 1 },
  { id: 1, kills: 3, name: 'Bia', score: 900, team: 2 }
] as const;

/** The cells of the results table's body, row by row (name first). */
const cells = (container: HTMLElement) =>
  [...container.querySelectorAll('tbody tr')].map((row) =>
    [...row.children].map((cell) => cell.textContent)
  );

test('Bonus and Créditos are 0 until the directory answers, then its pending awards, marked pending', () => {
  const [pending, setPending] = createSignal<ReadonlyMap<number, PendingAward>>(
    new Map()
  );
  const view = render(() => <MatchResults rows={ROWS} pending={pending()} />);

  expect(cells(view.container)).toEqual([
    ['Bia', '900', '3', '0', '0'],
    ['Ana', '300', '1', '0', '0']
  ]);

  // The answer names seat 1 only: a seat it names nothing for (a guest) stays at 0.
  setPending(new Map([[1, { bonus: 21, credits: 52, seat: 1 }]]));
  flush();

  expect(cells(view.container)).toEqual([
    ['Bia', '900', '3', '(+21)', '(+52)'],
    ['Ana', '300', '1', '0', '0']
  ]);
});

test('a pending loss shows its sign', () => {
  expect(pendingText(-12)).toBe('(-12)');
  expect(pendingText(0)).toBe('(+0)');
});
