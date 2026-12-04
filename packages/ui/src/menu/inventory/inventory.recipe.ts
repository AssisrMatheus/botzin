// spec: docs/specs/ui/classic-menu.md#control-layout
// Original shop and inventory geometry and font profiles from `dynamicObjectsGui.gui:130-463`,
// `avatarMenuGui.gui:133-232,623-821`, `gameLobbyGui.gui:27-55` / `gamelobby.cs:175-231`, and
// `customProfiles.cs:396-458` (`GuiBotzin02*` Ozone 9/12, `GuiBotzin03TextProfile` 04B_03 8, `GuiBotzin04*` FFF Galaxy Bold 12).
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** Presentation mode matching `BuyItemBtn`, `InventoryBtn`, and `LobbyInventoryBtn`. */
export type InventoryMode = 'avatar' | 'lobby' | 'shop';

/** Stat slot key matching `slot01` / `inv01` heart (HT), sword (ST), chip (IQ), boot (DX). */
export type InventoryStatKey = 'dx' | 'ht' | 'iq' | 'st';

/** Container classes for shop grid, avatar inventory grid, or lobby inventory list. */
export const inventoryListRecipe = cva({
  base: 'classic-list classic-inventory pointer-events-auto box-border size-full overflow-x-hidden overflow-y-auto',
  defaultVariants: { mode: 'avatar', preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    mode: {
      avatar:
        'classic-inventory--avatar grid grid-cols-[repeat(3,159px)] content-start gap-0 pl-1',
      lobby:
        'classic-inventory--lobby flex w-194 flex-col items-start gap-0 overflow-y-scroll p-0',
      shop: 'classic-inventory--shop grid grid-cols-[repeat(3,159px)] content-start gap-x-0 gap-y-1 pl-1'
    }
  }
});

/** Shop tile button (`BuyItemBtn`, 159 x 160, `dynamicObjectsGui.gui:130-249`). */
export const shopTileRecipe = cva({
  base: 'classic-row classic-shop-tile pointer-events-auto relative box-border block h-160 w-159 overflow-hidden rounded-none border-0 p-0 text-left text-game-fg-default',
  defaultVariants: { framed: false, preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    framed: {
      false:
        'inset-ring inset-ring-game-bg-backdrop bg-linear-to-b from-game-metal-streak via-game-metal-lit to-game-metal-shaded-soft shadow-game-bevel-raised outline-none hover:not-disabled:from-game-metal-lit hover:not-disabled:via-game-metal-shadow hover:not-disabled:to-game-metal-low-shadow hover:not-disabled:shadow-[inset_0_0_0_1px_var(--game-color-display-face-bright)] focus-visible:not-disabled:from-game-metal-lit focus-visible:not-disabled:via-game-metal-shadow focus-visible:not-disabled:to-game-metal-low-shadow focus-visible:not-disabled:shadow-[inset_0_0_0_1px_var(--game-color-display-face-bright)] aria-pressed:from-game-metal-shadow aria-pressed:via-game-metal-low-shadow aria-pressed:to-game-divider aria-pressed:text-game-fg-default aria-pressed:shadow-[inset_0_0_0_2px_var(--game-color-display-face-lobby)] disabled:opacity-50 disabled:grayscale-50',
      true: 'bg-(image:--shop-normal) bg-size-[100%_100%] bg-no-repeat hover:not-disabled:bg-(image:--shop-hover) active:not-disabled:bg-(image:--shop-down) aria-pressed:not-disabled:bg-(image:--shop-down) focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-game-display-rim'
    }
  }
});

