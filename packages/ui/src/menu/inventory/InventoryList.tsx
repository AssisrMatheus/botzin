import { For, Show } from 'solid-js';

import type { ClassValue } from '../../lib/cva.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';

// spec: docs/specs/ui/classic-menu.md#control-layout
// Pure presentational shop tiles (`BuyItemBtn`), avatar inventory tiles (`InventoryBtn`), and room inventory rows
// (`LobbyInventoryBtn`), built on ui-sdk's Button primitive and cva recipes.
import { FitLabel } from '../../text/FitLabel.tsx';
import {
  inventoryDividerRecipe,
  inventoryIconRecipe,
  inventoryIconWellRecipe,
  inventoryListRecipe,
  type InventoryMode,
  inventoryNameRecipe,
  inventoryPlateRecipe,
  inventoryRowRecipe,
  type InventoryStatKey,
  inventoryStatPipRecipe,
  inventoryStatRecipe,
  inventoryStripLabelRecipe,
  inventoryStripRecipe,
  inventoryTypeRecipe,
  shopDividerRecipe,
  shopIconRecipe,
  shopIconWellRecipe,
  shopInfoRecipe,
  shopNameRecipe,
  shopPayloadRecipe,
  shopPriceRecipe,
  shopStatBadgeRecipe,
  shopStatsPlateRecipe,
  shopStatValueRecipe,
  shopTileRecipe
} from './inventory.recipe.ts';
import { PointerHint } from './PointerHint.tsx';

/** BuyItemBtn's stat readouts in child order. */
const SHOP_STATS = ['ht', 'st', 'iq', 'dx'] as const;

/** Pure presentation data for one item tile or inventory row. */
export type InventoryItem = {
  readonly categoryLabel: string;
  readonly disabled?: boolean;
  readonly dx: number;
  readonly equipped?: boolean;
  readonly genMismatch?: boolean;
  readonly ht: number;
  readonly iconSrc: string;
  readonly id: number;
  readonly iq: number;
  readonly label: string;
  readonly payload: number;
  readonly priceText?: string;
  readonly selected?: boolean;
  readonly st: number;
  readonly tooltip?: string | undefined;
};

/** Props of the pure presentational `InventoryList`. */
export type InventoryListProps = PresetThemeProps & {
  /** Localized vertical strip text shown when an inventory row is equipped. */
  readonly activeStripText?: string;
  /** Extra classes for the outer list container. */
  readonly class?: ClassValue;
  /** Pre-filtered items to display in paint order. */
  readonly items: readonly InventoryItem[];
  /** Layout mode: 3-column shop tiles, 3-column avatar rows, or vertical lobby rows. */
  readonly mode: InventoryMode;
  /** Fired on double-click of a tile or row. */
  readonly onActivate?: (id: number) => void;
  /** Fired on click of a tile or row. */
  readonly onSelect?: (id: number) => void;
  /** Localized BuyItemBtn bitmaps shared by every shop tile. */
  readonly shopFrame?: {
    readonly down: string;
    readonly hover: string;
    readonly normal: string;
  };
};

/**
 * Renders original shop tiles (`BuyItemBtn`), avatar inventory tiles (`InventoryBtn`), or vertical room rows
 * (`LobbyInventoryBtn`) without owning catalog filtering, i18n, or WASM state.
 * @param props the inventory list props
 * @returns the styled list of interactive tiles or rows
 */
