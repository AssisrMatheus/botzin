# T-530: Fit match validation into the Workers Free 10 ms CPU limit

- **Goal:** G4, G5
- **Agent:** re-analyst
- **Oracle:** `cargo test -p botzin-validator` and `bun test` in `apps/match-validator`: a validation split into steps
  of at most the configured tick budget, with the DO's in-memory state discarded (simulated eviction) before every
  step, commits the same values as one-shot validation; a step's measured CPU on this host stays under the free-plan
  budget with the documented margin (`work/t-530/step-timing.md`); stepped and one-shot verdicts match on every fixture
- **Attempts:** 2/3
- **Depends on:** T-528

## Objective

The `MatchValidator` re-simulates a whole match on the Workers Free plan, whose CPU limit is 10 ms per invocation (Durable
Object alarms included), not the 30 s ADR 0062 assumed: short steps, back to back with no wall-clock pacing (owner,
2026-11-30), each resuming from state persisted in the DO's storage, so an evicted isolate never restarts from tick 0.

## Done when

- [x] The validator can export and import its whole resumable state (sim `MatchState`, replay cursor, checkpoint and
      signature progress), byte-deterministic, through its C-ABI; or an equivalent resume from the last checkpoint
- [x] `MatchValidator` persists it at the end of every step and resumes from it; `STEP_TICKS` sized from measured
      per-tick CPU (about 21 us/tick measured in T-528) with margin for instantiation, decode and storage
- [x] WASM instantiation and `begin` measured; if `begin` cannot fit, it is split too
- [x] ADR 0062 section 4 and `docs/specs/networking/match-validator.md` state the real limit and the step sizing
- [x] Requests per match against the 100 000 requests/day free quota written down

## Notes / evidence

- Cloudflare limits page (read 2026-11-30): Workers Free "CPU time per HTTP request 10 ms"; the 30 s per request in
  the Durable Objects limits page is the paid default. T-528b's Attempt log raised it (`HYPOTHESIS` on alarm strictness).
- The sim already snapshots state for rollback (`packages/snapshot`, `packages/sim` net session); check it before
  writing a new serializer.

## Questions

## Attempt log

### Attempt 1 (2026-11-30, re-analyst, Opus)

- **Built:** `fa63e6a0` sim: `Session::replay_restore` (installs a `MatchState` in a re-simulation session) and a
  generic `digest_input` (same bytes). `f964c65f` validator: `Validation::open/step/export/resume` with phases in
  one-shot order (documents hashed 512 B per unit, header and shape checks, commit-reveal and match id, a checkpoint's
  signatures 90 units, creating the match 2 000 units, one unit per tick); a step always does its first piece of
  work; `begin` and the one-shot functions are the same machine. State (`BZVS` v1): ranked, end tick, checkpoint count
  and last recorded hash (the binding), phase and position, both cursors with resumable SHA-256 contexts (`sha.rs`, on
  `sha2::compress256`), and the engine's `fired` bits, state hash and `MatchState` as named MessagePack (`rmp-serde`;
  the import checks the hash). C-ABI `botzin_validator_open` (fresh or from a state; 22 not resumed),
  `_export`/`_state_ptr|len`, `_spent`, `_simulating`. The rollback snapshot ring holds `MatchState` copies in memory
  only, so the bytes come from `MatchState`'s serde derive; the sim's other run fields are scratch.
  `773e37f1` match-validator: `meta.state` persisted with `meta` after every step, opened again on a fresh instance
  (`meta.resumes`), a state that cannot be resumed restarts that replay (`meta.restarts`); `STEP_TICKS` 1 200,
  `RESUME_TICKS` 300. `1a5a8055` changeset. ADR 0062 section 4 and `match-validator.md` (Re-simulation, Requests per
  match, Tunables, bundle size 3 896.64 KiB) updated.
- **Measured** (`work/t-530/step-timing.md`, workerd via `wrangler dev` plus Node and Bun): a tick 3.5 to 3.7 µs in
  workerd; a 1 200-tick step 4.2 ms, 6.1 to 6.3 ms with export, put and setAlarm (wall minus a no-op, an upper bound);
  check steps 4.2 to 5.1 ms; the create step 6.8 to 6.9 ms (cold 19.8); a resume 7.0 to 8.0 ms (cold 15.6); state
  3 846 B. Released maps cost at most 1.3% more per tick than the fixture world. Creating the match on deadcolony is
  12.6 to 14.2 ms in V8: over 10 ms, once per replay and per eviction.
