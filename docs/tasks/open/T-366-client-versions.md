# T-366: Versions in the client: pins, ABI check, active-match record, reload

- **Goal:** G1, G5
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `bun test apps/game/src/engine/versions/` PASS: range and ABI checks; `dev` fits only `dev`; an active-match record with another client produces a reload to that client's URL keeping query and `#` fragment; an unpublished required client clears the record and reports; plus an e2e check against the local CDN (`work/cdn`) with two client versions: opening the game with a record for the older client lands on the older client (INV-RELEASE-002)
- **Attempts:** 0/3
- **Depends on:** T-362, T-365
- **Parent:** T-360

## Objective

The client knows its `Versions`, checks a sim's range and ABI, remembers the active match on the device, and reloads into the client a match requires.

## Done when

- [ ] Version, assets pin and ABI list compiled into the build
- [ ] Boot reads and validates `client.json` and the pinned assets index
- [ ] The active-match record (frozen, versioned format; room id and `Versions`, never the room secret) written at match start and cleared at its end; rejoin only when the `#` fragment carries the secret
- [ ] The client hashes sim files against `release.json` before running them
- [ ] The boot check runs before the first scene
- [ ] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- T-362 created `apps/game/src/engine/versions/versions.ts` (the `Versions` type and `VersionMismatchError`); this task
  builds parsing, compatibility and release files beside it.
- Spec: [`versions.md`](../../specs/release/versions.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/engine/versions/`, `apps/game/src/engine/engine.ts` (boot check only), `apps/game/e2e/versions.ts` (new).
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log
