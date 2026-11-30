# Networking specs

> **Status:** Built

| Page                                           | Covers                                                                                                     |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [`relay-protocol.md`](relay-protocol.md)       | How the relay client and server talk (T-085, ADR 0013)                                                     |
| [`nat-test.md`](nat-test.md)                   | The NAT verification harness for peer-to-peer connections (T-018)                                          |
| [Classic room discovery](classic-directory.md) | Named rooms, Host/Ready, versioned encrypted match handoff and return                                      |
| [Lobby presence and matchmaking](lobby.md)     | Party membership, private codes, public queues and peer launch assignments                                 |
| [Match report](match-report.md)                | Ranked commit-reveal, signed replay, signature exchange and the `finish` request                           |
| [Match validator](match-validator.md)          | The per-match Durable Object that re-simulates ranked replays and commits or rolls back the awards (T-528) |
