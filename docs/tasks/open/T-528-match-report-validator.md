# T-528: Match report, room deletion and the fresh validator Durable Object

- **Goal:** G4, G5
- **Agent:** re-architect
- **Oracle:** `bun test` in `apps/classic-directory` with a Miniflare/vitest-pool run or the repository's worker test
  harness: a finished eligible match's report writes pending awards, deletes the room, and one new `MatchValidator`
  Durable Object per match re-simulates the replay with `botzin_validator.wasm` across checkpoint-sized requests, then
  commits; a tampered replay rolls back; a quit (no verdict) awards nothing
- **Attempts:** 2/3
- **Depends on:** T-524, T-525, T-526, T-527

## Objective

At the confirmed verdict the room's players submit the match replay; the directory records pending awards through the
accounts worker, deletes the room, and hands the replay to a fresh `MatchValidator` Durable Object whose verdict
commits or rolls back the awards (INV-NET-006).

## Done when

- [x] Client exports the signed replay at the confirmed verdict (sim C-ABI + TS) (T-528a, pending validation)
- [x] Directory `finish` op: eligibility from the room (no CPU, more than one client), pending awards from the
      reported result, room deleted, players returned to the room list (T-528b, pending validation)
- [x] `MatchValidator` DO per match id: stores the replay in its SQLite storage, re-simulates in alarm-driven chunks,
      calls commit or rollback once, then deletes its storage (T-528b, pending validation)
- [x] Validation documents (content pack, terrain, shapes) served to the DO from the worker's static assets by hash
      (INV-NET-010; no original or converted file) (T-528b, pending validation)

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

### Attempt 1 (2026-11-30, re-analyst, Opus): T-528a, the client half

