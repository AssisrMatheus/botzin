# Orchestrator session, 2026-10-30 to 2026-10-31

The orchestrator `/loop` ran from 2026-10-30 to 2026-10-31 and was stopped by the owner on 2026-10-31. Everything
was committed at the end of the session at the owner's request. Counts from `docs/tasks/`: **Open 11, Blocked 0, Done 104**.

## What landed (each closed on its oracle; the record is the task file in `docs/tasks/done/`)

- **Evidence and engine:** T-005, T-022 (ADR 0014: no engine base; only unmodified MIT Torque 3D pieces), T-101
  (action-thread origin).
- **Rules and physics:** T-049 (movement), T-081 (collision against statics and bots), T-082 (move delay and jump),
  T-106 (image state Moving, snapshot v3), T-111 (rollback with push).
- **Networking:** T-018 part A (NAT harness, Linux only, owner Q12), T-085 (Rust relay, ADR 0013), T-086, T-088
  (relay allowlist), T-090 (signaling, TURN and relay chosen by configuration, owner Q10).
- **Rendering:** T-028 (pose captures), T-083, T-084, T-087 (sky and water), T-089 (fog), T-091 (ADR 0015 pipeline
  seams), T-092, T-093 (sun and lightmap from the `.ml` cache), T-094 (ADR 0016 KTX2), T-095 (three.js Inspector in
  dev), T-096 (camera seam), T-097 (statics and foliage, placement in Rust/WASM), T-099/T-102/T-103 (terrain detail
  and base pass), T-100 (LOD), T-105 (fog on shapes and water), T-107 (shape brightness: `GL_RGB_SCALE` 2.0 on texture
  unit 0, `bin:0x65c570` via `0x633b10`, read live and checked independently), T-109 (nameplate: 32×4 bar,
  Arial 14, GUI not scaled, pixel-exact at 800×600, checked independently), T-110 (blimp), T-113 (perf harness
  texture formats; static budgets pass: 35 draws, 183 300 triangles, 4.0 MB textures), T-114 (bot `name` in state and
  snapshot v4; `GOLDEN_HASH_10000` = `0xf308_ce6d_f568_66f1`; detail in `2026-10-31-t-114.md`).

## Finished after the loop stopped

- **T-108 (bot detail level), attempt 1, Sonnet `re-analyst`: done.** The original draws `Bot01Shape` and the cannon
  at detail level 0 at both T-028 cameras; T-028's level-2 read was `Shadow::selectShapeDetail` (`bin:0x4beb10`)
  writing the instance after the draw. Port: `apps/game/src/renderer/shape-detail.ts`. Orchestrator re-ran the full
  completion line after it: `pnpm lint`, `format:check`, `typecheck` and `test` all exit 0 (this also closes T-114's
  lint item). Not done: an optional independent check of the level match, and the bot's level beyond 4.7 units was
  not read from the original. Detail: `2026-10-31-t-108-attempt1.md`.

## Open questions and owner notes

- No open questions for the owner. Answers this session are in `docs/research/open-questions.md` (Q9, Q10, Q12, Q13,
  Q14) and ADRs 0014-0016.
- **Q14 / INV-ORIGINALS-002:** we supply converted assets for the MVP, but any hosted build that ships them needs the
  owner to amend INV-ORIGINALS-002 first.
- **Codex:** `.claude/scripts/codex-agent.sh pick` returns `sonnet` only (spend cap). Set `CODEX_AGENT_PICK=random`
  once the cap is raised.
- **Host rules added (AGENTS.md):** one browser e2e suite at a time (`pgrep -f 'e2e/run.ts'`), and one Proton launch
  at a time (`flock work/.proton.lock`). Both came from collisions this session.
- **Toolchain:** `cargo` is not on the default `PATH` of the agent shell; use `~/.cargo/bin/cargo`.

## Open queue

| Task                       | State                                                                                                                                                       |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T-115                      | Ready: Arial 14 `.gft` bitmap font converter and nameplate text from it; removes the fitted `GUI_FONT.emPx = 11` and fixes the `guiCanvas.cc` line citation |
| T-112                      | Parked: terrain chunk LOD (fog gain 0.01-0.05 beyond 380 units)                                                                                             |
| T-104                      | Parked until shadows after the MVP (ADR 0015)                                                                                                               |
| T-078                      | Parked by the owner: no performance budget for the MVP (Q13); GPU-clock checks in `test:perf` fail by design                                                |
| T-098                      | Deferred after the MVP: real two-network run (T-018 part B)                                                                                                 |
| T-036                      | Deferred by the owner: Windows and macOS verification                                                                                                       |
| T-033                      | Rewrite remaining TypeScript tools in Rust                                                                                                                  |
| T-002, T-008, T-010, T-012 | Deferred by triage                                                                                                                                          |

## Known gaps worth a task later

- Two bots per client: the sim rejects `playersPerClient` 2 (T-114 note).
- Player names: every client starts as `Player` until a lobby passes names in `ClientSetup`; `strToPlayerName`'s
  filter and length limit are a `HYPOTHESIS`.
- Nameplate plate assumed unfogged (`HYPOTHESIS`, T-109).
- Static shapes' `GL_RGB_SCALE` 2.0 is settled from code only; no bone was among the live reads (T-107 check).
- Water env map is absent from the install (accepted in T-060).

## Next 3 tasks

1. Optional independent check of T-108 (port and original print equal detail levels; bot beyond 4.7 units).
2. T-115 (`.gft` font), Sonnet `re-analyst`, then an independent pose-1 comparison.
3. Plan the next MVP gap: a two-browser end-to-end playthrough by URL over the relay with the current renderer (rules,
   damage, round reset, score), recorded as one oracle, to see what is still missing from the MVP list.
