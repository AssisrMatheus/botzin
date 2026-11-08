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

- **Q-T151a. The sim's yaw and pitch signs are the opposite of the original's `Move`.** The original: positive yaw turns right, positive pitch looks down (`camera.md`, "Mouse yaw and pitch"); the sim: yaw counter-clockwise, pitch up (`player_physics.rs` `look`, `flight.rs` `aim_vector`). The shell negates the deltas (`CameraRig.route`). A sim-wide change would move the movement vector, the muzzle, `player_cast` and the golden hashes; needs its own task and parity check against a captured turn.
- **Q-T151b. What the blimp key (`q`, mouse 2) does in the engine, and whether first person (`e`) switches the camera.** Both flags go only into the `Move`; no camera reader was found (`camera.md`).
- **Q-T151c. The orbit's start orientation, the `cameraRotOffset` field and the 800 ms `Player` focus after `StartFire`** are `HYPOTHESIS` (`camera.md`); a Proton capture of the projectile camera would settle them.
