# T-486 Playable bot roster

- **Goal** G1 and G2, the original playable bot models and behavior.
- **Oracle** Compare each registered bot with its original item row, inherited PlayerData, DTS and constructor DSQs. Run mixed-client matches through the normal WASM setup, verify the selected models, animation and audio assignments, and exercise rollback and restart. A fresh validator checks the integrated tree.

## Evidence

The ten playable entries are registered in `originals/scripts/decompiled/base/main.cs:672–682`. Bot07Shape has a PlayerData definition in `base/server/player.cs:775–778` and no bot item registration.

## Attempt log

- 2026-11-21. The main loop traced the two-client setup and added roster selection. Three isolated Codex workers are recovering the content, simulation and presentation paths. The original assigns one bot class per client, including clients that control two bodies.
- 2026-11-21. The registry has eight first-generation and two second-generation entries. The asset build recovered all 266 constructor aliases, ten sound dependencies per bot and two authored G2 break-apart shapes. The renderer worker passed 328 focused checks. The simulation worker compared all ten muzzle rigs and checked a mixed-client match across 300 rollback hashes. Integration and independent validation are pending.

- 2026-11-21. All ten compressed models ran in five mixed-class GPU matches. Both G2 shapes broke into their authored pieces and restart released every piece. Independent review caught copied armor heights and two incorrect debris fields. A second review passed both corrections, including 44 focused checks.
- 2026-11-21. A concurrent logging test enabled the process-wide logger while the rollback test was measuring allocations. Both tests now use the existing diagnostics mutex. All 376 native simulation tests passed, with four ignored. Each wrapper added zero allocations beyond its decoders across 3,000 measured rounds.

- Owner follow-up, 2026-11-21. Bot07 joins the ten shop bots as an additional G1 selection. The imported pack changes only by the new Bot07 definition. Its 27 constructor aliases and lobby root match the assets. An RTX 3070 match loaded two Bot07 and two Bot12 bodies and their distinct model URLs.
