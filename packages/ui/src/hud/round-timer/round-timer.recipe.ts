// spec: docs/specs/ui/hud.md#roundtimer
// RoundTimer: the top bar's last section (`top.png` 686..799 x 0..39, T-409): the turn clock's notched display, the
// stopwatch icon in the notch, the seconds and the unit. The display is the design system's one inline SVG: its rings
// and glow follow the notch, which `box-shadow` cannot do. Paint comes from the synthetic tokens of its group (`synthetic.css`).
import { GAME_COMPONENTS } from '@botzin/design-system/components';

import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** The element's classes. */
export const roundTimerRecipe = cva({
  base: 'relative box-border shrink-0 overflow-hidden select-none',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The classes of each part. */
export const roundTimerParts = {
  bar: 'absolute [--gui-bar-bg:var(--game-round-timer-bg)] [--gui-bar-bevel:var(--game-round-timer-bevel)]',
  /** The notched display: its face, three rings per side and the glow are drawn by the SVG (`ROUND_TIMER_RINGS`). */
  display: 'absolute overflow-visible',
  icon: 'absolute',
  unit: 'absolute whitespace-nowrap text-game-round-timer-unit-fg',
  value:
    'absolute flex items-center justify-end whitespace-nowrap text-game-round-timer-fg'
} as const;

/**
 * The display's outline in its own 102x33 box: the top-left 20x20 is cut for the stopwatch and the step's inner corner
 * is rounded by 7 units (`top.png` 692..793 x 3..35: the outer rings at column 692, row 3, column 793 and row 35, the
 * step's top ring at row 23 and the cut's wall at column 712, the corner from 705,23 to 712,16; T-415 fix).
 */
export const ROUND_TIMER_NOTCH_PATH = 'M20 0H102V33H0V20H13A7 7 0 0 0 20 13Z';

/** One edge ring of the notched display: the edges of the outline that face one side, at one depth. */
export type RoundTimerRing = {
  /** The ring's colour: the semantic display ring token of its side and depth. */
  readonly color: string;
  /** The edges as an SVG path in the display's box, 1 unit wide, centred half a unit inside the depth's pixel row. */
  readonly path: string;
};

/** The ring colours per side, outermost first (the box displays' `shadow-display-rings`). */
const RING_COLORS = {
  bottom: [
    'var(--game-color-display-ring-bottom-1)',
    'var(--game-color-display-ring-bottom-2)',
    'var(--game-color-display-ring-bottom-3)'
  ],
  left: [
    'var(--game-color-display-ring-left-1)',
    'var(--game-color-display-ring-left-2)',
    'var(--game-color-display-ring-left-3)'
  ],
  right: [
    'var(--game-color-display-ring-right-1)',
    'var(--game-color-display-ring-right-2)',
    'var(--game-color-display-ring-right-3)'
  ],
  top: [
    'var(--game-color-display-ring-top-1)',
    'var(--game-color-display-ring-top-2)',
    'var(--game-color-display-ring-top-3)'
  ]
} as const;

/**
 * The edges facing each side, `inset` units inside the outline: the step and its rounded corner face up, the cut's
 * wall left. The corner's inset curve keeps its centre (13,13), so its radius grows by the inset.
 * @param inset the distance from the outline to the stroke's centre
 * @returns the path per side
 */
const edges = (inset: number) => {
  const near = String(inset);
  const bottom = String(33 - inset);
  const right = String(102 - inset);
  const step = String(20 + inset);
  const radius = String(7 + inset);
  return {
    bottom: `M${near} ${bottom}H${right}`,
    left: `M${near} ${step}V${bottom}M${step} ${near}V13`,
    right: `M${right} ${near}V${bottom}`,
    top: `M${step} ${near}H${right}M${near} ${step}H13A${radius} ${radius} 0 0 0 ${step} 13`
  };
};

/**
 * The display's three rings per side, as the box displays' `shadow-display-rings` (`top.png` 692..793 x 3..35: rows 3..5
 * and 33..35, columns 692..694 and 791..793, T-415 fix): each ring a 1-unit stroke along the edges that face its side,
 * lit from the top left.
 */
export const ROUND_TIMER_RINGS: readonly RoundTimerRing[] = [
  ...[0, 1, 2].flatMap((depth) => {
    const paths = edges(depth + 0.5);
    return (['bottom', 'right', 'left', 'top'] as const).map((side) => ({
      color: RING_COLORS[side][depth] ?? RING_COLORS[side][0],
      path: paths[side]
    }));
  }),
  // ADR 0044: the well ring one unit outside the display, clear on the English bar; the PT-BR bar sinks the display
  // (dark above and left, light below and right: pt-br top.png row 2 and 36, column 794).
  ...(
    [
      ['bottom', 'var(--game-color-display-well-bottom)'],
      ['right', 'var(--game-color-display-well-right)'],
      ['left', 'var(--game-color-display-well-left)'],
      ['top', 'var(--game-color-display-well-top)']
    ] as const
  ).map(([side, color]) => ({ color, path: edges(-0.5)[side] }))
];

/**
 * The clock's text: whole seconds left, rounded up, two digits (`GuiClockHud` `format = "SS"`, `playGui.gui:200`;
 * `HYPOTHESIS` on the rounding up, as the port's earlier Classic HUD).
 * @param milliseconds the time left
 * @returns the text
 */
export const clockText = (milliseconds: number): string =>
  String(Math.max(0, Math.ceil(milliseconds / 1000))).padStart(2, '0');

/**
 * The cached font the clock draws its digits with in development (the manifest's value `glyphs`:
 * `Ozone_38`, T-422): the container loads it and passes it as `digitFont`.
 */
export const ROUND_TIMER_DIGIT_FONT: string =
  GAME_COMPONENTS.RoundTimer.values[0].glyphs;
