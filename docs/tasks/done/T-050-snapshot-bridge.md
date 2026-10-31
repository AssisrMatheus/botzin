# T-050: Snapshot bridge (Rust writer, TypeScript reader)

- **Goal:** G3
- **Agent:** re-analyst
- **Oracle:** the Rust writer of ADR 0011's snapshot byte layout and the TypeScript reader in the shell decode `fixtures/snapshot.mvp.json` back to an equal document (numbers as f32), natively and through WebAssembly in an agent-browser test; snapshot v2 adds each bot's mounted weapon and image state (ADR 0011 review item 1)
- **Attempts:** 1/3
- **Depends on:** T-044 (done)

## Objective

The renderer reads snapshots; WebAssembly never renders (INV-PLATFORM-003).

## Notes / evidence

ADR 0011, `packages/game-schema`, `research/game-rules.md`, `research/physics.md`. Rules and values come only from the
original's code and data (AGENTS.md). Log through `botzin-log` (`architecture/logging.md`).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** new workspace `packages/snapshot` holding the Rust crate `botzin-snapshot` (writer `write`, reference reader `read`, `ContentIndex`, C-ABI test surface `ffi.rs`, `cdylib` + `rlib`) and the TypeScript reader `@botzin/snapshot` (`snapshot.ts`, `types.ts`, `snapshot-wasm.ts`, `compare.ts`). A separate crate and not `botzin-game-schema`, because the writer adds the MessagePack codec, a `cdylib` target and a C ABI that the types crate does not need. Schema v2 in `packages/game-schema`: `EntityView.mountedWeapon` (weapon key or null) and `EntityView.imageState` (`ImageStateName` or null), `schemaVersion` 2 in `fixtures/snapshot.mvp.json`, regenerated `schema/snapshot.schema.json`, and `validate_snapshot` checks `mountedWeapon` is a content key. Byte layout v2 (pinned in `layout.rs` docs): the reserved `u16` at entity offset 10 becomes `u8` mounted weapon (position in sorted `weapons`, 0xFF none) and `u8` image state (`ImageStateName` declaration order, 0xFF none); stride stays 56, every v1 offset unchanged. Tail: `{hud, events, cancelledEvents}` as a JSON-shaped value encoded by `botzin-codec-rs` (maps with the JSON field names; `rmpv::ext::to_value` was rejected because it writes structs as arrays). Found by the wasm test: the reader overflowed `usize` on a 32-bit target with a hostile table offset; the table bounds are now checked once with `checked_mul`/`checked_add`.
- **Oracle:** PASS.
  - Native Rust round trip, `cargo test -p botzin-snapshot` and `pnpm --filter @botzin/snapshot test`: `test result: ok. 7 passed` native and `7 passed` on `wasm32-unknown-unknown` (`fixture_round_trips`, `layout_is_pinned`, `skipped_tail_reuses_the_previous_snapshot`, `optional_fields_round_trip`, `writer_rejects_unrepresentable_snapshots`, `reader_rejects_damaged_bytes`, `json_encoder_reports_codes`).
  - TypeScript reader, `bun test src`: `9 pass 0 fail`. It decodes the fixture from bytes written by the native writer (`examples/encode.rs`) and from bytes written inside WebAssembly under Bun, numbers compared as f32 (`compare.ts`; a test proves the comparator fails on a changed f32 and an extra key), and asserts the native and WebAssembly bytes are identical.
  - agent-browser: `pnpm --filter @botzin/snapshot test:e2e` -> `PASS snapshot e2e: headless Chromium wrote fixtures/snapshot.mvp.json with the Rust writer (567 bytes, schema v2) and the TypeScript reader decoded an equal document (numbers as f32), with and without the tail`.
  - `pnpm --filter @botzin/rust-gate start negative packages/snapshot` -> `PASS rust-gate negative: 9/9 fault checks caught, baseline clean (packages/snapshot)`.
- **Gates:** `pnpm exec turbo run lint typecheck test --filter='!@botzin/sim'` -> 77/77 successful. `pnpm lint` and `pnpm format` as a whole fail only in `@botzin/sim` (`error[E0583]: file not found for module rules/spawning/sync/turns` in its in-progress `lib.rs`), which belongs to the running sim worker.
- **Learned:** `botzin-codec-rs::decode` returns `Value::Object`/`Value::Array` with `Plain` leaves, not `Plain(Map)`. The codec writes integral floats as integers and f32 as f64, so the tail decodes to the same f32 values in doubles. The weapon position is a `u8` here, where the ADR review said the reserved `u16` fits a content index; see `docs/mail/orchestrator.md`.
- **Next:** orchestrator to verify and move to `done/` (research note, progress, glossary were outside this worker's write scope).

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/snapshot test` 7 native + 7 wasm32 Rust tests and 9 TS tests pass;
  `test:e2e` → `PASS snapshot e2e: headless Chromium wrote fixtures/snapshot.mvp.json with the Rust writer (567 bytes,
schema v2) and the TypeScript reader decoded an equal document` (agent-browser); `rust-gate negative` 9/9.
  v2 splits ADR 0011's reserved entity `u16` at offset 10 into `u8` mounted weapon + `u8` image state (0xFF = none),
  limiting content to 255 weapons: proposal routed to an ADR 0011 layout review (T-055).
