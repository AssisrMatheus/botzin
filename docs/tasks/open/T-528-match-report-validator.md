# T-528: Match report, room deletion and the fresh validator Durable Object

- **Goal:** G4, G5
- **Agent:** re-architect
- **Oracle:** `bun test` in `apps/classic-directory` with a Miniflare/vitest-pool run or the repository's worker test
  harness: a finished eligible match's report writes pending awards, deletes the room, and one new `MatchValidator`
  Durable Object per match re-simulates the replay with `botzin_validator.wasm` across checkpoint-sized requests, then
  commits; a tampered replay rolls back; a quit (no verdict) awards nothing
- **Attempts:** 0/3
- **Depends on:** T-524, T-525, T-526, T-527

## Objective

At the confirmed verdict the room's players submit the match replay; the directory records pending awards through the
accounts worker, deletes the room, and hands the replay to a fresh `MatchValidator` Durable Object whose verdict
commits or rolls back the awards (INV-NET-006).

## Done when

- [ ] Client exports the signed replay at the confirmed verdict (sim C-ABI + TS)
- [ ] Directory `finish` op: eligibility from the room (no CPU, more than one client), pending awards from the
      reported result, room deleted, players returned to the room list
- [ ] `MatchValidator` DO per match id: stores the replay in its SQLite storage, re-simulates in alarm-driven chunks,
      calls commit or rollback once, then deletes its storage
- [ ] Validation documents (content pack, terrain, shapes) served to the DO from the worker's static assets by hash
      (INV-NET-010; no original or converted file)

## Questions

## Attempt log
