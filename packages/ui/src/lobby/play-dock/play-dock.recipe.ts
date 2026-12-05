// spec: docs/specs/ui/pre-match.md#components-and-entries
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** Lower-right matchmaking dock: mode summary + yellow metallic Find Match / Cancel CTA. */
export const lobbyPlayDockRecipe = cva({
  base: [
    '[--spacing:0.25rem] pointer-events-auto flex w-full flex-col gap-2 rounded-lg sm:w-72 sm:shrink-0 lg:w-80',
    'border border-game-frame-line/35 bg-game-bg-backdrop-deep/85 p-3 shadow-lg shadow-game-rule/45 backdrop-blur-sm'
  ].join(' '),
  defaultVariants: {
    preset: 'classic',
    theme: 'original'
  },
  variants: {
    ...baseVariants
  }
});

/** Sub-part classes for `LobbyPlayDock`. */
export const lobbyPlayDockParts = {
  cancelCta: [
    'inline-flex h-12 w-full items-center justify-center rounded-game-panel px-4',
    'border border-game-rule bg-(image:--game-gradient-button-face) text-game-fg-default',
    'shadow-game-bevel-raised typo-heading uppercase tracking-wider',
    'transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:text-game-fg-interactive-hover active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'data-disabled:text-game-fg-interactive-inactive data-disabled:opacity-60',
    'motion-reduce:transition-none'
  ].join(' '),
  findCta: [
    'inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-game-panel px-4',
    'border border-game-charge-low bg-game-charge-low text-game-fg-default',
    'typo-heading text-lg font-bold tracking-wider uppercase',
    'transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:opacity-95 active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-fg-inverse',
    'data-disabled:border-game-frame-line/25 data-disabled:bg-game-bg-backdrop data-disabled:text-game-fg-inverse/60',
    'motion-reduce:transition-none'
  ].join(' '),
  modeChip: [
    'inline-flex items-center rounded-game-panel px-2 py-0.5',
    'border border-game-display-face-light/60 bg-game-display-face-deep/55 text-game-fg-inverse',
    'typo-heading'
  ].join(' '),
  modeRow: [
    'flex min-h-11 w-full items-center justify-between gap-2 rounded-game-panel border border-game-frame-line/35',
    'bg-game-bg-scrim px-3 py-2 text-start text-game-fg-inverse',
    'transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'data-disabled:opacity-60 motion-reduce:transition-none'
  ].join(' '),
  queueDetail: 'wrap-break-word text-game-fg-inverse typo-motd',
  queueHeader: 'flex items-center justify-between gap-2',
  queueLink:
    'wrap-break-word text-game-fg-inverse typo-motd underline underline-offset-2 hover:text-game-fg-chat focus-visible:outline-2 focus-visible:outline-game-display-face-light',
  queuePanel: [
    'flex flex-col gap-1 rounded-game-panel border border-game-display-face-light/65',
    'bg-game-display-face-deep/50 px-3 py-2 text-game-fg-inverse'
  ].join(' '),
  queueState: 'typo-hud-label-strong uppercase text-game-fg-inverse',
  queueTimer: 'typo-digital text-game-charge-low tabular-nums'
} as const;
