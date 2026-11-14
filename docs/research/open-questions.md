# Open questions

> **Status:** Partial

When a question is answered, move the answer to the relevant research file or ADR and delete it here.

## Engine

- **Q2. Which engine base do we port?** Answered: none. ADR 0014 (Accepted 2026-10-30): Botzin's binary is the reference and engine behaviour is rebuilt in Rust; only unmodified MIT Torque 3D files may be compiled in, one piece per ADR, behind a Rust interface.
  no engine base. Engine behaviour is rebuilt in Rust from Botzin's binary (ADR 0011). The reference trees stay
  read-only, and Torque 3D (MIT) is the only Torque C++ that may be compiled in, one piece at a time behind a Rust
  seam. Delete this entry when ADR 0014 is Accepted (independent review, T-022).

Resolved 2026-10-30 and moved out: Q1 (engine version: pre-1.4, 1.2/1.3 era, 1.3 `HYPOTHESIS`; closest open-source
version Torque 3D, MIT) and Q3 (no WASM port of TGE or Torque 3D; Torque 2D, MIT, has an Emscripten platform) are
in `engine-version.md`. Q4 (no scripts beyond the 160 embedded DSOs) is in `scripts.md`, "Scripts outside the 160".

## Networking and hosting

- **Q9. Do we replace login, lobby and shop?** Owner, 2026-10-30: not for the MVP. The MVP has multiplayer with no lobby or login: the game starts directly, with one bot, one map and one weapon. Revisit after the MVP.
- **Q10. Signaling and TURN:** use public relays (e.g. Trystero over Nostr/MQTT/BitTorrent trackers), or run our own serverless signaling plus a hosted TURN service? **Owner, 2026-10-30:** undecided; public or self-hosted may be used, so the app must be ready for either (signaling relays, TURN servers and the game relay chosen by configuration, none hard-coded). The same applies to hosting the T-085 relay.
- **Q12. May the T-018 NAT harness stay Linux-only?** Owner, 2026-10-30: yes, Linux only for now; acceptable for the MVP and to be made cross-platform later. Part A stays a scratch procedure under `work/t-018/` and runs. Part B (real second network) is deferred until after the MVP.
- **Q13. GPU clock lock for T-078?** Owner, 2026-10-30: no performance budget was set by the owner, and measuring performance this early is not needed for the MVP. T-078 is parked; ADR 0012 stays as the method for when performance work resumes. No clocks are locked.

- **Q14. Do players supply their own game files?** Owner, 2026-10-30: not for the MVP; for now we supply the converted assets. Note: INV-ORIGINALS-002 forbids redistributing original or converted files, so any hosted build that ships them needs the owner to amend that invariant first. Agents never deploy, so nothing changes until hosting (G5).

## Assets

- **Q11. What is the `.mv` payload?** Answered (T-013): a `BitStream` of `Actor` position/rotation keys and script strings, read by `Movie::addActor` (`bin:0x499ca0`) and `Actor::readKeys` (`bin:0x4736a0`); decoded to the last byte for all 11 files. Layout, timing and the ambient dirigible in `research/asset-formats.md` (`.mv`). `.fnf` is answered too.

## Camera and controls (T-151)

- **Q-T151a. RESOLVED (T-152).** The sim takes `Move` yaw and pitch in the original's signs (positive yaw right, positive pitch down): `player_physics.rs` `look` subtracts them from the stored counter-clockwise heading and up-positive elevation; the shell negation is gone (`camera.md`, "Mouse yaw and pitch").
- **Q-T151b. What the blimp key (`q`, mouse 2) does in the engine, and whether first person (`e`) switches the camera.** Both flags go only into the `Move`; no camera reader was found (`camera.md`).
- **Q-T151c. The orbit's start orientation, the `cameraRotOffset` field and the 800 ms `Player` focus after `StartFire`** are `HYPOTHESIS` (`camera.md`); a Proton capture of the projectile camera would settle them.

## Performance (T-158)

- **Q-T158a. (asked 2026-11-08) The 12 ms frame rule against a stall in Chrome's WebGPU presentation.** On the owner's host (RTX 3070, Linux, Chrome), a bare WebGPU clear loop with no game code stalls 25-34 ms every ~1.1 s; WebGL2 and a plain rAF loop do not. The port's own stall has the same period, and the main thread is idle during it. Should the real-GPU check (T-158 item 4, MVP stop condition 3) exclude the stall the bare baseline also shows, run on another host or Chrome build, or stay as written? And is its 1 MB/s heap bound measured on the production build (2.49 MB/s) or the dev build (12.55 MB/s)? Evidence: `tasks/open/T-158-frame-stalls-and-allocation.md` Notes, "real-GPU isolation".
  - **Owner, 2026-11-08:** noted; the stall is skipped for now, MVP features first. The heap bound is measured on a production build.

## HUD scope

- **Q-HUD1. (2026-11-08) Are the radar, player list and chat part of the MVP HUD?** Owner, 2026-11-08: the radar and the player list are MVP (T-160, T-161); chat is not.
  - **Owner delegated, 2026-11-08 (orchestrator decision):** the heap bound is per drawn frame (at most 128 KB) plus at most 2.2 MB/s real-clock, measured on the dev server's match; 1 MB/s at 240 Hz moved to post-MVP T-165 (T-158 Notes).

## Harnesses

- **Q-HARNESS1. (2026-11-12, T-281) May a browser harness relaunch itself into `botzin.slice` on Linux?** It would call `systemd-run --user --scope --slice=botzin.slice` when an env marker says it is not already inside, with a documented no-op on Windows and macOS. AGENTS.md "Jobs" says repo scripts never call `systemd-run` (INV-PLATFORM-005). Until the owner answers, callers launch harnesses in the slice.
  - **Owner, 2026-11-12:** "for now, we are on linux, ignore windows and mac. browser harness launch depends on system resources." Yes: on Linux the harness relaunches itself into `botzin.slice`; elsewhere it runs directly (it must still run there, INV-PLATFORM-005). Recorded in T-281's oracle.

## Modern lighting (2026-11-14)

- **Q15. How late may a peer draw a lighting change?** Each peer draws a lighting change event when its own rebake
  finishes, bounded by `rebake.maxLatencyMs` (proposal 2 s; ADR 0028, `modern-rendering/lighting-rebakes.md`, "Open
  questions"). A faster machine sees a darkened map earlier. Is the bound acceptable in competitive play, or must the
  drawn change wait for a fixed tick after the event on every peer? Owner.
- **Q16. Which gameplay events change lighting, and what do they carry?** Owner, 2026-11-14: "an event might
  teleport the sun to make a map darker, or add a moon, etc." Each event kind needs a hashed field in the
  simulation's sky block before the renderer can follow it; the renderer reserves the `Lights` and `SkyLook` inputs.
  Owner, when the first such event is designed.
