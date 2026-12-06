// spec: docs/specs/ui/classic-menu.md#control-layout
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import { inventoryFixtureItems } from './InventoryList.cases.tsx';
import { InventoryList } from './InventoryList.tsx';

describe('InventoryList', () => {
  test('shop mode renders BuyItemBtn tiles with stats, payload, price and selection', async () => {
    const selected: number[] = [];
    const activated: number[] = [];
    const view = renderGame(() => (
      <InventoryList
        items={inventoryFixtureItems}
        mode="shop"
        onActivate={(id) => activated.push(id)}
        onSelect={(id) => selected.push(id)}
      />
    ));
    const list = view.container.querySelector('.classic-inventory--shop');
    expect(list?.getAttribute('data-inventory-mode')).toBe('shop');
    const tiles = view.container.querySelectorAll('.classic-shop-tile');
    expect(tiles).toHaveLength(2);
    expect(tiles[0]?.querySelector('.classic-shop-name')?.textContent).toBe(
      'G1 ASSAULT RIFLE'
    );
    expect(tiles[0]?.querySelector('[data-stat="st"]')?.textContent).toBe('30');
    expect(tiles[0]?.querySelector('[data-field="payload"]')?.textContent).toBe(
      '1'
    );
    expect(tiles[0]?.querySelector('[data-field="price"]')?.textContent).toBe(
      'Free'
    );
    expect(
      view.container.querySelector('[role="tooltip"]')?.textContent
    ).toContain('Range 25m');
    const user = setupUser();
    const documented = screen.getByRole('button', { name: 'G1 ASSAULT RIFLE' });
    const undocumented = screen.getByRole('button', {
      name: 'G2 TELEPORT GUN'
    });
    expect(undocumented.hasAttribute('aria-describedby')).toBe(false);
    await user.hover(documented);
    const hint = await screen.findByRole('tooltip');
    expect(documented.getAttribute('aria-describedby')).toBe(hint.id);
    await user.unhover(documented);
    await user.click(undocumented);
    await user.dblClick(
      screen.getByRole('button', { name: 'G1 ASSAULT RIFLE' })
    );
    expect(selected).toEqual([11, 1, 1]);
    expect(activated).toEqual([1]);
    await checkAccessibility(view.container);
  });

  test('avatar and lobby modes render equipped strips, generation mismatch state, and stats', async () => {
    const view = renderGame(() => (
      <InventoryList
        activeStripText="ativado"
        items={inventoryFixtureItems}
        mode="lobby"
      />
    ));
    const rows = view.container.querySelectorAll('.classic-inv-row--lobby');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.getAttribute('data-equipped')).toBe('true');
    expect(
      rows[0]?.querySelector('.classic-inv-strip-label')?.textContent
    ).toBe('ativado');
    expect(rows[1]?.getAttribute('data-equipped')).toBe('false');
    expect(rows[1]?.getAttribute('data-gen-mismatch')).toBe('true');
    expect(rows[1]?.querySelector('.classic-inv-strip-label')).toBeNull();
    await checkAccessibility(view.container);
  });

  test('avatar rows show the item description on hover', async () => {
    const view = renderGame(() => (
      <InventoryList items={inventoryFixtureItems} mode="avatar" />
    ));
    const user = setupUser();
    const documented = screen.getByRole('button', { name: 'G1 ASSAULT RIFLE' });
    const undocumented = screen.getByRole('button', {
      name: 'G2 TELEPORT GUN'
    });
    expect(undocumented.hasAttribute('aria-describedby')).toBe(false);
    await user.hover(documented);
    const hint = await screen.findByRole('tooltip');
    expect(hint.textContent).toContain('Range 25m');
    expect(documented.getAttribute('aria-describedby')).toBe(hint.id);
    await checkAccessibility(view.container);
  });

  test('renders on the server and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('InventoryList.cases.tsx', import.meta.url)
      )
    ).toEqual(['avatar', 'lobby', 'shop']);
  });
});
