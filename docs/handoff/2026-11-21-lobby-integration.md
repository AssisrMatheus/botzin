# Pre-match lobby integration

The localized home page opens the party lobby. The menu, three.js scene, directory and match each own their loading and cleanup. The [launch guide](../specs/game/pre-match.md#running-the-lobby) covers local setup and links to the private hosting and asset instructions.

Two independent browsers entered the same private match through the game UI and showed the match HUD from their respective seats. The static build passed the English and Brazilian Portuguese landing checks. The directory tests also exercise full 1×1, 2×2 and 3×3 allocations, private reservations and bot generation compatibility. The profile currently uses guest points and rank.

Independent browser sessions reached the HUD from public and private 1×1 rooms. Independent WASM peers exercised every seat through the directory and encrypted relay. Public/private peers agreed at confirmed ticks 2600/2600 for 1×1, 999/1020 for 2×2 and 1520/1520 for 3×3. All six runs recorded zero desync.

All 67 repository test tasks passed during integration. Workspace lint passed. Root lint flagged the existing table at `docs/modern-rendering/clouds.md:1766`, and the repository format check reported existing differences outside the feature. The final lobby and map picker captures are in `work/lobby-verification/`.

Browser validation uses the dedicated lobby, relay and Astro ports in the integration checkout. Local assets and generated simulation packs are ignored by Git.
