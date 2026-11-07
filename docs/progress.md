# Progress

> **Status:** Built

Update this file whenever a task changes state. Figures come from `tasks/`, never from estimates.

_Last updated: 2026-11-07_

| Goal                          | Status                                                                                                                                                                | Tasks                                    |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| G1 Renderer (three.js WebGPU) | App shell (T-057), terrain (T-014), bot glTF (T-011, T-041), MVP asset pack (T-060)                                                                                   | T-004, T-009, T-011, T-012, T-014        |
| G2 Game modules recovered     | Rules, flight and damage ported bit-exact (T-045, T-047); movement ported (T-049); move delay and jump (T-082) and collision against statics and bots (T-081) settled | T-001, T-002, T-003, T-005, T-006, T-010 |
| G3 WASM build + bridge        | Local vertical slice runs: Rust sim in WASM drives the app (T-059)                                                                                                    | T-008                                    |
| G4 Networking                 | Two browsers play one match by URL with rollback (T-066), over P2P or a Rust relay chosen by configuration (T-085)                                                    | T-007, T-016, T-017, T-018, T-019        |
| G5 Hosting                    | Not started                                                                                                                                                           | —                                        |

## Tasks

| State   | Count |
| ------- | ----- |
| Open    | 20    |
| Blocked | 0     |
| Done    | 107   |

## Queued

Ready: T-127 (ADR 0020 match integrity, next free slot), T-124 (ADR 0019 levers; after T-120), T-123 (scripted aimer for the MVP oracle). Waiting: T-122 (HUD score; needs T-120), T-119 (parked by ADR 0017 until a trigger). T-117 code commit waits for T-115 (shared renderer files). Later: T-125 (tick without allocation), T-126 (smoke trail on the GPU), after the MVP. Parked: T-078, T-104, T-112. Deferred: T-002, T-008, T-010, T-012, T-033, T-036, T-098.

## Running

| Task  | Worker                                                              | Started    |
| ----- | ------------------------------------------------------------------- | ---------- |
| T-115 | Sonnet `re-analyst`, attempt 1 (`.gft` font)                        | 2026-11-07 |
| T-120 | Opus `re-architect`, attempt 1 (ADR 0018 graphics presets)          | 2026-11-07 |
| T-121 | Codex `t-121-match-flow`, attempt 1 (match end, round reset, score) | 2026-11-07 |

## Milestones

- [x] Initial binary and asset survey (`research/binary-survey.md`)
- [x] Monorepo, lint and docs set up
- [ ] Original client logs in against a local OpenMASE
- [x] `botzin.gll` unpacked and loaded in Ghidra (T-001, `research/unpacking.md`)
- [ ] Engine version identified
- [x] TorqueScript located and decompiled (T-003: 160/160 byte-identical round trip, `research/scripts.md`)
- [x] One DTS shape rendered in three.js WebGPU (T-009; visual parity with the original is T-028)
- [ ] Torque engine builds to WASM
- [x] One match playable in the browser between two peers (T-066: rollback over the transport, equal hashes; physics still partly stubbed)
