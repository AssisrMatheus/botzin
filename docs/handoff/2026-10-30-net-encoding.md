# 2026-10-30: Network encoding invariant

## Done

- Owner rule recorded as `invariants/networking.md`, INV-NET-001: every network message uses the MessagePack
  encoding of `../odinlite-game` (`@msgpack/msgpack`, extension types 1 bigint as decimal text, 2 Map, 3 Set,
  4 ArrayBuffer; source `packages/backend/src/msgpack.ts`, spec `docs/specs/backend/transport.md`).
- `invariants/index.md`, `architecture/index.md` (codec below the `Transport` interface) and T-007 (candidates
  must carry binary payloads) updated.

## Next

- A codec package with a round-trip test against odinlite's extension table, before the transport spike.

## Uncertain

- None. The owner confirmed the reading the same day; the invariant text now states it.
