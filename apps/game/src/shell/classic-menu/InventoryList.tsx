// spec: docs/specs/ui/classic-menu.md#control-layout
import {
  type InventoryItem,
  type InventoryMode,
  InventoryList as UiInventoryList
} from '@botzin/ui/menu/inventory';
import { createMemo } from 'solid-js';

import { m } from '../../../__generated__/paraglide/messages.js';
import { createTextureQuality } from '../hud/texture-quality.ts';
import { inventoryArtUrl } from './menu-assets.ts';
import { weaponManual } from './weapon-manual.ts';

export type { InventoryMode };

/** Catalog fields the shop tiles and inventory rows display (`base/main.cs:586-683`). */
export type MenuItem = {
  readonly category: number;
  readonly className: string;
  readonly credits?: number;
  readonly dx: number;
  readonly generation?: number;
  readonly gold?: number;
  readonly ht: number;
  readonly id: number;
  readonly iq: number;
  readonly payload: number;
  readonly st: number;
};

/** Localized category names matching `$ItemTypeName[1..5]` (`base/main.cs:624-628`). */
const CATEGORY_LABELS = {
  1: m.menu_weapon,
  2: m.menu_bot_category,
  3: m.menu_item,
  4: m.menu_engineering,
  5: m.menu_drone
} as const satisfies Record<number, () => string>;

/** Resolves the localized category caption for an item type id (`1..5`). */
const categoryLabel = (category: number) =>
  Object.hasOwn(CATEGORY_LABELS, category)
    ? CATEGORY_LABELS[category as keyof typeof CATEGORY_LABELS]()
    : String(category);

/** Formats the shop price field (`avatarMenuGui.gui:691`) or free-shop label. */
const priceText = (item: MenuItem, freeShop: boolean) =>
  freeShop
    ? m.menu_free()
    : `$${String(item.credits ?? 0)}/${String(item.gold ?? 0)}`;

/** Returns whether a non-bot item conflicts with the active bot's generation (`avatarMenuGui.gui:975-988`). */
const hasGenerationMismatch = (
  item: MenuItem,
  activeGeneration: number | undefined
) =>
  item.category !== 2 &&
  activeGeneration !== undefined &&
  item.generation !== undefined &&
  item.generation !== activeGeneration;

/** Binds localized catalog data, filtering, and avatar equip rules onto `@botzin/ui/menu/inventory`. */
export function InventoryList(props: {
  readonly activeGeneration?: number;
  readonly artRoot: string;
  readonly category?: number;
  readonly disabled?: (item: MenuItem) => boolean;
  readonly equip?: (id: number) => void;
  readonly equipped?: (id: number) => boolean;
  readonly freeShop?: boolean;
  readonly items: readonly MenuItem[];
  readonly label: (item: MenuItem) => string;
  readonly mode?: InventoryMode;
  readonly select: (id: number) => void;
  readonly selected: (id: number) => boolean;
  readonly shop: boolean;
}) {
  const quality = createTextureQuality();
  const mode = createMemo<InventoryMode>(
    () => props.mode ?? (props.shop ? 'shop' : 'avatar')
  );
  const visibleItems = createMemo(() => {
    const currentMode = mode();
    return props.items.filter((item) => {
      if (currentMode === 'shop') {
        return props.category === undefined || item.category === props.category;
      }
      if (currentMode === 'lobby') {
        if (item.category === 2) return false;
        return (
          props.activeGeneration === undefined ||
          item.generation === undefined ||
          item.generation === props.activeGeneration
        );
      }
      return true;
    });
  });
  const activeStripText = createMemo(() =>
    m.menu_inventory_active(
      {},
      { locale: props.artRoot.endsWith('/br') ? 'pt-BR' : 'en' }
    )
  );
  const itemsById = createMemo(
    () => new Map(visibleItems().map((item) => [item.id, item] as const))
  );
  const presentedItems = createMemo<readonly InventoryItem[]>(() => {
    const currentMode = mode();
    const freeShop = props.freeShop ?? true;
    return visibleItems().map((item) => {
      const isEquipped = props.equipped
        ? props.equipped(item.id)
        : currentMode === 'lobby'
          ? props.selected(item.id)
          : false;
      const genMismatch =
        currentMode === 'avatar' &&
        hasGenerationMismatch(item, props.activeGeneration);
      return {
        categoryLabel: categoryLabel(item.category),
        disabled: Boolean(props.disabled?.(item)),
        dx: item.dx,
        equipped: isEquipped,
        genMismatch,
        ht: item.ht,
        iconSrc: inventoryArtUrl(
          props.artRoot,
          item.id,
          currentMode === 'shop',
          quality()
        ),
        id: item.id,
        iq: item.iq,
        label: props.label(item),
        payload: item.payload,
        priceText: priceText(item, freeShop),
        selected: props.selected(item.id),
        st: item.st,
        tooltip:
          currentMode !== 'lobby' && item.category === 1
            ? weaponManual(
                item.className,
                props.artRoot.endsWith('/br') ? 'pt-BR' : 'en'
              )
            : undefined
      };
    });
  });

  return (
    <UiInventoryList
      activeStripText={activeStripText()}
      items={presentedItems()}
      mode={mode()}
      shopFrame={
        mode() === 'shop'
          ? {
              down: `${props.artRoot}/avatar/slot01_d.png`,
              hover: `${props.artRoot}/avatar/slot01_h.png`,
              normal: `${props.artRoot}/avatar/slot01_n.png`
            }
          : undefined
      }
      onActivate={(id) => {
        const item = itemsById().get(id);
        if (!item) return;
        if (mode() === 'shop') {
          props.equip?.(id);
          return;
        }
        const genMismatch =
          mode() === 'avatar' &&
          hasGenerationMismatch(item, props.activeGeneration);
        if (item.category !== 2 && !genMismatch) props.equip?.(id);
      }}
      onSelect={(id) => {
        props.select(id);
        const item = itemsById().get(id);
        if (mode() === 'avatar' && item?.category === 2) props.equip?.(id);
      }}
    />
  );
}
