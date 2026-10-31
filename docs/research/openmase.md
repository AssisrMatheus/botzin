# OpenMASE

> **Status:** Partial. First read on 2026-10-30, at commit `d28c7d8`.

[Botzin.OpenMASE](https://github.com/iagoMAO/Botzin.OpenMASE) (`vendor/Botzin.OpenMASE/`) is a GPL-3.0 server
emulator in Go (about 3,000 lines) for Botzin's online services. Its author built it by reverse-engineering clients
1.03 and 1.17. Its README and commits are in Portuguese. We use it as a protocol reference and as a local server for
the original client. We don't copy its code (see [`../architecture/vendor.md`](../architecture/vendor.md)).

## What it implements

| Service                                                      | Transport | Default port (`src/.env.example`) | Source                                                           |
| ------------------------------------------------------------ | --------- | --------------------------------- | ---------------------------------------------------------------- |
| MASE: login/registration, avatar and inventory, shop, scores | TCP       | 33600                             | `src/main.go`, `src/authentication/`, `src/avatar/`, `src/shop/` |
| Buddy list, private/public messages, broadcasts              | TCP       | 33650                             | `src/buddy.go`, `src/buddy/`                                     |
| Heartbeat (`HB_PORT`)                                        | —         | 27999                             | `src/hb.go`                                                      |
| Master server: game types, game list                         | UDP       | 28002                             | `src/serverlist.go`                                              |

- Packets are encrypted with XTEA, and passwords are hashed with MD5 (`src/security/`). The key is configured in
  `.env`.
- Persistence is SQLite (`src/database/sqlite.go`), with item data in `sql/items.sql`.
- Its README lists per-round scoring and XP progression as not yet implemented.

## What it tells us

- **"MASE" is the name of Botzin's meta-server.** It handled accounts, items and social features, not the matches
  themselves.
- **Matches ran on Torque game servers listed by a master server.** The master-server packet IDs in
  `src/protocol/defs.go` (`MasterServerGameTypesRequest` 2, `MasterServerListRequest` 6, `GameMasterInfoRequest`
  10, `GamePingRequest` 14, `GameInfoRequest` 18, `GameHeartbeat` 22) look like stock Torque's server-query
  protocol. `HYPOTHESIS`: verify against the engine source (T-002).
- **So match rules most likely live in the client**, in the Torque server-side scripts inside `botzin.gll`, because
  player-hosted Torque servers run the same executable. `HYPOTHESIS`: this answers Q5 if T-003 finds the server
  scripts.
- **The original client can probably get past login offline** by pointing it at a local OpenMASE. This is how we
  observe gameplay (T-010).

## Packet catalogue

`src/protocol/defs.go` lists every MASE and buddy packet type with its numeric code: login, user data, avatar
attributes and setup, shop buy/sell/gift, score, ping, a "HackBuster" anti-cheat check, contacts and messages. The
`ScoreRequest`/`ScoreAnswer` pair shows that match results were reported to MASE. That will matter for Q9
(replacing accounts and progression).
