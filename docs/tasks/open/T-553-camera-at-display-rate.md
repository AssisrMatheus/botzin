# T-553 Camera at display rate

- **Goal** G1, WebGPU renderer.
- **Oracle** Compare camera orientation, world position, followed bot position, tick and interpolation fraction at every draw during real-time mouse movement on the 120 Hz display. Show that local and rollback matches retain identical per-tick inputs before and after the change.

## Objective

Keep the visual camera responsive on the display frame while the deterministic simulation samples its existing input once per tick. Keep the bot's own heading interpolated between simulation poses (INV-PLATFORM-007).

## Done when

- The local match, the owner's Classic room of CPU seats, and a two-human rollback match have frame and mouse latency recordings.
- Any preview of mouse movement uses a shell-only offset, with its own camera lever, and has an owner decision about input that changes before the tick.
- The before and after recordings, replay comparison, camera and network checks, Classic rows and stutter check are recorded.

## Attempt log

### Attempt 1, 2026-12-04, real-time baseline

- Played the Classic menu as a guest with nine Pro CPU seats, Modern graphics and Ultra textures, then a local match on the host NVIDIA Ampere adapter. Both used the real simulation clock. The preset had the frame cap and dynamic resolution disabled. Each recording sampled immediately after the rig placed the camera.
- The Classic room had 900 pose changes in 900 frame intervals over 7.920 seconds (113.64 Hz). Every frame advanced the simulation presentation timestamp. The median render interval was 8.3 ms. Nineteen simulation presentation intervals exceeded 12.5 ms. The followed holder moved on only two intervals, so this recording alone cannot assess moving-bot interpolation.
- In the active local chase, holding forward moved the drawn bot every frame. There were 900 distinct pose changes in 7.512 seconds (119.81 Hz). Nine isolated 2-pixel turns first changed the drawn heading after 4.6–30.5 ms (median 21.5 ms). These times end at camera placement, before GPU presentation.
- The CPU-filled Classic room runs the local simulation when only one person is seated. Its result does not exercise the 8 ms rollback pump. The driver interpolates by default, the rig blends previous and current angles, and the driver applies a separate display correction when rollback revises a pose. The room and local observations do not establish a T-552 regression.
- Raw recordings and measurement scripts are in `work/camera-rate/` of the primary checkout.
- In an active chase on tick 196, the browser delivered +20 px, drew a frame, and delivered −20 px before the next sim tick. The bot's heading stayed at 0 radians through tick 197. Displaying the first delta immediately would have previewed a heading the simulation never reached. The requested guarantee and unchanged per-tick input require an owner decision. The newer request to apply that preview to the bot and weapon also conflicts with INV-PLATFORM-007.

### Attempt 2, 2026-12-04, camera-only immediate look

- The owner accepted immediate sub-tick movement on the player's camera, including a reversal the simulation samples as zero. Bot, weapon, trajectory aid and fire timing retain their existing input and interpolation.
- Added the camera lever, quantised read-only input preview, per-tick reconciliation and clamping. Kept the existing mouse event source so the per-tick input stream stays identical. A 300-tick, two-seat scripted input trace matched all 19,200 bytes by SHA-256.
- Played both lever settings on the real GPU with the real simulation clock. The nine isolated inputs appeared on the first draw with immediate look (median 4.8 ms, range 3.2–5.2 ms), and in one to four draws with it disabled (median 13.4 ms, range 3.6–30.0 ms). Opposite inputs in one tick turned the camera and returned it to zero.
- A separate two-browser rollback match repeated four tick-and-alpha pairs in 900 intervals. Sampling presentation time between pump callbacks removed the repeats in the second 900-interval recording. Both runs drew 900 distinct pose changes at approximately 120 Hz.
- Continuous turning exposed a second Move-lattice conversion in the sim. Matching it on the camera path removed all backward heading changes in the steady-turn window.
- Raw traces, suite logs and run record references are in the primary checkout's `work/camera-rate/result.md`.
- Compared the real WASM match input blocks for ticks 0–399 in two additional real-time browser runs. The baseline loaded the changed shell modules from commit `25267010`. Both seats' 25,600 bytes matched exactly through all six turn phases, including firing.
- Final RTX run records in the camera worktree: `25267010-847cc19b3106f74c` for camera follow, the 150-second stutter suite, WebRTC and relay (all PASS); `25267010-865458b588bc1eca` for Classic (rows 2–10 PASS, row 1 reproduces the recorded baseline at 22 and 21 LSB). Repository lint, format, typecheck and tests passed, including all 82 test tasks after supplying the worktree's original-data fixtures.

### Validation (2026-12-04, claude-opus-5-5 re-architect) - FAIL

- **Citations.** INV-PLATFORM-007 as amended on main (owner 2026-12-04, camera look is shell state). The new code cites
  `camera-rigs.md#local-mouse-look`, the spec is updated, and the doc-links check passes (9913 citations, 0 broken).
