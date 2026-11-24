// spec: docs/specs/ui/classic-menu.md#credits
import { flush, render } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import {
  advanceTweens,
  leakedTweens,
  runningTweens
} from '@botzin/ui-testing/time';
import { expect, test } from 'bun:test';

import { opening } from './CreditsList.cases.tsx';
import { CreditsList } from './CreditsList.tsx';

/** The scrolled offset of the list, in pixels. */
const offset = (list: HTMLElement) =>
  Number(/(-?[\d.]+)px$/u.exec(list.style.translate)?.[1] ?? 0);

test('lists every row in order, blank and padding rows included; blank rows are hidden from readers', () => {
  const view = render(() => <CreditsList {...opening} />);
  const rows = [...view.container.querySelectorAll('li')];
  expect(rows.map((row) => row.textContent)).toEqual([...opening.rows]);
  expect(view.getAllByRole('option')).toHaveLength(
    opening.rows.filter((row) => row !== '').length
  );
  expect(rows[4]).toHaveAttribute('aria-hidden', 'true');
  expect(view.getByRole('listbox', { name: 'Credits' })).toBeInTheDocument();
});

test('a click selects one row; the arrow keys move the selection inside the list', () => {
  const view = render(() => <CreditsList {...opening} />);
  const options = view.getAllByRole('option');
  options[2]?.click();
  flush();
  expect(options[2]).toHaveAttribute('aria-selected', 'true');
  const box = view.getByRole('listbox');
  box.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' })
  );
  flush();
  expect(options[3]).toHaveAttribute('aria-selected', 'true');
  expect(options[2]).toHaveAttribute('aria-selected', 'false');
  for (let step = 0; step < 20; step += 1)
    box.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' })
    );
  flush();
  expect(options.at(-1)).toHaveAttribute('aria-selected', 'true');
});

test('scrolls up linearly, then restarts each later pass from the top', async () => {
  const view = render(() => (
    <CreditsList
      {...opening}
      scroll={{ distance: 200, firstMs: 1000, loopMs: 500 }}
    />
  ));
  flush();
  const list = view.getByRole('presentation');
  advanceTweens(500);
  expect(offset(list)).toBeCloseTo(-100, -1);
  advanceTweens(520);
  // The first pass ends at -200; the list is put back at the top and the next pass starts from there.
  expect(offset(list)).toBe(-200);
  await Promise.resolve();
  expect(offset(list)).toBe(0);
  advanceTweens(250);
  expect(offset(list)).toBeCloseTo(-100, -1);
  expect(runningTweens()).toBe(1);
  view.unmount();
  expect(leakedTweens()).toBe(0);
});

test('renders on both client and server', async () => {
  expect(
    await checkServerRendering(
      new URL('CreditsList.cases.tsx', import.meta.url)
    )
  ).toEqual(['initial']);
});
