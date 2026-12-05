# Classic room discovery

> **Status:** Classic rooms support two teams of up to five players.

## Directory and room membership

The browser posts bounded MessagePack frames to the same-origin `/classic-directory` endpoint. Vite serves the development shard. Production routes that path on the game's HTTPS origin to the Worker in `apps/classic-directory`, with its `DIRECTORY` Durable Object binding and migration from `wrangler.jsonc`. The directory holds channel listings, ordered membership, ready votes and the last twenty chat lines in each room and channel. It serves up to 48 concurrent rooms. The host occupies slot zero. Closing the host's room removes its listing. Each seated player keeps the room alive by heartbeating. A waiting room expires 90 seconds after the last attached player's heartbeat; a launched round lives while any of its seats is within its 150-second grace ([Seat absence and host migration](#seat-absence-and-host-migration)). Until then the same profile can reconnect. Expiry releases every seat and deletes the room, its active round and its stored departure records. A directory alarm handles cleanup even when nobody visits the site.

**Storage scope.** Ordinary requests load only the state their operation needs inside the Durable Object
transaction: room table for `create`, `join` and `list`; the addressed room for room operations; one chat key for
chat operations; guest records for buddy operations; finished rounds for `finish`. The pending-award follow-up
loads the exact finished-round key. A request does not read every room, chat, guest and finished match together;
maintenance and live-release listing retain their own scopes.

Opening a channel reads its room list and global transcript. While browsing a visible, reachable channel, the menu refreshes listings every ten seconds and chat every five. Focus, visibility and reconnect events revalidate visible resources. Each observer shares its pending read. Listings, chat and buddy presence suppress repeats for two seconds after settlement. A reconnect checks seated membership immediately because the room may have expired while the tab was suspended. Switching channels starts an independent listing read. Seated players poll every 1.5 seconds, including in hidden tabs, to renew membership and receive launches, departures and room changes. Buddy presence renews every thirty seconds against a ninety-second lease, including in a hidden tab. Opening the buddy list checks for new messages immediately when stale. Isolated HTTPS LAN directories stay reachable when the OS reports no internet connection.

