// spec: docs/specs/ui/touch.md#art-and-motion
// The classes of the touch controls: Kenney's lineLight outline art in `--game-touch-ink`, no fill, no glow, no
// gradient, no blur, so they sit with the canvas radar's and wind arrow's line art next to the Classic metal bars. Sizes
// are CSS pixels (fingers do not scale with the frame). Every surface is a token of the `touch` group.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** Shared by every touch control: no text selection, no callout, no tap highlight, the ink colour. */
const CONTROL =
  'pointer-events-none select-none text-(--game-touch-ink) [-webkit-tap-highlight-color:transparent] [-webkit-touch-callout:none]';

/**
 * The stick and the buttons start at opacity 0 (the server's HTML and the first paint agree); their tweens
 * commit the value they end on inline.
 *
 * The floating stick: a ring base with a knob, absolutely placed. The container writes `--touch-stick-x` and
 * `--touch-stick-y` (the base's centre) on a press and the knob's `translate` while the thumb moves.
 */
export const touchStickRecipe = cva({
  base: `${CONTROL} absolute top-0 left-0 size-(--game-touch-stick-size) opacity-0 [translate:calc(var(--touch-stick-x,0px)-50%)_calc(var(--touch-stick-y,0px)-50%)]`,
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The stick's parts: the ring that fades, the base art and the knob. */
export const touchStickParts = {
  base: 'absolute inset-0 size-full',
  knob: 'absolute top-1/2 left-1/2 -mt-[calc(var(--game-touch-knob-size)/2)] -ml-[calc(var(--game-touch-knob-size)/2)] size-(--game-touch-knob-size)',
  ring: 'absolute inset-0 opacity-(--game-touch-opacity-active)'
} as const;

/**
 * The two buttons (FIRE, MENU): a wrapper that fades in and out with the turn, and a native button at idle opacity that
 * the container marks `data-pressed` while a finger holds it (opacity active, scale press, in the press duration).
 */
export const touchButtonRecipe = cva({
  base: 'group pointer-events-none absolute select-none opacity-0',
  defaultVariants: { kind: 'fire', preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    kind: {
      cancel: 'size-(--game-touch-cancel-size)',
      fire: 'size-(--game-touch-fire-size)',
      menu: 'size-(--game-touch-menu-size)'
    }
  }
});

/** The button inside the wrapper. */
export const touchButtonParts = {
  button: `${CONTROL} pointer-events-auto touch-none box-border flex size-full cursor-default items-center justify-center border-0 bg-transparent p-0 opacity-(--game-touch-opacity-idle) outline-none transition-[opacity,scale] duration-(--game-touch-duration-press) ease-(--game-touch-ease) data-pressed:scale-(--game-touch-press-scale) data-pressed:opacity-(--game-touch-opacity-active) motion-reduce:transition-[opacity] motion-reduce:data-pressed:scale-100 group-data-hidden:pointer-events-none`,
  icon: 'size-full'
} as const;

/** The rotate hint: covers its parent on the scrim, the icon over a title and a line. */
export const rotateHintRecipe = cva({
  base: 'absolute inset-0 flex select-none flex-col items-center justify-center gap-(--game-touch-gap) bg-(--game-touch-scrim) text-center text-(--game-touch-ink) [text-shadow:var(--game-touch-halo)]',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The rotate hint's parts. */
export const rotateHintParts = {
  body: 'm-0 typo-body',
  icon: 'h-(--game-touch-fire-size) w-auto',
  title: 'm-0 typo-heading'
} as const;
