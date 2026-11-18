# T-367: Versions on the wire: hello, room settings, start record, replay header

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** The MVP e2e harness with two pages on the same versions plays as before; a test double that changes one peer's client version makes the joiner reload into the match's client, and a peer that still differs is refused before tick 0 with a logged reason; replay headers carry the three versions (unit test of the encoder)
- **Attempts:** 2/3
- **Depends on:** T-366
- **Parent:** T-360

## Objective

Peers exchange the match's sim, client and assets versions, and a peer that differs reloads or is refused before tick 0.

## Done when

- [x] `hello` and room settings carry `Versions`
- [x] The start record carries the sim release id and the match's client and assets versions once the ADR 0020 start record exists; until then, the room settings carry them
- [x] Replay header fields
- [x] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`versions.md`](../../specs/release/versions.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `packages/transport/`, `packages/relay-transport/` (message fields only), `apps/game/src/scenes/match/net/` once T-370 moves it.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log

### Attempt 1: 2026-11-18, re-analyst (Sonnet)

- **Result: READY FOR VALIDATION** (the replay header was added after the scope widened, same attempt).
- **Wire (`packages/transport`, `packages/relay-transport`):** `hello` is `[0, [assets, client, sim|null]]`, opaque strings;
  a malformed triple, or a payload on an `ack`, drops the frame. `Transport.peerVersions?(peer)`, set before `onPeerJoin`.
  Relay reads it from the hello that opens; Trystero now announces a peer only after its ack and its own hello arrived.
- **Gate (`scenes/match/net/`):** `match-versions.ts` (`judgePeer`, equality only, `RoomSettings` = the host's versions),
  `version-gate.ts` (transport decorator; joiner on another client goes through T-366's `decideBoot` and reloads; other
  differences refused through `onConnectionFailed`, logged at error level), `select-transport.ts` declares the page's
  versions (sim `dev`, as `match-engine.ts` records) and derives `joining` from the URL, so `renderer/` is untouched.
- **Checks (run records under `work/wt/t367/work/runs/cd3d0db-*/`, removed worktree, real GPU for the MVP):**
  `t367-unit` and `t367-transport-unit` pass; `t367-relay-unit` 6 pass (new hello-versions case);
  `t367-net-versions` PASS 5 checks (real relay: equal plays; joiner reloads with query and fragment, host refuses with a
  logged reason; reloaded joiner announced; one still differing refused before announcement);
  `t367-mvp` 7/7 PASS on equal versions. Hand mutants of 12 rule lines all fail a test.
- **Open:** replay header needs `ReplayHeader` (`packages/sim/src/net/replay.rs`, `ffi.rs`) to gain the three versions;
  no encoder exists in TypeScript and INV-STRUCTURE-005 keeps it in Rust. The ADR 0020 start record does not exist yet.
  `tsc` in `apps/game` shows errors in `engine/versions/*.test.ts` from T-395's unfinished edits, none in my files.
- **Replay header (scope widened):** `ReplayVersions` in `packages/sim/src/net/replay.rs`; `header.versions: {sim, client, assets}`;
  `VERSION` 1 to 2; `start_recording` refuses a blank version; the validator (`replay.rs`) refuses a version-1 replay by name
  and a blank version as malformed; `tooling/sim-derive` fixtures name `dev` for all three, with four new tamper cases. No
  TypeScript builds the header today, so no call site changed. Sim state hash and values untouched: `cargo test -p botzin-sim`
  349 pass with the existing parity and hash tests unchanged.
- **Final records (copied to `work/t367/runs/`):** TS suites and MVP 7/7 on the final files; Rust under `work/t367/runs/cargo/`
  (`t367-cargo-sim`, `t367-cargo-validator`: validator and sim-derive 11 pass, 12 ignored need the sim `.wasm`/originals).
  Mutants: VERSION, blank-version refusal, header field, completeness check (sim) and old-version and blank-version
  refusal (validator, via the tamper set) each fail a test.
- **Open:** validator does not compare `versions.sim` with a release id it holds (it holds sims by build hash). Main tree's
  `packages/sim/dist` is not rebuilt (nothing in the browser reads the replay header); rebuild only when swapping dist.

### Validation 1: 2026-11-18, re-architect (black box)

- **Result: FAIL** (three gaps below; the wire, the gate's rules and the replay header themselves are right).
- **Mutation oracle (fixed, drawn now):** `work/t367/oracle/` (`mutants-ts.json` T01-T42, `mutants-rs.json` R01-R13,
  `command.txt`, `run.sh`, `equivalent.md`, `README.md`). Rust `run-rs-1/`: 13/13 killed, PASS. TypeScript
  `run-ts-1.log`: 26 killed, 16 survived; T15 is equivalent. The tool's final snapshot check failed because T-378
  edited `select-transport.ts` in the main tree mid-run (all mutants ran in worktrees, so the verdicts stand); recheck
  the `st` anchors with `check-list` before the next run.
- **Gap 1, survivors to kill (no test pins them):** `packages/transport/src/trystero.ts`: T09 (announce before the
  peer's hello), T10 (versions never stored), T11 (versions exposed before announce), T12 (hello without versions):
  the P2P path, which is the default transport, has no test of the versions at all. `frame.ts`: T08 (a 3-element
  control message accepted). `version-gate.ts`: T32 (`peerVersions` of a held-back peer), T33 (`peers()`), T34
  (`broadcast` reaches held-back peers). `select-transport.ts`: T36 (host and joiner swapped), T37 (never joining),
  T38/T39 (relay/trystero declare no versions), T40 (`sim: null`), T41 (gate bypassed entirely), T42 (wrong client
  declared): nothing proves that `planTransport(...).connect` wraps the transport in the gate with this page's
  versions and role (`e2e/net-versions.ts` calls `gateVersions` directly).
- **Gap 2, Covers:** `docs/specs/release/versions.md:297-303` puts several paths in one list item; doc-links takes only
  the first code span (`doc-links.md`, "One list item per path"), so `refs` shows no `versions.md` cover for
  `transport.ts`, `trystero.ts`, `relay.ts`, `version-gate.ts`, `select-transport.ts`, `session.rs`,
  `packages/validator/src/replay.rs`, `tooling/sim-derive/src/{record,tamper}.rs`. One item per path. `doc-links check`:
  `PASS doc-links check: 3512 citations in 762 files, 56 Covers entries, 0 broken` (it does not see the miss).
- **Gap 3, secret in a log call:** `apps/game/src/scenes/match/net/version-gate.ts:92-95` logs `decision.url`, which ends
  in the room fragment `#r=…&s=…`. The logger redacts it, but `docs/architecture/logging.md` ("Redaction"): callers must
  not pass secrets on purpose. Log the client version (and the path without the fragment) only.
- **Records:** worker's `work/t367/runs/` (key `776c74f-…`, stale for the current tree, read as history).
  Mine, copied to `work/t367/validate1/d467e2b-f59c279701890f44/`: `t367-v1-net-versions` PASS 5 checks (relay, no
  browser); `t367-v1-cargo-sim` 362 passed, 0 failed (`cargo test -p botzin-sim`); `t367-v1-mvp` 0/7, all "timed out
  waiting for the page to be ready". An ad-hoc page on that worktree (real GPU) shows "Invalid room fragment" with a
  valid fragment, raised before any transport exists. That code is T-378/T-366's, in flux (`Game.tsx`, `resolve.ts`),
  so the MVP record is inconclusive, not a T-367 FAIL. Rerun `e2e/run.ts --mode mvp` once T-378 lands.
- **Questions.** (1) No sim value or hash changes: the edits are recorder/header only; 362 sim tests pass, including
  `sync::the_state_hash_covers_every_field`, `inv_net_002_…_10000_ticks` and the hash goldens. (2) Safe: the only
  readers are `validator/src/replay.rs` (updated, R09-R12 killed) and the sim-derive tamper set (row C test not
  ignored, R13 killed). `validator.test.ts` reads `work/t-135/synthetic`, which `pnpm test` regenerates after Turbo's
  `build`/`^build`. No TypeScript reader, and the app never calls `net_start_replay`, so `packages/sim/dist` needs no
  rebuild for the app (no ABI change). The closing suite rebuilds it. (3) No: the inner transport announces
  synchronously and the gate judges in that handler before Trystero flushes pending frames; frames and sends are
  filtered on `accepted` (T25/T26 killed). The outbound side (`peers`, `broadcast`) is right but unpinned (T33/T34).
  (4) Only gap 3; the hello carries only the three versions. (5) Opaque: `frame.ts` checks types only, `judgePeer`
  compares with `===`; T-395's form needs no change here. (6) A later task, not a gap: `versions.md` says so
  explicitly, and the validator holds sims by build hash (INV-NET-010). Comparing `versions.sim` needs the ADR 0020
  start record or a release-id map; the orchestrator should file it.

### Attempt 2: 2026-11-18, re-analyst (Sonnet)

- **Gap 1 (survivors):** tests kill T08-T12, T32-T34, T36-T42; T15 stays on `equivalent.md`. New: `packages/transport/src/trystero.test.ts`
  (fake Trystero room and channels: hello carries the versions, announce only after hello and ack in either order,
  `peerVersions` only after the announce), a 3-element control case in `frame.test.ts`, held-back-peer cases in
  `version-gate.test.ts`, `select-transport-versions.test.ts` (`connect` wraps both transports in the gate with the page's
  versions and role, told by the URL or the T-378 params; a fresh process proves the build client and assets are not swapped).
  Two test seams, no behaviour change: `TrysteroTransportOptions.joinRoom` and `planTransport`'s last parameter `factories`.
- **Gap 3 (secret in a log):** the reload is logged as the URL up to its fragment; a test shows no `#` and no secret in any log line.
- **Gap 2 (Covers):** one bullet per path in `versions.md` (frame, transport, trystero, relay, match-versions, version-gate,
  select-transport, replay.rs, session.rs, validator replay.rs, sim-derive record.rs and tamper.rs).
- **Oracle:** `work/t367/oracle/run-ts-2`: killed 41, survived T15 (equivalent), PASS. `run-rs-2`: 13/13 killed, PASS.
  `check-list` before and after: 0 anchor problems, no id moved.
- **Records:** `work/t367/runs2/` (real GPU): unit 40, transport 18, relay 6, `net-versions` 5 checks, cargo sim and
  validator/sim-derive pass, MVP 7/7 PASS. A first MVP run failed with "timed out waiting for the page to be ready": the
  scope-only worktree had lost its `work/converted`, `work/assets` and `work/cdn` links (the page said "the dev server has
  no match assets"); relinked, 7/7. Not T-378's code.
- **Open:** the validator does not compare `versions.sim` with a held release id (a later task); `packages/sim/dist` not rebuilt.

### Validation 2 (closing): 2026-11-18, re-architect (black box)

- **Result: PASS.**
- **Oracle (fixed, not redrawn).** `run-ts-2`: 41 killed, T15 survived (on `equivalent.md`); `run-rs-2`: R01-R13 killed.
  Both `orig.sha256` match the current ten target files (`sha256sum -c`, all OK, `work/t367/validate2/orig.sha256`);
  `mutate check-list` on both lists: `55 mutants, 0 anchor problems` / `PASS mutate check-list`
  (`work/t367/validate2/check-list.txt`). No target or test file under the task's paths is newer than `run-ts-2`, so the
  runs stand; no rerun.
- **Gap 1 closed.** T08-T12, T32-T34, T36-T42 killed by named tests. T41 is killed by
  `select-transport-versions.test.ts` "the transport is wrapped in the gate…", which drives `planTransport(...).connect`
  on both transports with fake factories and asserts a peer on other versions is never announced. Seams:
  `TrysteroTransportOptions.joinRoom` defaults to Trystero's `joinRoom`; `planTransport`'s last `factories` parameter
  defaults to the real factories, and the only production caller (`resolve.ts` `planMatchTransport`) passes one argument;
  `match-engine.ts:2664` calls `connect` with `roomId` and `secret` only, so `io`/`versions` keep their page defaults.
  None is reachable from a URL or a build variable.
- **Gap 2 closed.** `versions.md:297-309`, one bullet per path; `refs` shows a `covers` row from `versions.md` for each of
  trystero.ts, transport.ts, relay.ts, version-gate.ts, select-transport.ts, session.rs, validator replay.rs, sim-derive
  record.rs and tamper.rs (`work/t367/validate2/refs.txt`). `PASS doc-links check: 3516 citations in 763 files, 65 Covers
entries, 0 broken`.
- **Gap 3 closed.** `version-gate.ts` logs `withoutFragment(decision.url)` and the client; `version-gate.test.ts:147-156`
  asserts no log line contains `#` or the secret.
- **Records.** `work/t367/runs2/d467e2b-7877c99264a18925/` (unit 40, transport 18, relay 6, net-versions 5 checks, cargo
  sim 349 lib tests, validator/sim-derive 11, all started 14:01-14:05Z) and `d467e2b-287b34389498805b/t367-mvp` (7/7,
  ADAPTER real nvidia/ampere, started 14:09Z). Every task file was last written by 13:58:33Z and nothing under
  `apps/`, `packages/`, `tooling/` changed after 14:09Z, so these stand for the final files (the current key
  `d467e2b-6a6d08a593a90226` differs through docs and `work/` inputs only). The orchestrator's
  `work/t378/runs/mvp/d467e2b-f3df17ecfede8224` started at 13:55:51Z, before T-367's last edits (13:56-13:58Z), so it is
  not used for T-367.
- **Diff.** No new finding. Still open, out of scope: the validator does not compare `versions.sim` with a held release id
  (file a task); `packages/sim/dist` is rebuilt by the closing suite.
