# T-051: Tick input messages through the Rust codec

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** `TickInputs` are encoded and decoded by `botzin-codec-rs`, and their golden bytes equal `@botzin/codec`'s for the same values (INV-NET-004); a round trip over 10 000 random inputs is lossless; `rust-gate negative` passes
- **Attempts:** 1/3
- **Depends on:** T-044 (done)

## Objective

Inputs are what rollback peers exchange (ADR 0006, 0010).

## Notes / evidence

ADR 0011, `packages/game-schema`, `research/game-rules.md`, `research/physics.md`. Rules and values come only from the
original's code and data (AGENTS.md). Log through `botzin-log` (`architecture/logging.md`).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** a new crate `packages/input-codec` (`botzin-input-codec`, `@botzin/input-codec`), not `sim` or
  `game-schema`: neither needs the codec, `game-schema` stays free of network deps, and the crate sits between the
  schema types and the future transport. It maps `TickInputs` to a `botzin_codec_rs::Value::Object`
  (`{tick, inputs:[{clientId, axes, yaw, pitch, fire, jump, equipSlot}]}`, key order = struct field order = a JS
  object's insertion order) and back with a strict decoder (unknown, duplicate or missing keys, wrong types,
  `u8`/`u32` range, non-finite floats, more than 256 inputs all rejected; rejections logged at `warn`, scope
  `net.input`, through `botzin-log`). Floats are `f32` widened to `f64`; a TS peer must `Math.fround`.
  Golden side: `scripts/fixture.ts` + `scripts/generate-fixture.ts` encode 404 cases (MVP input fixture, empty,
  max tick, neutral, 400 seeded mulberry32 cases) with `@botzin/codec` and write
  `packages/input-codec/fixtures/tick-inputs.json` (`pnpm --filter @botzin/input-codec fixture`); a Bun test
  regenerates it and fails on drift. `packages/codec*` untouched.
- **Oracle:** parts run, all PASS:
  - golden bytes: `cargo test -p botzin-input-codec golden_bytes_equal_the_typescript_codec` (404 cases, encode and
    decode both equal) and in WebAssembly via `pnpm --filter @botzin/input-codec test`
    (`wasm32-unknown-unknown`, `wasm-bindgen-test-runner`): 5 passed native, 5 passed wasm, Bun 1 pass.
  - 10 000 seeded random inputs (xorshift64*, seed `0x0051_0b07_0000_0001`): decode(encode(x)) == x and
    re-encode gives identical bytes, native and wasm.
  - `pnpm --filter @botzin/rust-gate start negative packages/input-codec`: baseline 4 pass, all 9 faults caught.
  - `turbo run lint typecheck test --continue`: 86/89 tasks pass; the three failures are `@botzin/game#lint/test/
typecheck` (`apps/game`, a workspace another worker is creating: ESLint finds no config), not this task.
- **Learned:** the Rust codec and `@botzin/codec` agree on every case, including integral floats written as the
  smallest integer (`2.0` -> `02`, `-3.0` -> `fd`) and `-0` -> `00` (so `-0` decodes as `+0`; documented, excluded
  from the random generator). JSON fixtures are linted: floats between 2^53 and 1e21 print as unsafe integer
  literals, so the generator avoids them, and writes keys sorted. The values in the MVP fixture (`yaw: 0.01`) must be
  rounded to `f32` before a TS peer encodes, or the bytes differ from Rust's (`0.01` vs `0.009999999776...`);
  the fixture stores the rounded value. No codec bug found. Axis range (`-1..=1`) is left to the simulation.
- **Next:** the orchestrator verifies, moves the task to `done/`, updates `progress.md`. The transport task can
  call `encode_tick_inputs` / `decode_tick_inputs`; a TS peer needs a matching `Math.fround` encoder wrapper (not
  in scope here).

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/input-codec test` 5 native + 5 wasm Rust tests and 1 Bun golden-drift
  test pass (404 golden cases equal to `@botzin/codec`'s bytes; 10 000 seeded random inputs round-trip);
  `rust-gate negative packages/input-codec` 9/9. Note for TS peers: `Math.fround` floats before encoding; `-0`
  encodes as `0`.
