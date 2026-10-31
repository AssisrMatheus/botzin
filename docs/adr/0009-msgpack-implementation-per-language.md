# 0009. One MessagePack wire format, one maintained library per language

- **Status:** Accepted 2026-10-30, independent review (T-019). Supersedes ADR 0005.
- **Date:** 2026-10-30

## Context

INV-NET-004 (owner rule, 2026-10-30, replacing INV-NET-001) fixes the network encoding: MessagePack with odinlite's
extension table (1 bigint as decimal text, 2 Map, 3 Set, 4 ArrayBuffer), byte-compatible with what
`../odinlite-game` produces, using the best library per language (`msgpackr` in TypeScript). This ADR was first
written under INV-NET-001, which named `@msgpack/msgpack`. The owner added, during T-007, that modules written in
different languages may also exchange MessagePack messages with each other, that each language should use the best
available implementation, and that everything must run in the client: there is no server at first and the game is
peer-to-peer. Languages in play: TypeScript (bridge, transport, renderer), C++ (kept Torque code, compiled to WASM),
Rust (all new code in the app outside the shell, INV-STRUCTURE-005), and Python for tooling.

Libraries checked on 2026-10-30 (npm registry and downloads API, crates.io API, PyPI, GitHub releases):

| Language   | Library                                 | Licence    | Latest                                | Notes                                                                                                               |
| ---------- | --------------------------------------- | ---------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| TypeScript | `@msgpack/msgpack`                      | ISC        | 3.1.3 (2025-12), 7.6M/week            | The official msgpack org implementation; `ExtensionCodec`; what odinlite uses. Replaced by `msgpackr` (INV-NET-004) |
| TypeScript | `msgpackr`                              | MIT        | 2.1.3 (2026-10), 59.7M/week           | Faster, with record extensions; the library INV-NET-004 names; used by `@botzin/codec` since T-016                  |
| C++        | `msgpack-cxx` (msgpack-c, `cpp_master`) | BSL-1.0    | cpp-9.0.0 (2026-08-25)                | Official; header-only; ext types via `msgpack::type::ext`. Not used: see Decision 3                                 |
| Rust       | `rmp-serde` / `rmpv`                    | MIT        | 1.3.1 (2025-12), 30M / 9M per 90 days | The de-facto Rust implementation; `rmpv::Value::Ext` for ext types                                                  |
| Python     | `msgpack`                               | Apache-2.0 | 1.2.4 (2026-10-26)                    | Official; `ExtType`; tooling only (golden vectors, inspection)                                                      |

## Decision

1. **The wire format is the contract, not a library.** Every module, in any language, that exchanges a message with
   another module or another peer encodes it as INV-NET-004 MessagePack with the same four extension types, and
   nothing else. Per-frame shared-memory snapshots between WASM and JS (ADR 0003) are a memory layout, not a
   message, and are not covered.
2. **TypeScript uses `msgpackr`**, as INV-NET-004 requires (amended; first `@msgpack/msgpack` under INV-NET-001), in
   one package, `@botzin/codec`, which owns the extension codec and the decode limits (ADR 0008). No other workspace
   builds its own codec. Under INV-STRUCTURE-005 it encodes only the TypeScript I/O layer's own messages (the
   transport handshake); game messages are encoded inside WebAssembly.
3. **Rust uses `rmp-serde` with `rmpv` for the extension types** (the crate is T-024, which compares Rust
   libraries again and shares the fixture), and it is the only codec inside the WebAssembly module. Kept Torque C++
   does not encode MessagePack: where a C++ caller needs a message (for example a Torque `BitStream` packet in the
   host-peer fallback), it hands bytes to the Rust codec through `extern "C"` (ADR 0007). A C++ wrapper over
   `msgpack-cxx` would be new C++ code, which INV-STRUCTURE-005 rules out (review finding R2). **Python tooling
   uses `msgpack`.** Each wraps the four extension types in one place for that language.
4. **A golden-vector oracle keeps them byte-compatible.** `@botzin/codec` owns a set of test vectors (value →
   exact bytes, including every extension type, nested Map/Set, bigint beyond 64 bits and empty ArrayBuffer). Every
   language binding must encode each vector to the same bytes and decode the bytes back to an equal value. A
   binding that fails a vector does not ship.
5. **All of it runs in the browser.** The Rust codec is compiled into the WASM module; nothing needs a server.

## Why

- **`msgpackr` for TypeScript** (amended): the first version kept `@msgpack/msgpack` because INV-NET-001 named it.
  The owner replaced that rule with INV-NET-004, which names `msgpackr` (MIT, 2.1.3, 59.7M weekly downloads against
  7.6M; npm registry, 2026-10-30, T-016). Bytes, not the library, are the contract, and T-016 shows `msgpackr` can
  produce odinlite's bytes with the corrections listed under Consequences.
