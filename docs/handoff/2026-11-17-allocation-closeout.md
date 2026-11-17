# Allocation close-out, 2026-11-17

JOB of the session (owner prompt): close T-314 (no per-frame or per-tick allocation in port code; the heap may grow
with the app) through its children T-327 to T-331, implement T-335 (ADR 0029), land the uncommitted tree in validated
commits, clear the loose ends. The owner later chose **"land all, T-314 open"**: every task is committed, the allocation
gate still fails, and T-314 stays open for the next session.

## What landed

| Commit    | Task                                         | Result                                                                                                                          |
| --------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `bdbf1be` | levers check                                 | The "list() and toJSON()" check expected 4 levers since T-137; it now checks the 4 test levers and that both agree on all 64    |
| `2a9ed4a` | T-336 (done)                                 | Gate settle fires from READY and waits 10 shot events (owner: N = 10)                                                           |
| `c09a7a1` | harness                                      | Additive-pass engine entry (owner-approved rule v3 part), T-329 warm-up entry, opt-in `BOTZIN_JS_FLAGS`, `apps/*/work/` ignored |
| `bd61b10` | docs                                         | `research/hud-allocation.md`, `research/allocation-gate-rule-v3.md`, ADR 0029 and ADR 0030 accepted, T-337 and T-338 filed      |
| `43cd66c` | sim (T-335, T-340)                           | Input block at the WASM boundary (ADR 0029), cell-based ray cast                                                                |
| `4da796a` | movie (T-339, T-328, T-329)                  | Particle pools reserved at creation (memory flat at 9.24 MB), trail emission in Rust (bit-equal), pose/time cells               |
| `d8f5456` | terrain (T-340)                              | LOD arguments through linear memory                                                                                             |
| `5265c04` | terrain-view (T-330, T-340)                  | Terrain factory reads the LOD through cells                                                                                     |
| `20faf72` | codec (T-331)                                | MessagePack writer without per-message copies                                                                                   |
| `61ca28c` | renderer (T-327, T-329, T-330, T-340, T-341) | Vector3 seed in `webgpu.ts`, GPU-projected nameplates (T-341), clip players, per-object numbers in cells                        |
| `1096ae4` | effects (T-328)                              | Clip players for projectile/shockwave, `hypotInto`, trail through WASM                                                          |
| `55cd22d` | match, shell, audio (T-331, T-335, T-340)    | Input block in the shell, pooled frame reader (one-tick records), HUD on change, digit spans                                    |
| `9554fca` | fixes (T-327, T-331)                         | World labels on a CPU canvas; debug snapshot copied                                                                             |

Done: T-329, T-335, T-336, T-339, T-341. Landed as progress, gate still failing: T-327, T-328, T-330 (blocked, closes
with T-340), T-331, T-340.

Final validation on the frozen tree (two Opus validators; records `work/runs/dc77178-2ec7cc94d8f4eff9/val-*`,
`work/t-314-final/residue.md`): Classic 10/10 with no re-bless, MVP 7/7, restart plus its planted control, levers,
relay, `cargo test --workspace`; hypot forms bit-equal to V8 `Math.hypot`; clip players equal to `AnimationMixer` with 0
difference; GPU plates 0 pixels different, also after a restart. Allocation gate: 3 runs on one key, FAIL, about 900
B/frame real clock across about 110 sites (from about 70 KB/frame when T-314 started).

## Closing suites (final tree `9554fca`, records `work/runs/9554fca-598d378f4dbbf857/final-*`)