- **Oracle:** `cargo test -p botzin-validator` 19 passed (new `resumed_validation_matches_one_shot_validation`: valid,
  departure, forged input, hash and signature, corrupt terrain, not a replay, at 97, 1 000 and 3 000 units per step,
  evicted before every step, byte-equal states, refused foreign and damaged states; `a_step_spends_its_whole_budget`;
  `sha_tests`). Validator `bun test` 9 passed (new: every fixture and tamper case resumed on a fresh instance before
  every step at 700 and 1 200 units equals `validate_ranked`, states byte-equal). `apps/match-validator` `bun test` 13
  passed (evicted before every step commits `acc-red` -8/20 and `acc-white` 14/30, never back to tick 0, no restart;
  damaged state restarts and commits the same; default budget: consecutive re-simulation steps exactly 1 200 ticks
  apart, clock frozen; one alarm when the budget covers the match). `cargo test -p botzin-sim --lib` 503 passed
  (GOLDEN_HASH_10000 untouched).
- **Open:** deadcolony's match creation (and any cold isolate's first steps) relies on the limit's "infrequent overrun"
  flexibility; splitting `Session::create_with_shapes` (content parse, then the world) would bring it under 10 ms.
  Signatures cost about 3 units per tick, as much as three re-simulated ticks. Rows written (2 per step) bind the free
  quota first: about 350 ten-minute 1v1 matches a day with both replays validated. The validator wasm grew from 2.4 to
  3.7 MiB (the `MatchState` decoder). workerd timings are wall time, not billed CPU; production CPU is unmeasured.

### Attempt 2 (2026-11-30, re-analyst, Opus)

- **Why:** the T-523 batch validator failed attempt 1 on its CPU clause: creating the match on deadcolony (12.6 to 14.2
  ms in V8) and any resume over 10 ms. Owner (2026-11-30): a map never changes, so precompute on the local machine what
  validation needs and use lookup tables, the way `../odinlite-game` bakes its map metadata (versioned, flat, produced
  by the runtime's own rules, parity-tested).
- **Built:** `ffca7508` sim: a checked interior keeps every hull's polygons decoded as corner and plane indices; a
  placement moves each point and plane once and `visit_faces` gathers a face's corners on a stack buffer (deadcolony's
  eight placements no longer store about 600 000 corners); `InteriorCollision::encode_baked` (BZIC version 2: tables
  plus decoded polygons, no poly lists); the shape blob read in place; `Session::create_replay` (parsed pack, no client
  replicas). `909152d3` validator `content_image` (BZCP: the parsed `ContentPack` as named MessagePack) and
  `sim-derive stage` writing the staged content as that image and every interior baked. `c4986433` validator: create
  from the image, create units 500 + 500 (1 000 JSON + 500), the same on every instance; resume borrows the documents;
  `alloc` no longer zero-fills; Bun tests stage the documents (`scripts/stage.ts`) and time deadcolony.
  `d86dfdea` match-validator vars `STEP_TICKS` 1 000, `RESUME_TICKS` 100. Spec `match-validator.md` (Re-simulation,
  Precomputed documents, Step timing table, Documents, Tunables, Covers), ADR 0062 section 4, `tooling/index.md`.
- **Measured** (`work/t-530/step-timing.md`, copied into the spec's Step timing): V8 create step 1.7 to 2.1 ms on every
  map, 2.9 ms on deadcolony (was 12.6 to 14.2); resume 2.3 to 2.6 ms, 4.6 ms on deadcolony. workerd whole steps with
  their storage writes: check 3.2 to 4.9 ms, create 3.5 to 4.9 ms, re-simulation 1 000 ticks about 6 ms, resume step
  after an eviction (state read, documents fetched again, 100 units, writes) 4.7 to 6.9 ms, deadcolony 7.2 to 7.9 ms
  (1.9 ms of it asset I/O). Bun, deadcolony evicted before every step: 3.7 to 5.9 ms per step. Cold isolate first runs
  still over (deadcolony create 22 ms in V8's first run).
- **Oracle:** `cargo test -p botzin-validator` 21 passed; `cargo test -p botzin-sim --lib` 505 passed, 6 ignored
  (GOLDEN_HASH_10000 untouched; `released_interiors_place_the_faces_of_every_corner`: 377 458 faces bit for bit);
  `cargo test -p botzin-sim-derive` 13 passed; validator `bun test` 11 passed (new: staged documents give the derived
  verdicts; deadcolony every step under 8 ms evicted before every step); `apps/match-validator` `bun test` 13 passed.
- **Open:** `match-validator.ts` `DEFAULTS` still say `STEP_TICKS` 1 200 and `RESUME_TICKS` 300 (another worker owns
  that file; the wrangler vars rule in production; its test asserts 1 200-tick steps from the defaults). The fetch of the
  documents on a resume is six sequential asset requests (wall, not CPU); `documents.ts` could fetch them in parallel.
  The validator module grew to 5.1 MiB (content image decoder). Billed CPU in production is still unmeasured.