- **Built (sim, `71e99290`):** replay format version 4 with `header.end.departures` (`Recorder::export_with`,
  `NetSession::export_replay` passes the agreed departures that land inside the replay); `Session::replay_leave` and the
  `botzin_sim_replay_leave` export; the validator decodes the departures, checks them (one per client, ascending,
  inside the match, the leaver's runs after `last` neutral), applies `leave` right after tick `last + 1`
  (`Engine::leave`, `WasmEngine` uses the export when present) and excuses a departed seat's missing signatures after
  `last - DEPARTURE_GRACE` (`WINDOW + D_MAX + CHUNK_TICKS` = 41 ticks). `docs/research/replay-format.md` "Departures".
- **Built (client, `f5ea6342`, `14e024a7`):** `apps/game/src/scenes/match/net/ranked/` (commit-reveal handshake,
  `createRankedMatch`, `rankedEligible`), the replay and crypto bindings in `sim-wasm.ts`, the `ranked` hooks of
  `createMatchNet` and the `{ k: 'rank' }` route of `net-link.ts`, the scene wiring (seed into the setup, recorder
  attached before tick 0, `match/report` bus event), `classic-network/match-report.ts` (`finishFields`,
  `readPending`, `seatIdentity`, `fetchSeatTicket` moved there) and `client.finish`, the menu's report and standing
  refresh, `MatchResults` Bonus/Créditos as `(+N)`, `ResultsTable` cells taking text. New spec
  `docs/specs/networking/match-report.md`.
- **Oracle:** `cargo test -p botzin-sim net::replay` 10 passed (new `a_departure_is_recorded_and_re_simulates`);
  `cargo test -p botzin-validator` 15 passed (new `a_signed_replay_with_a_departure_validates_and_reports_dropped`:
  valid ranked, seat 1 dropped, a stripped pre-grace signature → `MissingSignature`, a later departure →
  `HashMismatch`, an earlier one → `Malformed`); whole `botzin-sim` lib 503 passed (GOLDEN_HASH_10000 unchanged);
  `botzin-sim-derive` 12 passed with the rebuilt sim wasm. `bun test` in `apps/game`: `ranked-match.test.ts` 4 passed
  (two real-wasm peers settle one seed, sign every chunk, export byte-equal replays the validator wasm accepts
  ranked with the guest at level 1 and the account at level 2; a forged signature → no report; a bad reveal refuses
  the match; `rankedEligible` refuses CPU, sandbox, observer, one person), `match-report.test.ts` 6 passed (the
  `finish` body equals the contract plus the transport's `op` and `versions`; error, offline and no seat → no
  points), `net-session.test.ts` +4 (join gated, refusal fails the match, step and verdict per pump, a quit never
  steps or reports), `MatchResults.dom.test.tsx` 2 passed. The classic-menu DOM tests that read
  `packages/classic-menu/dist/botzin_classic_menu.wasm` fail in this worktree only because that wasm is not built here.
- **For T-528b:** the body carries `versions` beside the contract fields (every directory op does); `matchId` is the
  64-hex start digest; the replay ends on the first whole checkpoint at or after the verdict tick (reason
  `verdict`), or on the seat's signed tail when its session stopped first. The header's `account`/`level` are
  self-declared from the seat's own ticket: cross-check them with the member's verified ticket. The validator is
  two-client only, but the client reports team matches of people too (refuse or extend). After `finish` deletes the
  room, the menu's `returnToRoom` still sends `rematch` 10 s after the results. Lightning presentation still uses the
  room seed, not the commit-reveal seed (presentation only).
- **Open:** none on the client side. Note for reading replays: in the signed departure test the state at tick 2000
  shows no winner and `Running` because the verdict after the leave was followed, after `delaysMs.end`, by the next
  mission with the one remaining client (`turn.rs` resets `initial_num_clients` and the winner); the client closes its
  replay on the checkpoint right after the verdict, inside the `over` phase.

### Attempt 2 (2026-11-30, re-analyst, Opus): T-528b, the server half

- **Built (`bb902729` validator):** `Validation::begin` / `step` (the one-shot `validate_with_releases` and
  `validate_ranked` are it stepped once, departures included after the rebase), `botzin_validator_begin` /
  `botzin_validator_step` / `botzin_validator_outcome_ptr|len` (`Outcome::to_json`, with each seat's `team` and the
  `cpuSeats` count). **(`e25b0865`)** `packages/progression-wasm`: the ADR 0062 table as a 27 KB C-ABI module and its
  TS loader `award.ts`, so the TS workers never copy the table (progression stays `no_std`). **(`b69d68ba`)**
  `sim-derive fixtures --signed <max>` (a ranked match between `.wasm` peers whose script equips and fires, cut at the
  verdict, tick 3402 on the synthetic world, signed by `acc-red` L1 and `acc-white` L2) and `sim-derive stage` (the
  content-addressed `<kind>/<sourceSha256>.json` + `blobs/<sha256>` layout). **(`c03c6093`)**
  `packages/classic-directory/src/finish.ts` and the `finish` op (1 MiB frames for `finish` only), the worker's
  `finished/` records and `services.ts` (ACCOUNTS JSON, VALIDATOR MessagePack, secret header); `apps/match-validator`
  (worker + `MatchValidator` DO, own `ASSETS` over `work/cloudflare-site/validation`). Specs: `classic-directory.md`
  "Match report and awards", new `match-validator.md`; ADR 0020 follow-up G amendment.
- **Decisions:** a counted match (launched, no CPU seat, >1 player) deletes its room at the first report, awarded or
  not; awards need a 1v1 (the validator is two-client), channel 1 to 3 (888 none), a signed replay of the `matchId`
  whose header seats equal the verified seat tickets (else void, no awards). `rematch` after the deletion answers 400
  `Room expired`. Order: decay-index → validator `/start` → `award-pending` (failure voids the validator). The
  validator re-simulates back to back, `STEP_TICKS` 600 000 per request/alarm (about 20 s CPU at the measured 21 µs per
  tick), re-arms at `Date.now()`, so every match finishes in one step; `TIMEOUT_MS` 10 min is only a safety net.
- **Oracle:** `cargo test -p botzin-validator` 16 passed (new `stepped_validation_matches_one_shot_validation`: valid,
  departure, forged input, forged hash, unsigned ranked/unranked, not a replay, at 1, 30, 97 and 2000 ticks per step);
  validator `bun test` 8 passed (stepped exports equal one-shot on every fixture and tamper case at 30, 97, 10^6);
  `cargo test -p botzin-progression-wasm` 3 and its `bun test` 3; `cargo test -p botzin-sim-derive stage` 1;
  `packages/classic-directory` `bun test` 40 (finish: eligible → pending, room deleted, one validator; later seat →
  `/report`; quit → no call; accounts down → room deleted, no awards; validator down; award-pending down → void;
  unrankable counted matches (unsigned, other match, account/level not the ticket, 888, guest-only, not a replay, team
  match) → room deleted, nothing; CPU room kept; rematch → `Room expired`; frame limits); `apps/classic-directory`
  `bun test` 18 (the DO with fake bindings); `apps/match-validator` `bun test` 11 (real validator wasm: commit of
  re-simulated values `acc-red` -8/20 and `acc-white` 14/30 in one alarm, 6804 ticks, clock frozen; 300-tick steps
  re-armed at now commit the same; tampered → rollback; timeout → rollback; void; eviction restarts and commits the
  same; accounts retry; seats ≠ tickets → rollback; the dropped-disagreement void rule; worker secret and routing).
- **Bundles (`wrangler deploy --dry-run --outdir work/t-528/bundles/<app>`):** see `match-validator.md` "Deployment".
- **Open:** Workers Free gives 10 ms CPU per invocation (Cloudflare limits page), not 30 s; one match does not fit,
  and `begin` alone may exceed it (`HYPOTHESIS`: strictness on DO alarms unmeasured). The sim has no state export, so an
  evicted isolate restarts from tick 0. One validator build is held (older builds → `UnknownSimBuild`, INV-NET-010).
  Staging the documents into `work/cloudflare-site/validation` belongs in the release flow (not wired here).

### Attempt 3 (2026-11-30, re-analyst, Opus): integrity fixes from the T-523 batch validator

- **Built (`ff8540f6`, accounts):** `a_stale_lower_level_never_lowers_the_stored_level` pins `MAX(highest_level, ?)`
  (M6b: fails with the guard replaced by the plain value).
- **Built (`98657920`, directory):** a counted round (no CPU seat, more than one player) now holds its room like a
  ten-seat round (`holdsRound`): a seat's `rematch` (the client's mid-match exit, `match/left-round`) or `leave` only
  marks it returned or detached, so the seat still playing reports the round with the leaver dropped; the room reopens
  once every attached seat returned, is deleted by the report, or expires with the last attached heartbeat. A finished
  round is found by room and member token (`finished/<room>-<launch>`), never by the client's match id; a later report
  reaches the validator only when its `matchId` and its replay's `signatures.matchId` both name the round's match; an
  unrankable first report no longer settles the round (another seat's rankable report ranks it).
- **Built (`a7423b19`, MatchValidator):** `/start` and `/report` refuse a replay of another match (400
  `other_match`), and a stored one is invalid at `open`. `decide` validates every collected replay; any valid one may
  prove the match, invalid ones are ignored, only "none valid" rolls back; the longest valid replay decides (a seat
  cannot cut its replay short of the verdict); valid replays that disagree on who dropped still void. ADR 0062
  section 4 step 3 and `match-validator.md` "Deciding" amended; `classic-directory.md` updated.
- **Oracle:** `packages/classic-directory` `bun test` 44 passed (new: leave mid-round then finish, both leavers: white
  dropped -24 at level 2, red dropped -12 at level 1, room deleted after; an unrankable first report then a rankable
  one awards; a later report with a replay of another match, or naming another match, reaches no validator; the three
  fail on the old code). `apps/classic-directory` `bun test` 18 passed. `apps/match-validator` `bun test` 17 passed
  (new: a tampered first report beside a valid one commits the re-simulated values with the real wasm; another match
  refused at `/start` and `/report` and invalid when stored; the longest valid replay decides; no verdict, a CPU seat,
  round 1, a seat that never fired → rollback, which fails under the M5a and M14 mutations; the first three fail on
  the old code). `cargo test -p botzin-accounts` 29 passed; `cargo test -p botzin-validator` 19 passed (unchanged crate). This
  worktree's fixtures were regenerated (`pnpm fixtures`) from its own sim wasm; the validator wasm must be built after
  the sim wasm (it embeds the sim hash; built first it reports `unset` and every replay is `UnknownSimBuild`).
- **Open (needs an architecture decision, not fixed here):**
  1. The directory cannot tie a replay header's per-match seat keys to the room's members (the keys go peer to peer at
     launch). A seat can fabricate a whole signed match (both keys its own) with the right accounts, levels, channel and
     bots, report it first, and the round ranks with that match id; the honest report of the real match is then ignored.
     Proposed fix: each seat registers its per-match public key with the directory at launch (a `rank-key` op on the
     launched round), and `rankedSeats` requires the header's keys to equal the registered ones; then only the real
     match can validate, and the directory may forward every report of the round to the validator.
  2. Same root: a header with the real accounts and a garbage `signatures.matchId` reported first names the round's
     validator; that replay fails validation, and the honest report (the real match id) is ignored, so the loser
     dodges. Closed by item 1, or by the directory recomputing the start digest.
  3. `HYPOTHESIS`: a leaver's own replay may end before its departure lands in it (`export_replay` keeps only the
     departures inside the replay), so its `dropped` is false; reported by a malicious leaver, the dropped sets disagree
     and the match is void (a dodge of the -12). Check what the leaver's export holds; if so, compare dropped facts only
     where both replays cover the departure tick.
  4. Behaviour change to review: in a counted two-seat round, the first seat to return now waits in the room
     (`roundActive`) until the other returns or the report deletes the room, as in ten-seat rounds.

