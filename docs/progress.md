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
| Open    | 17    |
| Blocked | 0     |
| Done    | 142   |

## Queued

MVP push (owner, 2026-11-07; `requirements.md` "MVP definition"). One worker at a time. Done this session: T-146 and T-148 (e2e checks follow equip-on-key, Classic golden), T-145 (field items; drones and decoys documented dead for the MVP defaults), T-151 (chase camera, pointer lock), T-149 (bot body animation), T-150 (SingleCannon projectile, explosion, debris, splash, shake, sounds), T-152 (sim look signs), T-143 (no terrain damage in the original), T-142 (all MVP sounds, HUD-image and sound tool), T-147 (`collision_replay` reads the complete T-081 capture). Milestone `test:e2e:mvp` run 2026-11-07: 5/7 steps (`work/milestone-mvp/e2e-mvp.log`). Milestone after T-153 attempt 2: 2/7 (`work/milestone-mvp/e2e-mvp-3.log`). T-154 fix landed (`deeccb7`; item 3, the comparison with the original, waits for a capture). T-155 done (thread composition, smooth transitions). Next: T-156 (NOVICE, ADVANCED and PRO by URL, trajectory aid), T-157 (wind arrow as GuiWindHud), T-153 attempt 3 (milestone steps 2-5 and 7); T-158 (periodic 20-29 ms stall every ~1.09 s and 16 MB/s allocation churn, measured in Chrome): attempt 1 landed the nameplate read-back, HUD re-render, per-frame hoist and warm-up fixes and the allocation check (`e2e/allocation.ts`); item 4, the real-GPU re-measure, is the orchestrator's, and the per-frame allocation (three.js's, about 95 KB a frame) is above its 1 MB/s bound (task Questions). GPU timing on the real GPU uses Claude in Chrome. On hold until the MVP: T-132. Waiting: T-119 (parked by ADR 0017). Parked: T-078, T-104, T-112. Deferred: T-002, T-008, T-010, T-012, T-033, T-036, T-098.

## Running

| Task | Worker | Started |
| ---- | ------ | ------- |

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
