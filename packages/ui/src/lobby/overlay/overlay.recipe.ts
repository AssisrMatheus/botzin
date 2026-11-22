// spec: docs/specs/ui/pre-match.md#layout
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** Full transparent landing overlay over the async WebGPU lineup; centre stays open and non-blocking. */
export const lobbyOverlayRecipe = cva({
  base: [
    '[--spacing:0.25rem] pointer-events-none relative grid min-h-dvh w-full grid-rows-[auto_1fr_auto] gap-4 p-4 sm:p-7 lg:p-8',
    'bg-linear-to-t from-game-bg-backdrop-deep/85 via-transparent via-40% to-game-bg-backdrop-deep/40'
  ].join(' '),
  defaultVariants: {
    preset: 'classic',
    theme: 'original'
  },
  variants: {
    ...baseVariants
  }
});

/** Sub-part classes for `LobbyOverlay`. */
export const lobbyOverlayParts = {
  bottomRow: 'flex flex-col justify-between gap-4 sm:flex-row sm:items-end',
  brand: [
    'inline-flex w-fit -skew-x-6 items-center rounded-game-panel border border-game-frame-line/55 border-s-4 border-s-game-team-1 px-4 py-2 sm:px-6',
    'bg-game-metal [background-image:var(--game-pattern-brushed)] shadow-lg shadow-game-rule/50'
  ].join(' '),
  brandMark:
    'text-game-fg-default typo-heading text-xl font-black tracking-wider uppercase italic sm:text-3xl',
  bulletin: 'max-sm:col-span-2 max-sm:row-start-2',
  center: 'pointer-events-none min-h-20 sm:min-h-32',
  invites: 'max-sm:col-span-2 max-sm:row-start-3 max-sm:justify-self-end',
  settingsButton: [
    'pointer-events-auto inline-flex min-h-11 items-center gap-2 rounded-lg border border-game-frame-line/35 px-4 max-sm:col-start-2 max-sm:row-start-1',
    'bg-game-bg-backdrop-deep/80 text-game-fg-inverse backdrop-blur-sm',
    'typo-heading uppercase transition-[transform,opacity] duration-150 ease-pui-out-quint',
    'hover:border-game-charge-low active:scale-[0.97]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-charge-low',
    'motion-reduce:transition-none'
  ].join(' '),
  topLeft: 'contents sm:flex sm:flex-col sm:items-start sm:gap-2.5',
  topRight: 'contents sm:flex sm:flex-col sm:items-end sm:gap-2.5',
  topRow:
    'grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-3 sm:flex sm:justify-between'
} as const;
