// The Credits screen's scroll, from the original scripts. Pure.

import type { CreditsScroll } from '@botzin/ui/menu';

/**
 * How the credits list scrolls for `rowCount` rows. `createCredits` starts the first pass with
 * `creditslist.Scroll("0 -" @ creditslist.rowCount() * 20.0 + 350.0, "80", "10")` (`base/client/dynamicTexts.cs`), and
 * `creditslist::ScrollUpdate` puts the list back at the top when a pass ends and starts the next one over the same
 * distance in 50 (`base/client/ui/creditsMenuGui.gui`). The durations are seconds of `$Sim::Time`, and the motion is
 * linear (`%mix` of the elapsed time). The distance counts 20 per row although a row is 16 high (Tahoma Bold 14, cell
 * height 14 + 2), so a pass carries the last row off the top before it restarts, as the original does.
 * @param rowCount the rows in the list
 * @returns the scroll
 */
// spec: docs/specs/ui/classic-menu.md#credits
export const creditsScroll = (rowCount: number): CreditsScroll => ({
  distance: rowCount * 20 + 350,
  firstMs: 80_000,
  loopMs: 50_000
});
