import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/hud.md#inventoryslot
import { AtlasesContext } from '@botzin/ui/atlases';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../../test-support.tsx';
import { TEST_ATLASES } from '../test-atlases.ts';
import { inventorySlotRecipe } from './inventory-slot.recipe.ts';
import { InventorySlot } from './InventorySlot.tsx';

describe('InventorySlot', () => {
  test('a weapon slot: a group named by the weapon, its number, its ammo and the idle picture', async () => {
    const view = renderGame(() => (
      <AtlasesContext value={TEST_ATLASES}>
        <InventorySlot
          ammo={100}
          item="singlecannon"
          label="G1 SINGLE CANNON"
          number="1"
        />
      </AtlasesContext>
    ));
    const slot = screen.getByRole('group', { name: 'G1 SINGLE CANNON' });
    expect(slot.className).toBe(inventorySlotRecipe({}));
    expectVariantAttributes(slot);
    expect(slot).not.toHaveAttribute('data-mounted');
    expect(slot.querySelector('[data-ammo]')).toHaveTextContent('100');
    expect(slot).toHaveTextContent('1');
    const picture = slot.querySelector<HTMLElement>(
      '[style*="background-image"]'
    );
    expect(picture?.style.backgroundPosition).toContain('0 *');
    await checkAccessibility(view.container);
  });

  test('mounting swaps the lime face and the mounted picture through one attribute', () => {
    const [mounted, setMounted] = createSignal(false);
    const view = renderGame(() => (
      <AtlasesContext value={TEST_ATLASES}>
        <InventorySlot
          ammo={5}
          item="singlecannon"
          mounted={mounted()}
          number="2"
        />
      </AtlasesContext>
    ));
    setMounted(true);
    flush();
    const slot = view.container.querySelector('[data-game-ui] > div');
    expect(slot).toHaveAttribute('data-mounted', '');
    expect(slot?.querySelector('[data-mounted]')).not.toBeNull();
    expect(
      slot?.querySelector<HTMLElement>('[style*="background-image"]')?.style
        .backgroundPosition
    ).toContain('-34');
  });

  test('an empty slot is decoration: no name, no text, no picture', () => {
    const view = renderGame(() => (
      <AtlasesContext value={TEST_ATLASES}>
        <InventorySlot />
      </AtlasesContext>
    ));
    const slot = view.container.querySelector('[data-game-ui] > div');
    expect(slot).not.toHaveAttribute('role');
    expect(slot?.textContent).toBe('');
    expect(slot?.querySelector('[style*="background-image"]')).toBeNull();
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('InventorySlot.cases.tsx', import.meta.url)
      )
    ).toEqual(['empty', 'idle', 'mounted']);
  });
});
