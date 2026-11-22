// spec: docs/specs/ui/pre-match.md#components-and-entries
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** Party invite modal dialog panel. */
export const lobbyInviteDialogRecipe = cva({
  base: [
    '[--spacing:0.25rem] pointer-events-auto fixed top-1/2 left-1/2 z-(--game-z-hud-dialog) flex max-h-[90dvh] w-[min(92vw,30rem)]',
    '-translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg',
    'border border-game-frame-line/40 bg-game-bg-backdrop-deep/95 text-game-fg-inverse',
    'shadow-2xl shadow-game-rule/60 transition-[transform,opacity] duration-200 ease-pui-out-quint',
    'data-starting-style:scale-95 data-starting-style:opacity-0',
    'data-ending-style:scale-95 data-ending-style:opacity-0',
    'motion-reduce:transition-none'
  ].join(' '),
  defaultVariants: {
    preset: 'classic',
    theme: 'original'
  },
  variants: {
    ...baseVariants
  }
});

/** Sub-part classes for `LobbyInviteDialog`. */
export const lobbyInviteDialogParts = {
  backdrop: [
    'pointer-events-auto fixed inset-0 z-(--game-z-menu) bg-game-bg-scrim backdrop-blur-sm',
    'transition-opacity duration-200 ease-pui-out-quint',
    'data-starting-style:opacity-0 data-ending-style:opacity-0',
    'motion-reduce:transition-none'
  ].join(' '),
  body: 'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4',
  close: [
    'inline-flex size-10 shrink-0 items-center justify-center rounded-game-panel',
    'border border-game-frame-line/40 bg-game-bg-scrim text-game-fg-inverse',
    'transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  description: 'text-game-fg-inverse/75 typo-body',
  empty:
    'rounded-game-panel border border-game-frame-line bg-game-bg-scrim px-3 py-4 text-center text-game-fg-muted typo-motd',
  header: [
    'flex items-center justify-between gap-3 border-b border-game-frame-line/25 px-4 py-3 sm:px-6',
    'border-s-4 border-s-game-charge-low bg-linear-to-r from-game-display-face-deep/40 to-game-bg-backdrop-deep/25'
  ].join(' '),
  input: [
    'h-9 min-w-0 flex-1 rounded-game-panel border border-game-frame-line px-3',
    'bg-game-trough text-game-fg-chat shadow-game-trough typo-body',
    'placeholder:text-game-fg-muted',
    'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-game-charge-low'
  ].join(' '),
  inviteRowButton: [
    'inline-flex h-7 shrink-0 items-center justify-center rounded-game-panel px-2.5',
    'border border-game-rule bg-game-charge-low text-game-fg-default shadow-game-bevel-raised',
    'typo-hud-label-strong uppercase transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:opacity-95 active:scale-[0.97]',
    'data-disabled:bg-game-metal-shaded data-disabled:text-game-fg-interactive-inactive data-disabled:opacity-70',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-fg-inverse',
    'motion-reduce:transition-none'
  ].join(' '),
  label: 'text-game-fg-chat typo-hud-label-strong uppercase',
  row: [
    'flex items-center justify-between gap-3 rounded-game-panel border border-game-frame-line',
    'bg-game-bg-scrim px-3 py-2'
  ].join(' '),
  sendButton: [
    'inline-flex h-9 shrink-0 items-center justify-center rounded-game-panel px-4',
    'border border-game-rule bg-game-charge-low text-game-fg-default shadow-game-bevel-raised',
    'typo-heading uppercase transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:opacity-95 active:scale-[0.97]',
    'data-disabled:bg-game-metal-shaded data-disabled:text-game-fg-interactive-inactive data-disabled:opacity-70',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-fg-inverse',
    'motion-reduce:transition-none'
  ].join(' '),
  statusTag: 'text-game-fg-muted typo-hud-label uppercase',
  title:
    'text-game-fg-inverse typo-heading text-xl font-bold tracking-wide uppercase sm:text-2xl'
} as const;
