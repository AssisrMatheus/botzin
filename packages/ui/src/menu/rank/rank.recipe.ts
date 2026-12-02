// spec: docs/specs/ui/classic-menu.md#rank
// The Rank screen's two halves inside the 764 x 358 slot of the old Help list (`helpMenuGui.gui`), built from the
// same display-panel tokens as the lobby's sandbox panel, so the screen reads as one family with the menu around it.
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** Height of one ranking row in layout units; the virtualizer and the skeleton rows share it. */
export const RANK_ROW_HEIGHT = 32;

/** The whole board: the standing on the left, the full-height list on the right. */
export const rankBoardRecipe = cva({
  base: 'classic-rank pointer-events-auto grid h-358 w-764 grid-cols-[1fr_372px] gap-16 font-game-heading text-[12px] leading-none font-bold text-game-fg-default',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Left half: self badge, next badge, and the reserved hover-card slot. */
export const rankStandingRecipe = cva({
  base: 'classic-rank-standing relative flex min-h-0 flex-col gap-14',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The self panel: the large badge and the position, name and points beside it. */
export const rankSelfRecipe = cva({
  base: 'classic-rank-self grid min-h-0 flex-1 grid-cols-[104px_1fr] items-center gap-16 border-2 border-game-display-rim bg-game-display-face px-16 py-12 [border-style:ridge]',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** A patente badge enlarged from its 13 x 34 art by whole steps, so the pixels stay square. */
export const rankBadgeRecipe = cva({
  base: 'classic-rank-badge pointer-events-none block shrink-0 [image-rendering:pixelated]',
  defaultVariants: { preset: 'classic', size: 'large', theme: 'original' },
  variants: {
    ...baseVariants,
    size: {
      large: 'h-136 w-52',
      medium: 'h-68 w-26',
      small: 'h-34 w-13'
    }
  }
});

/** Position, name and points beside the large badge. */
export const rankFactsRecipe = cva({
  base: 'classic-rank-facts grid min-w-0 gap-8',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The position: the one large number of the screen. */
export const rankPositionRecipe = cva({
  base: 'classic-rank-position truncate font-game-menu-value text-[44px] leading-[44px] font-normal',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The self name. */
export const rankNameRecipe = cva({
  base: 'classic-rank-name truncate text-[16px] leading-[20px]',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The points line. */
export const rankPointsRecipe = cva({
  base: 'classic-rank-points truncate text-[12px] leading-[16px] text-game-fg-accent',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The next badge strip under the self panel. */
export const rankNextRecipe = cva({
  base: 'classic-rank-next flex h-84 shrink-0 items-center gap-14 border-2 border-game-display-rim bg-game-display-face-deep px-16 [border-style:ridge]',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Reserved hover-card slot: always 42 high, so showing a card moves nothing. */
export const rankCardSlotRecipe = cva({
  base: 'classic-rank-card h-42 w-163 shrink-0',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Right half: the scrolling listbox. */
export const rankListRecipe = cva({
  base: 'classic-rank-list relative h-full overflow-x-hidden overflow-y-auto overscroll-contain border-2 border-game-display-rim bg-game-display-face-deep [border-style:inset] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-game-fg-inverse',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** One ranking row, placed by the virtualizer through `translate`. */
export const rankRowRecipe = cva({
  base: 'classic-rank-row absolute top-0 left-0 grid h-32 w-full cursor-default grid-cols-[56px_1fr_auto] items-center gap-8 px-10 text-left data-[active]:bg-game-bg-list-selected data-[active]:text-game-fg-list-hover hover:bg-game-bg-list-selected hover:text-game-fg-list-hover data-[self]:text-game-fg-accent',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** A row whose page has not arrived: a quiet bar, no text to read. */
export const rankSkeletonRecipe = cva({
  base: 'classic-rank-skeleton h-8 rounded-[2px] bg-game-display-face motion-safe:animate-pulse',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** Centred status over the list: loading failed, or nobody is ranked yet. */
export const rankStatusRecipe = cva({
  base: 'classic-rank-status absolute inset-0 grid place-content-center justify-items-center gap-12 p-16 text-center text-[14px] leading-[18px]',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});
