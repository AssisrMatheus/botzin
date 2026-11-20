// spec: docs/specs/ui/hud.md#inventory
import { createEffect, omit, Repeat, Show, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { Bar } from '../../bar/Bar.tsx';
import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { createTweens } from '../../motion/tween.ts';
import { Text } from '../../text/Text.tsx';
import { componentGeometry, placeIn, useGeometry } from '../geometry.ts';
import { InventorySlot } from '../inventory-slot/InventorySlot.tsx';
import {
  INVENTORY_SLOT_Y,
  INVENTORY_SLOTS,
  inventoryParts,
  inventoryRecipe,
  inventorySlotLeft,
  slotNumber
} from './inventory.recipe.ts';

/** One weapon of the tray, in tray order (`HudView.tray`). */
export type InventoryItem = {
  readonly ammo: number;
  /** The weapon's item key in the weapons atlas (`singlecannon`). */
  readonly item: string;
  /** The weapon's description, the slot's accessible name. */
  readonly label?: string | undefined;
  readonly mounted: boolean;
};

/** Props of `Inventory`. */
export type InventoryProps = Omit<ElementProps<'div'>, 'children' | 'style'> &
  PresetThemeProps & {
    /** The tray, in slot order; slots past it are empty. */
    readonly items: readonly InventoryItem[];
    /**
     * Whether the tray shows (default true): `PlayGui::hideInv` hides it while the client does not control its bot
     * (`playGui.cs:98-101`), and the bar's empty slots show.
     */
    readonly shown?: boolean;
    /**
     * The mounted weapon's name, or null: `PlayGui::updateInv` shows it on a change of the mounted weapon and hides it
     * 2000 ms later (`MountedName.schedule("2000", "SetVisible", "0")`, `playGui.cs:87-92`).
     */
    readonly weaponName?: null | WeaponNameNotice;
  };

/** The mounted weapon's name, shown for `holdMs` milliseconds from when it is set (a new object shows it again). */
export type WeaponNameNotice = {
  readonly holdMs: number;
  readonly text: string;
};

const GEOMETRY = componentGeometry('Inventory');
const ORIGIN = [GEOMETRY.spec.box[0], GEOMETRY.spec.box[1]] as const;
/** The name's place, shown: the server's HTML and the client's first paint agree before the hold tween starts. */
const NAME_STYLE = { ...GEOMETRY.value('weapon-name'), opacity: '1' };

/**
 * A slot's place in the element.
 * @param index the slot's index
 * @param held whether the slot holds an item (`inventorySlotLeft`)
 * @returns its inline position and size
 */
const slotPlace = (index: number, held: boolean) =>
  placeIn([inventorySlotLeft(index, held), INVENTORY_SLOT_Y, 34, 41], ORIGIN);

/**
 * The weapon tray: ten slots on the bar, the tray's weapons in the first ones, and the mounted weapon's name above.
 * @param props the tray's props
 * @returns the tray element
 */
export function Inventory(props: InventoryProps) {
  const messages = useContext(MessagesContext);
  // ADR 0044: the parts, labels and icons sit where this locale's bars put them.
  const geometry = useGeometry('Inventory');
  const rest = omit(
    props,
    'class',
    'items',
    'preset',
    'shown',
    'theme',
    'weaponName'
  );
  /**
   * The weapon in a slot, when the tray shows and has one there.
   * @param index the slot's index
   * @returns the weapon, or undefined
   */
  const itemAt = (index: number): InventoryItem | undefined =>
    props.shown === false ? undefined : props.items[index];
  return (
    <div
      {...rest}
      class={inventoryRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      style={GEOMETRY.box}
    >
      <Bar
        aria-hidden="true"
        class={inventoryParts.bar}
        style={geometry().part('bar')}
      />
      <span
        aria-hidden="true"
        class={inventoryParts.well}
        style={geometry().part('well')}
      />
      <ul
        aria-label={resolveText(messages, 'port_aria_inventory', {})}
        class={inventoryParts.slots}
      >
        <Repeat count={INVENTORY_SLOTS}>
          {(index) => (
            <li
              class={inventoryParts.slot}
              style={slotPlace(index, itemAt(index) !== undefined)}
            >
              <InventorySlot
                ammo={itemAt(index)?.ammo}
                item={itemAt(index)?.item}
                label={itemAt(index)?.label}
                mounted={itemAt(index)?.mounted}
                number={
                  itemAt(index) === undefined ? undefined : slotNumber(index)
                }
              />
            </li>
          )}
        </Repeat>
      </ul>
      <Show when={props.shown === false ? null : props.weaponName}>
        {(notice) => <WeaponName notice={notice()} />}
      </Show>
    </div>
  );
}

/**
 * The weapon name: shown when set, hidden at once when its time is up (the original's step, `--game-ease-state`).
 * @param props the notice
 * @param props.notice the name and how long it shows
 * @returns the name's element
 */
function WeaponName(props: { readonly notice: WeaponNameNotice }) {
  const start = createTweens();
  let element: HTMLElement | undefined;
  createEffect(
    () => props.notice,
    (notice) => {
      if (element === undefined) return;
      start(element, {
        duration: notice.holdMs,
        ease: 'state',
        from: 1,
        property: 'opacity',
        to: 0
      });
      // The tween that ran before committed its end (0) as it was cancelled; the name shows again from now on.
      element.style.opacity = '1';
    }
  );
  return (
    <Text
      class={inventoryParts.name}
      data-weapon-name=""
      ref={(node: HTMLElement) => {
        element = node;
      }}
      role="hud-weapon-name"
      style={NAME_STYLE}
    >
      {props.notice.text}
    </Text>
  );
}
