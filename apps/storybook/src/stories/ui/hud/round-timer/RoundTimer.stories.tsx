// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/hud.md#roundtimer
import { ROUND_TIMER_DIGIT_FONT, RoundTimer } from '@botzin/ui/hud/round-timer';

import preview from '#storybook/preview';

import {
  digitFontLoader,
  loadedDigitFont
} from '../../../../preview/glyph-fonts.ts';
import { WithPlaceholderAtlases } from '../../../support.tsx';

const meta = preview.meta({
  args: { clock: { remainingMs: 0, running: false } },
  argTypes: { clock: { control: 'object' } },
  component: RoundTimer,
  // T-422, T-427: the original's `Ozone_38` digits by default (the `glyphs` global starts at `original`), from the glyph
  // atlas in the app's `public/assets/`; vector text without it.
  loaders: [digitFontLoader(ROUND_TIMER_DIGIT_FONT)],
  /** Draws the timer with the placeholder stopwatch icon. */
  render: (args, context) => (
    <WithPlaceholderAtlases>
      <RoundTimer digitFont={loadedDigitFont(context.loaded)} {...args} />
    </WithPlaceholderAtlases>
  ),
  title: 'HUD/RoundTimer'
});

/** No turn runs: `00` (parity `round-timer-frame`). */
export const Idle = meta.story({
  args: { clock: { remainingMs: 0, running: false } }
});

/** Held at 15 s, as `work/t-417/frames/hud-dressed.png` (parity `round-timer-dressed`). */
export const Fifteen = meta.story({
  args: { clock: { remainingMs: 15_000, running: false } }
});

/** A running 30 s turn: it counts down on its own, linearly, and holds at 00. Tagged out of snapshots: it moves. */
export const Running = meta.story({
  args: { clock: { remainingMs: 30_000, running: true } },
  tags: ['no-snapshot']
});

/** The turn not running, on the PT-BR bar (parity `round-timer-frame-pt-br`). */
export const IdlePtBr = meta.story({
  args: { clock: { remainingMs: 0, running: false } },
  globals: { locale: 'pt-BR' }
});
