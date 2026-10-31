# T-016: MessagePack codec package

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/codec test` passes a shared byte-level test set: for each case, encode equals the expected bytes and decode round-trips, covering extension types 1 bigint (decimal text), 2 Map, 3 Set, 4 ArrayBuffer, and the same bytes as `../odinlite-game/packages/backend/src/msgpack.ts` produces for the same values
- **Attempts:** 2/3
- **Depends on:** T-007 (ADR 0005)

## Objective

A `packages/codec` workspace (`@botzin/codec`) wrapping `msgpackr` with odinlite's extension codec, below the `Transport` (INV-NET-004, ADR 0005). Copy the approach, not odinlite's code.

## Done when

- [ ] Golden byte vectors stored as a test fixture that other languages (WASM/C++) can reuse (ADR 0005)
- [ ] No tRPC, no SuperJSON

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** Implemented the extension codec and captured reference bytes by running odinlite’s transformer with unrelated imports stubbed.
- **Oracle:** `pnpm --filter @botzin/codec test` → PASS
- **Output:** `11 pass`, `0 fail`; Bun prints `$ bun test` first.
- **Learned:** Reference bytes match for all four extensions, nesting, and bigints beyond 64 bits.
- **Next:** Orchestrator review and task disposition.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/codec test` → `11 pass, 0 fail`. Fixture
  `packages/codec/fixtures/odinlite.json` regenerated from odinlite's own module with `fixtures/generate.txt`:
  identical. Oracle line unchanged.

### Reopened: 2026-10-30, orchestrator

- The owner replaced INV-NET-001 with INV-NET-004: each language uses its best MessagePack library, `msgpackr` in
  TypeScript, byte-compatible with odinlite. Attempt 2 switches the implementation; the public API of
  `@botzin/codec` stays (T-017 builds on it). Configure `msgpackr` so the bytes match the fixture (no records or
  structures extension); the oracle and fixture are unchanged.
- `pnpm lint` fails in `@botzin/codec` (`perfectionist/sort-maps`, `jsdoc/require-jsdoc`), although attempt 1
  reported the task-completion line green. Fix without disabling rules.

### Attempt 2: 2026-10-30, re-analyst (Claude Sonnet)

- **Tried:** Switched `packages/codec/src/msgpack.ts` from `@msgpack/msgpack` to `msgpackr` 2.1.3 (INV-NET-004); removed
  `@msgpack/msgpack` (`pnpm --filter @botzin/codec add/remove`). Public API unchanged (`encode`, `decode`,
  `InvalidMessageError`); `@botzin/transport` untouched and green. Fixed the lint errors: JSDoc added; `sort-maps` fixed
  by building the `nested` Map with `.set()` in the reference order (entry order is part of the bytes).
- **Library check (npm registry, 2026-10-30):** `msgpackr` 2.1.3, modified 2026-10-28, MIT, 59.7M downloads last week;
  `@msgpack/msgpack` 3.1.3, modified 2025-12-26, ISC, 7.6M downloads last week. msgpackr is the more active and more
  used, so INV-NET-004's choice holds. (A web search gave only stale Snyk numbers; the registry figures are primary.)
- **Learned (msgpackr differs from odinlite's `@msgpack/msgpack`, so the codec corrects each case):**
  - Maps need `variableMapSize: true` (else always map 16); `useRecords: false` keeps the record extension out.
  - Safe integers beyond 32 bits: msgpackr writes float64, odinlite writes uint64/int64 (`cf`/`d3`).
  - `undefined`: msgpackr writes `d40000`, odinlite writes nil. Typed-array views and `bigint` also differ.
  - msgpackr cannot extend `Map` or `bigint` (built in before extensions), so `encode` walks the value and replaces
    those cases with pre-framed bytes (`Framed`, one extension class that writes bytes verbatim through msgpackr's
    undocumented `allocate` argument; the d.ts omits it, hence one documented cast).
  - Extension and `int64AsType` tables are process-global in msgpackr. Decoding therefore overwrites every foreign
    extension type 0-254 (undefined, set, error, regexp, record, ...) with a rejecting decoder; only 1-4 and the
    timestamp (0xff) stay. msgpackr returns a `C1` sentinel for byte `0xc1` and an invalid `Date` for a bad
    timestamp; `validate` rejects both and limits depth to 100 (as `@msgpack/msgpack`).
  - Node `Buffer.slice` is a view: `data.slice().buffer` returns the whole pool, so ArrayBuffer decode copies with
    `Uint8Array.from` (odinlite's own `decodeArrayBuffer` has this latent bug when fed a `Buffer`).
  - Known remaining difference: a `__proto__` key decodes as `__proto_` (msgpackr) where `@msgpack/msgpack` throws.
    No size limits per element (msgpackr 2.1.3 has none); the 1 MiB frame cap and truncation checks bound the cost.
- **Verification beyond the fixture:** a scratch differential fuzz (not committed; 4000 random values with nested
  Map/Set/bigint/ArrayBuffer/typed arrays/Date/undefined/boundary numbers) compared encoder bytes with odinlite's
  `@msgpack/msgpack` 3.1.3 codec: 0 mismatches, and decoded values equal. The extra byte vectors are in
  `src/msgpack.test.ts` (fixtures untouched).
- **Oracle:** `pnpm --filter @botzin/codec test` -> PASS: `35 pass, 0 fail` (11 original vectors unchanged);
  `pnpm --filter @botzin/codec lint` -> clean; `pnpm --filter @botzin/transport test` -> `11 pass, 0 fail`.
- **Next:** Orchestrator review and disposition.

### Review: 2026-10-30, orchestrator (attempt 2)

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/codec test` → 35 pass, 0 fail; codec lint and typecheck clean;
  `@botzin/transport` test → 11 pass, 0 fail. Fixture files unchanged since attempt 1. Oracle line unchanged.
- **Caveats kept on record:** msgpackr needed per-case corrections to match odinlite's bytes (safe integers above
  32 bits, `undefined`, typed arrays, `bigint`, `Map`); its extension table is process-global, so only ext types 1–4
  and timestamp decode; a `__proto__` key decodes as `__proto_` where odinlite throws. ADR 0005 still names
  `@msgpack/msgpack` (T-019 amends it).
