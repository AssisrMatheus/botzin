// spec: docs/specs/ui/classic-menu.md#login-screen
// Pure presentational dot-matrix guest glyph (a person bust) in the style of the room Share icon.
import { For } from 'solid-js';

/**
 * Dot centres of the bust on the share glyph's 18-unit grid (pitch 2, centre at 1 + 2 * index): a round head over a
 * gap for the neck, then widening shoulders.
 */
const GUEST_DOTS: readonly (readonly [number, number])[] = [
  [7, 1],
  [9, 1],
  [11, 1],
  [5, 3],
  [7, 3],
  [9, 3],
  [11, 3],
  [13, 3],
  [5, 5],
  [7, 5],
  [9, 5],
  [11, 5],
  [13, 5],
  [7, 7],
  [9, 7],
  [11, 7],
  [5, 11],
  [7, 11],
  [9, 11],
  [11, 11],
  [13, 11],
  [3, 13],
  [5, 13],
  [7, 13],
  [9, 13],
  [11, 13],
  [13, 13],
  [15, 13],
  [1, 15],
  [3, 15],
  [5, 15],
  [7, 15],
  [9, 15],
  [11, 15],
  [13, 15],
  [15, 15],
  [17, 15],
  [1, 17],
  [3, 17],
  [5, 17],
  [7, 17],
  [9, 17],
  [11, 17],
  [13, 17],
  [15, 17],
  [17, 17]
];

/** Props of `GuestIcon`. */
export type GuestIconProps = {
  /** Extra classes for the SVG (size it here; it fills the current text colour). */
  readonly class?: string;
  /** Localized accessible name; without it the glyph is decorative. */
  readonly label?: string;
};

/**
 * Renders the dot-matrix guest glyph.
 * @param props the icon props
 * @returns the SVG
 */
export function GuestIcon(props: GuestIconProps) {
  return (
    <svg
      aria-hidden={props.label ? undefined : 'true'}
      aria-label={props.label}
      class={props.class}
      fill="currentColor"
      role={props.label ? 'img' : undefined}
      viewBox="0 0 18 18"
    >
      {props.label ? <title>{props.label}</title> : null}
      <For each={GUEST_DOTS}>
        {(dot) => <circle cx={dot[0]} cy={dot[1]} r="0.8" />}
      </For>
    </svg>
  );
}
