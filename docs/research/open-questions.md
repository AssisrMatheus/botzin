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

- **Q14. Do players supply their own game files?** Owner, 2026-10-30: not for the MVP; for now we supply the converted assets. Note: [release asset staging](../specs/release/versions.md#static-release-staging) forbids redistributing original or converted files, so any hosted build that ships them needs the owner to amend that invariant first. Agents never deploy, so nothing changes until hosting (G5).

## Assets

- **Q11. What is the `.mv` payload?** Answered (T-013): a `BitStream` of `Actor` position/rotation keys and script strings, read by `Movie::addActor` (`bin:0x499ca0`) and `Actor::readKeys` (`bin:0x4736a0`); decoded to the last byte for all 11 files. Layout, timing and the ambient dirigible in `research/asset-formats.md` (`.mv`). `.fnf` is answered too.

## Camera and controls (T-151)

- **Q-T151a. RESOLVED (T-152).** The sim takes `Move` yaw and pitch in the original's signs (positive yaw right, positive pitch down): `player_physics.rs` `look` subtracts them from the stored counter-clockwise heading and up-positive elevation; the shell negation is gone (`camera.md`, "Mouse yaw and pitch").
- **Q-T151b. Chase pivot in the native render transform.** [First person and blimp](camera.md#first-person-blimp-and-zoom) are recovered. The body-origin or camera-node pivot in the native third-person render transform needs reconciliation with the eye pivot in the port.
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

## Engine refactor (T-360)

- **Q-T368a. (2026-11-17) T-368's zero per-frame allocation clause while main still fails the gate.** T-314 is open:
  `e2e --mode dev` shows 107 unaccepted sites on main and on T-368's tree alike (the one `render-kit/` site is T-314's
  `scene-lighting.ts:147`, moved). Proposal: T-368 passes when it adds no site main lacks; absolute zero stays a T-360
  DONE criterion through T-314. Evidence: `tasks/open/T-368-render-kit-extraction.md` Questions,
  `work/runs/64c247f-e01006137b23e260/t368-e2e-dev.result`.
  - **Owner, 2026-11-17:** avoid per-frame allocation for real. Not a waiver: the next session dispatches an agent to
    find why main fails the gate, whether the reorganisation changed allocation, and the fixes.
  - **Found, 2026-11-17** (`work/t-360/alloc/report.md`): the reorganisation changed nothing measurable; main fails on
    ~790 B/frame (real) and ~137 B/frame (manual) of small port-code sites, every one routed to an owning task (React
    HUD: T-331; match frame path: T-370; effects: T-328; shadows, terrain: T-340; the two `render-kit/` sites,
    scene lighting and the sky follow: fixed in T-368). Orchestrator proposal for T-368: its clause is "no failing site
    in `render-kit/`"; zero across the app stays a T-360 DONE criterion, reached through those tasks.
  - **Owner, 2026-11-17:** agreed.
- **Q-T360-engine. (2026-11-17) Does "avoided, not waived" cover three.js's own per-frame work?** The gate passes
  58 KB/frame (real clock; 42 KB manual) allocated inside three.js `render` calls our code makes: 29.6 KB in the
  pipeline's render, 24.3 KB from six overlay `render` calls (radar, wind arrow, nameplates), 6.8 KB binding cache-key
  strings (fixed upstream in r187, PR #35120), the rest per drawn object and the additive pass. Our code can reduce it
  (composite overlays as TSL samples, re-render only on change, fewer draws through merging or instancing, upgrade to
  r187), but zero needs changes inside three.js. Question: keep waiving three.js internals (and file the reductions
  as tasks), or make them part of the gate? Evidence: `work/t-360/alloc/report.md` (a) and (c) E1-E5,
  `work/t-360/alloc/engine-real-cur1.txt`.
  - **Owner, 2026-11-17:** maybe; try to avoid it without a big rewrite or workaround. The gate keeps waiving three.js
    internals for now; the cheap reductions are T-374 (r187 upgrade, overlays and shadows only on change, a measured
    bundle or merge for the static world).
- **Q-T360-cdn. (2026-11-19) T-360's "match from the local CDN with released versions" clause.** The released sim plays
  from the release server (`e2e/versions.ts` case 13 PASS on `195b13d-621d61a1fa6992ea`), but every asset the match
  draws or plays still comes from `/__dev/` (`scenes/match/plan-assets.ts` has empty lanes), so a production page stops
  at boot (Q17). No T-360 child built released-asset loading. Orchestrator decision under the owner's "you decide what
  is done" (2026-11-18): T-360 closes on its closing note plus the released sim; released assets are T-402. The owner
  may reopen T-360 instead.
- **Q-T400-accept (orchestrator, 2026-11-19, session 9).** After T-400's rounds the gate's manual
  clock has no unaccepted site; the real clock keeps the sites in `work/t400/proposal.md`
  (two runs on `572a7d1-06a2727c4c449fb7`). The owner's answer is needed on each group: B, add the `three.tsl` chunk key
  to the accepted `additive-pass` entry (three.js's own pass, 3.8 KB/frame); C, a "native setter boundary" kind for the
  audio `AudioParam` writes (12-15 B/frame); D, a "per-event, Sparkplug" kind for the effect helpers, or move them into
  the movie WASM; E, a follow-up task for `driver.ts place`, shadow `update`, `stepOnce` and `map-world update`
  (recommended over acceptance); F, single-sample event sites as a kind. The HUD (A) is parked by the owner.
  Recommendation: B yes; C yes; D a follow-up task (movie WASM) and no acceptance meanwhile; E a follow-up task; F yes.
  - **Owner, 2026-11-19:** B, C, D, F approved, E accepted as-is; the wind compass fixed instead of accepted; new rule:
    avoid per-frame allocation in the three.js canvas path, accept a minimal measured residue, re-profile after each
    big milestone, never chase zero; the React and JavaScript UI is outside the rule. T-400 done.