/** Shop tile portrait well (`83 x 83`, `dynamicObjectsGui.gui:145-157`). */
export const shopIconWellRecipe = cva({
  base: 'classic-shop-icon-well pointer-events-none absolute top-6 left-5 box-border grid size-83 place-items-center overflow-hidden border border-solid border-game-divider bg-game-slot',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Shop tile portrait image (`81 x 81`). */
export const shopIconRecipe = cva({
  base: 'classic-shop-icon pointer-events-none block size-81 object-contain',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Shop tile blue stats plate (`36 x 83`). */
export const shopStatsPlateRecipe = cva({
  base: 'classic-shop-stats-plate pointer-events-none absolute top-6 left-117 box-border h-83 w-36 border border-solid border-game-control-edge-active bg-game-display-face-lobby',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Shop tile circular stat badge (`17 x 17`). */
export const shopStatBadgeRecipe = cva({
  base: 'classic-shop-stat-badge pointer-events-none absolute left-95 box-border grid size-17 place-items-center rounded-full border border-solid border-game-bg-backdrop bg-radial-[at_35%_30%] from-game-frame-line to-game-metal-shadow',
  defaultVariants: { preset: 'classic', stat: 'ht', theme: 'original' },
  variants: {
    ...baseVariants,
    stat: {
      dx: 'classic-shop-stat-badge--dx top-71',
      ht: 'classic-shop-stat-badge--ht top-7',
      iq: 'classic-shop-stat-badge--iq top-50',
      st: 'classic-shop-stat-badge--st top-28'
    }
  }
});

/** Shop tile stat numeric readout (`GuiBotzin04TextProfile`: FFF Galaxy Bold 12, right, `dynamicObjectsGui.gui:171-222`). */
export const shopStatValueRecipe = cva({
  base: 'classic-shop-stat-value pointer-events-none absolute left-123 h-12 w-24 overflow-visible text-right typo-hud-weapon-name whitespace-nowrap text-game-fg-default',
  defaultVariants: { preset: 'classic', stat: 'ht', theme: 'original' },
  variants: {
    ...baseVariants,
    stat: {
      dx: 'classic-shop-stat-value--dx top-74',
      ht: 'classic-shop-stat-value--ht top-10',
      iq: 'classic-shop-stat-value--iq top-53',
      st: 'classic-shop-stat-value--st top-31'
    }
  }
});

/** Shop tile lower blue info plate (`148 x 60`). */
export const shopInfoRecipe = cva({
  base: 'classic-shop-info pointer-events-none absolute top-94 left-5 box-border h-60 w-148 border border-solid border-game-control-edge-active bg-game-display-face-lobby',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Shop tile centered item name (`GuiBotzin02aCenterTextProfile`: Ozone 12 regular, centered, `dynamicObjectsGui.gui:158-170`). */
export const shopNameRecipe = cva({
  base: 'classic-shop-name pointer-events-none absolute top-99 left-9 flex h-30 w-139 items-center justify-center overflow-hidden text-center font-game-menu-value text-[12px] leading-[1.1] font-normal break-words text-game-fg-default',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Shop tile horizontal rule above payload/price (`138 x 1`). */
export const shopDividerRecipe = cva({
  base: 'classic-shop-divider pointer-events-none absolute top-129 left-10 h-1 w-138 bg-game-rule',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Shop tile payload caption (`GuiBotzin04LeftTextProfile`: FFF Galaxy Bold 12, left, `dynamicObjectsGui.gui:236-248`). */
export const shopPayloadRecipe = cva({
  base: 'classic-shop-payload pointer-events-none absolute top-138 left-10 h-12 w-22 overflow-hidden text-left typo-hud-weapon-name whitespace-nowrap text-game-fg-default',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Shop tile price caption (`GuiBotzin04RightTextProfile`: FFF Galaxy Bold 12, right, `dynamicObjectsGui.gui:223-235`). */
export const shopPriceRecipe = cva({
  base: 'classic-shop-price pointer-events-none absolute top-138 left-38 h-12 w-108 overflow-hidden text-right typo-hud-weapon-name text-ellipsis whitespace-nowrap text-game-fg-default',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Inventory row button (`InventoryBtn` 159 x 51 and `LobbyInventoryBtn` 174 x 51, `dynamicObjectsGui.gui:250-463`). */
export const inventoryRowRecipe = cva({
  base: 'classic-row classic-inv-row group pointer-events-auto relative box-border block h-51 flex-[0_0_51px] overflow-hidden rounded-none border-0 inset-ring inset-ring-game-bg-backdrop bg-linear-to-b from-game-metal-streak via-game-metal-lit-soft to-game-metal-shaded p-0 text-left text-game-fg-default shadow-game-bevel-raised outline-none hover:not-disabled:shadow-[inset_0_0_0_1px_var(--game-color-fg-inverse),inset_0_0_0_2px_var(--game-color-display-face-lobby)] focus-visible:not-disabled:shadow-[inset_0_0_0_1px_var(--game-color-fg-inverse),inset_0_0_0_2px_var(--game-color-display-face-lobby)] aria-pressed:text-game-fg-default aria-pressed:shadow-[inset_0_0_0_1px_var(--game-color-display-ring-active-bottom-1)] data-[gen-mismatch=true]:opacity-50 data-[gen-mismatch=true]:grayscale-45 disabled:opacity-50 disabled:grayscale-45',
  defaultVariants: { mode: 'avatar', preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    mode: {
      avatar:
        'classic-inv-row--avatar w-159 aria-pressed:shadow-[inset_0_0_0_2px_var(--game-color-fg-chat)]',
      lobby: 'classic-inv-row--lobby w-174'
    }
  }
});

/** Left active/equipped indicator strip inside an inventory row. */
export const inventoryStripRecipe = cva({
  base: 'classic-inv-strip pointer-events-none absolute top-4 box-border flex h-41 items-center justify-center overflow-hidden border border-solid border-game-display-ring-active-bottom-1 bg-linear-to-b from-game-display-ring-active-bottom-2 to-game-display-ring-active-bottom-1 group-data-[equipped=true]:border-game-display-ring-active-bottom-2 group-data-[equipped=true]:from-game-fg-accent-soft group-data-[equipped=true]:to-game-display-face-active',
  defaultVariants: { mode: 'avatar', preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    mode: {
      avatar: 'left-3 w-10',
      lobby: 'left-4 w-11'
    }
  }
});

/** Vertical rotated text inside an equipped strip (`04B_03` pixel label). */
export const inventoryStripLabelRecipe = cva({
  base: 'classic-inv-strip-label rotate-180 font-game-hud-label text-[7px] leading-none font-normal tracking-[0.2px] whitespace-nowrap text-game-fg-default [writing-mode:vertical-rl]',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Inventory row portrait well (`40 x 40`, `dynamicObjectsGui.gui:343-355,450-462`). */
export const inventoryIconWellRecipe = cva({
  base: 'classic-inv-icon-well pointer-events-none absolute box-border grid size-40 place-items-center overflow-hidden border border-solid border-game-divider bg-game-slot',
  defaultVariants: { mode: 'avatar', preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    mode: {
      avatar: 'top-4 left-16',
      lobby: 'top-5 left-20'
    }
  }
});

/** Inventory row portrait image (`38 x 38`). */
export const inventoryIconRecipe = cva({
  base: 'classic-inv-icon pointer-events-none block size-38 object-contain',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Inventory row info plate (azure idle, lime equipped). */
export const inventoryPlateRecipe = cva({
  base: 'classic-inv-plate pointer-events-none absolute top-4 box-border h-41 border border-solid border-game-control-edge-active bg-game-display-face-lobby group-data-[equipped=true]:border-game-display-ring-active-bottom-2 group-data-[equipped=true]:bg-linear-to-b group-data-[equipped=true]:from-game-display-face-active group-data-[equipped=true]:to-game-fg-accent-soft',
  defaultVariants: { mode: 'avatar', preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    mode: {
      avatar: 'left-60 w-95',
      lobby: 'left-65 w-105'
    }
  }
});

/** Inventory row divider below the item name. */
export const inventoryDividerRecipe = cva({
  base: 'classic-inv-divider pointer-events-none absolute top-20 h-1 bg-game-rule',
  defaultVariants: { mode: 'avatar', preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    mode: {
      avatar: 'left-64 w-87',
      lobby: 'left-69 w-97'
    }
  }
});

/** Inventory row item name (`GuiBotzin02CenterTextProfile`: Ozone 9 regular, centered, `dynamicObjectsGui.gui:265-277,372-384`). */
export const inventoryNameRecipe = cva({
  base: 'classic-inv-name pointer-events-none absolute top-8 overflow-hidden text-center font-game-menu-value text-[9px] leading-none font-normal text-ellipsis whitespace-nowrap text-game-fg-default',
  defaultVariants: { mode: 'avatar', preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    mode: {
      avatar: 'left-65 h-10 w-88',
      lobby: 'left-70 h-11 w-93'
    }
  }
});

/** Inventory row category caption (`GuiBotzin02LeftTextProfile`: Ozone 9 regular, left, `dynamicObjectsGui.gui:278-290,385-397`). */
export const inventoryTypeRecipe = cva({
  base: 'classic-inv-type pointer-events-none absolute overflow-hidden text-left font-game-menu-value text-[9px] leading-none font-normal text-ellipsis whitespace-nowrap text-game-fg-default',
  defaultVariants: { mode: 'avatar', preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    mode: {
      avatar: 'top-23 left-65 h-9 w-88',
      lobby: 'top-22 left-70 h-9 w-93'
    }
  }
});

/** Inventory row stat value (`GuiBotzin03TextProfile`: 04B_03 8 regular, `dynamicObjectsGui.gui:291-342,398-449`). */
export const inventoryStatRecipe = cva({
  base: 'classic-inv-stat pointer-events-none absolute block w-13 text-left typo-hud-label leading-[8px] whitespace-nowrap text-game-fg-default [&>.classic-stat-pip]:absolute [&>.classic-stat-pip]:top-1 [&>.classic-stat-pip]:-left-7',
  compoundVariants: [
    { class: 'left-75', mode: 'avatar', stat: 'ht' },
    { class: 'left-95', mode: 'avatar', stat: 'st' },
    { class: 'left-118', mode: 'avatar', stat: 'iq' },
    { class: 'left-137', mode: 'avatar', stat: 'dx' },
    { class: 'left-79', mode: 'lobby', stat: 'ht' },
    { class: 'left-103', mode: 'lobby', stat: 'st' },
    { class: 'left-127', mode: 'lobby', stat: 'iq' },
    { class: 'left-151', mode: 'lobby', stat: 'dx' }
  ],
  defaultVariants: {
    mode: 'avatar',
    preset: 'classic',
    stat: 'ht',
    theme: 'original'
  },
  variants: {
    ...baseVariants,
    mode: {
      avatar: 'top-34 h-8',
      lobby: 'top-33 h-9'
    },
    stat: {
      dx: 'classic-inv-stat--dx',
      ht: 'classic-inv-stat--ht',
      iq: 'classic-inv-stat--iq',
      st: 'classic-inv-stat--st'
    }
  }
});

/** Color-coded stat pip matching `slot01` / `inv01` heart (HT), sword (ST), chip (IQ), boot (DX). */
export const inventoryStatPipRecipe = cva({
  base: 'classic-stat-pip box-border inline-block size-6 flex-[0_0_6px] rounded-full border border-solid border-game-display-tick',
  defaultVariants: { preset: 'classic', stat: 'ht', theme: 'original' },
  variants: {
    ...baseVariants,
    stat: {
      dx: 'classic-stat-pip--dx bg-game-charge-mid',
      ht: 'classic-stat-pip--ht bg-game-team-1',
      iq: 'classic-stat-pip--iq bg-game-display-face-meter',
      st: 'classic-stat-pip--st bg-game-charge-low'
    }
  }
});
