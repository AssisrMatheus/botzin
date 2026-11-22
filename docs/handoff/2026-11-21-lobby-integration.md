# Pre-match lobby integration

The localized home page opens the party lobby. The menu, three.js scene, directory and match each own their loading and cleanup. The [launch guide](../specs/game/pre-match.md#running-the-lobby) covers local setup and links to the private hosting and asset instructions.

Two independent browsers entered the same private match through the game UI and showed the match HUD from their respective seats. The static build passed the English and Brazilian Portuguese landing checks. The directory tests also exercise full 1×1, 2×2 and 3×3 allocations, private reservations and bot generation compatibility. The profile currently uses guest points and rank.

T-490 tracks the integrated multiplayer and repository gates. Browser validation uses the dedicated lobby, relay and Astro ports in the integration checkout. Local assets and generated simulation packs are ignored by Git.
