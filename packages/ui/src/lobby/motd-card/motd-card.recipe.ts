// spec: docs/specs/ui/pre-match.md#components-and-entries
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** Upper-left MOTD card over the transparent 3D lineup. */
export const lobbyMotdCardRecipe = cva({
  base: [
    '[--spacing:0.25rem] pointer-events-auto relative flex w-full max-w-80 flex-col overflow-hidden',
    'rounded-lg border border-game-frame-line/35 bg-game-bg-backdrop-deep/85',
    'shadow-lg shadow-game-rule/45 backdrop-blur-sm'
  ].join(' '),
  defaultVariants: {
    preset: 'classic',
    theme: 'original'
  },
  variants: {
    ...baseVariants
  }
});

/** Sub-part classes for `LobbyMotdCard`. */
export const lobbyMotdCardParts = {
  body: 'px-3 py-2.5 text-game-fg-inverse typo-motd leading-snug whitespace-pre-line',
  dismiss: [
    'inline-flex size-7 shrink-0 items-center justify-center rounded-game-panel',
    'text-game-fg-inverse transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:text-game-charge-low active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  header: [
    'flex items-center justify-between gap-2 border-b border-game-frame-line/25 px-3 py-1.5',
    'bg-game-display-face-deep/35'
  ].join(' '),
  title: 'truncate text-game-fg-inverse typo-heading text-xs uppercase'
} as const;
