# T-035: Recover the match rules from the scripts

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** `research/game-rules.md` states, for the MVP, the turn or timer model, damage, death, win condition, round reset and score, plus the MVP content choice (one map, one bot, one weapon); every rule cites `script:<path>:<line>` into `work/scripts/decompiled/` with a quoted token, or is marked `HYPOTHESIS`; and a citation checker (a new Rust tool under `tooling/`, INV-STRUCTURE-006) reports every citation in `docs/research/*.md` resolves to a line containing its quoted token, 0 failures
- **Attempts:** 1/3
- **Depends on:** T-003 (done)

## Objective

MVP goal 2: rules as the original plays them, recovered with evidence. Start from the 72 `server/` and `weapons/`
scripts. Content: OFFLINE mode only offers bot01 (`base/main.cs:32-36`), which makes bot01 a likely MVP bot; pick the
map and weapon from what offline play loads. Runtime behaviour is confirmed later by T-005 traces.

## Notes / evidence

`research/scripts.md` (round-trip verified, T-003); `research/openmase.md`; Q5, Q6 in `research/open-questions.md`.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** Read `base/server/{game,gamelobby,server,clientConnection,missionDownload,missionLoad,player,shapeBase,radiusDamage,weapon,item,inventory,fxdata}.cs`, the 29 weapon scripts, `base/main.cs`, `base/missionList.cs` and `world_1.mis` from `work/scripts/decompiled/`; checked the console-method names and handler registration in `work/unpacked/botzin.patch.exe` with REA (`search_strings`, `xrefs`) and objdump; compared stock damage semantics with `vendor/tge14`. Wrote `docs/research/game-rules.md` and the Rust tool `tooling/cite-check` (crate `botzin-cite-check`, package `@botzin/cite-check`).
- **Oracle:** PASS. `pnpm --filter @botzin/cite-check start` printed `PASS cite-check: 399 script citations in 11 notes resolve, 0 failures (9 bin: citations not checked)`; a wrong token, a wrong line, a missing file and a `..` path each print FAIL on a scratch note. `pnpm --filter @botzin/rust-gate start negative tooling/cite-check` printed `PASS rust-gate negative: 9/9 fault checks caught, baseline clean (tooling/cite-check)`. The note states turn and timer model, damage, death, win, score, reset and MVP content, every rule cited or marked `HYPOTHESIS`.
- **Output:** `docs/research/game-rules.md`, `tooling/cite-check/`, rows in `tooling/index.md`, `docs/research/index.md`, `docs/glossary.md`; Q5 and Q6 removed from `docs/research/open-questions.md` (answered in the note); `work/t-035/` holds the throwaway weapon-table generator.
- **Learned:** The game is turn-based artillery run by the host's own server scripts (Q5, Q6). OFFLINE enables only the first registered item (`AssaultRifle`) and falls back to bot slot 0 (`Bot01Shape`), so the MVP is `world_1` + Bot01 + AssaultRifle, two clients (a lone client never reaches a verdict). Charge curve, projectile flight, explosion coverage and the dead threshold are engine code and stay `HYPOTHESIS`. The task's `base/main.cs:32-36` is lines 25 to 29 in the decompile. `$Game::RepairDroneAmount` is never set, so original drones repair nothing.
- **Next:** T-005 golden traces to confirm timers, damage and the charge curve; a task to decompile the `getImageLastPower` handler (`bin:0x4c8130`) and the image-state power update, and `Projectile` flight, before the rules are frozen as golden data.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `PASS cite-check: 399 script citations in 11 notes resolve, 0 failures (9 bin: citations
not checked)`; `rust-gate negative tooling/cite-check` → `PASS ... 9/9`. Oracle line unchanged. MVP content:
  map `world_1` (Brave River), bot `Bot01Shape`, weapon `AssaultRifle`. Model: server-authoritative, turn-based
  artillery. Engine-side gaps (charge curve, projectile flight, explosion coverage, dead threshold) go to T-037 and
  T-038. Note: package scripts that call `cargo` directly fail when it is not on `PATH` (T-025).
