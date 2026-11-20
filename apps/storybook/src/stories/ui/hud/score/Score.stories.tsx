// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/hud.md#score
import { Score, SCORE_DIGIT_FONT } from '@botzin/ui/hud/score';

import preview from '#storybook/preview';

import {
  digitFontLoader,
  loadedDigitFont
} from '../../../../preview/glyph-fonts.ts';
import { WithPlaceholderAtlases } from '../../../support.tsx';

const meta = preview.meta({
  args: { team1: 0, team2: 0 },
  argTypes: {
    team1: { control: { min: 0, step: 1, type: 'number' } },
    team2: { control: { min: 0, step: 1, type: 'number' } }
  },
  component: Score,
  // T-422, T-427: the original's `Ozone_24` digits by default (the `glyphs` global starts at `original`), from the glyph
  // atlas in the app's `public/assets/`; vector text without it.
  loaders: [digitFontLoader(SCORE_DIGIT_FONT)],
  /** Draws the score with the placeholder separator icon. */
  render: (args, context) => (
    <WithPlaceholderAtlases>
      <Score digitFont={loadedDigitFont(context.loaded)} {...args} />
    </WithPlaceholderAtlases>
  ),
  title: 'HUD/Score'
});

/** Match start, both totals 0: the state of the original's frame `work/t-175/a800-turn.png` (parity `score-frame`). */
export const MatchStart = meta.story({ args: { team1: 0, team2: 0 } });

/** Two-digit totals, as `work/t-417/frames/hud-dressed.png` shows them (parity `score-dressed`). */
export const Totals = meta.story({ args: { team1: 12, team2: 34 } });

/** A recoloured team keeps the original's label: change `team1`/`team2` in the toolbar to see it. */
export const LabelOverride = meta.story({
  args: { team1: 3, team1Label: 'Red', team2: 5, team2Label: 'White' }
});

/** Match start on the PT-BR bar (`/br/`, ADR 0044): the Portuguese labels where that build bakes them (parity `score-frame-pt-br`). */
export const MatchStartPtBr = meta.story({
  args: { team1: 0, team2: 0 },
  globals: { locale: 'pt-BR' }
});