- **Oracle.** Records under `work/runs/3a706e5c-56e75da749a449d1/`, rerun because the worker's 25267010 keys predate
  the commit:
  - `val553-follow`: PASS.
  - `val553-net`: PASS, 712 hashes equal.
  - `val553-relay`: PASS, 758 equal.
  - `val553-stutter`: PASS, 0 WebGPU errors.
  - `val553-classic`: 9/10. Row 1 fails at 22 and 21 LSB, the same as the baseline.

  All ran on nvidia/ampere. I recorded my own frames through the debug seam with no source patch
  (`work/camera-rate/validator/`).

- **Frames.** None compared. The Classic row 1 failure predates this work.
- **Diff.**
  - Q1: chase turns deviate at most 0.00028 rad from the mouse with the lever on, against 0.0755 with it off. Clamps,
    orbit and turn start are smooth. Gap: free-look release at mid-tick α back-steps. At α = 0.59 the camera moves
    −0.033 then +0.021 rad, because the non-free branch reverts to the α-sampled head and `freePitch`.
  - Q2: the bot heading and aim are unchanged, and the camera leads the drawn bot by at most 0.218 rad.
  - Q3: headless HEAD~1 vs HEAD over 400 ticks gives an identical 25,600 bytes, and nothing in the sim reads the
    pending term.
  - Q4: no preview on CPU seats, the waiting relay page, the projectile and item cameras, or a dead bot. Spectating
    was not exercised.
  - Q5: 0 repeated tick + alpha on both pages, and 665 confirmed hashes equal.
  - Q6: 5 of 9 mutations survive: the ownsLook gate, the waiting gate, the orbit reconcile, the freePitch return and
    the `routed.tick` match.
- **Verdict.** FAIL. Remove the free-look release back-step and pin it with a test. Add tests that fail on the
  ownership gates, the orbit reconcile, the freePitch return and the tick match. Full report:
  `work/camera-rate/validator.md`.

### Attempt 3, 2026-12-04, free-look release and cuts

- Reproduced the validator's yaw reversal on the real clock. At a first post-release fraction of 0.33, yaw moved −0.05347 rad, then +0.02099 rad on the next draw. The revised handoff starts from the last drawn head, including any pending input at the free-look clamps. The first body-controlled tick returns that offset using the existing head decay.
- Released at four tick fractions from 0.041 to 0.863. Before the next tick the camera held both angles exactly. When the first draw crossed the tick, the deviation from the interpolated return was below 0.000001 rad on both axes.
- Recorded a sandbox respawn, a TeleportGun displacement, and a separate browser watching a public room. The cut recording exposed queued mouse input on the spawn tick. The rig now leaves the respawn and teleport transition ticks to ordinary camera placement.
- Added tests for the free-look handoff, cuts, both ownership gates, orbit reconciliation, free-pitch return and stale Moves. Each of the validator's five previously surviving mutations now fails a targeted test. The real-time recordings, input-byte comparison and suite records are in the Round 2 section of the primary checkout's `work/camera-rate/result.md`.

### Validation, second pass (2026-12-04, claude-opus-5-5 re-architect) - FAIL

- **Citations.** Diff `git diff HEAD~1` (742691ac): `camera-rig.ts` release offset, cut term, tests. No new spec claims.
- **Oracle.** Own recordings on the real GPU (`work/camera-rate/validator2/`); camera-follow e2e
  `work/runs/742691ac-4d05d42288095e01/val553b-follow.result` first line `PASS game e2e`, valid for this tree; game unit
  suite 0 fail; scripted input replay hash `69664d8a…224c` unchanged.
- **Frames.** None compared; camera poses read through the debug seam.
- **Diff.** Free-look release now holds and returns with the same end pose and duration as lever off (0 flips at
  α 0.02–0.84). Respawn responds on the first frame with a pending event. Steady chase and orbit turns unchanged.
  Teleport handover (projectile → invisible bot, `point flying`, camera position fixed): the new `cut` term drops the
  lead, −0.0382 rad back-step then +0.0661 jump a tick later (`cuts-on/cuts.json` rows 1337–1342); lever off is
  +0.0155 every frame. All five first-pass mutations now fail; new mutations: `!cut` and zeroed release offset fail,
  but the release yaw and pitch interpolation (`* α` → `* 1`) and the `release.held` term of `headAlpha` survive.
  `debris_inviso` BC7 error also on main 6703f968 (not this branch). Full report: `work/camera-rate/validator-2.md`.
- **Verdict.** FAIL: (1) keep the pending look through a teleport handover where the camera is not cut (no back-step,
  no catch-up jump); (2) add tests pinning the release offset's α interpolation on the decay tick and the
  `release.held` term.

### Attempt 4, 2026-12-04, teleport handover

- Reproduced the negative yaw step at the projectile-to-bot follow handover on the real clock. The director kept its point orbit, so the new simulation follow ID did not move the camera centre.
- Limited look invalidation to a relocation of the bot actually centred by the camera. A centre relocation retains an accepted orbit angle. The camera discards mouse input already pending on the cut draw and accepts fresh input on the next draw.
- Added tests for the held point and for stationary and relocated bot orbits during the fade. The three release mutations now fail individual tests for yaw interpolation, pitch interpolation and a free-look key tap between body Moves.
- The Round 3 section in `work/camera-rate/result.md` records frame rows, input-byte comparison and suite results.
