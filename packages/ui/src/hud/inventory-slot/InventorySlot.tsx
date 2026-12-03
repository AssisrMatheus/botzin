// spec: docs/specs/ui/hud.md#inventoryslot
import { weaponIconName } from '@botzin/design-system/atlases';
import { omit, Show, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

import { AtlasIcon } from '../../icon/AtlasIcon.tsx';
import { AtlasesContext } from '../../lib/atlases.ts';
import { Slot } from '../../slot/Slot.tsx';
import { Text } from '../../text/Text.tsx';
import { componentGeometry } from '../geometry.ts';
import {
  inventorySlotParts,
  inventorySlotRecipe
} from './inventory-slot.recipe.ts';

/** Props of `InventorySlot`. */
export type InventorySlotProps = Omit<
  ElementProps<'div'>,
  'children' | 'style'
> &
  PresetThemeProps & {
    /** The ammo on the tab (`%btn.getObject("1").setValue(%tray.ammo)`, `playGui.cs:75`); none on an empty slot. */
    readonly ammo?: number | string | undefined;
    /** The weapon's item key in the weapons atlas (`singlecannon`); none for an empty slot. */
    readonly item?: string | undefined;
    /** The slot's accessible name (the weapon's description); without one the slot is decoration. */
    readonly label?: string | undefined;
    /** The mounted weapon's slot: the lime face (`%btn.setValue(1)`, `playGui.cs:82`). */
    readonly mounted?: boolean | undefined;
    /** The slot number beside the tab (`playGui.cs:68-71`); none on an empty slot. */
    readonly number?: string | undefined;
  };

const GEOMETRY = componentGeometry('InventorySlot');

/**
 * One weapon slot of the tray: the number, the ammo tab and the picture's field. Without an item it is the empty slot
 * the bar shows where the tray has none.
 * @param props the slot's props
 * @returns the slot element
 */
export function InventorySlot(props: InventorySlotProps) {
  const atlases = useContext(AtlasesContext);
  const rest = omit(
    props,
    'ammo',
    'class',
    'item',
    'label',
    'mounted',
    'number',
    'preset',
    'theme'
  );
  /** The atlas and the picture's name, when both exist. */
  const picture = () => {
    const weapons = atlases.weapons;
    return props.item === undefined || weapons === undefined
      ? undefined
      : {
          name: weaponIconName(
            props.item,
            props.mounted === true ? 'mounted' : 'idle'
          ),
          weapons
        };
  };
  return (
    <div
      {...rest}
      aria-label={props.label}
      class={inventorySlotRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      data-mounted={props.mounted === true ? '' : undefined}
      role={props.label === undefined ? undefined : 'group'}
      style={GEOMETRY.box}
    >
      <span
        aria-hidden="true"
        class={inventorySlotParts.tab}
        style={GEOMETRY.part('tab')}
      />
      <Slot
        class={inventorySlotParts.field}
        mounted={props.mounted === true}
        style={GEOMETRY.part('field')}
      >
        <Show when={picture()}>
          {(shown) => (
            <AtlasIcon
              manifest={shown().weapons.manifest}
              name={shown().name}
              url={
                shown().weapons.urlFor?.(shown().name) ?? shown().weapons.url
              }
            />
          )}
        </Show>
      </Slot>
      <Show when={props.number}>
        {(number) => (
          <Text
            class={inventorySlotParts.number}
            role="hud-label"
            style={GEOMETRY.value('number')}
          >
            {number()}
          </Text>
        )}
      </Show>
      <Show when={props.ammo !== undefined}>
        <Text
          class={inventorySlotParts.ammo}
          data-ammo=""
          role="hud-label"
          style={GEOMETRY.value('ammo')}
        >
          {String(props.ammo)}
        </Text>
      </Show>
    </div>
  );
}
