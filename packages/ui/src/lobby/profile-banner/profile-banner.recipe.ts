// spec: docs/specs/ui/pre-match.md#components-and-entries
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** Lower-left profile banner + invite trigger container. */
export const lobbyProfileBannerRecipe = cva({
  base: '[--spacing:0.25rem] pointer-events-auto flex min-w-0 max-w-full flex-wrap items-end gap-2',
  defaultVariants: {
    preset: 'classic',
    theme: 'original'
  },
  variants: {
    ...baseVariants
  }
});

/** Sub-part classes for `LobbyProfileBanner`. */
export const lobbyProfileBannerParts = {
  actionHint:
    'shrink-0 text-game-fg-inverse/75 typo-heading text-xs uppercase group-hover:text-game-charge-low',
  inviteButton: [
    'inline-flex min-h-11 items-center gap-2 rounded-lg border border-game-frame-line/35 px-3.5',
    'bg-game-bg-backdrop-deep/85 text-game-fg-inverse backdrop-blur-sm',
    'typo-heading uppercase transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'data-disabled:text-game-fg-interactive-inactive data-disabled:opacity-60',
    'motion-reduce:transition-none'
  ].join(' '),
  meta: 'flex flex-wrap items-center gap-x-3 gap-y-0.5 text-game-fg-inverse/75 typo-body text-xs tabular-nums',
  nickname:
    'truncate text-game-fg-inverse typo-heading text-lg font-bold tracking-wide',
  partyChip: [
    'inline-flex items-center gap-1 rounded-game-panel border border-game-frame-line',
    'bg-game-bg-scrim px-2 py-0.5 text-game-fg-inverse typo-hud-label'
  ].join(' '),
  partyRow: 'flex flex-wrap items-center gap-1.5',
  plate: [
    'group flex min-h-14 w-full min-w-0 items-center justify-between gap-3 rounded-lg sm:w-auto sm:max-w-80',
    'border border-game-frame-line/35 bg-game-bg-backdrop-deep/85 px-3 py-2 text-start',
    'shadow-lg shadow-game-rule/45 backdrop-blur-sm',
    'transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  rankBadge: [
    'flex h-10 min-w-10 shrink-0 items-center justify-center rounded-game-panel border border-game-display-face-light/65 px-2',
    'bg-game-display-face-deep/60 text-game-fg-inverse typo-heading font-bold tabular-nums'
  ].join(' '),
  stack: 'flex min-w-0 max-w-full flex-col gap-2'
} as const;
