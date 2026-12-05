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

| Route     | Body                                                                              | Answer                                                                       |
| --------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `/start`  | `{ matchId, endedAt, channel, bots, expectedReports, seat, seats, keys, replay }` | 202, 409 when this match already started, 400 `other_match`                  |
| `/report` | `{ matchId, seat, replay }`: another seat's replay of the match                   | 200 `{ kept }` (false once collecting ended), 404 unknown, 400 `other_match` |
| `/void`   | `{ matchId }`: the directory could not write the pending awards                   | 200, 404 unknown                                                             |

A ranked start may also carry `absences`, the directory's independently recorded per-seat tick windows from the same
registered match and keys. The object freezes these with its metadata. Each verification, including a restart from a
persisted step, uses the same evidence. Player reports supply only the replay. The Worker bounds each v5 gap
by the directory's independently estimated maximum tick and checks any expiry departure against the fixed
drop tick. It passes the exact first and last neutral ticks and authenticated return key for each proven gap
to `botzin_validator_open_recovered`, which verifies the active segments and neutral samples.

`bots` is the directory's launched bots-per-client count (required on new starts, a safe integer).
`seats` are the room's ordered seats as the directory seated them from the seat tickets and launched teams: `{ seat, account | null, level, team }`.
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
   directory's seat ids, accounts, levels and teams in order, and the outcome's `botsPerClient` must match the
   launched `bots`, else roll back. Matches already in flight at upgrade without stored `bots` skip only that
   comparison. Valid replays that disagree on who dropped void the match (ADR 0062
   section 1). A replay that ends before a departure lands (tick `last + 1` of the departure the other replay's
   `header.end.departures` records) cannot record it and is silent on that seat, not a disagreement: a leaver's own
   replay stops at its last stamped tick and never names its own departure (`NetSession::departures` lists only the
   other seats; `a_leavers_own_replay_ends_before_its_departure_lands`), so it cannot void the other seats' earned awards.
   A replay that runs past the landing tick and still shows the seat playing does disagree: that catches a departure a
   remaining seat made up. Otherwise the awards come from `botzin_progression::award` (`@botzin/progression-wasm`) over the
   re-simulated facts: verdict reached (a winning team), round 2 reached, every human seat fired, no CPU seat, and each account seat's enemy kills, departure and win status.
4. **Settling.** Accounts `commit` with those awards (they replace the pending values), or `rollback` when nothing is
   awarded or the match is invalid or void. Then the object deletes all its storage and its alarm.

A `/void` rolls back at the next alarm, which is set to now. An account worker or asset fetch that fails is tried again
every `RETRY_MS`.

**Safety net.** Past `TIMEOUT_MS` from `/start`, whatever the phase, the object rolls back; a rollback that still fails
`GIVE_UP_MS` after that is dropped with the storage (the pending rows then stay pending; ranking never reads them). The
timeout is only for a stuck object, never a pacing mechanism.

## Re-simulation

The ranked setup must be normal and have no scenario override. The Rust validator checks this before
re-simulation, independently of the directory and client. A rejected setup cannot award points.

The validator never plays in real time (owner, 2026-11-30). It re-simulates ticks back to back as fast as the sim runs,
with no wall-clock pacing, sleeps or per-tick timers. The only reason to split the work is the CPU limit of one
invocation: Workers Free gives 10 ms per request or alarm, Durable Object alarms included (Cloudflare Workers limits
page, "CPU time", read 2026-11-30; 30 s is the Workers Paid default). The page adds that an isolate has "some built-in
flexibility" for infrequent overruns and is terminated when it hits the limit consistently, so steady steps must stay
under 10 ms; a rare longer one (the first steps of a cold isolate) is tolerated.

- **Work units.** `packages/validator` (`Validation`, exported as `botzin_validator_open`, `botzin_validator_step`,
  `botzin_validator_spent`, `botzin_validator_export`) does every check one-shot validation makes, in the same order,
  as work counted in units of one re-simulated tick, from their measured cost in `botzin_validator.wasm`: the
  release, cap and build checks at `open` (about 1.2 to 1.6 ms); the three document hashes at 512 bytes per unit; the
  header, shape and commit-reveal checks; every checkpoint's two Ed25519 signatures at 90 units; creating the match
  at 1 000 units on the staged documents (reading the content image, 500, then the terrain, the shapes, the world and
  the start, 500; a content pack JSON costs 1 000 to read); then one unit per tick. A step does at most its budget of
  units, always at least its first piece of work, so every step makes progress; a piece that does not fit what is left
  waits for the next step, so creating the match is a step of its own. A piece's cost never depends on the instance,
  so a validation evicted before every step takes exactly the steps of one never evicted.
