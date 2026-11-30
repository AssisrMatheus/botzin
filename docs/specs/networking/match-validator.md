# Match validator

> **Status:** Built (T-528, server half)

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

| Route     | Body                                                                  | Answer                                                    |
| --------- | --------------------------------------------------------------------- | --------------------------------------------------------- |
| `/start`  | `{ matchId, endedAt, channel, expectedReports, seat, seats, replay }` | 202, or 409 when this match already started               |
| `/report` | `{ matchId, seat, replay }`: another seat's replay of the match       | 200 `{ kept }` (false once collecting ended), 404 unknown |
| `/void`   | `{ matchId }`: the directory could not write the pending awards       | 200, 404 unknown                                          |

`seats` are the room's seats as the directory seated them from the seat tickets: `{ seat, account | null, level, team }`.

## Lifecycle

1. **Collecting.** `/start` stores the first replay (`replay/0`) and the state (`meta`) in the object's storage (the
   key-value API of a SQLite-backed Durable Object) and waits for the other seats until every seat reported or
   `COLLECT_MS` passed; each `/report` adds `replay/<n>`.
2. **Validating.** Each replay in arrival order: its `header.build` names the sim build and the three documents; a sim
   build other than the one `botzin_validator.wasm` embeds is invalid at once (`UnknownSimBuild`); otherwise the
   documents are fetched by hash ([Documents](#documents)) and the replay is re-simulated
   ([Re-simulation](#re-simulation)) with the ranked rules (`validate_ranked`: signatures, commit-reveal seed, every
   checkpoint).
3. **Deciding.** The first replay decides: invalid means roll back. Its outcome's seats must carry exactly the
   directory's accounts and levels, else roll back. Another seat's valid replay whose seats disagree on who dropped voids
   the match (ADR 0062 section 1); an invalid other replay is ignored. Otherwise the awards come from
   `botzin_progression::award` (`@botzin/progression-wasm`) over the re-simulated facts: verdict reached (a winning
   team), round 2 reached, every human seat fired, no CPU seat, the room channel, the bots per client, each seat's team,
   kills, alive, dropped, won and signed level, and the decay index from accounts `decay-index`.
4. **Settling.** Accounts `commit` with those awards (they replace the pending values), or `rollback` when nothing is
   awarded or the match is invalid or void. Then the object deletes all its storage and its alarm.

A `/void` rolls back at the next alarm, which is set to now. An account worker or asset fetch that fails is tried again
every `RETRY_MS`.

**Safety net.** Past `TIMEOUT_MS` from `/start`, whatever the phase, the object rolls back; a rollback that still fails
`GIVE_UP_MS` after that is dropped with the storage (the pending rows then stay pending; ranking never reads them). The
timeout is only for a stuck object, never a pacing mechanism.

## Re-simulation

The validator never plays in real time (owner, 2026-11-30). It re-simulates ticks back to back as fast as the sim runs,
with no wall-clock pacing, sleeps or per-tick timers. Each request or alarm runs at most `STEP_TICKS` ticks, carried
from one replay to the next, then persists the position (`meta.tick`) and, when ticks remain, sets the alarm to
`Date.now()` so the next step starts at once. A short match finishes in one request.

- **Sizing the step by CPU.** A Worker cannot read its own CPU time (its clocks stand still while it computes), so the
  budget is a tick count from a measurement: about 21 µs per tick under Bun for the signed fixture, documents, checks,
  signatures and both replays included (`match-validator.test.ts` prints it), so 20 s of CPU is about a million ticks.
  `STEP_TICKS` is 600 000, a multiple of the 30-tick checkpoint, far above the replay cap of 65 536 ticks: every match
  re-simulates in one step, and the stepping only matters if a mode ever outgrows that.
- **Workers Free.** Cloudflare's limits page gives Workers Free 10 ms of CPU per invocation (Durable Objects share the
  Workers limit; 30 s is the Workers Paid default). On that plan a 10-minute match (18 750 ticks, about 0.4 s) does not fit
  one invocation, and `begin` alone (document hashes, every chunk signature, the match creation) can exceed 10 ms.
  `STEP_TICKS` can be lowered with a `vars` change, but `begin` cannot be split. `HYPOTHESIS`: whether the free plan
  enforces 10 ms strictly on Durable Object alarms is unmeasured.
- **The sim state is not serialised.** `packages/validator` (`Validation::begin` and `step`, exported as
  `botzin_validator_begin` and `botzin_validator_step`) keeps the match in the WebAssembly instance's memory between
  steps; the sim has no state export to store. An instance that lost its memory (an evicted isolate) starts the replay
  again from tick 0 (`meta.restarts`), with the same verdict by determinism. Stepping in any budget gives exactly the
  one-shot verdict (`stepped_validation_matches_one_shot_validation`, the validator's Bun test).
- One validator instance per object: two objects in one isolate never share a stepped match.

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

| Var          | Default | Meaning                                                                    |
| ------------ | ------- | -------------------------------------------------------------------------- |
| `STEP_TICKS` | 600000  | Most ticks one request or alarm re-simulates (about 20 s of CPU, measured) |
| `COLLECT_MS` | 15000   | How long the first report waits for the other seats' reports               |
| `TIMEOUT_MS` | 600000  | The safety net: past it the awards roll back                               |
| `RETRY_MS`   | 30000   | Wait before trying an unreachable account worker or asset again            |
| `GIVE_UP_MS` | 3600000 | After the timeout, how long a failing rollback is still tried              |

## Deployment

1. Stage the documents: `pnpm --filter @botzin/sim-derive start stage --docs <derived dir> --out
../../work/cloudflare-site/validation` (for every map and content set a released build can play).
2. `wrangler secret put ACCOUNTS_SERVICE_SECRET` in `apps/match-validator`, the same value as on `botzin-accounts` and
   `botzin-classic-directory`.
3. Deploy `botzin-match-validator` (its migration `v1` creates the `MatchValidator` SQLite class), then
   `botzin-classic-directory` (its `VALIDATOR` service binding needs the validator worker to exist).

Bundle sizes (`wrangler deploy --dry-run --outdir`, 2026-11-30): `botzin-match-validator` 2 585.44 KiB, 864.52 KiB
gzip (the 2.4 MB validator module and the 27 KB award module); `botzin-classic-directory` 189.14 KiB, 47.19 KiB gzip.
Cloudflare removed the compressed size limit on 2026-09-04: only the uncompressed 64 MiB counts, on every plan (both are
also under the former 3 MB free limit).

## Covers

- `apps/match-validator/` is the worker and the `MatchValidator` Durable Object (`match-validator.test.ts`: commit,
  tampered, timeout, void, eviction, retry, seats, the void rule, stepping without waiting, the worker's secret and
  routing); `scripts/fixtures.ts` writes its fixtures.
- `packages/validator/src/validate.rs` (`Validation`) and `packages/validator/src/entry.rs` (the stepped exports).
- `packages/progression-wasm/` is the award table the validator and the directory call.
- `tooling/sim-derive/src/record.rs` (`record_signed_wasm`) writes the signed fixture; `tooling/sim-derive/src/cli.rs`
  (`stage`) the documents layout.
