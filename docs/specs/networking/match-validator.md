# Match validator

> **Status:** Built (T-528, server half; T-530, stepped on the Workers Free CPU limit)

ADR 0062 section 4 step 3, ADR 0020 Decision 4 and follow-up G, INV-NET-006, INV-NET-007, INV-NET-009, INV-NET-010.
The `MatchValidator` is one Durable Object per ranked match, named by its match id, in its own worker
(`apps/match-validator`, `botzin-match-validator`). The classic directory starts it at the first ranked report
([`classic-directory.md`](classic-directory.md#match-report-and-awards)); it re-simulates the signed replays with the
released `botzin_validator.wasm`, awards from its own final state, asks the account worker to commit or roll back, and
deletes its storage.

## Routes

The worker has no route and `workers_dev` is off: only the directory's `VALIDATOR` service binding reaches it. Every
request is a `POST` with a MessagePack body and the header `X-Botzin-Service-Secret: <ACCOUNTS_SERVICE_SECRET>`
(401 without or with another value, compared in constant time; 503 when the worker has no secret). The body's
`matchId` (1 to 64 of `A-Za-z0-9._-`, else 400) names the Durable Object (`idFromName`).

| Route     | Body                                                                        | Answer                                                                       |
| --------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `/start`  | `{ matchId, endedAt, channel, expectedReports, seat, seats, keys, replay }` | 202, 409 when this match already started, 400 `other_match`                  |
| `/report` | `{ matchId, seat, replay }`: another seat's replay of the match             | 200 `{ kept }` (false once collecting ended), 404 unknown, 400 `other_match` |
| `/void`   | `{ matchId }`: the directory could not write the pending awards             | 200, 404 unknown                                                             |

`seats` are the room's seats as the directory seated them from the seat tickets: `{ seat, account | null, level, team }`.
`keys` are each seat's per-match public key as the seat registered it with the directory before tick 0 (64 lower-case
hex, seat order, one per seat, else 400; [`classic-directory.md`](classic-directory.md#ranked-key-registration)).
Every replay is bound to the object's match: one whose header `signatures.matchId` (lower-case hex) is not the match id,
or whose header seat keys are not `keys`, is refused with 400 `other_match` and never stored, and a stored one that
does not match is invalid when validated (as is every replay of a match stored without `keys`). So a seat cannot void
the match with a valid replay of another of its matches, nor prove a match it signed alone with keys of its own.

## Lifecycle

1. **Collecting.** `/start` stores the first replay (`replay/0`) and the state (`meta`) in the object's storage (the
   key-value API of a SQLite-backed Durable Object) and waits for the other seats until every seat reported or
   `COLLECT_MS` passed; each `/report` adds `replay/<n>`.
2. **Validating.** Each replay in arrival order: its `header.build` names the sim build and the three documents; a sim
   build other than the one `botzin_validator.wasm` embeds is invalid at once (`UnknownSimBuild`); otherwise the
   documents are fetched by hash ([Documents](#documents)) and the replay is re-simulated
   ([Re-simulation](#re-simulation)) with the ranked rules (`validate_ranked`: signatures, commit-reveal seed, every
   checkpoint), in steps, each persisting the validator's whole state in `meta.state`.
3. **Deciding.** Every replay collected for the match is validated, and any one that validates may prove it: a seat's
   own invalid replay (tampered, cut, of an unknown build) is ignored and never voids what another seat's valid replay
   proves; only when none validates is the match rolled back. Among the valid replays the longest (the most re-simulated
   ticks; the earliest stored on a tie) decides, because each carries every seat's checkpoint signatures: a seat cannot
   cut its own replay short of the verdict so that it awards nothing. Its outcome's seats must carry exactly the
   directory's accounts and levels, else roll back. Valid replays that disagree on who dropped void the match (ADR 0062
   section 1). A replay that ends before a departure lands (tick `last + 1` of the departure the other replay's
   `header.end.departures` records) cannot record it and is silent on that seat, not a disagreement: a leaver's own
   replay stops at its last stamped tick and never names its own departure (`NetSession::departures` lists only the
   other seats; `a_leavers_own_replay_ends_before_its_departure_lands`), so it cannot void the match to dodge its loss.
   A replay that runs past the landing tick and still shows the seat playing does disagree: that catches a departure a
   remaining seat made up. Otherwise the awards come from `botzin_progression::award` (`@botzin/progression-wasm`) over the
   re-simulated facts: verdict reached (a winning team), round 2 reached, every human seat fired, no CPU seat, the room
   channel, the bots per client, each seat's team, kills, alive, dropped, won and signed level, and the decay index from
   accounts `decay-index`.
4. **Settling.** Accounts `commit` with those awards (they replace the pending values), or `rollback` when nothing is
   awarded or the match is invalid or void. Then the object deletes all its storage and its alarm.

A `/void` rolls back at the next alarm, which is set to now. An account worker or asset fetch that fails is tried again
every `RETRY_MS`.

**Safety net.** Past `TIMEOUT_MS` from `/start`, whatever the phase, the object rolls back; a rollback that still fails
`GIVE_UP_MS` after that is dropped with the storage (the pending rows then stay pending; ranking never reads them). The
timeout is only for a stuck object, never a pacing mechanism.

## Re-simulation

The validator never plays in real time (owner, 2026-11-30). It re-simulates ticks back to back as fast as the sim runs,
with no wall-clock pacing, sleeps or per-tick timers. The only reason to split the work is the CPU limit of one
invocation: Workers Free gives 10 ms per request or alarm, Durable Object alarms included (Cloudflare Workers limits
page, "CPU time", read 2026-11-30; 30 s is the Workers Paid default). The page adds that an isolate has "some built-in
flexibility" for infrequent overruns and is terminated when it hits the limit consistently, so steady steps must stay
under 10 ms; a rare longer one (a cold isolate, deadcolony's match creation) is tolerated.

- **Work units.** `packages/validator` (`Validation`, exported as `botzin_validator_open`, `botzin_validator_step`,
  `botzin_validator_spent`, `botzin_validator_export`) does every check one-shot validation makes, in the same order,
  as work counted in units of one re-simulated tick, from their measured cost in `botzin_validator.wasm`: the
  release, cap and build checks at `open` (about 1.2 to 1.6 ms); the three document hashes at 512 bytes per unit; the
  header, shape and commit-reveal checks; every checkpoint's two Ed25519 signatures at 90 units; creating the match
  (parsing the content pack and building the world) at 2 000 units; then one unit per tick. A step does at most its
  budget of units, always at least its first piece of work, so every step makes progress; a piece that does not fit
  what is left waits for the next step, so on the free budget creating the match is a step of its own.
- **Sizing.** `STEP_TICKS` is 1 200 units. Measured in workerd (`wrangler dev`, the Workers runtime; wall time minus a
  no-op request, an upper bound on CPU; `work/t-530/step-timing.md`): a tick is 3.5 to 3.7 µs, a 1 200-tick step
  4.2 ms, 6.1 to 6.3 ms with `export`, `put` and `setAlarm`; a check step 4.2 to 5.1 ms; the step that creates the match
  6.8 to 6.9 ms. That leaves 30% or more of the 10 ms. A cold isolate's first steps take 13 to 20 ms once. Creating the
  match on deadcolony (1.7 MB of shapes) takes 12.6 to 14.2 ms in V8, over the limit, once per replay and once per
  eviction; splitting the sim's creation would bring it under.
- **Persisted state.** After every step that leaves work, the object stores the validator's whole state
  (`Validation::export`, about 3.8 KB) in `meta.state` with `meta.tick`, in the same `put` as the rest of `meta`, then
  sets the alarm to `Date.now()` so the next step starts at once. The state is byte-deterministic: the format, the
  replay it belongs to (end tick, checkpoint count, last recorded state hash), the phase and its position, and in the
  re-simulation both input cursors with their running SHA-256 contexts (`packages/validator/src/sha.rs`) and the
  engine's state: the `fired` bits, the state hash and the sim's `MatchState` as `MessagePack` with named fields (the
  whole rollback state, ADR 0006; `Session::replay_restore` installs it). Equal validations write equal bytes however
  they were stepped or resumed.
- **Eviction.** An instance without the running validation (a fresh isolate) fetches the documents again and calls
  `open` with `meta.state`: in the re-simulation that recreates the match from the documents and the setup and installs
  the persisted state, whose hash must match (7 to 8 ms in workerd), and that step does at most `RESUME_TICKS` (300)
  more. `meta.resumes` counts them. A state the validator cannot resume (another replay, damaged bytes) is dropped and
  the replay starts again from its beginning (`meta.restarts`). The document hashes are checked once per validation;
  a document that changed between steps can only make a checkpoint differ, so it makes the replay invalid, never valid.
- **Equivalence.** Stepping in any budget, with or without a resume before every step, gives exactly the one-shot
  verdict and outcome (`resumed_validation_matches_one_shot_validation`, the validator's Bun test over every fixture
  and tamper case, and the MatchValidator test with an instance evicted before every step).
- One validator instance per object: two objects in one isolate never share a stepped match.

### Requests per match

Units per replay of `T` ticks are about `6 000 + 4T` (documents about 3 994, 7 362 on deadcolony; signatures about 3
per tick; creation 2 000; the ticks), so about `(6 000 + 4T) / 1 200` steps. Each step is one Durable Object request
(an alarm) and writes two rows (`meta`, `setAlarm`). With two replays validated:

| Match                                | Ticks  | Steps per replay | DO requests | Rows written |
| ------------------------------------ | ------ | ---------------- | ----------- | ------------ |
| About 1 min 49 s (the T-528 fixture) | 3 402  | 17               | about 37    | about 80     |
| 10 minutes                           | 18 750 | 68               | about 138   | about 285    |
| The replay cap                       | 65 536 | 224              | about 450   | about 910    |

Workers Free allows 100 000 Durable Object requests (alarms included) and 100 000 rows written per day (Durable Objects
pricing page, read 2026-11-30). Rows written bind first: about 350 ten-minute ranked 1v1 matches a day, about 1 250 of
the fixture's length. The DO requests allow about 720 ten-minute matches.

## Documents

INV-NET-010: the validator holds only data derived for the simulation, never an original or converted file. The worker's
`ASSETS` binding serves `work/cloudflare-site/validation/`, the layout `sim-derive stage` writes from a derived
documents directory (what `sim-derive derive` writes):

- `<kind>/<sourceSha256>.json`: the manifest entry `{ sourceSha256, sha256 }` for the hash a replay names, kind
  `content`, `terrain` or `shapes`;
- `blobs/<sha256>`: the derived bytes.

The object builds the `botzin-sim-docs` manifest from the three entries; the validator checks each document against
it again (`CorruptDocument`). A hash the assets do not hold makes the replay invalid (`UnknownDocument`); any other fetch
failure is retried. The same layout can be published under the game site's `/validation/` path.

## Tunables

`wrangler.jsonc` `vars` (strings; a missing or non-positive value takes the default):

| Var            | Default | Meaning                                                                                                              |
| -------------- | ------- | -------------------------------------------------------------------------------------------------------------------- |
| `STEP_TICKS`   | 1200    | Most units of work (one unit is one re-simulated tick) one request or alarm does: about 4.2 ms, under the free 10 ms |
| `RESUME_TICKS` | 300     | The step budget after an instance recreated the match from the persisted state (that costs 7 to 8 ms)                |
| `COLLECT_MS`   | 15000   | How long the first report waits for the other seats' reports                                                         |
| `TIMEOUT_MS`   | 600000  | The safety net: past it the awards roll back                                                                         |
| `RETRY_MS`     | 30000   | Wait before trying an unreachable account worker or asset again                                                      |
| `GIVE_UP_MS`   | 3600000 | After the timeout, how long a failing rollback is still tried                                                        |

## Deployment

1. Stage the documents: `pnpm --filter @botzin/sim-derive start stage --docs <derived dir> --out
../../work/cloudflare-site/validation` (for every map and content set a released build can play). **Publish Botzin**
   (`.github/workflows/cloudflare.yml`) does this for every map in `work/sim/dev`, builds the validator and award modules
   and deploys this worker before the site's Worker. The site serves the same derived documents under `sim/<version>/`
   already, so their landing under the site tree exposes nothing new (INV-NET-010).
2. `wrangler secret put ACCOUNTS_SERVICE_SECRET` in `apps/match-validator`, the same value as on `botzin-accounts` and
   `botzin-classic-directory`.
3. Deploy `botzin-match-validator` (its migration `v1` creates the `MatchValidator` SQLite class), then
   `botzin-classic-directory` (its `VALIDATOR` service binding needs the validator worker to exist).

Bundle sizes (`wrangler deploy --dry-run --outdir`, 2026-11-30): `botzin-match-validator` 3 896.64 KiB, 1 093.16 KiB
gzip after T-530 (the 3.7 MiB validator module, which now decodes the sim's `MatchState`, and the 27 KB award module;
2 585.44 KiB before); `botzin-classic-directory` 189.14 KiB, 47.19 KiB gzip. Cloudflare removed the compressed size
limit on 2026-09-04: only the uncompressed 64 MiB counts, on every plan (the validator is now above the former 3 MB
free limit, which no longer applies).

## Covers

- `apps/match-validator/` is the worker and the `MatchValidator` Durable Object (`match-validator.test.ts`: commit,
  tampered, timeout, void, eviction before every step, a state that cannot be resumed, retry, seats, the void rule, a
  tampered first report beside a valid one, a replay of another match, the longest valid replay, the re-simulated
  eligibility facts, stepping without waiting, the worker's secret and routing); `scripts/fixtures.ts` writes its fixtures.
- `packages/validator/src/validate.rs` (`Validation`), `packages/validator/src/entry.rs` (the stepped exports),
  `packages/validator/src/sha.rs` (the resumable SHA-256) and `packages/validator/src/engine.rs` (`export_state`,
  `import_state`).
- `packages/progression-wasm/` is the award table the validator and the directory call.
- `tooling/sim-derive/src/record.rs` (`record_signed_wasm`) writes the signed fixture; `tooling/sim-derive/src/cli.rs`
  (`stage`) the documents layout.
