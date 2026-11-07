# Orchestrator session, 2026-11-07: rules, MVP push and host limits

The orchestrator `/loop` ran on 2026-11-07 and was paused by the owner for a session restart (to connect Claude in
Chrome). Every finished task is committed; the record of each is its file in `docs/tasks/done/`.

## What landed

- **Owner rules recorded** (`AGENTS.md`, `docs/architecture/`, invariants): library, pmndrs and memory rules (T-116);
  GPU-first; TypeGPU's performance ideas as the reference while three.js comes first (ADR 0017, T-118); levers on the
  three.js Inspector, driven by debug console commands, debug builds only (INV-LEVERS-001/002, ADR 0019, T-124);
  graphics presets Classic, Modern, Custom (ADR 0018, T-120); P2P is one transport among relay, player-hosted and
  dedicated servers (INV-NET-002, INV-PLATFORM-004 amended); ranked integrity INV-NET-006 to 010 (ADR 0020, T-127);
  validate from the code, not by playing; rewrite freely, keep the logic; visual parity at 95%; one worker at a time
  with heavy jobs under `flock work/.heavy.lock` (the host ran out of RAM); Claude in Chrome for real-GPU timing
  (INV-PLATFORM-006 exception); the MVP definition (`requirements.md`).
- **Game:** MVP end-to-end oracle `test:e2e:mvp` (T-117); match end and same-map restart (T-121) with a headless test
  (T-123); input clamp to the original's lattice (T-133); allocation-free tick (T-125); bit-identical native and WASM
  math (T-139); full match rules from the original's scripts, two bots per player and Tab cycling (T-144, golden now
  `0x9458_8ea4_9e97_6bc6`); the original's key and mouse controls (T-140).
- **Rendering and UI:** nameplate text from the original's `.gft` font (T-115); 90-degree horizontal camera (T-131);
  Classic preset schema and feature registry (T-128); Classic HUD from the original's `playGui` images (T-141);
  smoke trail on GPU storage (T-126); startup warm-up so the e2e timing gate passes (T-138); `test:classic` suite
  (T-130); production builds carry no debug handle or levers (T-136, T-137).
- **Integrity:** replay recorder (T-134) and headless re-simulator with tamper detection, 2 694x-9 079x real time (T-135).

## State

- Nothing running. Codex is out of credits: workers run on the Sonnet `re-analyst` (`CODEX_AGENT_PICK=sonnet`).
- `test:e2e` has 3 known failures: checks that expect a weapon mounted at tick 0, which T-144 showed the original does
  not do (T-146 fixes the checks). `collision_replay` fails on T-081 trace data (T-147).
- The e2e browser renders on SwiftShader (software): frame-time numbers from it are not real-GPU numbers.

## Open questions for the owner

- None blocking. Codex credits: say when they are back to restore the Codex/Sonnet coin flip.

## Next 3 tasks

1. T-146: e2e checks follow equip-on-key (row 58), so the e2e gate is green.
2. T-145: field items, repair drones and decoys from the original's scripts.
3. T-142: all MVP sound effects, plus a repeatable tool for the HUD images T-141 copied by hand.

Then T-143 (terrain damage, if the original has it), T-147, and the milestone `test:e2e:mvp` run.
