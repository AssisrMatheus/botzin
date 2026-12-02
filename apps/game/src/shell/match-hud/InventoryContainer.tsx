// spec: docs/specs/ui/hud.md#inventory
// Container of `Inventory` and its `InventorySlot`s: the active bot's tray from the bus state (`HudView.tray`, T-213),
// shown while this client controls its bot (`botReadoutShown`), and the mounted weapon's name when the sim glue says it is
// due (`weapon/name-shown`), for the time it says.
import { Inventory, type WeaponNameNotice } from '@botzin/ui/hud/inventory';
import { createMemo, createSignal, untrack } from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import {
  createBusSignal,
  createBusSignalWhere,
  onBusEvent
} from '../bus-signals.ts';
import { botReadoutShown } from '../hud/classic-text.ts';
import { inventoryItems } from './hud-rules.ts';
import { itemDescription } from './item-names.ts';

/** No tray yet. */
const NO_TRAY: readonly never[] = [];

/**
 * Feeds the weapon tray from the bus.
 * @param props the bus
 * @param props.bus the shell's bus
 * @returns the tray
 */
export const InventoryContainer = (props: { readonly bus: GameBus }) => {
  const bus = untrack(() => props.bus);
  const tray = createBusSignalWhere(
    bus,
    (state) => state.match?.tray ?? NO_TRAY,
    (previous, next) =>
      previous.length === next.length &&
      previous.every(
        (slot, index) =>
          slot.item === next[index]?.item &&
          slot.mounted === next[index].mounted &&
          slot.ammo === next[index].ammo
      )
  );
  const shown = createBusSignal(bus, (state) => {
    const { match } = state;

    return (
      match !== null &&
      botReadoutShown(
        match.phase,
        match.turnClient,
        state.net?.client ?? null,
        state.localSeats,
        state.spectator !== null
      )
    );
  });
  const items = createMemo(() => inventoryItems(tray(), itemDescription));
  const [name, setName] = createSignal<null | WeaponNameNotice>(null);

  onBusEvent(bus, 'weapon/name-shown', ({ holdMs, weapon }) => {
    setName({ holdMs, text: itemDescription(weapon) ?? '' });
  });

  return <Inventory items={items()} shown={shown()} weaponName={name()} />;
};