| Suite                                            | Result                                                                                                                                                                                                                                                                           |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Classic                                          | 10/10, no re-bless                                                                                                                                                                                                                                                               |
| e2e default                                      | FAIL only on the two allocation checks (T-314, open by owner decision); labels and audio pass                                                                                                                                                                                    |
| restart / planted control                        | PASS / FAIL as intended                                                                                                                                                                                                                                                          |
| MVP                                              | 7/7 in runs 1 and 3 on one key; run 2 failed step 7 once (an item's render objects 4, 4, 4, 3 across restarts, HYPOTHESIS: an item picked up just before restart 3)                                                                                                              |
| presets, waiting camera                          | PASS                                                                                                                                                                                                                                                                             |
| `cargo test --workspace -- --ignored`            | PASS (`work/runs/55cd22d-*/close-cargo-ignored`)                                                                                                                                                                                                                                 |
| lint (with `doc-links check`), format, typecheck | PASS                                                                                                                                                                                                                                                                             |
| `pnpm test`                                      | PASS except one run of `the_shell_rollback_tick_allocates_nothing_but_its_decoders_once_warm` (142 counted allocations) while three browser suites ran; it passes alone and in two full `botzin-sim` lib runs (HYPOTHESIS: the allocation counter sees other threads under load) |

The closing e2e found two regressions that the batch validation missed, both fixed in `9554fca`: debug world labels
drew nothing (a GPU-accelerated 2D canvas read back zeros in Chrome 156; the label canvas now uses
`willReadFrequently`), and the audio e2e read pooled frame records across ticks (the dev/debug `snapshot()` now returns
a copy). The owner approved adding `wasm32-unknown-emscripten` to the Rust 1.100.0 toolchain (two demo builds need it).

## Owner decisions this session

- Gate settle: fire from READY, window after 10 shot events (first 3, then 10) and 3000 frames (T-336).
- The T-327 re-architect's uncommitted edits accepted (radar cells, `matchHudFeed.tick`, `BOTZIN_JS_FLAGS`).
- Compile-time doc references: minimal, invariants only (T-337).
- Rule v3: only the additive-pass engine entry approved; no `per-event` kind, no longer settle, SINGLE still fails.
- Find why a gate fails before rewriting code; propose a rule change when the cause shows the rule is unreasonable
  (memory `feedback-gate-failures-why`).
- Reproduce the original's look and behaviour, GPU-first and parallel, never Torque's implementation (memory
  `feedback-behaviour-not-implementation`); nameplates moved to the GPU on that basis (T-341).
- Three GPU measurement runs at once (`work/.gpu-measure.lock`, `.2.lock`, `.3.lock`); measured settles under 8000
  frames are suspect.
- Close-out: land everything, T-314 open.

## Findings worth keeping

- three.js r186 stores `undefined` into a `Vector3` through the unsized canvas depth texture; after that every Vector3
  store boxes a double. A seed before `init()` fixes it (`research/hud-allocation.md`).
- In V8 a double passed to a non-inlined function, `Number.isNaN(x)`, `?? 0` on a typed-array read and a per-frame
  `uniform().value` store each box; per-tick TS (31 Hz) reaches TurboFan only after about 97 s, so per-tick functions
  allocate in the gate's window whatever their expressions (T-328). Moving them to WASM or the GPU is the fix.
- Pooled frame-reader records are valid for one tick only: `scripted-inputs.ts` kept references across ticks and
  stalled every MVP run (T-335's headless bisect against a `git archive` of HEAD).
- The gate wrote its profiles under `apps/game/work/`, untracked, so every run changed the next run's key: now ignored.

## Still uncommitted (not this session's work)

Another session's docs are in the tree and were left alone: ADRs 0031 and 0032, `docs/specs/game/engine/`,
`docs/specs/release/`, `docs/invariants/release.md`, tasks T-360 to T-373, edits to `AGENTS.md`, the agents and skills,
`docs/modern-rendering/`, `docs/glossary.md` (it also holds this session's "Input block" and "trail block" terms) and
two rows of `docs/adr/index.md`. `apps/game/turbo-*.cfg` files are stray Turbo output.

## Open questions

None pending from the owner.

## Next

1. **T-078: re-scope its oracle (Opus)**, now that T-314's work has landed (T-314 itself stays open).
2. **T-314 residue, by module, GPU- or WASM-first** (`work/t-314-final/residue.md`): the React HUD re-rendering every
   tick while aiming or charging (move those parts to a three.js canvas element, memory `feedback-react-hud-to-canvas`),
   `match-engine` `place`/`draw`/`frame` and `environment follow` (T-340), effects `onTick` per-tick loops into the movie
   WASM (T-328), `match-driver` `advanceBlock`/`stepOnce` (T-331), the Chat re-wrap per render (T-327/T-331).
3. **T-342: the net e2e never reaches READY**, on HEAD as well (not the relays).

Also filed: T-343, damage counters (owner feature request for a future session: GPU world-space heal and damage
counters, read from the original's code and assets). Small follow-ups: harden the sim allocation-count test against
parallel load, and check MVP step 7's item count at restart.
