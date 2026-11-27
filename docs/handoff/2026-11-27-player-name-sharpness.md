# World-space player names

Magnified player names now blend glyph texels across one device pixel. The match still draws the original Arial 14 sheet at the same size and position. [Match HUD](../specs/game/scenes/match.md#the-hud)

On the RTX 3070, the tick-zero match readbacks at 800×600 were byte-identical before and after the change. At 1280×720, 472 pixels changed, all within the name at x=611–667 and y=264–276. The health bar and surrounding scene matched exactly. The worktree keeps the RGBA captures under `work/t-091/nameplate-*.rgba`.
