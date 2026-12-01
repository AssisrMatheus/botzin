# Ranked points, validation and ranking (T-523)

Owner request, 2026-11-30: after a finished match, award account points optimistically, re-simulate the match in a
fresh Durable Object, delete the room, then commit or roll back; ranking, badges and the room gate read committed
points; CPU badges; the original's room restrictions with a dialog; Cloudflare free services only; the game works
offline. Rules: [ADR 0062](../adr/0062-ranked-points-and-progression.md). Parent: `tasks/open/T-523-ranked-points.md`.

## What landed (all on main, pushed)

- The original's points formula lived on the lost MASE server; ADR 0062 holds our table, attacked by an adversarial
  review and approved by the orchestrator on the owner's delegation. The game-finish trigger was already a faithful
  port of `checkGameState`; points need more than one client and no CPU seat.
- T-524 `packages/progression` (+ `packages/progression-wasm`), T-525 D1 ledger, ranking and seat tickets in
  `apps/accounts`, T-526 signed replay chunks and commit-reveal seed, T-527 seat tickets and the server-side room gate
  (also on `settings` and `start`), T-528 the `finish` report, room deletion, `apps/match-validator` (one DO per
  match; any valid replay proves the result; seat keys registered with the directory before tick 0; a leaver's short
  replay is silent), T-529 standing in the menu (`committed (+pending)`, `rank/total`), badges on room cards (CPU
  Novice 1, Advanced 5, Pro 9), the explained room-gate notice, Bonus/Créditos columns, T-530 stepped, resumable
  validation under the free 10 ms CPU limit (every map's step under 8 ms locally).
- `.github/workflows/cloudflare.yml` deploys accounts (migration 0003), the match validator (documents staged for
  every map) before the site, and pushes the `production` secret `ACCOUNTS_SERVICE_SECRET` to all three workers.

## Not done, not checked

- **Validation:** first batch validator FAIL (T-527, T-528, T-530); all three fixed with failing-first tests, but the
  second validator pass was stopped by the owner ("commit and push everything regardless"). Tasks stay open.
- Production CPU of the validator is unmeasured (local workerd wall time only); a cold isolate's first step can run
  over (22 ms once on deadcolony). Free-plan capacity is about 310 ten-minute 1v1 matches a day (DO rows written).
- Team matches (2v2+) are counted but never awarded (the validator is two-client).
- The deploy run itself was not watched; check **Publish Botzin** and the three workers after it.
- `src/renderer/loaded-world.test.ts` flakes on the real GPU under load; it passed 6 of 6 alone.
- A commit `9bbf28ea` also carries another session's uncommitted wasm-strip and CSS-comment edits (owner: push
  everything).

## Next

1. Check the Publish Botzin run, then the live accounts, directory and validator workers; play a 1v1 between two
   accounts and watch the award go pending, then committed.
2. Run the second validator pass on T-527, T-528, T-530 and close T-523.
3. Measure validator CPU in Cloudflare's dashboard; split further if any step exceeds 10 ms.
