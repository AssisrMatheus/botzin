# World-space player names

Magnified player names now blend glyph texels across one device pixel. The match still draws the original Arial 14 sheet at the same size and position. [Match HUD](../specs/game/scenes/match.md#the-hud)

On the RTX 3070, the tick-zero match readbacks at 800×600 were byte-identical before and after the change. At 1280×720, 472 pixels changed, all within the name at x=611–667 and y=264–276. The health bar and surrounding scene matched exactly. The worktree keeps the RGBA captures under `work/t-091/nameplate-*.rgba`.

The follow-up replaces the bitmap names with regular-weight vector lettering rasterised at the output resolution. The life bar draws its original logical rectangle and health steps in the same overlay. Both borders round inward by the same number of pixels. At 1280×720 the RTX capture shows a 38×5 bar, with one red row above and below three green rows. The comparison is in `work/t-091/sharp-regular-name-and-life-bar.png`.

The final 1280×720 readback (`work/t-091/vector-clear-bar.rgba`) also checks the shadow of the descending “y” in “Player”. All 38 pixels in both border rows are red, with no glyph overlap.
