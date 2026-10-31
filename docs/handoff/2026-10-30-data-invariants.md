# 2026-10-30: Data invariants

## Done

- Owner rules recorded as `invariants/data.md`:
  - INV-DATA-001: only the parts we rewrite are data-oriented, not the engine. Every game thing is a JSON object,
    and a definition (such as a bot) is stateless JSON. This answers the question of how a data-oriented rewrite
    fits INV-PLATFORM-002 and ADR 0003: the kept Torque engine still runs as WASM and is not reshaped.
  - INV-DATA-002: persistence goes through an SQL adapter, SQLite first. Swapping to MySQL means a new adapter and
    a rewritten seed only.
- `invariants/index.md`, `architecture/index.md` ("Game data and persistence"), `glossary.md` (Definition, State,
  DB adapter) and Q9 in `research/open-questions.md` updated.

## Next

- An ADR for the adapter library when the first persisted feature appears.
- A JSON schema for definitions once the first bot or weapon is recovered.

## Uncertain

- None. The owner confirmed the reading the same day; the invariant text now states it.
