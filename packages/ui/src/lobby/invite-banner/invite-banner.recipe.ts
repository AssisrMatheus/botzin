// spec: docs/specs/ui/pre-match.md#components-and-entries
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** Stack of incoming party invite banners. */
export const lobbyInviteBannerRecipe = cva({
  base: '[--spacing:0.25rem] pointer-events-auto flex w-full max-w-80 flex-col gap-2',
  defaultVariants: {
    preset: 'classic',
    theme: 'original'
  },
  variants: {
    ...baseVariants
  }
});

/** Sub-part classes for `LobbyInviteBanner`. */
export const lobbyInviteBannerParts = {
  accept: [
    'inline-flex min-h-10 flex-1 items-center justify-center rounded-game-panel px-3',
    'border border-game-charge-low bg-game-charge-low text-game-fg-default',
    'typo-heading uppercase transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:opacity-95 active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-fg-inverse',
    'motion-reduce:transition-none'
  ].join(' '),
  actions: 'flex items-center gap-2 px-3 pb-2.5',
  body: 'flex flex-col gap-0.5 px-3 py-2',
  card: [
    'flex flex-col overflow-hidden rounded-lg border border-game-frame-line/35',
    'bg-game-bg-backdrop-deep/85 shadow-lg shadow-game-rule/45 backdrop-blur-sm'
  ].join(' '),
  decline: [
    'inline-flex min-h-10 flex-1 items-center justify-center rounded-game-panel px-3',
    'border border-game-frame-line/40 bg-game-bg-scrim text-game-fg-inverse',
    'typo-heading uppercase',
    'transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  header: [
    'flex items-center justify-between gap-2 border-b border-game-frame-line/25 px-3 py-1.5',
    'bg-game-display-face-deep/35 text-game-fg-inverse'
  ].join(' '),
  meta: 'text-game-fg-chat typo-body text-xs',
  text: 'text-game-fg-inverse typo-body text-sm',
  title: 'typo-heading text-xs uppercase'
} as const;