- **Precomputed documents.** The maps and the content of a release never change, so what creating a match would
  compute from them every time is computed once on the local machine by `sim-derive stage` ([Documents](#documents)):
  the content pack as a binary image of the parsed pack and every interior with its hull polygons decoded. The
  validator reads them in a third of the time (deadcolony's creation went from 12.6 to 14.2 ms to 2.9 ms in V8). The
  same pattern as `../odinlite-game`'s exported map metadata: a versioned, flat artifact the runtime loads without
  re-deriving, produced by the runtime's own code, with a parity test that the precomputed values equal the live ones
  bit for bit.
- **Sizing.** `STEP_TICKS` is 1 000 units. Every warm step on every released map measures under 8 ms in workerd with
  its storage writes ([Step timing](#step-timing)): a re-simulation step about 6 ms (4.0 ms of ticks, 2 ms of
  `export`, `put` and `setAlarm`), check steps 3.2 to 4.9 ms, the create step 3.5 to 4.9 ms, the heaviest, a resume
  step on deadcolony after an eviction, 7.2 to 7.9 ms (1.9 ms of it the asset fetch). A cold isolate's first steps can
  run over once (deadcolony's create step 22 ms in V8's first run).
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
  the persisted state, whose hash must match (2.8 to 5.4 ms in workerd, deadcolony the most), and that step does at
  most `RESUME_TICKS` (100) more. `meta.resumes` counts them. A state the validator cannot resume (another replay, damaged bytes) is dropped and
  the replay starts again from its beginning (`meta.restarts`). The document hashes are checked once per validation;
  a document that changed between steps can only make a checkpoint differ, so it makes the replay invalid, never valid.
- **Equivalence.** Stepping in any budget, with or without a resume before every step, gives exactly the one-shot
  verdict and outcome (`resumed_validation_matches_one_shot_validation`, the validator's Bun test over every fixture
  and tamper case, and the MatchValidator test with an instance evicted before every step).
- One validator instance per object: two objects in one isolate never share a stepped match. A replay session does not allocate or
  record solo spectator history and builds no drawable replicas; the validator needs only its own state and
  input cursors.

### Absence and recovery

A 1v1 ranked match stays ranked when a seat loses its link and comes back, or expires after the 150 s grace (T-555;
wire contract `work/ranked-recovery-protocol.md`). Besides its chunk signatures, every seat signs **input-prefix
receipts**: Ed25519 over the digest of its own stamped inputs from its signing epoch's first tick through one tick,
under the match id, client, epoch and both ticks (`packages/sim/src/net/integrity.rs` `receipt_message`). No state
hash is included, so a seat signs as it stamps. Epoch 0 starts at tick 1, so its digest is the chunk digest. A seat that
comes back opens the next epoch at the first tick its rebuilt page stamps itself. Its digest restarts there, and the
signer stops for good if the page merges a hand-over, so it never signs history another peer rebuilt
(`packages/sim/src/net/recovery.rs`).

The survivor cuts a lost seat at the newest receipt it holds (`NetSession::lose_ranked_peer`) and fills neutral input
after the cut. A replay in which a seat was absent is format 5: format 4 plus a root `recovery` key that lists each
absent seat's epochs `[epoch, start, end, key, receipt]`. A match with no absence still writes format 4 byte for byte.
The validator (`packages/validator/src/recovery.rs`) takes the directory's evidence out of band
(`packages/validator/src/evidence.rs`: match id and `{ client, from, to | null, key | null }` per absence). For each
absent seat it requires:

- every gap between epochs, and after the last one up to the seat's end, is an absence the directory attests with the
  same `from` and, when the seat came back, the same `to`, and lasts at most `ceil(160000 / tickMs)` ticks (`24`, `25`);
- every input inside a gap is exactly neutral (`26`);
- each epoch carries the seat's receipt at its last tick (`27`). The receipt verifies under the header key (epoch 0)
  or the directory's key for that return (`29`) over the replay's inputs of the epoch (`28`), checked as the
  re-simulation reaches that tick at 45 units;
- its chunk signatures may stop from `DEPARTURE_GRACE` before its first gap, like a departure.

Evidence of another match, or evidence that does not parse, is `30`. Without evidence (`validate_ranked`,
`botzin_validator_validate_ranked`) any absence is unattested. The `_recovered` exports
(`botzin_validator_validate_recovered`, `botzin_validator_open_recovered`) take the evidence as the last buffer. The
persisted state (format 2) binds the evidence's SHA-256. A resume with other evidence is not resumed, so the replay
starts again.

**Alternating absences.** If seat A comes back and seat B drops later, the page that records must be A's rebuilt page.
When the survivor sends a hand-over, it also sends a **proof** (`Recorder::export_proof`, `botzin_ranked_proof_export`):
every whole-chunk signature it holds and each seat's signing epochs. The rebuilt page starts recording with no seat
signer and imports the proof (`Recorder::import_proof`, `botzin_ranked_proof_import`) before merging the hand-over. It
then records every tick itself from the hand-over's inputs, which start at tick 1. It keeps an imported chunk signature
only if it verifies against its own checkpoint, and checks an imported receipt when that tick is recorded. A forged
piece is dropped, and the report then finds it missing (fail closed). The rebuilt page never signs a chunk: its own
inputs after the return are attested by its new epoch's receipts, which it also keeps in its own recorder. The validator
rules are per seat, so a replay with both seats' epochs validates against evidence that holds both absences.

### Requests per match

Units per replay of `T` ticks are about `2 500 + 4T` on the staged documents (documents about 1 480, 4 620 on
deadcolony; signatures about 3 per tick; creation 1 000; the ticks), so about `(2 500 + 4T) / 1 000` steps. Each step is
one Durable Object request (an alarm) and writes two rows (`meta`, `setAlarm`). With two replays validated:

| Match                                | Ticks  | Steps per replay | DO requests | Rows written |
| ------------------------------------ | ------ | ---------------- | ----------- | ------------ |
| About 1 min 49 s (the T-528 fixture) | 3 402  | 17               | about 37    | about 76     |
| 10 minutes                           | 18 750 | 78               | about 159   | about 320    |
| The replay cap                       | 65 536 | 265              | about 533   | about 1 070  |

Workers Free allows 100 000 Durable Object requests (alarms included) and 100 000 rows written per day (Durable Objects
pricing page, read 2026-11-30). Rows written bind first: about 310 ten-minute ranked 1v1 matches a day, about 1 300 of
the fixture's length. The DO requests allow about 630 ten-minute matches.

### Step timing

Measured 2026-11-30 (T-530 attempt 2; method and raw logs in `work/t-530/step-timing.md`, the scripts beside it): the
documents of every released map in `work/sim/dev` staged by `sim-derive stage`, and per map the T-528 replay moved to
that map and unsigned (it ends at its first checkpoint, tick 30, enough to time the checks, the creation, a resume and
the first ticks). workerd is `wrangler dev` 4.113.0: one operation per request, wall time minus a no-op request, an
upper bound on CPU (asset fetches and storage writes are I/O). Medians of the warm rounds, host load average about 3.

In V8 (Node 24.22.2): the create step on its own, and a resume (`open` on a fresh instance from a state in the
re-simulation):

| Map          | Shapes staged | Open (fresh) | Create step | Resume  |
| ------------ | ------------- | ------------ | ----------- | ------- |
| deadcolony   | 1 606 981 B   | 1.62 ms      | 2.93 ms     | 4.58 ms |
| iceland      | 3 970 B       | 0.73 ms      | 1.74 ms     | 2.45 ms |
| Islands      | 8 139 B       | 0.62 ms      | 1.75 ms     | 2.64 ms |
| metalworld_2 | 182 351 B     | 0.74 ms      | 1.84 ms     | 2.54 ms |
| swamp        | 6 057 B       | 0.61 ms      | 1.72 ms     | 2.43 ms |
| world_1      | 11 993 B      | 0.60 ms      | 1.69 ms     | 2.60 ms |
| world_2      | 79 227 B      | 0.52 ms      | 1.69 ms     | 2.42 ms |
| world_3      | 13 058 B      | 0.67 ms      | 1.70 ms     | 2.46 ms |
| world_4      | 1 503 B       | 0.62 ms      | 1.66 ms     | 2.29 ms |
| world_5      | 4 942 B       | 0.65 ms      | 2.12 ms     | 2.40 ms |

Attempt 1 created the match in 4.5 to 6.6 ms on these maps and 12.6 to 14.2 ms on deadcolony.

In workerd, whole steps as an alarm runs them (the step, then `export`, `put('meta')`, `setAlarm`; `STEP_TICKS` 1 000).
The resume step is an alarm on an evicted instance: read `meta`, fetch the documents again, open from the state, 100
units, export, put, setAlarm.

| Map          | Check step | Create step | Resume step |
| ------------ | ---------- | ----------- | ----------- |
| deadcolony   | 3.22 ms    | 4.85 ms     | 7.50 ms     |
| iceland      | 4.81 ms    | 3.88 ms     | 4.77 ms     |
| Islands      | 4.79 ms    | 3.91 ms     | 4.84 ms     |
| metalworld_2 | 4.91 ms    | 3.81 ms     | 5.35 ms     |
| swamp        | 3.96 ms    | 4.09 ms     | 4.90 ms     |
| world_1      | 4.26 ms    | 3.57 ms     | 6.54 ms     |
| world_2      | 4.69 ms    | 3.52 ms     | 5.41 ms     |
| world_3      | 4.92 ms    | 3.88 ms     | 5.24 ms     |
| world_4      | 4.79 ms    | 3.73 ms     | 4.70 ms     |
| world_5      | 4.80 ms    | 3.74 ms     | 6.90 ms     |

Maxima: check 6.4 ms, create 5.1 ms, resume step 7.9 ms (deadcolony). Deadcolony's resume step is 7.24 ms whole in a
second run, 5.15 ms with the documents already held: the fetch of its 2.4 MB of documents (six sequential asset
requests) is 1.86 ms of wall time. A re-simulation step of 1 000 ticks is 4.02 ms, 6 ms with its storage writes.
In Bun, the oracle (`packages/validator` `bun test`): deadcolony evicted before every step of 1 000 units, each step a
fresh instance that opens, steps and exports, 3.7 to 5.9 ms per step. Not measured: billed CPU in production.

## Documents

INV-NET-010: the validator holds only data derived for the simulation, never an original or converted file. The Worker reads derived documents on demand through its private `VALIDATION_DOCUMENTS` R2 binding at `botzin/validation/`. The local publisher prepares this directory with `sim-derive stage`:

- `<kind>/<sourceSha256>.json`: the manifest entry `{ sourceSha256, sha256 }` for the hash a replay names, kind
  `content`, `terrain` or `shapes`;
- `blobs/<sha256>`: the derived bytes, with two computed once here for the validator (T-530): the content pack as its
  image (`BZCP`, a format byte, the parsed `ContentPack` as MessagePack with named fields;
  `packages/validator/src/content_image.rs`), and in the shape blob every interior as a baked document (`BZIC`
  version 2: the collision tables, then every hull's decoded polygons as corner and plane indices, without the poly
  lists they were decoded from; `InteriorCollision::encode_baked`). The entry names the staged bytes by their own hash.
  Both are the sim's own results: the image decodes to the pack its JSON parses to, and a baked interior places faces
  bit for bit equal to the derived one's (`released_interiors_place_the_faces_of_every_corner`, 377 458 faces of the
  released maps). The release's `content.json` and shapes, which the game loads, are unchanged.

The object builds the `botzin-sim-docs` manifest from the three entries; the validator checks each document against
it again (`CorruptDocument`). A hash the assets do not hold makes the replay invalid (`UnknownDocument`); any other fetch
failure is retried. Asset transport rejections and response-body read failures become
`DocumentsUnavailableError` and are retried at `RETRY_MS`, not counted as an invalid replay. Malformed manifest
content is not a transport failure. The [publication procedure](../../architecture/cloudflare.md) keeps each hash-addressed file available across releases.

## Tunables

`wrangler.jsonc` `vars` (strings; a missing or non-positive value takes the default):

| Var            | Default | Meaning                                                                                                            |
| -------------- | ------- | ------------------------------------------------------------------------------------------------------------------ |
| `STEP_TICKS`   | 1000    | Most units of work (one unit is one re-simulated tick) one request or alarm does: about 4 ms, 6 ms with its writes |
| `RESUME_TICKS` | 100     | The step budget after an instance recreated the match from the persisted state (up to 5.4 ms, deadcolony)          |
| `COLLECT_MS`   | 15000   | How long the first report waits for the other seats' reports                                                       |
| `TIMEOUT_MS`   | 600000  | The safety net: past it the awards roll back                                                                       |
| `RETRY_MS`     | 30000   | Wait before trying an unreachable account worker or asset again                                                    |
| `GIVE_UP_MS`   | 3600000 | After the timeout, how long a failing rollback is still tried                                                      |

## Deployment

1. Stage each released content set locally with `pnpm --filter @botzin/sim-derive start stage --docs <derived dir> --out <validation dir>`. Upload this hash-addressed directory to the content server before deploying the client. Published entries remain available to challenged matches (INV-NET-010). **Publish Botzin** builds the validator and award modules, supplies the external directory in `VALIDATION_ROOT`, and deploys the validator before the directory worker.
2. `wrangler secret put ACCOUNTS_SERVICE_SECRET` in `apps/match-validator`, the same value as on `botzin-accounts` and
   `botzin-classic-directory`.
3. Deploy `botzin-match-validator` (its migration `v1` creates the `MatchValidator` SQLite class), then
   `botzin-classic-directory` (its `VALIDATOR` service binding needs the validator worker to exist).

Bundle sizes (`wrangler deploy --dry-run --outdir`, 2026-11-30): `botzin-match-validator` 3 896.64 KiB, 1 093.16 KiB
gzip after T-530 attempt 1 (the 3.7 MiB validator module, which now decodes the sim's `MatchState`, and the 27 KB award
module; 2 585.44 KiB before); attempt 2's validator module is 5.1 MiB (1.3 MiB gzip), the content image's decoder
added; `botzin-classic-directory` 189.14 KiB, 47.19 KiB gzip. Cloudflare removed the compressed size
limit on 2026-09-04: only the uncompressed 64 MiB counts, on every plan (the validator is now above the former 3 MB
free limit, which no longer applies).

## Covers

- `apps/match-validator/src/recovered-fixture.ts` signs a return with a fresh key over the active part of a two-player
  verdict fixture. `apps/match-validator/src/recovery-directory-fixture.ts` admits the accounts, observes their
  quit and reclaim, registers both boundaries and submits the survivor's report. `match-validator.test.ts` verifies
  the Worker commits the re-simulated victory award and rolls back the same replay with a changed return signature.

- `apps/match-validator/` is the worker and the `MatchValidator` Durable Object (`match-validator.test.ts`: commit,
  tampered, timeout, void, eviction before every step, a state that cannot be resumed, retry, seats, the void rule, a
  tampered first report beside a valid one, a replay of another match, the longest valid replay, the re-simulated
  eligibility facts, stepping without waiting, the worker's secret and routing); `scripts/fixtures.ts` writes its fixtures.
- `packages/validator/src/validate.rs` (`Validation`), `packages/validator/src/entry.rs` (the stepped exports),
  `packages/validator/src/sha.rs` (the resumable SHA-256), `packages/validator/src/engine.rs` (`export_state`,
  `import_state`, `create` from a content image) and `packages/validator/src/content_image.rs` (the content image);
  `packages/validator/src/validator.test.ts` (the staged documents' verdicts, the deadcolony step timing) and
  `packages/validator/scripts/stage.ts` (its staged documents).
- `packages/validator/src/recovery.rs` (the absence rules), `packages/validator/src/evidence.rs` (the directory's
  evidence), `packages/validator/src/recovery_tests.rs` (a seat that returns or expires keeps the match ranked; every
  forgery of the cut, the gap, the new epoch, the key and the evidence fails; stepped validation binds the evidence),
  `packages/sim/src/net/recovery.rs` (receipts, the epoch signer, the recorder's receipt book),
  `packages/sim/src/net/session/ranked.rs` (the cut at a receipt), `packages/sim/src/ffi/recovery.rs` (the
  `botzin_ranked_*` exports, the proof export and import included), `packages/sim/src/net/recovery_tests.rs` and
  `packages/sim/src/net/migration_tests.rs` (a rebuilt page records the survivor's replay byte for byte; forged proof
  pieces fail closed); `packages/validator/src/migration_tests.rs` (alternating absences: both rebuilt pages report
  replays that validate ranked).
- `packages/sim/src/interior_world.rs` (`encode_baked`, the decoded hull polygons, placement) and
  `packages/sim/src/ffi.rs` (`Session::create_replay`).
- `packages/progression-wasm/` is the award table the validator and the directory call.
- `tooling/sim-derive/src/record.rs` (`record_signed_wasm`) writes the signed fixture; `tooling/sim-derive/src/cli.rs`
  (`stage`) the documents layout and `tooling/sim-derive/src/docs.rs` (`bake_shapes`) the baked interiors.
