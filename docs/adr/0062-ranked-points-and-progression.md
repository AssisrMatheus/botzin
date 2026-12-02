# 0062. Ranked points, patente, level and ranking: our table, pending until re-simulated

- **Status:** Accepted (owner request, 2026-11-30; table drafted by the orchestrator, attacked by an adversarial
  `re-architect` review, `work/t-523/points-table-review.md`, and approved with all its changes by the orchestrator
  on the owner's delegation: "have an adversarial agent validate the points table, then you approve it or not"; T-523)
- **Date:** 2026-11-30

## Context

- The original computed each match's Bonus and Créditos, the account Points, `patent` (badge 1..9) and `level` (room
  tier) on its master server, MASE. The client only reported, per client, guid, enemy kills, bots alive, dropped and
  winner/loser (`script:base/server/game.cs:1341-1410`, `MASERequestScore`), only when the match began with more than
  one client and was online (`:1305-1309`), and drew what the server answered (`gameOnMASEScoreAnswer`, `:1412-1481`).
  The server's code is lost: the owners have none, OpenMASE's emulator says "the original formula is unknown … this
  one is ours" (upstream `7679f46`, `src/progression/progression.go`), and the live rules and ranking pages were
  empty when fetched on 2026-11-30. The initial table was a port design decision. The archived bilingual FAQ recovered
  on 2026-12-02 supplies the reward and XP rules in section 3.
- What the client does give us, and this ADR keeps: the report fields above; the room gate, a room button active iff
  `allowedLevel >= level` with NOVICE 1, ADVANCED 2, PRO 3 (`script:base/client/ui/mainMenuGui.gui:36,53,70,131-147`);
  the badge art `level_01..09.png` drawn from `client.patent` (`script:base/client/gamelobby.cs:266`); team kills and
  self-kills add nothing to `numKills` (`game.cs:953-982`).
- Owner rules for this feature (2026-11-30): points are added optimistically, a fresh Durable Object re-simulates the
  match, the room is deleted, then the points are committed or rolled back; ranking reads committed points only, live
  against other players; only matches with no CPU seat award points; CPU cards show badges Novice 1, Advanced 5, Pro 9;
  the room gate "cannot be a client-side only block"; the whole game works offline when Cloudflare is down; free
  Cloudflare services only.
- Invariants: INV-NET-006 (ranked results only from re-simulation), INV-NET-007 (signed inputs), INV-NET-009
  (commit-reveal seed), INV-NET-010 (validator holds derived data only), INV-DATA-002 (SQL adapter).

## Decision

### 1. Eligibility

A match awards anything only when all hold: it reached the sim's verdict (`checkGameState`, a quit awards nothing);
it began with more than one client and no CPU seat; it reached round 2 with every human seat having fired at least
once (read from the re-simulated state); the directory, accounts and validator were reachable. Guests play but receive
nothing. A victory before round two or before both seats
have fired remains a match victory but awards no ranked points, credits or XP. If the replays submitted for one match disagree on who dropped (a peer-to-peer split), the match is void; a
replay that ends before a departure lands is silent on it, not a disagreement (amended T-528, 2026-11-30: a leaver's own
replay never records its own departure).

### 2. Per-seat values (from the re-simulation only)

