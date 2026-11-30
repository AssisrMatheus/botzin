# Classic room discovery

> **Status:** Classic rooms support two teams of up to five players.

## Directory and room membership

The browser posts bounded MessagePack frames to the same-origin `/classic-directory` endpoint. Vite serves the development shard. Production routes that path on the game's HTTPS origin to the Worker in `apps/classic-directory`, with its `DIRECTORY` Durable Object binding and migration from `wrangler.jsonc`. The directory holds channel listings, ordered membership, ready votes and the last twenty chat lines in each room and channel. It serves up to 48 concurrent rooms. The host occupies slot zero. Closing the host's room removes its listing. Each seated player keeps the room alive by heartbeating. A waiting room or active round expires 90 seconds after the last attached player's heartbeat. Until then the same profile can reconnect. Expiry releases every seat and deletes the room, its active round and its stored departure records. A directory alarm handles cleanup even when nobody visits the site.

The Classic server list has no Update button; the menu session keeps the room list current on its own, like a query library's polling and refetch-on-focus. It refreshes the channel's room list and the global chat every 1.5 seconds while the browser tab is visible, and pauses both while the tab is hidden. Returning to the tab (`visibilitychange` to visible, or window `focus`) and coming back online refetch immediately; focus and visibility firing together make one request. A seated player's poll is never paused: it is the room heartbeat and the match-launch path, so it keeps its 1.5-second timer in a hidden tab.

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

## Global lobby chat

Global lobby chat reuses the Classic channel lobby's existing bottom blue transcript (`ServerLobbyChatList`), input
(`ServerLobbyChatEdit`) and Send button (`ServerLobbyChatEdit.sendMsg();`), with no floating overlay over the menus.
All four channels share the same retained twenty-line history persisted under `chat/4` in the directory shard. On login
(menu mount), the client prefetches retained global chat history automatically in the background and refreshes it every
1.5 seconds while in a channel browser when online. Background global chat fetches never block or alert login,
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

Directory membership and the private key persist in the browser profile across refresh and tab transfer. While disconnected the room or match displays a reconnect message in place of its bulletin. Completing the round returns players to their waiting room. An explicit departure in a larger match keeps the remaining seats in their original positions until the round finishes. A returning browser can replay a pending acknowledgement after a disconnection. The room keeps its identity, immutable play mode, host settings, roster and equipment. A fresh vote from each member starts a new round with a new secret.

## Live spectators

Sharing a live match URL invites another browser into the same version-gated transport. The fragment contains the round's Ed25519 verification key. It serves as the transport secret. Admitted players derive their signing key from the private round credential and prove admission by signing a fresh challenge bound to both peer IDs. A returning player recovers their private admission. Other visitors join as spectators before the page leases a player profile.

The host selects the room transport at creation. The Cloudflare build defaults Classic rooms to the managed relay. A solo host also publishes on the selected transport. Invitations carry the relay in the fragment so fresh browsers can join without local settings.

Spectators run the match locally from its setup, the ordinary reconnect handover and the players' rollback packets and departures. They own no bots, cast no votes, and have no match controls. They can read and send All chat. Team messages are addressed exclusively to seated teammates. A local host supplies its recorded inputs in the same handover and rollback formats.

Outside the free camera a spectator's match looks and behaves like a player's: the match camera mirrors the turn player's (the spectator has no local client, so it gets the own-turn chase, projectile orbit and care-package views), and the player's own controls (mouse look, Q blimp, Z free look, E first person, R zoom) are attached view-only: the camera's mouse look runs once per presented tick and its result is discarded, so nothing reaches the simulation or the transport. Spectators press C to switch between the match camera and a free camera (the match camera keeps advancing underneath; leaving cuts back to it, and a care-package focus still shows the match camera). In the free camera the player controls are detached: W/A/S/D fly, E or Space rise, Q or Shift sink, the mouse turns (pointer lock on a click, a drag as the fallback), Digit1..0 orbit team A's bots 1..10 and Shift+Digit1..0 team B's until Escape (which that press swallows, so the menu stays closed). T toggles their local trajectory preview, which starts enabled at every difficulty. These preferences affect only the spectator's renderer.

## Covers

- `apps/game/src/scenes/match/net/peer-role.ts` admits player and spectator traffic on the match transport.
- `apps/game/src/classic-network/round-proof.ts` derives the invitation and proof keys.
- `apps/game/src/shell/Spectator.tsx` connects spectators to the live simulation.
- `apps/game/src/scenes/match/spectator-view.ts` handles the spectator camera and trajectory settings.
- `apps/game/src/pages/_spectator-link.ts` creates and reads match invitations.
- `packages/sim/src/net/solo.rs` records a local host's inputs for late joiners.
- `packages/classic-directory/src/` handles admission and room commands, CPU seats included (`cpu.test.ts`), and the seat ticket and level gate (`seat-ticket.ts`, `identity.test.ts`).
- `apps/classic-directory/src/worker.ts` persists directory updates.
- `packages/transport/src/classic-room.ts` defines the public wire fields.
- `apps/game/src/classic-network/` connects the menu to the directory and assembles match URLs.
- `apps/game/src/shell/classic-menu/session.ts` polls the directory, pauses unseated polling in a hidden tab and refetches on focus.
- `apps/game/e2e/classic-directory.ts` exercises independent browser clients and encrypted rollback.
- `apps/game/e2e/classic-menu.ts` exercises Classic menu navigation, options, inventory, chat, room lifecycle and replay.
- `apps/game/e2e/classic-teams.ts` checks team admission, bot counts, room and match takeover, reconnecting, and confirmed departures through the Classic menus.
