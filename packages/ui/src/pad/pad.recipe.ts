// spec: docs/specs/ui/gamepad.md#focus-ring-and-press-feedback
// The classes of the menus' gamepad parts. The focus ring is drawn inside the focused control's own box (so it overlaps
// no neighbour): an outer band of the Classic hover blue (`b01_h.png`) and a hairline light edge inside it, square, no
// glow, no blur. The on-screen keyboard is a steel panel with a blue display echo line and the menus' small silver
// buttons as keys. Every value is a token of the `pad` group or a shared surface's.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/**
 * The focus ring: one fixed element the container moves onto the focused control (`translate`, `width`, `height` in CSS
 * pixels) and scales its band with the menu frame through `--pad-ring-zoom`. `data-pressed` shrinks it with the control
 * and swaps its band and edge colours, the press feedback; `data-hidden` removes it.
 */
export const padFocusRingRecipe = cva({
  base: 'pointer-events-none fixed top-0 left-0 z-(--game-pad-z-ring) box-border border-solid border-(--game-pad-focus-ink) border-[length:calc(var(--game-pad-focus-width)*var(--pad-ring-zoom,1))] shadow-[inset_0_0_0_calc(var(--game-pad-focus-edge-width)*var(--pad-ring-zoom,1))_var(--game-pad-focus-edge)] transition-[scale] duration-(--game-pad-duration-press) ease-(--game-pad-ease) data-hidden:hidden data-pressed:scale-(--game-pad-press-scale) data-pressed:border-(--game-pad-press-ink) data-pressed:shadow-[inset_0_0_0_calc(var(--game-pad-focus-edge-width)*var(--pad-ring-zoom,1))_var(--game-pad-focus-ink)] motion-reduce:transition-none motion-reduce:data-pressed:scale-100',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/**
 * The on-screen keyboard: 400 x 141 frame units (the container places it at the frame's bottom centre), a steel
 * panel over a modal scope that the pad navigation traps focus in.
 */
export const padKeyboardRecipe = cva({
  base: 'pointer-events-auto box-border flex w-400 flex-col gap-4 px-(--game-pad-keyboard-inset-x) py-(--game-pad-keyboard-inset-y) shadow-game-bevel-raised select-none',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The keyboard's parts. */
export const padKeyboardParts = {
  /** The caret after the echoed text. */
  caret: 'ml-px inline-block h-13 w-px bg-current',
  /** Done. */
  done: 'w-70 px-0 uppercase',
  /** The echo line: the field's value on a blue display, so the keyboard may cover the field. */
  echo: 'flex h-20 items-center overflow-hidden px-6 font-game-body text-(length:--game-pad-keyboard-echo-size) leading-none whitespace-pre text-game-fg-display [--gui-display-face:var(--game-pad-keyboard-echo-bg)] [--gui-display-shadow:var(--game-pad-keyboard-echo-shadow)]',
  /** A key's icon. */
  icon: 'pointer-events-none h-11 w-auto',
  /** One character key (10 per row). */
  key: 'w-(--game-pad-keyboard-key-width) px-0 normal-case',
  /** The 10 x 4 character grid. */
  keys: 'grid grid-cols-[repeat(10,var(--game-pad-keyboard-key-width))] gap-(--game-pad-keyboard-key-gap)',
  /** The space bar takes the rest of the row. */
  space: 'min-w-0 flex-1 px-0',
  /** A special key (shift, symbols, delete). */
  special: 'w-56 px-0 normal-case',
  /** The row of special keys. */
  specials: 'flex gap-(--game-pad-keyboard-key-gap)'
} as const;