export function InventoryList(props: InventoryListProps) {
  /** Resolves the non-shop row layout mode for inventory recipes. */
  const rowMode = (): 'avatar' | 'lobby' =>
    props.mode === 'lobby' ? 'lobby' : 'avatar';

  return (
    <div
      class={inventoryListRecipe({
        class: props.class,
        mode: props.mode,
        preset: props.preset,
        theme: props.theme
      })}
      style={
        props.mode === 'shop' && props.shopFrame
          ? {
              '--shop-down': `url("${props.shopFrame.down}")`,
              '--shop-hover': `url("${props.shopFrame.hover}")`,
              '--shop-normal': `url("${props.shopFrame.normal}")`
            }
          : undefined
      }
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      data-inventory-mode={props.mode}
    >
      <For each={props.items} keyed={(item) => item.id}>
        {(item) => (
          <Show
            when={props.mode === 'shop'}
            fallback={
              <PointerHint
                hint={item().tooltip}
                aria-pressed={item().selected ? 'true' : 'false'}
                class={inventoryRowRecipe({
                  mode: rowMode(),
                  preset: props.preset,
                  theme: props.theme
                })}
                data-equipped={item().equipped ? 'true' : 'false'}
                data-gen-mismatch={item().genMismatch ? 'true' : 'false'}
                data-item-id={item().id}
                disabled={Boolean(item().disabled)}
                onClick={() => props.onSelect?.(item().id)}
                onDblClick={() => props.onActivate?.(item().id)}
              >
                <span
                  aria-hidden="true"
                  class={inventoryStripRecipe({
                    mode: rowMode(),
                    preset: props.preset,
                    theme: props.theme
                  })}
                >
                  <Show when={item().equipped}>
                    <span
                      class={inventoryStripLabelRecipe({
                        preset: props.preset,
                        theme: props.theme
                      })}
                    >
                      {props.activeStripText ?? 'active'}
                    </span>
                  </Show>
                </span>
                <span
                  aria-hidden="true"
                  class={inventoryIconWellRecipe({
                    mode: rowMode(),
                    preset: props.preset,
                    theme: props.theme
                  })}
                >
                  <img
                    decoding="async"
                    loading="lazy"
                    alt=""
                    class={inventoryIconRecipe({
                      preset: props.preset,
                      theme: props.theme
                    })}
                    draggable="false"
                    src={item().iconSrc}
                  />
                </span>
                <span
                  aria-hidden="true"
                  class={inventoryPlateRecipe({
                    mode: rowMode(),
                    preset: props.preset,
                    theme: props.theme
                  })}
                />
                <span
                  class={inventoryNameRecipe({
                    mode: rowMode(),
                    preset: props.preset,
                    theme: props.theme
                  })}
                  title={item().tooltip ? undefined : item().label}
                >
                  <FitLabel text={item().label} />
                </span>
                <span
                  aria-hidden="true"
                  class={inventoryDividerRecipe({
                    mode: rowMode(),
                    preset: props.preset,
                    theme: props.theme
                  })}
                />
                <span
                  aria-hidden="true"
                  class={inventoryTypeRecipe({
                    mode: rowMode(),
                    preset: props.preset,
                    theme: props.theme
                  })}
                >
                  <FitLabel align="left" text={item().categoryLabel} />
                </span>
                <InventoryStatSlot
                  mode={rowMode()}
                  preset={props.preset}
                  stat="ht"
                  theme={props.theme}
                  value={item().ht}
                />
                <InventoryStatSlot
                  mode={rowMode()}
                  preset={props.preset}
                  stat="st"
                  theme={props.theme}
                  value={item().st}
                />
                <InventoryStatSlot
                  mode={rowMode()}
                  preset={props.preset}
                  stat="iq"
                  theme={props.theme}
                  value={item().iq}
                />
                <InventoryStatSlot
                  mode={rowMode()}
                  preset={props.preset}
                  stat="dx"
                  theme={props.theme}
                  value={item().dx}
                />
              </PointerHint>
            }
          >
            <PointerHint
              hint={item().tooltip}
              aria-pressed={item().selected ? 'true' : 'false'}
              class={shopTileRecipe({
                framed: Boolean(props.shopFrame),
                preset: props.preset,
                theme: props.theme
              })}
              data-item-id={item().id}
              disabled={Boolean(item().disabled)}
              onClick={() => props.onSelect?.(item().id)}
              onDblClick={() => props.onActivate?.(item().id)}
            >
              <Show when={!props.shopFrame}>
                <span
                  aria-hidden="true"
                  class={shopIconWellRecipe({
                    preset: props.preset,
                    theme: props.theme
                  })}
                />
                <span
                  aria-hidden="true"
                  class={shopStatsPlateRecipe({
                    preset: props.preset,
                    theme: props.theme
                  })}
                />
                <span
                  aria-hidden="true"
                  class={shopInfoRecipe({
                    preset: props.preset,
                    theme: props.theme
                  })}
                />
                <span
                  aria-hidden="true"
                  class={shopDividerRecipe({
                    preset: props.preset,
                    theme: props.theme
                  })}
                />
              </Show>
              <img
                decoding="async"
                loading="lazy"
                alt=""
                class={shopIconRecipe({
                  class: props.shopFrame
                    ? 'absolute top-6 left-5 size-83'
                    : 'absolute top-7 left-6',
                  preset: props.preset,
                  theme: props.theme
                })}
                draggable="false"
                src={item().iconSrc}
              />
              <For each={SHOP_STATS}>
                {(stat) => (
                  <ShopStatSlot
                    badge={!props.shopFrame}
                    preset={props.preset}
                    stat={stat}
                    theme={props.theme}
                    value={item()[stat]}
                  />
                )}
              </For>
              <span
                class={shopNameRecipe({
                  preset: props.preset,
                  theme: props.theme
                })}
                title={item().tooltip ? undefined : item().label}
              >
                <FitLabel text={item().label} />
              </span>
              <span
                aria-hidden="true"
                class={shopPayloadRecipe({
                  preset: props.preset,
                  theme: props.theme
                })}
                data-field="payload"
              >
                {item().payload}
              </span>
              <span
                aria-hidden="true"
                class={shopPriceRecipe({
                  preset: props.preset,
                  theme: props.theme
                })}
                data-field="price"
              >
                {item().priceText ?? ''}
              </span>
            </PointerHint>
          </Show>
        )}
      </For>
    </div>
  );
}

