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

### Match report contract (orchestrator, 2026-11-30; both halves follow it)

Wire: the classic directory's existing MessagePack POST transport (INV-NET-004), one new op.

    { op: 'finish', room: <room id>, token: <member bearer token>,
      matchId: <botzin_net_replay_match_id, 1..64 of A-Za-z0-9._->,
      endedAtMs: <client clock, advisory only>,
      claim: { botsPerClient, seats: [{ seat, kills, alive, dropped, won }] },   // optimistic only
      replay: <bin: botzin_net_export_replay bytes, signed chunks + header> }

Answer: `{ ok: true, pending: [{ seat, bonus, credits }] }` (empty when not eligible or a guest-only match),
or `{ error }`. Sent once per human seat at the confirmed verdict; never on a quit. The client never waits on it:
offline or an error means no points (ADR 0062 "Offline").

Server: first valid report for a matchId fixes the room's result; later reports from other seats are kept for the
dropped-disagreement void rule. Pending awards come from the claim, computed with packages/progression and the
members' ticket levels and the room channel; the MatchValidator replaces them with re-simulated values (accounts
`commit` replaces pending values). The room is deleted after the first eligible report (or once every human seat
reported / 30 s passed, implementer's choice, documented). Eligibility: no CPU seat, >1 client at start, every
human seat has an account for awards (guests get nothing but the match still counts for the others).

### Split

- **T-528a, client half:** record departures in the replay (T-526 open item: a re-simulated `dropped` is always
  false and a match with a departure fails its hash); commit-reveal seed and seat keys at launch; signature exchange
  beside the net messages; replay export and the `finish` report at the confirmed verdict; refresh the account
  standing after it; end-game Bonus and Créditos columns from the `pending` answer (T-529).
- **T-528b, server half:** the directory `finish` op, pending awards through the accounts worker, room deletion, and
  the `MatchValidator` Durable Object (its own worker if the 3 MB free-plan bundle limit needs it) running
  `botzin_validator.wasm` in checkpoint-sized steps, documents fetched by hash from the game's static assets, then
  `commit` or `rollback`; a pending award older than a timeout is rolled back.

## Questions

## Attempt log
