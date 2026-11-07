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
| Open    | 24    |
| Blocked | 0     |
| Done    | 113   |

## Queued

Ready after T-115: T-136 (debug-build gate, a live INV-LEVERS-002 leak, first), T-131 (Classic camera FOV, MVP parity), T-128 (preset schema), then T-129 (Classic HUD frame) and T-122 (HUD score). After T-136: T-137 (levers package). Waiting: T-119 (parked by ADR 0017). T-117 app seam (match-engine.ts, Game.tsx) commits with T-115. Later: T-126, T-132, T-134, T-135, after the MVP. Parked: T-078, T-104, T-112. Deferred: T-002, T-008, T-010, T-012, T-033, T-036, T-098.

## Running

| Task  | Worker                                                                | Started    |
| ----- | --------------------------------------------------------------------- | ---------- |
| T-115 | Codex `t-115-font-3`, attempt 3 (name override, text shadow blend)    | 2026-11-07 |
| T-130 | Sonnet `re-analyst`, attempt 1 (test:classic suite)                   | 2026-11-07 |
| T-125 | Codex `t-125-no-alloc`, attempt 1 (allocation-free tick, clamp event) | 2026-11-07 |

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
