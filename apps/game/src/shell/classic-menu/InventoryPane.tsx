// spec: docs/specs/ui/classic-menu.md#control-layout
import {
  MenuAction,
  type MenuSnapshot
} from '@botzin/classic-menu/classic-menu-wasm';

import type { MenuData } from './model.ts';

import { InventoryList } from './InventoryList.tsx';
import { itemName } from './menu-values.ts';

/** Binds an authored shop, room or avatar inventory slot to the current WASM selection. */
export function InventoryPane(props: {
  readonly apply: (action: MenuAction, id: number) => boolean;
  readonly data: MenuData;
  readonly field: string;
  readonly locked: boolean;
  readonly onLobbyItem: (id: number) => void;
  readonly state: MenuSnapshot;
}) {
  /** Resolves the catalog for the active localized menu. */
  const catalog = () => props.data.module.catalog;
  /** Shop category frames share one catalog. */
  const shop = () => props.field.startsWith('BuyItens_FrameC');
  /** Lobby equipment locks once the player is ready. */
  const lobby = () => props.field === 'LobbyInventory';
  // The shop lists only what the player does not own yet; the inventory lists what they own.
  /** Reads the equipped flag from the current WASM snapshot. */
  const equipped = (id: number) => props.state.equippedItemIds.includes(id);
  return (
    <div class={shop() ? 'h-160' : lobby() ? 'h-206' : 'h-102'}>
      <InventoryList
        activeGeneration={
          catalog().find((item) => item.id === props.state.avatar.selectedBotId)
            ?.generation
        }
        artRoot={props.data.artRoot}
        category={shop() ? props.state.avatar.shopTab + 1 : undefined}
        disabled={lobby() ? () => props.locked : undefined}
        equipped={equipped}
        freeShop={props.state.avatar.freeShop}
        mode={shop() ? 'shop' : lobby() ? 'lobby' : 'avatar'}
        shop={shop()}
        items={catalog().filter(
          (item) => props.state.ownedItemIds.includes(item.id) !== shop()
        )}
        label={(item) => itemName(props.data, item.className)}
        selected={(id) =>
          shop()
            ? props.state.avatar.selectedBuyItem === id
            : lobby()
              ? equipped(id)
              : props.state.avatar.selectedSellItem === id
        }
        select={(id) => {
          if (lobby()) props.onLobbyItem(id);
          else
            props.apply(
              shop()
                ? MenuAction.ShopSelectBuyItem
                : MenuAction.ShopSelectSellItem,
              id
            );
        }}
        equip={(id) => {
          if (!shop() && !lobby())
            props.apply(
              catalog().find((item) => item.id === id)?.category === 2
                ? MenuAction.AvatarSelectBot
                : MenuAction.AvatarToggleEquip,
              id
            );
        }}
      />
    </div>
  );
}
