// spec: docs/specs/ui/pre-match.md#components-and-entries
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** Right-sliding settings drawer panel. */
export const lobbySettingsDrawerRecipe = cva({
  base: [
    '[--spacing:0.25rem] pointer-events-auto fixed top-0 right-0 bottom-0 z-(--game-z-hud-dialog) flex w-[min(92vw,24rem)] flex-col',
    'border-l border-game-frame-line/40 bg-game-bg-backdrop-deep/95 text-game-fg-inverse',
    'shadow-2xl shadow-game-rule/60 transition-transform duration-250 ease-pui-out-quint',
    'data-starting-style:translate-x-full data-ending-style:translate-x-full',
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

/** Sub-part classes for `LobbySettingsDrawer`. */
export const lobbySettingsDrawerParts = {
  backdrop: [
    'pointer-events-auto fixed inset-0 z-(--game-z-menu) bg-game-bg-scrim backdrop-blur-sm',
    'transition-opacity duration-200 ease-pui-out-quint',
    'data-starting-style:opacity-0 data-ending-style:opacity-0',
    'motion-reduce:transition-none'
  ].join(' '),
  body: 'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 sm:p-6',
  close: [
    'inline-flex size-10 shrink-0 items-center justify-center rounded-game-panel',
    'border border-game-frame-line/40 bg-game-bg-scrim text-game-fg-inverse',
    'transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  dialogTrigger: [
    '[--spacing:0.25rem] inline-flex min-h-10 min-w-10 items-center justify-center gap-2 rounded-game-panel border border-game-frame-line/35 px-2.5',
    'bg-game-bg-scrim text-game-fg-inverse typo-heading transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2',
    'focus-visible:outline-game-charge-low motion-reduce:transition-none'
  ].join(' '),
  done: [
    'inline-flex h-9 items-center justify-center rounded-game-panel px-4',
    'border border-game-rule bg-game-charge-low text-game-fg-default shadow-game-bevel-raised',
    'typo-heading uppercase transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:opacity-95 active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-fg-inverse',
    'motion-reduce:transition-none'
  ].join(' '),
  footer:
    'flex items-center justify-end border-t border-game-frame-line/25 bg-game-bg-scrim px-4 py-3 sm:px-6',
  header: [
    'flex items-center justify-between gap-3 border-b border-game-frame-line/25 px-4 py-3 sm:px-6',
    'border-s-4 border-s-game-charge-low bg-linear-to-r from-game-display-face-deep/40 to-game-bg-backdrop-deep/25'
  ].join(' '),
  qualityButton: [
    'inline-flex min-h-10 flex-1 items-center justify-center rounded-game-panel border border-game-frame-line/35 px-2',
    'bg-game-bg-scrim text-game-fg-inverse typo-hud-label-strong uppercase',
    'transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97]',
    'data-pressed:border-game-charge-low data-pressed:bg-game-display-face-deep/50 data-pressed:text-game-charge-low',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  row: 'flex items-center justify-between gap-3',
  section:
    'flex flex-col gap-4 rounded-lg border border-game-frame-line/25 bg-game-bg-scrim p-4',
  sectionTitle:
    'border-b border-game-frame-line/25 pb-2 text-game-fg-inverse typo-heading font-bold uppercase',
  sliderControl: 'relative flex h-6 w-full cursor-pointer items-center',
  sliderIndicator:
    'absolute top-0 bottom-0 left-0 rounded-game-round bg-game-charge-low',
  sliderThumb: [
    'absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-game-round',
    'border border-game-rule bg-(image:--game-gradient-button-face) shadow-game-bevel-raised',
    'has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-game-charge-low'
  ].join(' '),
  sliderTrack: 'relative h-1.5 w-full rounded-game-round bg-game-frame-line/35',
  sliderValue: 'text-game-fg-chat typo-heading tabular-nums',
  switchRoot: [
    'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-game-round p-0.5',
    'border border-game-frame-line bg-game-bg-scrim transition-colors duration-150 ease-pui-out-quint',
    'data-checked:border-game-charge-low data-checked:bg-game-display-face-deep',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  switchThumb: [
    'block h-4.5 w-4.5 rounded-game-round bg-game-metal-lit shadow-game-bevel-raised',
    'transition-transform duration-150 ease-pui-out-quint',
    'data-checked:translate-x-5 data-checked:bg-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  title:
    'text-game-fg-inverse typo-heading text-xl font-bold tracking-wide uppercase sm:text-2xl'
} as const;
