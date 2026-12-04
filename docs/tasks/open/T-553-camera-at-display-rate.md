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
