# Match report (client half)

> **Status:** Built (client, T-528a); the directory `finish` op is [`classic-directory.md`](classic-directory.md#match-report-and-awards) and the `MatchValidator` [`match-validator.md`](match-validator.md) (T-528b)

A networked match of people records a signed replay and, at its confirmed verdict, each human seat reports it to the
classic room directory, which writes pending awards that a fresh validator re-simulates and commits or rolls back
([ADR 0062](../../adr/0062-ranked-points-and-progression.md), section 4; [ADR 0020](../../adr/0020-match-integrity.md),
Decisions 3 and 4). Inputs are signed by their author (INV-NET-007), the seed comes from a commit-reveal no seat
controls (INV-NET-009), and only the re-simulation decides the result (INV-NET-006). Nothing here is on the match path
except the commit-reveal: offline, or with any service down, the match plays and reports nothing (ADR 0062,
"Offline").

## The ranked match

`rankedEligible` (`apps/game/src/scenes/match/net/ranked/ranked-match.ts`) runs the ranked side only for a networked
match of more than one person with no CPU seat, never a sandbox and never on an observer's page (ADR 0062, Decision 1).
Anything else neither runs the commit-reveal nor reports. The match scene builds it (`createRankedMatch`) and hands it
to the net session (`ranked` option of `createMatchNet`):

- **Launch.** Before the rollback session exists, the net session holds the first join until the commit-reveal settled
  (`join`, `settled`), sends its frames to every seat and sends them again every `SYNC_RETRY_MS` while waiting.
- **Session.** The scene creates the session from the setup with the settled seed and attaches the recorder before any
  tick (`attach`: `botzin_net_start_replay` with the header document, then `botzin_net_replay_signer`). A refusal
  leaves the match unranked: it plays and reports nothing.
- **Registration.** Right after `attach` recorded the header, the ranked side hands its own seat's key, commitment and
  the match id (`botzin_net_replay_match_id`) to `register`; the scene emits `match/rank-key` and the menu sends the
  directory's `rankKey` op ([`classic-directory.md`](classic-directory.md#ranked-key-registration)), before tick 0. The
  match never waits on it: a registration that fails or times out (10 s) only leaves the round unranked. A page
  reloaded mid-match registers the same values again, which the directory accepts.
- **Pump.** After every pump that advanced the loop the net session calls `step` and sends what it returns (the
  signature exchange below). Remaining players keep pumping during a disconnect or quit.
- **Verdict.** From the first confirmed `over` tick on (the net session's `observe`), it tells `verdict(overTick,
latest)` after every pump; the ranked side keeps the first. The claim is read from that snapshot.
- **Reload.** The settled launch (seat, seed, header seats and the per-match secret) is kept in `localStorage` under
  `botzin.ranked.v1:<room>` for six hours, so a page reloaded mid-match recreates the session from the same seed; it is
  removed once reported, or once the match can no longer report. A returning page uses its own key for new controls.

## Commit-reveal at launch

`apps/game/src/scenes/match/net/ranked/handshake.ts`, with the module's pure exports (`rankedCrypto` in `sim-wasm.ts`:
`botzin_seat_public_key`, `botzin_seed_commitment`, `botzin_seed_reveal`). Every human seat draws a 32-byte secret and a
32-byte nonce (`crypto.getRandomValues`) and sends, on the reliable channel:

- `{ k: 'rank', t: 'c', c: client, key, cm, a: account | null, l: level }`: its public key, `SHA-256(nonce)`, and its
  account and committed level from its seat ticket (`seatIdentity` in `apps/game/src/classic-network/match-report.ts`;
  a guest, an unreachable account service or a malformed ticket is `null`, level 1). The directory checks the ticket
  binding (T-527); the header only names it.
- `{ k: 'rank', t: 'r', c: client, n: nonce }`, only once every seat's commitment is known.

The seed is `botzin_seed_reveal` of every commitment and reveal in ascending client order; the header seats are
`{ key, account, level, commit, reveal }` in hex, the shape `packages/sim/src/ffi/replay.rs` reads. Frames are
idempotent: a seat sends its own again after any change. Two different commitments or reveals from one seat, a reveal
that does not hash to its commitment, or two seats sharing a key refuse the match before tick 0 (the net session fails
it): no seed every seat agrees on exists. The link routes `{ k: 'rank' }` frames to the session (`onRanked` in
`net-link.ts`), never to the chat; a frame naming another seat than the link slot it came on is ignored.

## Signed replay

An uninterrupted round exports replay version 4. It records the seats, input changes, checkpoints every 30 ticks and agreed departures. A ranked round with a gap exports version 5. Its recovery section carries the first and last ticks of each active interval and the seat's signed input receipt at its end. The recorder reserves space for 65 536 ticks and 43 690 input runs per client. [Replay format](../../research/replay-format.md)

## Signature exchange

After each step the local seat sends `{ k: 'rank', t: 's', c: client, s: [[tick, signature] ...] }` (at most 256 per
frame) for every whole checkpoint it newly confirmed. A received signature goes to `botzin_net_replay_add_signature`:
code 21 (not confirmed here yet) keeps it to offer again after the next step (at most 4096 kept); code 23 (forged) means
a forwarder changed a frame or the seat sent inputs it did not sign (ADR 0020, Decision 3.3): the match plays on and
this page reports nothing. A seat that comes back on a fresh link gets every local signature again from the start.

## Closing checkpoint

The replay closes on the first whole checkpoint at or after the verdict tick, `E = ceil(over / 30) * 30`, which every
seat signs as it records, so no tail signature has to be agreed. The report goes once the recorder reached `E` and
every seat that has not departed has signed it, or after `VERDICT_WAIT_MS` (6 s, inside the results screen's 10 s):
then it closes on `E` if recorded, else on this seat's signed tail, and reports only when every required signature
is held ("Missing evidence"). A departed seat's missing signatures near and after
its departure are excused by the validator (`DEPARTURE_GRACE`).

## Absence and recovery

A disconnect or quit keeps the round eligible for ranked scoring. During the 150-second grace the simulation applies neutral controls for each absent seat. Its bots remain subject to ordinary damage and victory rules. The replay records the exact ticks covered by each absence. An interval can end on return, expiry or the match verdict.

A returning seat resumes authoring controls with its own registered match key. Each signature covers inputs the player supplied. Restoring the surviving group's history authorizes no signature over another device's reconstruction. The directory supplies its own evidence of the seat's absence directly to the validator. The survivor also sends its existing signatures and input receipts with the match history. The returning page checks those proofs as it rebuilds its recording and can submit the result if the other player later disconnects.

## Missing evidence

The validator checks each claimed absence against the directory evidence for that match and seat, checks that controls throughout the interval are neutral, and verifies the player's signatures on the surrounding active play. Missing evidence prevents a ranked award. The validator re-simulates the full round, including the absent player's bots and any expiry departure, to decide the score.

## The finish request

`finish` in `apps/game/src/classic-network/client.ts` posts one MessagePack request on the directory's existing
transport (INV-NET-004; the transport adds `op` and `versions` to every op), once per human seat:

    { op: 'finish', room: <room id>, token: <member bearer token>,
      matchId: <botzin_net_replay_match_id as 64 hex>, endedAtMs: <client clock, advisory>,
      claim: { botsPerClient, seats: [{ seat, kills, alive, dropped, won }] },
      replay: <bin: botzin_net_export_replay> }

`seat` is the client id; `kills`, `alive` (`numPlayers`), `dropped` (not connected) and `won` (team is the winner) are
read from the verdict snapshot and are optimistic only. The answer `{ ok: true, pending: [{ seat, bonus, credits }] }`
is read by `readPending`; an `{ error }`, a malformed entry, a timeout (15 s), no network or a page without a seat gives
no points. If a verdict precedes the missing heartbeat, the directory can answer HTTP 425 with a bounded delay. The page resubmits the same encoded report once. The results screen stays responsive during that wait.

## Results

The results screen's Bonus and Créditos columns (`MatchResults.tsx`) show 0 until the directory answers, for a seat the
answer names nothing for, and for a match that awards nothing. An answered award is shown pending, signed and in
parentheses, `(+21)`, as ADR 0062 section 4 writes `committed (+pending)`; the client never learns the commit on this
screen. Two seconds after the answer the menu asks the account standing again (`refreshStanding`).

## Covers

- `apps/game/src/scenes/match/net/ranked/` the commit-reveal, the signed replay's driver, the signature exchange, the
  closing checkpoint and `rankedEligible` (`ranked-match.test.ts` is the oracle with the validator module).
- `apps/game/src/classic-network/match-report.ts` the `finish` fields, the pending answer and the seat identity.
- `apps/game/src/shell/classic-menu/MatchResults.tsx` the Bonus and Créditos columns.