- **One library per language, not "whichever each module likes":** two codecs in one language can disagree on
  edge cases (integer widths, float32 versus float64, bigint), which is exactly what the golden vectors exist to
  catch.
- **Crossing WASM↔JS with MessagePack for events** instead of a bespoke struct layout keeps the bridge readable and
  testable from both sides with the same vectors.

## Consequences

- MessagePack has no int > 64-bit, so bigint always travels as extension 1 (decimal text), even when it would fit.
- Float width must be pinned per field where it matters (MessagePack float32 versus float64); the vectors cover
  both.
- Torque's own packets stay `BitStream` bytes. They travel only in ADR 0006's host-peer fallback, in one binary
  field of a MessagePack frame encoded in WebAssembly (`architecture/index.md`, "Torque packets inside MessagePack").
- **`msgpackr` does not produce odinlite's bytes by default** (T-016, attempt 2; `packages/codec/src/msgpack.ts`).
  The codec must keep these corrections, and every `msgpackr` upgrade reruns the fixture and the extra vectors:
  - maps need `variableMapSize: true` and records stay off (`useRecords: false`);
  - safe integers beyond 32 bits are written as uint64/int64 (`cf`/`d3`), where `msgpackr` writes float64;
  - `undefined` is written as nil, where `msgpackr` writes `d40000`; typed-array views and `bigint` are framed by
    the codec;
  - `Map` and `bigint` cannot be extended in `msgpackr`, so `encode` replaces them with pre-framed bytes through
    an undocumented `allocate` argument (one documented cast).
- **`msgpackr`'s extension and `int64AsType` tables are process-global.** The codec overwrites every foreign
  extension type with a rejecting decoder; only 1-4 and the timestamp (`0xff`) decode. Any other code in the same
  JavaScript realm that registers `msgpackr` extensions would conflict with it, so no other workspace may.
- **Known difference from odinlite:** a `__proto__` key decodes as `__proto_` in `msgpackr`, where
  `@msgpack/msgpack` throws. Received maps are untrusted input (ADR 0008), so code must not rely on either
  behaviour; game messages are decoded in WebAssembly, where this does not arise. `msgpackr` 2.1.3 has no
  per-element size limits; the 1 MiB frame cap and truncation checks bound the cost.

## Supersedes

ADR 0005 (Accepted) was amended in place on 2026-10-30 by T-019 attempt 1. `adr/index.md` does not allow that,
so the T-019 review moved the amended text here and marked 0005 Superseded. What changed against 0005 as first
accepted:

- INV-NET-004 replaced INV-NET-001. TypeScript uses `msgpackr`, not `@msgpack/msgpack` (done in T-016: 35 tests
  pass, the 11 original fixture vectors unchanged, orchestrator re-run). T-016 also reports a 4 000-value
  differential run against odinlite's codec with 0 mismatches; that script was not committed, so it is supporting
  evidence only, and the fixture is the oracle.
- The package is `@botzin/codec`.
- T-016's `msgpackr` caveats are recorded under Consequences.
- The Rust codec is T-024.

The rest of the decision (bytes as the contract, one library per language, golden vectors, everything in the
browser) is unchanged.

## Review

Independent review, 2026-10-30, T-019 (`re-architect`, not the author of 0005 or of its amendment). Checked against
INV-NET-004, INV-STRUCTURE-005, INV-PLATFORM-005, ADR 0007 and T-016's attempt log and orchestrator re-run.

| #   | Finding                                                                                                                                                                   | Resolution                                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| R1  | ADR 0005 was Accepted and then changed in place; `adr/index.md` requires a superseding ADR                                                                                | This ADR carries the change; 0005 is marked Superseded by 0009                                                             |
| R2  | Decision 3 gave C++ its own `msgpack-cxx` codec; under INV-STRUCTURE-005 a C++ wrapper is new code that must be Rust, and ADR 0006 already encodes Torque packets in Rust | C++ hands bytes to the Rust codec; `msgpack-cxx` is not used. The Context line "possibly Rust" now cites INV-STRUCTURE-005 |
| R3  | The 4 000-value differential run against odinlite was a scratch script, not committed                                                                                     | Recorded as supporting evidence only; the committed fixture stays the oracle                                               |
| R4  | `msgpackr` caveats (per-case corrections, process-global extension table, `__proto__`) match T-016 attempt 2 and its review                                               | Kept under Consequences, unchanged                                                                                         |

Verdict: **Accepted**, with R2 applied.
