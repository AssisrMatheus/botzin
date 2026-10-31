# T-089 attempt 2, continued (2026-10-31)

- Port: `world-fog.ts` blends fog in the encoded domain (`installFog`), adds `parseDevFogStart` and the dev `?debug&fogstart=<d>` seam, with pure tests in `world-fog.test.ts`. Haze formula unchanged.
- Original: fog-off is `SceneGraph::mFogDistance` (`+0xa0`) := 500.0 plus `mHazeArrayDirty` (`+9`) := 1; the game's `buildFogTexture` (`bin:0x5cd890`) rebuilds the cache and bitmap within 10 ms. Held camera read as the mode of 400 reads (the query is inverted in place each frame). Steering the original: the game recentres the pointer; relative `xdotool` moves work if the window stays where the game started (dy negative = up, 0.29 degrees per pixel).
- Result: far ridge f matches (0.33/0.33, 0.14/0.15, 0.75/0.75); water inconclusive; statics beyond 300 not in view. Details: `docs/research/sky-water.md` "Fog, held-camera measurement", `work/t-089/run3/provenance.md`.
- Open: independent review; a view with a static beyond 300 if wanted; the water pass's own fog. Attempts stays 2/3.
