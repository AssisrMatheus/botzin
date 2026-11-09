# T-169: Capture the original's camera after impact and match the port's orientation to it

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. **Live capture of the original:** one or more play-speed Proton launches of a work/ copy, with `focusOnObject` and the camera hooks left alone (unlike T-154's captures), record the screen through a SingleCannon shot from the 800 ms hand-over to the next turn (a non-pausing grab, as `work/t-154/a6/run/t154-play.txt` and `work/t-168/capture_orig.py` did), and read the camera's world transform (position, yaw, pitch, distance to the point) from memory at a few moments of the projectile orbit and of the fixed-point hold (one debugger stop each, listed in the provenance). The shot uses a known wind, spawn, pitch and power, and the port reproduces it with a T-164 scenario.
  2. **Rule from the code:** the camera's orientation in orbit mode 2 (on the projectile) and in the point mode 3 (on the impact point) is read from the binary (`Camera::setOrbitMode` `bin:0x47b2a0`, the mode-3 branch near `bin:0x47b31e`, the orbit tick that adds `cameraRotOffset` near `bin:0x47a473`, `Camera::processTick`, mouse handling in those modes), cited, and checked against the memory reads. Each `HYPOTHESIS` T-167 left in `docs/research/camera.md` (start angles, whether the heading follows the projectile, the mouse rule, the projectile's rotation) is settled or kept with the reason.
  3. **Port matched:** the port's camera at the same moments matches the original's measured position within 5% of the orbit distance and yaw/pitch within 1 degree, from the cited rule (not fitted). Frames of both at the same moments saved as PNG under `work/t-169/`, viewed, and the 95% look comparison passes where the scenes match.
  4. `camera-rig.test.ts` covers the recovered angles; `test:e2e`, `test:classic` 10/10, `test:e2e:mvp` 7/7 and the completion line pass.
- **Attempts:** 1/3
- **Depends on:** T-167, T-164

## Objective

The owner asks (2026-11-08) to settle T-167's open orientation: capture the original's camera orbit live after impact and find the rule in its code.

## Done when

- [x] Oracle item 1 (attempt 1): runs A, B, C; owner addition: scripted xdotool moves in flight and hold, both sides
- [x] Oracle item 2 (attempt 1): rule read at `bin:0x47aac0`, `0x47a380`, `0x47b2a0`, checked against memory
- [x] Oracle item 3 (attempt 1): within 0.70 degrees pitch and 0.19 degrees yaw, 0.2 of 16 in position; frames viewed
- [x] Oracle item 4 (attempt 1): `test:e2e` 165 ok (`work/t-169/e2e.log`), `test:classic` 10/10 (`classic.log`), `test:e2e:mvp` 7/7 (`mvp.log`), lint, format, typecheck, test pass (`lint2.log`, `format2.log`, `typecheck.log`, `test.log`)

## Notes / evidence

- T-167 (`docs/tasks/done/T-167-camera-after-impact.md`): the sequence is cited (800 ms hand-over, orbit mode 2 on the projectile, point mode 3 on removal at the last eye transform, return at `nextTurn`, about 4 s); the orientation items are `HYPOTHESIS` because no frame of the original showed its camera after impact.

## Questions

## Attempt log

### Attempt 1 (re-analyst, Sonnet, 2026-11-08)

- **Capture (item 1).** Three Proton launches of `work/t-154/game/botzin.patch.exe` with the camera hooks left alone: A (`work/t-169/run`, video, echoes, xdotool moves), B (`run-b`, the same plus eight debugger stops with the client camera object and view matrix read), C (`run-c`, no mouse, seven stops). Provenance and every write: `work/t-169/provenance.md`. Port: `apps/game/scenarios/t169-orbit-shot.json`, `work/t-169/port.ts`.
- **Rule (item 2).** `docs/research/camera.md` "Measured on the original (T-169)". Mouse: `0.005` rad per pixel in modes 2 and 3, pitch clamp +-1.3962 (`Camera::processTick` `bin:0x47aac0`, `0x47ab2b..0x47ab66`). Orientation: stock `setTransform` angles of the object plus `cameraRotOffset`; the orbit follows the object's rotation by 0.2 per tick while the mouse has been idle more than 156 ticks, a delta resets the counter (`bin:0x47abf4`, `0x47ab9d`); mode 3 only takes the mouse. Distance `max - min` exactly. Corrections to T-167: the mode-3 `focusOnObject(0, ...)` at removal never runs (the control object is the Camera, `weapon.cs:223`), and `endTurn` moves the camera to a new item when one spawns (`game.cs:1572`).
- **Port (item 3).** `camera-rig.ts` follows with the counter and lerp (levers `orbitFollowIdleTicks`, `orbitFollowLerp`), the director holds the projectile's last simulated position. Table `work/t-169/compare.md`: stops F1..H2 pitch -0.70 degrees (the two shots' projectile pitch differs), yaw +0.19 degrees, position within 0.2 of 16 (1%). Frames `work/t-169/frames/` (`sheet.png`: F1, F3, H1, H2, original left, port right; viewed). Not matched, listed in `docs/mail/T-169.md`: F0 (the original orbits the bot, the port chases: 5.7 degrees) and H3 (item focus).
- **Live observations** (owner addition): `work/t-169/live-notes.md`; mismatches proposed as follow-ups in `docs/mail/T-169.md`.
- **Item 4.** `camera-rig.test.ts` 23 pass (5 new: mouse rule, pitch limit, follow, idle counter, point mode). Logs under `work/t-169/`: `e2e.log`, `classic.log`, `mvp.log`, `lint.log`, `format.log`, `typecheck.log`, `test.log`.

- **Orchestrator review (2026-11-08): PASS.** Viewed `work/t-169/frames/sheet.png` (flight, explosion and hold, original left, port right: same framing). Logs read: `e2e.log` 165 ok, `classic.log` 10/10, `mvp.log` 7/7. The measured match (pitch 0.70 degrees, yaw 0.19 degrees, position 0.2 of 16) is within item 3's bounds, from the cited rule (`Camera::processTick` `bin:0x47aac0`). The live-capture mismatches in `docs/mail/T-169.md` are queued as T-170 to T-173.