### Attempt 4 (2026-11-30, re-analyst, Opus): seat keys bound to the room, the leaver's own replay

Scope: Attempt 3 "Open" items 1 to 3.

- **Built (directory, items 1 and 2):** a `rankKey` op (`registerRankKey`, `packages/classic-directory/src/directory.ts`):
  each human seat of a launched counted round registers, with its member token and the round's `launch`, its
  per-match public key, seed commitment and match id (64 hex each). Final once set (same values accepted, others
  `Ranked key already registered`); the other seats may register up to `RANK_KEY_WINDOW_MS` (30 s) after the first
  (`Ranked registration closed`), so a seat cannot opt in once the match goes its way; a returned seat cannot register;
  a new launch or a reopened room forgets them. `roundOf` takes the round's match id and keys from the registrations
  (only when every seat registered the same match id; otherwise the round is unranked: an unbound seat could be
  impersonated). `rankedSeats` and later reports require `signatures.matchId`, the report's `matchId` and every header
  key and commitment to equal the registered ones, so a match one seat signed alone, or a garbled match id reported
  first, never names the round's validator and the honest report still ranks it. `/start` now carries `keys`.
- **Built (validator):** `/start` requires `keys` (one 64-hex key per seat, else 400) and refuses a replay whose header
  keys differ (400 `other_match`), as does `/report`; a stored replay whose keys differ is invalid at `open`.