`kills` (enemy bots killed, never team or self kills), `alive` (own bots alive at the end), `dropped` (the seat left
before the verdict: its signed inputs stop and the sim moved it to the dropped clients), `won`, `room` (1, 2, 3; the
room's channel), `botsPerClient`, and each seat's committed level, recorded in the signed match header at launch.

### 3. Table

| Item       | Rule                                                                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bonus      | 200 per enemy bot killed, plus 300 for a winning seat still present at the verdict                                                                                                                      |
| credits    | one per point earned                                                                                                                                                                                    |
| earned XP  | one for every 10,000 committed points                                                                                                                                                                   |
| level      | highest ever reached, never lowered: 1 below 500, 2 from 500, 3 from 2000 committed points                                                                                                              |
| room gate  | room allowed iff `room >= level` (original); channel 888 keeps its own rules                                                                                                                            |
| patente    | 1 below 100; 2 from 100; 3 from 250; 4 from 500; 5 from 1000; 6 from 1500; 7 from 2000; 8 from 3500; 9 from 6000                                                                                        |
| CPU badges | Novice 1, Advanced 5, Pro 9 (display only; CPUs have no account)                                                                                                                                        |
| ranking    | committed points, highest first; ties by the end time of the match that first reached the total, then account creation; tied accounts share a position; only accounts with a committed match are ranked |

The recovered Portuguese and English manuals (`originals/website/br_faq.html` and `en_faq.html`, §§6.1, 6.3, 6.5)
supersede the provisional reward formula. Both give the same three examples: three kills and victory earn 900,
victory alone earns 300, and one kill in defeat earns 200. The FAQ specifies no room multiplier or repeat-opponent decay.

### 4. Lifecycle

0. At launch, before tick 0, each human seat registers its per-match public key, seed commitment and the match id
   with the room directory through its member token; a round in which a seat did not register, or the seats registered
   different match ids, is unranked (amended T-528, 2026-11-30: the keys otherwise go only peer to peer, so one seat
   could report a whole match it signed alone with two keys of its own). The match never waits on it.
1. At the confirmed verdict each human seat submits the signed replay to the room directory, which ranks only a replay
   of the registered match id carrying the registered keys and commitments.
2. The directory checks eligibility from the room, asks the accounts worker to write **pending** awards, deletes the
   room and returns the players to the room list.
3. A new `MatchValidator` Durable Object, named by the match id, receives the replay and the registered keys
   (it refuses a replay whose header keys differ), re-simulates it with the
   released validator WASM as fast as the sim runs, never in real time (owner, 2026-11-30): ticks run back to back
   with no wall-clock pacing. The only reason to split the work is the CPU limit of an invocation: on Workers Free
   (the plan this project runs on, owner) 10 ms per request or alarm, not the 30 s of Workers Paid (amended T-530,
   2026-11-30). Each step does at most `STEP_TICKS` (1 000) units of work, one unit being one re-simulated tick and the
   document hashes, the checkpoint signatures and the creation of the match counted in the same unit from their
   measured cost; a 1 000-unit step is about 4 ms in workerd, about 6 ms with its storage writes, and every step on
   every released map, a resume after an eviction included, measures under 8 ms (T-530 attempt 2: the content pack
   and the interiors' decoded hull polygons are precomputed into the staged documents, since a release's maps never
   change). After every step
   the validator's whole state (phase, cursors, running digests, the sim's `MatchState`: about 3.8 KB) is persisted,
   and the next step starts at once (`setAlarm(now)`), in the same instance or, after an eviction, in a fresh one
   resumed from that state. A 10-minute match is about 78 steps per replay; the free plan's 100 000 rows written per
   day (two per step) allow about 310 such matches a day ([match validator](../specs/networking/match-validator.md#requests-per-match)). It
   validates every replay the seats submitted for the match (a replay of another match is refused), and any one that
   validates may prove it: a seat's own invalid replay never voids what another seat's valid replay proves (amended
   T-528, 2026-11-30). It computes the awards from the final state of the longest valid replay with
   `packages/progression`, and asks the accounts worker to **commit** them, replacing the pending values, or to **roll
   back** when no replay validates or the valid ones disagree on who dropped. It then deletes its storage.
4. The UI shows `committed (+pending)`. Ranking, badge, level and the room gate read committed values only.

### 5. Where the rules run

- `packages/progression` (Rust, `no_std`-friendly, WASM and native) holds the table. The accounts worker, the
  validator DO and the client import it; no other code computes points.
- D1 (accounts worker, INV-DATA-002 adapter) stores the award ledger and committed totals.
- The **room gate is enforced by the directory** on create and join, from a short-lived seat ticket the accounts worker
  signs with the account's committed level, patente and ranking. The client's own check only greys the button and
  opens the dialog. A guest joins as level 1.
- **Offline.** None of this is on the match path. When the directory, accounts or validator cannot be reached, matches
  still play over any transport and award nothing (the original's `$OfflineMode`, `game.cs:1346`); the client never
  waits on them, and its cached committed level only decides how buttons look.

## Consequences

- Enemy kills earn points even in defeat. Repeated matches and opponents of different levels carry the same award.
- Legacy committed totals are retained. Future awards follow the recovered manuals.

## Alternatives considered

- **OpenMASE's formula** (kills, alive and win points, drop penalty; XP curve to level 99, patent = level / 5):
  rejected; its 99 levels and 11 patents do not fit 9 badges and 3 rooms, and it has the stall and floor exploits.
- **The first draft** (`work/t-523/points-table-draft.md`): rejected by the review: stalling paid both sides, kills
  grew with team size, the 0 floor made alt losses free, the room multiplier rewarded farming fresh accounts in PRO.
- **Cloudflare Containers for validation** (as in a Minecraft-on-Cloudflare reference): rejected; Containers need
  Workers Paid, and the validator already builds to WASM.
- **Client-side room gate only**: rejected by the owner.

## Covers

- `packages/progression/` holds the table of section 3: eligibility, per-seat awards, earned XP,
  patente, level, room gate, CPU badges and ranking order. Its tests pin the band edges and the worked cases.