The policy follows the optional interval and focus checks in [TanStack Query’s observer](https://github.com/TanStack/query/blob/5fb7cb7ee51b6356736cdaa7638036a352f0cf06/packages/query-core/src/queryObserver.ts) and the per-resource deduplication and visibility checks in [SWR’s revalidation code](https://github.com/vercel/swr/blob/8148ef012fd5b317d1e8ec2da4b2ca0673f63c0f/src/index/use-swr.ts).

A guest joins by listing ID, nickname and optional password. Password admission uses a room-salted PBKDF2 verifier. Listings expose the lock flag, play mode (`normal` or `sandbox`), participant count, room name and channel. A room's play mode is chosen at creation (defaulting to `normal` for unspecified requests and pre-existing stored rooms) and stays immutable across settings edits, ready votes, starts and rematches; requests attempting to alter or mismatch the room mode are rejected. The service filters listings and admissions by client, assets and simulation versions. Requests for room operations authenticate with a separate per-member bearer. Host settings changes clear the ready votes. A ready vote identifies the settings that participant reviewed. The host may remove a selected guest before the round starts, clearing votes and freeing the seat. Each participant selects their team, bot definition and ordered equipment. The ready check reads the selected build's bot, weapon and drone registries; a drone is loadout equipment of its own generation, never a weapon. On admission the directory places a guest on the smaller team and breaks ties randomly. A team holds five humans. A lone room owner who is ready may start a solo round on either team; once a second player joins, starting requires two equal teams and every player ready. Three players can wait together for a fourth. Earlier clients retain their two-seat room protocol.

**CPU seats** ([CPU players](../game/cpu-players.md#rooms), ADR 0061). A multi-seat room carries `cpus: { team, difficulty }[]` in its snapshot (`novice`, `advanced` or `pro`), in the order the host added them. Only the host sends the `cpu` operation, before the round starts: with `team` and `difficulty` it adds one, with `index` and `difficulty` it changes the one at that list index, and with `index` and a null `difficulty` it removes it. A team takes any number of CPUs while its players and CPUs together stay within five; a full team answers `Team is full`, an unknown index `No such CPU`, a guest `Only the room host can change the CPUs`. A CPU is always ready and has no public key and no launch envelope, so the envelope list still matches the players. Players and CPUs both count for the listing's participant count, the room capacity of ten, the team capacity, join balancing and the equal-teams check of `start`. A change clears the host's ready vote. CPUs stay with the room across rematches and leaving guests. The launch roster the client builds lists the players, then every CPU by team and list order with `cpu: <difficulty>` and the name `CPU <list position> (<Difficulty>)`, so one difficulty twice gives distinct names. Original settings and roster rules are documented in [the original lobby flow](../../research/original-lobby-flow.md).

## Account identity and the level gate

ADR 0062 section 5, `T-527`. A signed-in player's seat is bound to the account by a **seat ticket** the accounts worker
signs ([format](accounts.md#progression)); the directory never trusts the browser's own account, level, patente or
ranking. The session cookie is scoped to `/api/account`, so the directory never sees it: before `create` and `join` the
client fetches `GET /api/account/seat-ticket` (answered by the account worker through the directory's `ACCOUNTS`
forwarding; 401 signed out, 404 or an error when accounts are not deployed) and sends the result as the frame field
`ticket`. The directory Durable Object verifies it with WebCrypto (`packages/classic-directory/src/seat-ticket.ts`,
the port of `verify_seat_ticket`, tested against tickets the Rust signer produced) using the secret
`ACCOUNTS_SERVICE_SECRET` (`wrangler secret put ACCOUNTS_SERVICE_SECRET` on **both** workers, the same value).

- **Verified ticket.** The member carries `account`, `level`, `patent` and `rank` (stored with the room; `rank` absent
  when unranked). The snapshot exposes only `patent` and `rank` per player for the room cards; account ids and levels
  stay server-side, where the match-end award writer (`T-528`) reads them.
- **Guest.** No ticket, or a forged, expired, malformed, other-secret ticket, or a directory without the secret, or an
  accounts worker that is down or erroring (so the client has no ticket): the member joins as a guest, level 1, no
  patente, rank or account, and earns no awards. Play is never blocked (ADR 0062 "Offline"). A ticket is not
  single-use; it lives 300 seconds and only ever claims its own account's committed standing.
- **Gate.** `create` and `join` are refused with the error `level_restricted` when `!room_allowed(channel, level)`:
  rule `channel >= level` for channels 1 to 3, channel 888 exempt (`roomAllowed`, mirroring `room_allowed` in
  `packages/progression/src/standing.rs`). `create` checks the requested channel, `join` the room's. A guest is level 1,
  so never restricted. The client shows the existing `ActionStatus.LevelRestricted` notice for that error.

- **Match report.** At a ranked match's confirmed verdict each human seat posts the `finish` op with its room id, bearer
  token, match id, claim and signed replay; the client half (the request, its pending answer and the seat identity the
  ranked header names) is [`match-report.md`](match-report.md#the-finish-request) (T-528).

The gate holds for the room's whole life: a `settings` change whose channel refuses any seated member's level answers
`level_restricted` and leaves the room unchanged, and `start` re-checks every member before launching (T-523 validator).

## Global lobby chat

Global lobby chat reuses the Classic channel lobby's existing bottom blue transcript (`ServerLobbyChatList`), input
(`ServerLobbyChatEdit`) and Send button (`ServerLobbyChatEdit.sendMsg();`), with no floating overlay over the menus.
All four channels share the same retained twenty-line history persisted under `chat/4` in the directory shard. The client first reads the transcript on channel entry and retains it across channels. Background global chat fetches never block or alert login,
navigation, offline solo play or replays, whether the browser is offline or the directory is unreachable while the
browser reports online. Room chat (`GameLobbyChatList` / `GameLobbyChatEdit`) and in-match chat keep their own
audiences. The shard drops the retained lines the browser harness posted to hosted directories before it was limited
to loopback, and the harness writes global chat only to a loopback directory. The owner
clears the retained history by hand: `DELETE /classic-directory/global-chat` with `Authorization: Bearer <token>`, where
the token is the directory worker's secret `DIRECTORY_ADMIN_TOKEN`. Without the secret, or with any other token, the
route answers 404; nothing clears the history on deploy.

## Match handoff and return

Each participant registers a P-256 public key. For each round the directory gives the host a fresh round ID. At start the host generates a random 256-bit match secret. The host seals one copy for each admitted public key using P-256 ECDH, round-salted HKDF-SHA-256 and AES-GCM with a fresh IV. The directory checks the complete roster at launch and returns each participant their own envelope. Earlier two-player rounds keep their pairwise key derivation. The directory is trusted to associate public keys with room members. Each browser supplies that secret to its private match setup as a fragment (INV-NET-003), except a solo round launched by a lone room owner, which runs the host’s simulation locally and accepts spectators on the match transport while keeping the directory's round lock, immutable play mode, settings, team, bot, loadout and nickname. The public URL identifies the round with `?match=<launch>` alongside the client version. Reload recovers the private setup from the authenticated directory. The agreed setup carries the ordered roster of client kits, turn time, wind, bot count, map, difficulty and seed; when the authenticated directory snapshot's immutable mode is `sandbox`, match URL construction appends `type=sandbox` (and omits it for `normal` rooms regardless of landing query parameters). For multiplayer rounds, the existing version gate and encrypted rollback transport take over for the match; P2P remains the default, and a configured relay forwards encrypted frames.

Before menu or match startup, the document leases the origin's primary player profile with an exclusive Web Lock.
An installed window and a browser tab share this lease. Opening a new window transfers the lease. The previous document closes its game and displays a localized notice. The new document resumes the admitted room or round automatically. The primary profile keeps the existing first slot's UUID, nickname and buddy credential in local storage.
Independent browser profiles can play together. Creation and admission also check a digest of the session identity
in the directory transaction. Leaving the room releases its seat.

Directory membership and the private key persist in the browser profile across refresh and tab transfer. While disconnected the room or match displays a reconnect message in place of its bulletin. Completing the round returns players to their waiting room. An explicit departure in any multi-seat round of more than one player, or in any round that counts (no CPU seat, more than one player: its report may award points, T-528), keeps every seat in its original position and the room launched until the round finishes: a seat returns first (`rematch`, with its departure tick) and may then leave, which only detaches it; one return never reopens or deletes the room under a seat still playing. The room reopens without the departed seats once every seat returned, left or expired, a counted round's report deletes it, and otherwise it ends when every seat's grace ended ([Seat absence and host migration](#seat-absence-and-host-migration)). A returning browser can replay a pending acknowledgement after a disconnection. The room keeps its identity, immutable play mode, host settings, roster and equipment. A fresh vote from each member starts a new round with a new secret.

## Seat absence and host migration

A launched multi-seat round never pauses for the directory, and its slots never change: `slot`, the roster order and
`departures[].slot` stay fixed until the room reopens. Code: `packages/classic-directory/src/presence.ts`, the `away`,
`reclaim`, `drop` and `leave` operations in `directory.ts`; constants in `@botzin/transport/classic-room`.

- **Absent.** A seat is `absent` once it quits (`{ op: 'away', launch }`) or once its last request is
  `SEAT_ABSENT_AFTER_MS` (6 s, four missed 1.5-second polls) old. Every seat of a launched round keeps polling for the
  whole match, hidden tab included; any request is its heartbeat.
- **Grace.** An absent seat keeps its slot for `SEAT_GRACE_MS` (150 s), counted from the quit, or from its last request
  on a heartbeat loss. A quit gets the same grace as a lost link. Within it the seat comes back to the same slot with the
  same token: a plain request brings back a silent seat; a seat that quit sends `{ op: 'reclaim', launch }` (its menu's
  polls never reclaim it). A seat that quit may `leave`: its token stops acting at once, and the seat stays `absent`
  until its grace deadline.
- **Expired.** When the grace ends the seat is `expired`: it stays in the roster, its token answers
  `Membership expired`, its player may seat in another room, and it is removed when the room reopens. The directory
  never ends the match itself; the game decides. The current host records the tick at which the simulation drops the
  seat with `{ op: 'drop', launch, slot, tick }` (only an expired slot; `Seat still in grace` before). The tick is final:
  a retry or a later host may send the same tick, any other answers `Seat already dropped`. It appears in `departures`
  for peers that reconnect.
- **Host.** The room's host is `hostSlot` (slot 0 in a waiting room). While the round runs, a host that quit, went
  silent, expired, left or departed for good (a return with its tick) gives the role at once to the lowest `present`
  slot, on the next request any seat makes. A host that returns at the verdict keeps it, a seat that reclaims does not
  take it back, and with no present seat it stays where it is. At reopen the host moves to slot 0.
- **End.** The room reopens once every seat returned, left or expired, and is deleted when every seat expired or left.
- **Snapshot.** Every snapshot carries `hostSlot` (`host` is `slot === hostSlot`). During a launched multi-seat round it
  carries `seats: { slot, state, graceMs? }[]` in slot order, with `state` one of `present`, `absent` (with `graceMs`
  left on the directory clock), `expired` and `returned`, and `away: true` for a seat that quit and has not reclaimed.

## Live spectators

Sharing a live match URL invites another browser into the same version-gated transport. The fragment contains the round's Ed25519 verification key. It serves as the transport secret. Admitted players derive their signing key from the private round credential and prove admission by signing a fresh challenge bound to both peer IDs. A returning player recovers their private admission. Other visitors join as spectators before the page leases a player profile.

The host selects the room transport at creation. The Cloudflare build defaults Classic rooms to the managed relay. A solo host also publishes on the selected transport. Invitations carry the relay in the fragment so fresh browsers can join without local settings.

Spectators run the match locally from its setup, the ordinary reconnect handover and the players' rollback packets and departures. Local runs hold solo handover history; rollback runs use their own checkpoint and input history rather than duplicating it in solo history. They own no bots, cast no votes, and have no match controls. They can read and send All chat. Team messages are addressed exclusively to seated teammates. A local host supplies its recorded inputs in the same handover and rollback formats.

Outside the free camera a spectator's match looks and behaves like a player's: the match camera mirrors the turn player's (the spectator has no local client, so it gets the own-turn chase, projectile orbit and care-package views), and the player's own controls (mouse look, Q blimp, Z free look, E first person, R zoom) are attached view-only: the camera's mouse look runs once per presented tick and its result is discarded, so nothing reaches the simulation or the transport. Spectators press C to switch between the match camera and a free camera (the match camera keeps advancing underneath; leaving cuts back to it, and a care-package focus still shows the match camera). In the free camera the player controls are detached: W/A/S/D fly, E or Space rise, Q or Shift sink, the mouse turns (pointer lock on a click, a drag as the fallback), Digit1..0 orbit team A's bots 1..10 and Shift+Digit1..0 team B's until Escape (which that press swallows, so the menu stays closed). T toggles their local trajectory preview, which starts enabled at every difficulty. These preferences affect only the spectator's renderer.

A spectator sees the same End game card a player does (the shared results table). It shows when the local simulation reaches the verdict, or when the last verified player leaves mid-round, whichever event comes first; the other changes nothing, and the rows keep following the simulation until it stops. A player who comes back before the verdict (a resume handover) takes the card down. Quit, the spectator's Back link and the automatic return after 10 seconds leave for the clean landing without the leave prompt, as a player's quit does.

## Ranked key registration

ADR 0020 Decision 3, INV-NET-007, INV-NET-009, ADR 0062 section 4, `T-528`. The per-match Ed25519 keys and seed
commitments are exchanged peer to peer at launch ([`match-report.md`](match-report.md#commit-reveal-at-launch)), so
without more the directory could not tell the room's real match from one a single seat signed alone with two keys of
its own. Each human seat therefore registers, once its recording starts and before tick 0, one MessagePack frame on the
directory transport with its member token:

    { op: 'rankKey', id, token, launch, key, commit, matchId }      // key, commit, matchId: 64 lower-case hex

- **Accepted** (`registerRankKey`, `packages/classic-directory/src/directory.ts`) from an attached seat of the room's
  current launched round (`launch` is the room's launch) that has not returned. The answer is `{ registered: true }`;
  in a round that does not count (a CPU seat, a single player) `{ registered: false }` and nothing is held.
- **Final.** The same values again are accepted; any other key, commitment or match id answers
  `Ranked key already registered`. A new launch and a reopened room forget every registration.
- **Window.** Every seat derives its key and the match id when the commit-reveal settles, at the same moment give or
  take a round trip, so the other seats may register up to `RANK_KEY_WINDOW_MS` (30 s) after the round's first
  registration; later answers `Ranked registration closed`. A seat cannot hold its registration back and opt in once
  the match goes its way.
- **The round's match** (`roundOf`, `packages/classic-directory/src/finish.ts`) is the match id every seat registered,
  with each seat's key and commitment. A seat that never registered, or seats that registered different match ids,
  leave the round unranked: no awards for anyone, because an unbound seat could be impersonated by the other (ADR 0062
  "Offline": play is never blocked). The client never waits on the registration (a 10 s request timeout, then
  nothing).

## Match report and awards

ADR 0062 section 4 steps 1 and 2, ADR 0020 Decision 4, `T-528` (this is the server half; the client half is `T-528a`).
At the confirmed verdict each human seat sends one MessagePack frame on the directory's POST transport (INV-NET-004),
never on a quit, and never waits for the answer:

    { op: 'finish', room, token, matchId, endedAtMs, claim: { botsPerClient, seats: [{ seat, kills, alive, dropped, won }] },
      replay: <bin> }

The client half and the exact body are [`match-report.md`](match-report.md#the-finish-request); the transport also adds
`versions`, which `finish` does not read (the room is found by its id and the seat by its token). The answer is
`{ ok: true, pending: [{ seat, bonus, credits }] }` (empty when the match awards nothing) or an error string (HTTP 400). Only a `finish` frame may exceed 48 KiB, up to the codec's 1 MiB frame, with a replay of at most 960 KiB.
`matchId` is 1 to 64 characters of `A-Za-z0-9._-`: the lower-case hex of the replay's `signatures.matchId`. `endedAtMs`
is advisory and never used; the match end time the awards carry is the directory's clock at the first report.

- **Counted or not (`counts`, `packages/classic-directory/src/finish.ts`).** A report from a member of a launched round
  with no CPU seat and more than one player ends a counted round: its first report deletes the room in the same
  transaction (the players are back on the room list; a later `poll` or `rematch` answers HTTP 400 with the MessagePack
  string `Room expired`, as for any deleted room) and the round is remembered for 120 s under `finished/<room>-<launch>`
  (the room, its launch, the round's channel, bots and seats from the seat tickets, the registered keys and match id,
  the seats' tokens, who reported, the match id once a report ranked it, and the pending awards once written). It is found again by the room id and a member
  token, never by the match id a client names. A seat that left the round before the verdict stays in it (see
  [Match handoff and return](#match-handoff-and-return)), so the seat still playing reports the round with the departed
  seat dropped; only a member still attached may send the first report. A report from a round with a CPU seat or a
  single player changes nothing: the room stays for the next round, and the answer is empty.
- **Ranked or not (`rankedSeats`).** A counted round awards only with a channel of 1, 2 or 3 (888 keeps its own rules and
  awards nothing), exactly two players (the validator re-simulates two clients: team matches of people award nothing),
  the claim's `botsPerClient` equal to the room's bots, one claimed entry per seat, at least one account seat, and a
  replay of the registered match ([Ranked key registration](#ranked-key-registration)): its `signatures.matchId` and
  the report's `matchId` are the registered match id, and each header seat carries exactly the key and commitment that
  seat registered, so no seat can report a match it signed alone. Its clients are the room slots in order (the client id is the room slot) and whose
  seats carry exactly each member's account and level from the verified seat ticket (a guest: no account, level 1).
  The header's account and level are self-declared, so a mismatch voids the awards. The validator checks the signatures
  that bind them. A report the directory cannot rank awards nothing and answers empty, but it does not settle the round:
  while no report ranked it, another seat's rankable report ranks it (a seat's own unrankable report never keeps the other
  seat's from awarding). Because the round's match id comes from the registrations, a first report with a garbled match
  id or a fabricated match never names the round's validator.
- **The first ranked report**, outside the transaction: the awards from
  the reporting seat's claim through `botzin_progression::award` (`@botzin/progression-wasm`; optimistic: verdict
  reached, round 2 reached and every seat fired are assumed, the re-simulation decides); a fresh `MatchValidator` named
  by the match id (`/start` with the replay, the room channel, the launched bots-per-client count (`ValidatorStart.bots`), the seats with accounts, levels and teams, each seat's
  registered key, the end time and the number of seats that may report); then accounts `award-pending`. Any failure stops there and the answer is
  empty: accounts down means no validator and no awards; the validator down means no awards; `award-pending` failing
  voids the started validator (`/void`) so it rolls back. The room is deleted in every case, because the round is over.
- **Later reports** of a ranked round are forwarded to its validator (`/report`) only when the report's `matchId` and its
  replay's `signatures.matchId` both name the registered match and the replay's header keys and commitments are the
  registered ones: a replay of another match, valid or not, is ignored, so a
  seat cannot void the match with one of its other matches. They are answered with the pending awards already written; a
  seat reporting twice changes nothing; a token of no seat of the round gets `Membership expired`.
- **Limit.** The directory does not recompute a replay's match id from its start record; it compares the header with
  the registrations, and the validator recomputes the match id and checks every signature against the registered keys.
- **Services.** The directory worker reaches the account worker over its `ACCOUNTS` service binding (JSON,
  `/internal/progression/*`) and the validator worker over its `VALIDATOR` service binding (MessagePack, `/start`,
  `/report`, `/void`), both with the header `X-Botzin-Service-Secret: <ACCOUNTS_SERVICE_SECRET>`. Without either binding
  or the secret a report awards nothing (ADR 0062 "Offline"); play is never blocked. The validator itself:
  [`match-validator.md`](match-validator.md).

## Ranked absence evidence

Each ranked round keeps a lease history alongside the public key its seat registered. A game `poll` carries the current
`launch` and the seat's own last confirmed `frontier`. An explicit `away` records the last available frontier and
opens the seat's absence. After a missed heartbeat the directory opens it from the last heartbeat before processing
the next request, including when the next request is the returning seat's own. A reclaim closes it. The returning
seat can acknowledge a short link loss with `recovering: true` on its first game poll. These operations authenticate
the same membership token as the seat's key registration. A caller can speak only for its own slot.

In a two-seat registered match, the survivor sends `rankLoss {launch, slot, epoch, from}`, where `from` is the
first neutral tick following a verified receipt. After adopting the match, the returning seat sends
`rankResume {launch, epoch, to, key?}`, where `to` is the last neutral tick. It can register a new public key
for this epoch. Subsequent snapshots carry `rankEpochs` with the slot, epoch and public key. Epoch numbering
starts at 1. The two operations can arrive in either order. Retries must repeat the original boundary and key.

The directory bounds candidate neutral tick ranges against that seat's recent frontier, the 32 ms tick, and time on
the directory clock, with 64 ticks of allowance for polling and rollback. An open interval ends at the earlier of the
report or the grace deadline. The host can register the final drop tick only after expiry. For a delayed expiry
notification the recorded drop still has to fit the fixed-tick bound at the time of reporting and the validator's
maximum gap. A drop earlier than the live progress already witnessed before expiry cannot rank. The directory stores up to
64 intervals per seat. The first match report freezes the registered match ID, keys and independently observed bounds
in the finished round. The validator receives these over the private service binding. Public finish requests and later
reports cannot alter the evidence. A verdict just after an abrupt loss can precede the six-second lease timeout.
A report with such a gap receives HTTP 425 and a MessagePack `{retryAfterMs}` (at most six seconds from its
first attempt). The caller resubmits its original report at that deadline. It cannot extend the deadline.

## Live releases

`GET /classic-directory/live-releases` answers `200` with `application/json` and `cache-control: no-store`:
`{ "clients": ["<dated>", …], "releases": [{ "assets", "client", "sim" }, …] }`. It lists the distinct release versions
of the rooms that exist now, in the lobby or playing; a room whose last attached player's heartbeat expired (`roomExpiresAt`) is
gone and does not count. Both lists are sorted. Other methods on the path answer `404`. It needs no secret: it reveals only public
version ids, never a room, player or key. The deploy workflow reads it to decide which older clients to keep
([retention](../release/versions.md#static-release-staging)). Code: `liveReleases` in `packages/classic-directory/src/directory.ts`, the route in
`apps/classic-directory/src/worker.ts`.

## Covers

- `apps/game/src/scenes/match/net/peer-role.ts` admits player and spectator traffic on the match transport.
- `apps/game/src/classic-network/round-proof.ts` derives the invitation and proof keys.
- `apps/game/src/shell/Spectator.tsx` connects spectators to the live simulation and shows their End game card (`Spectator.dom.test.tsx`).
- `apps/game/src/scenes/match/spectator-view.ts` handles the spectator camera and trajectory settings.
- `apps/game/src/pages/_spectator-link.ts` creates and reads match invitations.
- `packages/sim/src/net/solo.rs` records a local host's inputs for late joiners.
- `packages/classic-directory/src/` handles admission and room commands, CPU seats included (`cpu.test.ts`), and the seat ticket and level gate (`seat-ticket.ts`, `identity.test.ts`).
- `packages/classic-directory/src/ranked-presence.ts` records authenticated per-seat absence evidence (`presence.test.ts`).
- `packages/classic-directory/src/presence.ts` decides seat absence, grace, expiry and host migration (`presence.test.ts`, `worker.test.ts`).
- `apps/classic-directory/src/worker.ts` persists directory updates and finished matches; `services.ts` reaches the
  account and validator workers for the match report (`worker.test.ts`, "match report").
- `packages/classic-directory/src/finish.ts` decides and carries out the match report (`finish.test.ts`).
- `packages/transport/src/classic-room.ts` defines the public wire fields.
- `apps/game/src/classic-network/` connects the menu to the directory and assembles match URLs.
- `apps/game/src/shell/revalidation.ts` shares refreshes and suppresses fresh reads.
- `apps/game/src/shell/classic-menu/session.ts` polls the directory, pauses unseated polling in a hidden tab and refetches on focus.
- `apps/game/e2e/classic-directory.ts` exercises independent browser clients and encrypted rollback.
- `apps/game/e2e/classic-menu.ts` exercises Classic menu navigation, options, inventory, chat, room lifecycle and replay.
- `apps/game/e2e/classic-teams.ts` checks team admission, bot counts, room and match takeover, reconnecting, and confirmed departures through the Classic menus.