- **Built (client):** `createRankedMatch` gets `register`; right after `attach` records the header it hands its own
  seat's key and commitment and `replayMatchId()` to it, before tick 0; the scene emits `match/rank-key`, the menu calls
  `session.rankKey` → `client.rankKey` (`rankKey` op, `rankKeyFields`, 10 s timeout, never awaited by the match).
- **Item 3, confirmed:** `NetSession::departures` lists only the other seats and a leaver confirms no tick past its
  last stamped one, so its own replay ends before `last + 1` and names no departure
  (`a_leavers_own_replay_ends_before_its_departure_lands`, `packages/sim/src/net/replay_tests.rs`). Fixed in the
  validator's dropped rule (`disagrees`, `apps/match-validator/src/match-validator.ts`): a replay that ends before a
  departure the other replay records lands is silent on that seat; one that runs past it and shows the seat playing
  still disagrees (a made-up departure stays caught).
- **Oracle:** `pnpm --filter @botzin/classic-directory test` 49 passed (new: a fabricated match with keys of its own,
  then the real one ranks; a garbled match id first, then the honest report ranks; unregistered or disagreeing match
  ids are unranked; registration final, bound to the launch, closed past the window; a returned seat cannot register
  and a reopened room forgets keys; the first four fail with the Attempt 3 `finish.ts`).
  `pnpm --filter @botzin/classic-directory-worker test` 18 passed (registers both seats through the stored room;
  `/start` carries the keys). `pnpm --filter @botzin/match-validator test` 19 passed (new: foreign or missing keys
  refused at `/start` and `/report` and invalid when stored; a leaver's replay ending before its departure lands
  commits, one running past it rolls back; both fail with the Attempt 3 file). `cargo test -p botzin-sim --lib
net::replay` 11 passed. `cargo test -p botzin-validator` 19 passed (crate unchanged). `apps/game`: `match-report.test.ts` and
  `ranked/` 12 passed (new: each seat registers its own header key, commitment and the reported match id once, before
  tick 0; the `rankKey` request fields and answer). Whole `pnpm --filter @botzin/game test`: 3024 passed, 4 failed
  on missing worktree inputs (`work/scripts`, `work/sim`, `classic-menu` wasm); after linking them and building the
  wasm, 3 pass and `src/renderer/loaded-world.test.ts` (a real-GPU browser materials check of a local match, which
  never runs the ranked side) still times out waiting for the match in this worktree.
- **Open:** the window is measured from the first registration, not from tick 0 (the directory never sees tick 0); a
  seat can still opt out before the match by not registering, which leaves the round unranked for both, by design.
