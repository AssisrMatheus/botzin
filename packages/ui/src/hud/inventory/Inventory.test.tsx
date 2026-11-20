// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/hud.md#inventory
// INV-UI-001
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { advanceTweens, leakedTweens } from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../../test-support.tsx';
import {
  inventoryRecipe,
  inventorySlotLeft,
  slotNumber
} from './inventory.recipe.ts';
import {
  Inventory,
  type InventoryItem,
  type WeaponNameNotice
} from './Inventory.tsx';

const TRAY: readonly InventoryItem[] = [
  { ammo: 100, item: 'singlecannon', label: 'Cannon A', mounted: false },
  { ammo: 5, item: 'singlecannon', label: 'Cannon B', mounted: true }
];

describe('Inventory', () => {
  // T-422: the original draws its first item at 456 (`%x = 1`), its second at 489, and the bar's empty fields at
  // 455 + 34 x i (a800-turn.png, turn-running-mounted-slot.png, bottom.png).
  test('slots sit where the original draws them: the first item one unit right, empty fields on the bar', () => {
    expect([
      inventorySlotLeft(0, true),
      inventorySlotLeft(0, false),
      inventorySlotLeft(1, true),
      inventorySlotLeft(1, false),
      inventorySlotLeft(9, true)
    ]).toEqual([456, 455, 489, 489, 761]);
    renderGame(() => <Inventory items={TRAY} />);
    const [first, second, third] = screen.getAllByRole('listitem');
    expect([first?.style.left, second?.style.left, third?.style.left]).toEqual([
      'calc(8 * var(--game-space-unit))',
      'calc(41 * var(--game-space-unit))',
      'calc(75 * var(--game-space-unit))'
    ]);
  });

  test('a list named "Weapons" of ten slots, the tray in the first ones, numbered 1 to 9 then 0', async () => {
    const view = renderGame(() => <Inventory items={TRAY} />);
    const list = screen.getByRole('list', { name: 'Weapons' });
    expect(screen.getAllByRole('listitem')).toHaveLength(10);
    expect(screen.getByRole('group', { name: 'Cannon A' })).toHaveTextContent(
      '1100'
    );
    expect(screen.getByRole('group', { name: 'Cannon B' })).toHaveAttribute(
      'data-mounted',
      ''
    );
    expect([0, 8, 9].map(slotNumber)).toEqual(['1', '9', '0']);
    const root = list.parentElement;
    expect(root?.className).toBe(inventoryRecipe({}));
    if (root !== null) expectVariantAttributes(root);
    await checkAccessibility(view.container);
  });

  test("a hidden tray leaves the bar's empty slots and no weapon name", () => {
    renderGame(() => (
      <Inventory
        items={TRAY}
        shown={false}
        weaponName={{ holdMs: 2000, text: 'G1 SINGLE CANNON' }}
      />
    ));
    expect(screen.queryAllByRole('group')).toHaveLength(0);
    expect(screen.queryByText('G1 SINGLE CANNON')).toBeNull();
  });

  test('INV-UI-001: the weapon name shows for its hold time, then hides at once; a new notice shows it again', () => {
    const [notice, setNotice] = createSignal<null | WeaponNameNotice>(null);
    const view = renderGame(() => (
      <Inventory items={TRAY} weaponName={notice()} />
    ));
    expect(screen.queryByText('G1 SINGLE CANNON')).toBeNull();
    setNotice({ holdMs: 2000, text: 'G1 SINGLE CANNON' });
    flush();
    const name = screen.getByText('G1 SINGLE CANNON');
    /**
     * The name's opacity as the page draws it.
     * @returns the opacity, 1 when unset
     */
    const opacity = (): number => Number(name.style.opacity || '1');
    expect(opacity()).toBe(1);
    advanceTweens(1000);
    expect(opacity()).toBe(1);
    advanceTweens(1001);
    expect(opacity()).toBe(0);
    setNotice({ holdMs: 2000, text: 'G1 SINGLE CANNON' });
    flush();
    advanceTweens(17);
    expect(opacity()).toBe(1);
    view.unmount();
    expect(leakedTweens()).toBe(0);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('Inventory.cases.tsx', import.meta.url)
      )
    ).toEqual(['hidden', 'mounted']);
  });
});
