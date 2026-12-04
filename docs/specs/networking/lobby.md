# Lobby presence and matchmaking

> **Status:** Built

## Control protocol

One WebSocket registers one nickname, appearance, client version, assets version, sim version and ephemeral public key. All frames use the shared MessagePack codec (INV-NET-004). Nicknames are unique within a live shard, compared case-insensitively. The server assigns a fresh ID to each connection. Presence is visible only to clients on the same versions.

Each snapshot carries the receiving ID, visible online players, the ordered party, incoming invitations and party activity. The first party member leads. The leader invites a nickname from the online list or text input. Accepting an invitation moves a solo player into the party, up to three members. Declining removes the invite. Each member can change their own bot, pose and optional weapon while idle. Leaving or disconnecting withdraws outstanding reservations and promotes the next member.

## Public matchmaking

The leader submits the selected team sizes and maps left after vetoes. Each member may also publish their preferences, which restrict the party ticket. Unset preferences accept the leader's choices. Empty intersections fail before queuing. For each selected size and map, the service finds a partition into two full teams, keeping every party intact. The search considers waiting tickets in insertion order. A later ticket can fill capacity an earlier party cannot fit. No simulated player fills an empty slot.

A private host chooses one map and size. Its browser generates an opaque invite using the existing room fragment format. Only its room ID and a derived verifier reach the service. A guest presents the verifier derived from their copy of the fragment. Parties join whole. A host's cancellation removes the code. Once both teams fill, they follow the same launch protocol as a public match.

## Room key agreement

The service proposes the ordered roster, stable zero-based slots, bot selections, team numbers, map and optional relay endpoint. Each browser generates 32 random bytes and exchanges this contribution with every other proposed peer. Each pair derives directional AES-GCM keys from P-256 ECDH using the existing relay HKDF and frame encryption. Each direction uses a unique key per launch and sends one ciphertext. Browsers reject repeated proposals and shares. The lobby service is trusted for the nickname-to-public-key directory and team selection.

HKDF-SHA-256 over all contributions in slot order, bound to the public launch proposal, derives the room secret at each browser. The service receives only ciphertext and domain-separated key confirmations. It releases the assignment when every participant confirms the same key. A disconnect, cancellation, disagreement or 20-second timeout before release aborts the proposal. Match assignments include the selected bot. Pose and weapon stay in party presence.

## Hosting

Run `pnpm --filter @botzin/lobby start`. The local default is `ws://127.0.0.1:8788`. Configure `HOST`, `PORT`, comma-separated `LOBBY_ORIGINS`, and optionally `MATCH_RELAY_URL`. Without a relay endpoint the match uses the existing P2P transport.

Deploy one shard behind a managed WebSocket ingress terminating TLS. The service holds transient presence and reservations in memory. A restart clears them. Each connection uses the same shard for its lifetime, and a shard admits up to 256 concurrent connections. The client requires WSS outside loopback. Existing direct room fragment and offline play remain independent of this optional service (INV-PLATFORM-004).

## Offline LAN play

The Classic channel list automatically reads the companion’s loopback `/rooms` feed while visible, including on an isolated LAN. It shows matching rooms alongside directory rooms. An absent companion leaves the list alone. The companion accepts the published game origin, loopback pages and discovered secure hosts. Use `--game-origin <origin>` for another deployment. Run the companion on each participating computer with `pnpm --filter @botzin/lobby lan`. The player chooses a named host or waiting room at `http://127.0.0.1:8790/`. Opening a room follows the normal Classic lobby invitation and password flow. Guests can also enter a known host's HTTPS game URL directly.

To host on a disconnected LAN:

1. Stage a complete local release while its assets are available (`pnpm --filter @botzin/game stage:release <dated-client> --out ../../work/lan-site`). For cached solo play on that same origin, run `pnpm --filter @botzin/pwa-stage start --root work/lan-site` on the staged tree. Use the default same-origin signaling, direct ICE and local release asset paths for a build intended for LAN use.
2. Serve that release on loopback with `pnpm --filter @botzin/release start serve --root work/lan-site --address 127.0.0.1:8765`.
3. Start the host's companion with `pnpm --filter @botzin/lobby lan --host 192.168.1.50 --cert cert.pem --key key.pem --name Arena`, substituting the host's private IPv4 address. The certificate must cover that IP address and chain to a root trusted by the participating browsers. `--port` selects the HTTPS port (default 8443), and `--release-port` selects the loopback release server. Permit inbound TCP on the host port and UDP 37919 on the private network.
4. Open the local list and select the host. Create a Classic room as a guest. Other players open the same channel and choose the advertised room. The host's origin serves the game, the in-memory Classic directory and its WebSocket signaling endpoint. The existing peers establish their encrypted WebRTC data channels over the LAN. If a browser cannot gather WebRTC candidates on a network without a gateway, the host can choose **Create a room using the local relay** on the discovery page. Both players then use the host's encrypted WebSocket relay.

Discovery uses MessagePack announcements on IPv4 multicast group `239.255.87.91:37919` with TTL 1. The source IP plus the advertised HTTPS port identify the host. Each beacon carries a public host name and optionally one waiting room's name, channel and public invite ID. Hosts and rooms expire after six seconds without an announcement. The loopback browser checks its Host header, escapes advertised names, and navigates only on an explicit selection. The host process keeps admission state in memory. Stopping it closes active connections and removes its rooms.

## Covers

- `apps/game/src/shell/classic-menu/LanRooms.tsx` reads the loopback companion and displays invites for the active channel.
- `apps/lobby/src/` hosts the service, the LAN discovery companion and the local Classic shard.
- `packages/transport/src/lan.ts` defines the discovery browser port and private IPv4 address rule.
- `packages/transport/src/lobby.ts` defines the bounded wire protocol and public types.
- `packages/relay-transport/src/lobby-client.ts` connects a browser and reports assignments.
- `packages/relay-transport/src/lobby-keys.ts` derives the shared room key.
- `apps/game/src/lobby-network/client.ts` exposes the browser client to the game shell.