/** Renders one stat value with its color-coded pip inside an inventory row. */
function InventoryStatSlot(props: {
  readonly mode: 'avatar' | 'lobby';
  readonly preset?: InventoryListProps['preset'];
  readonly stat: InventoryStatKey;
  readonly theme?: InventoryListProps['theme'];
  readonly value: number;
}) {
  return (
    <span
      aria-hidden="true"
      class={inventoryStatRecipe({
        mode: props.mode,
        preset: props.preset,
        stat: props.stat,
        theme: props.theme
      })}
      data-stat={props.stat}
    >
      <span
        aria-hidden="true"
        class={inventoryStatPipRecipe({
          preset: props.preset,
          stat: props.stat,
          theme: props.theme
        })}
      />
      <span data-stat-value>{props.value}</span>
    </span>
  );
}

/** Renders one circular stat badge and numeric readout inside a shop tile. */
function ShopStatSlot(props: {
  readonly badge: boolean;
  readonly preset?: InventoryListProps['preset'];
  readonly stat: InventoryStatKey;
  readonly theme?: InventoryListProps['theme'];
  readonly value: number;
}) {
  return (
    <>
      <Show when={props.badge}>
        <span
          aria-hidden="true"
          class={shopStatBadgeRecipe({
            preset: props.preset,
            stat: props.stat,
            theme: props.theme
          })}
        >
          <span
            class={inventoryStatPipRecipe({
              preset: props.preset,
              stat: props.stat,
              theme: props.theme
            })}
          />
        </span>
      </Show>
      <span
        aria-hidden="true"
        class={shopStatValueRecipe({
          preset: props.preset,
          stat: props.stat,
          theme: props.theme
        })}
        data-stat={props.stat}
      >
        <span data-stat-value>{props.value}</span>
      </span>
    </>
  );
}
