// spec: docs/specs/ui/hud.md#score
// Container of `Score`: each team's total from the bus state (`HudView.teamScores`, copied by the match feed). A total
// changes rarely; the element re-renders only then. In development the totals are drawn from the original's `Ozone_24`
// glyphs (`glyph-fonts.ts`, T-422).
import { Score, SCORE_DIGIT_FONT } from '@botzin/ui/hud/score';
import { untrack } from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { createBusSignal } from '../bus-signals.ts';
import { createGlyphFont } from './glyph-fonts.ts';

/**
 * Feeds the score from the bus.
 * @param props the bus
 * @param props.bus the shell's bus
 * @returns the score
 */
export const ScoreContainer = (props: { readonly bus: GameBus }) => {
  const bus = untrack(() => props.bus);
  const team1 = createBusSignal(
    bus,
    (state) => state.match?.teamScores[0] ?? 0
  );
  const team2 = createBusSignal(
    bus,
    (state) => state.match?.teamScores[1] ?? 0
  );

  const digitFont = createGlyphFont(SCORE_DIGIT_FONT);

  // `hud-score`: the MVP oracle reads each team's shown total under it (`e2e/mvp.ts` step 5, T-415).
  return (
    <Score
      data-testid="hud-score"
      digitFont={digitFont()}
      team1={team1()}
      team2={team2()}
    />
  );
};
