// spec: docs/specs/ui/pre-match.md#components-and-entries
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** Match Modes tabbed modal dialog panel. */
export const lobbyModeDialogRecipe = cva({
  base: [
    '[--spacing:0.25rem] pointer-events-auto fixed inset-0 z-(--game-z-hud-dialog) m-auto flex h-fit max-h-[90dvh] w-[min(94vw,48rem)]',
    'flex-col overflow-hidden rounded-lg',
    'border border-game-frame-line/40 bg-game-bg-backdrop-deep/95 text-game-fg-inverse',
    'shadow-2xl shadow-game-rule/60 transition-opacity duration-200 ease-pui-out-quint',
    'data-starting-style:opacity-0',
    'data-ending-style:opacity-0',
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

/** Sub-part classes for `LobbyModeDialog`. */
export const lobbyModeDialogParts = {
  backdrop: [
    'pointer-events-auto fixed inset-0 z-(--game-z-menu) bg-game-bg-scrim backdrop-blur-sm',
    'transition-opacity duration-200 ease-pui-out-quint',
    'data-starting-style:opacity-0 data-ending-style:opacity-0',
    'motion-reduce:transition-none'
  ].join(' '),
  body: 'min-h-0 flex-1 overflow-y-auto p-4 sm:p-6',
  close: [
    'inline-flex size-10 shrink-0 items-center justify-center rounded-game-panel',
    'border border-game-frame-line/35 bg-game-bg-scrim text-game-fg-inverse',
    'transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  codeBox: [
    'flex items-center justify-between gap-2 rounded-game-panel border border-game-charge-low',
    'bg-game-display-face-deep px-3 py-2 text-game-fg-inverse shadow-game-display-rings'
  ].join(' '),
  description: 'text-game-fg-inverse/75 typo-body text-sm',
  empty:
    'rounded-game-panel border border-game-frame-line bg-game-bg-scrim px-3 py-4 text-center text-game-fg-muted typo-motd',
  error:
    'rounded-game-panel border border-game-team-1 bg-game-bg-scrim px-3 py-2 text-game-team-1 typo-motd',
  footer:
    'flex flex-wrap items-center justify-end gap-2 border-t border-game-frame-line/25 bg-game-bg-scrim px-4 py-3 sm:px-6',
  formation:
    'grid h-16 w-full max-w-36 grid-cols-[1fr_auto_1fr] items-center gap-2 sm:h-24 sm:gap-3',
  header: [
    'flex items-center justify-between gap-3 border-b border-game-frame-line/25 px-4 py-3 sm:px-6',
    'border-s-4 border-s-game-charge-low bg-linear-to-r from-game-display-face-deep/40 to-game-bg-backdrop-deep/25'
  ].join(' '),
  input: [
    'h-11 min-w-0 flex-1 rounded-game-panel border border-game-frame-line/40 px-3',
    'bg-game-bg-scrim text-game-fg-inverse typo-body uppercase tracking-wider',
    'placeholder:text-game-fg-inverse/65 placeholder:normal-case disabled:opacity-60',
    'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-game-charge-low'
  ].join(' '),
  mapCard: [
    'flex flex-col items-start gap-1 rounded-lg border border-game-frame-line/40 p-3 text-start',
    'min-w-0 bg-game-bg-scrim text-game-fg-inverse transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97]',
    'data-pressed:border-game-charge-low data-pressed:bg-game-display-face-deep/35',
    'data-disabled:opacity-50',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  mapGrid: 'grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3',
  mapImage:
    'absolute inset-0 size-full object-cover group-data-pressed:opacity-45 group-data-pressed:grayscale',
  mapPreview: [
    'relative mb-2 aspect-[8/3] w-full overflow-hidden rounded-game-panel border border-game-frame-line/25',
    'bg-game-display-face-deep/25 group-data-pressed:bg-game-team-1/20',
    '[background-image:repeating-linear-gradient(0deg,var(--color-game-frame-line)_0,transparent_1px,transparent_9px),repeating-linear-gradient(90deg,var(--color-game-frame-line)_0,transparent_1px,transparent_9px)]'
  ].join(' '),
  modeCard: [
    'flex min-w-0 flex-col items-center gap-2 rounded-lg border border-game-frame-line/40 px-2 pt-2 pb-3 sm:px-4 sm:pt-3 sm:pb-4',
    'bg-linear-to-b from-game-display-face-deep/35 to-game-bg-scrim text-game-fg-inverse transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97]',
    'data-pressed:border-game-charge-low data-pressed:from-game-display-face-deep/70 data-pressed:text-game-charge-low',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  modeGrid: 'grid grid-cols-3 gap-2 sm:gap-3',
  modeLabel: 'typo-heading text-lg font-bold sm:text-2xl',
  primaryCta: [
    'inline-flex min-h-11 items-center justify-center rounded-game-panel px-4 text-center',
    'border border-game-charge-low bg-game-charge-low text-game-fg-default',
    'typo-heading uppercase transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:opacity-95 active:scale-[0.97]',
    'data-disabled:border-game-frame-line/25 data-disabled:bg-game-bg-backdrop data-disabled:text-game-fg-inverse/60',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-fg-inverse',
    'motion-reduce:transition-none'
  ].join(' '),
  secondaryCta: [
    'inline-flex min-h-11 items-center justify-center rounded-game-panel px-4 text-center',
    'border border-game-frame-line/40 bg-game-bg-scrim text-game-fg-inverse',
    'typo-heading uppercase transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97]',
    'data-disabled:text-game-fg-interactive-inactive data-disabled:opacity-60',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  tab: [
    'inline-flex min-h-11 min-w-0 flex-1 items-center justify-center rounded-game-panel px-1.5 py-1.5 text-center sm:px-3',
    'border border-game-frame-line/25 bg-game-bg-scrim text-game-fg-inverse typo-body text-xs font-bold uppercase sm:text-sm',
    'transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97]',
    'data-selected:border-game-charge-low data-selected:bg-game-display-face-deep/50 data-selected:text-game-charge-low',
    'data-pressed:border-game-charge-low data-pressed:bg-game-display-face-deep/50 data-pressed:text-game-charge-low',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  tabList: 'flex items-stretch gap-1.5 sm:gap-2',
  teamDivider: 'h-9 w-px bg-game-frame-line/45 sm:h-14',
  teamRed:
    'flex flex-col items-center justify-center gap-1 text-game-team-1 sm:gap-1.5',
  teamSlot:
    'block h-3 w-full max-w-6 skew-x-[-12deg] rounded-xs border border-current bg-current/30 sm:h-4 sm:max-w-9',
  teamWhite:
    'flex flex-col items-center justify-center gap-1 text-game-team-2 sm:gap-1.5',
  title:
    'text-game-fg-inverse typo-heading text-xl font-bold tracking-wide uppercase sm:text-2xl',
  vetoCard: [
    'group flex min-w-0 flex-col items-start gap-1 rounded-lg border border-game-frame-line/40 bg-game-bg-scrim p-3 text-start text-game-fg-inverse',
    'transition-[transform,opacity] duration-150 ease-pui-out-quint hover:border-game-charge-low active:scale-[0.97]',
    'data-pressed:border-game-team-1 data-pressed:bg-game-bg-backdrop data-disabled:opacity-50',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low motion-reduce:transition-none'
  ].join(' '),
  vetoLabel:
    'rounded-game-panel bg-game-bg-scrim px-1.5 py-0.5 text-game-fg-inverse typo-hud-label-strong uppercase'
} as const;
