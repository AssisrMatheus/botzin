# T-028: Bot01Shape visual parity with the original (was: bot12)

- **Goal:** G1
- **Agent:** re-analyst (capture), independent agent reviewer (verdict)
- **Oracle:** (rescoped 2026-10-30 by re-architect triage; previous text in Triage) the original and `apps/game` are each captured at the same three poses: (1) `Bot01Shape` idle at sequence time 0; (2) the same bot with `SingleCannon` mounted, at its fire image state; (3) one movement sequence at a fixed time. The original is the unmodified exe under Proton on Xvfb, offline `world_1` (`-mase none`), with `SingleCannon` mounted by an injected `Con::evaluate` as in T-042. `apps/game` runs in an agent-browser Chrome session. For each pose, both sides print the bot transform, the sequence name and time, the camera transform and the FOV, and a check prints `PASS` only if both sides' numbers are equal. A reviewer agent that did not make the captures then compares the images and lists every difference in geometry, texture, material and animation. Each difference is marked acceptable, with its reason, or a defect, with a follow-up task. PASS when the numbers match for all three poses and every listed defect has a task.
- **Attempts:** 3/3
- **Depends on:** T-009 (done), T-060 (done), T-065 (done), T-043 (done)

## Objective

Confirm that the MVP bot, `Bot01Shape` with `SingleCannon` mounted, looks in `apps/game` like it does in the
original.

## Notes / evidence

Spike screenshots: `work/t-009/shots/`. bot12 is MASE item 24 `Bot12Shape` (`base/main.cs:610`); OFFLINE mode offers only bot01 (`base/main.cs:32-36`), so the original needs a T-010 OpenMASE session. Dynamic capture through Wine is allowed (INV-ORIGINALS-004).

Rescope note: offline mode seats `Bot01Shape` (`script:base/main.cs:26 "$botName[$NumBotTypes] = \"01\""`), so no
OpenMASE is needed. Screenshots are the owner's last-resort evidence, and this is the case they are for: nothing but
an image answers "does it look the same" (`docs/mail/T-028.md`, "evidence order"). T-043 already fixed one bot01
defect (the collar's black region). `HYPOTHESIS`: the original has a console screenshot function (stock Torque's
`screenShot`). Check the binary's console function names before you rely on it. Otherwise capture the Xvfb
framebuffer.

## Questions

## Attempt log

### Attempt 1: 2026-10-31, re-analyst (Sonnet), pose 1 only (the idle bot holding `SingleCannon` at its `Ready` state)

- **Tried:** One Proton launch (`work/t-028/capture.py`; provenance, every write and the frame pairing rule in `work/t-028/run/provenance.md`): offline `world_1`, lobby by xdotool, one injected `Con::evaluate` (equip `SingleCannon`, nothing else written), then read-only stops at `bin:0x56d686` (the `GuiTSCtrl` render, after the camera query) and screenshots while stopped. Port side: dev seam `?debug&pose=` / `match.pose()` / `match.poseState()` (`apps/game/src/renderer/dev-pose.ts`, `bot-animator.ts` `pin`), `horizontalFovDegrees` added to `match.cameraState()`; the T-096 camera seam placed the camera. Fixes (cited in `docs/research/bot-weapon-rendering.md`): blend sequences' root-node rotation keys lost the converter's axis map (the bot was upside down whenever animation ran), the weapon's collision hull was drawn (a white block), the weapon was axis-mapped twice by the mount (stood on end), and the image thread's time scale used the state current at load.
- **Printed numbers (original, frame F2):** camera `(14.595293, -328.420624, 62.960739)`, rotation identity, FOV 1.5707964 rad horizontal; bot ghost matrix identity at `(14.345316, -323.897583, 61.729862)`; root thread `shotrifleroot` (index 10) position 0.5024011, scale 1; arm thread `shotriflelook` (index 11) 0.5, scale 0; image thread position 1.0, scale 2.6666665 (`Activate`), state `Ready`.
- **Oracle (pose 1, numbers):** `python3 -I work/t-028/compare-numbers.py final` prints `PASS` (17 pairs equal: camera, bot matrix, sequence, thread positions and scales, weapon, image state and thread). `pnpm --filter @botzin/game test` 175 pass, `docs/research` cite-check PASS. The image comparison is for the independent reviewer: `work/t-028/run/stop-6.png` (original) and `work/t-028/port/final.png`, side by side `work/t-028/compare-final-full.png`.
- **Not done:** poses 2 (the `Fire` image state) and 3 (a movement sequence) are not captured, so the Oracle is not met; the reviewer verdict and follow-up tasks for the open items (`look` thread absent in the port, a few pixels of cannon size and offset, HUD) are open. The state name string and the image thread's sequence index were not read (inferred, labelled in the provenance).
- **Next:** orchestrator to dispatch the independent reviewer on the two images, and decide whether poses 2 and 3 need another launch (`capture.py` takes a state breakpoint at `bin:0x4d49f0` for `Fire`; a movement sequence needs an input).

### Attempt 2: 2026-10-31, re-analyst (Sonnet), poses 3 and 2, converter fix, `look` thread, cannon measurement

- **Tried:** (1) Moved the blend-sequence root-axis fix into `tooling/dts-to-gltf/src/animation.ts` (root rotation keys of a `blend` sequence are written unmapped; `animation.test.ts`), removed `undoRootAxisMapOnBlends` and its test from `match-model.ts`, regenerated the asset pack (`dts-to-gltf convert work/assets`, `asset-pack`: `PASS`, the same 140 `.glb`); pose 1 still `PASS` and upright. (2) Added the `look` thread (`Player+0x8c4`) from `bin:0x4a3af0` and `bin:0x4a4180` (`lookPositions`, `bot-animator.ts`); the arm and `look` threads swap roles by the action thread's action index. (3) Two Proton launches (`work/t-028/capture2.py`, `capture3.py`; every write in `work/t-028/run2/provenance.md`) reading the state name string (`x/s`), the image thread's sequence index (through its own shape), five threads, the image slot, and the node transform arrays of the body and the weapon. Dev pose seam extended (`;pitch;state;imageSequence`, `moving`), `poseState` prints node matrices (`torque-nodes.ts`). (4) Measured the cannon.
- **Pose 3 (movement), numbers:** `cd work/t-028 && python3 -I compare-poses.py move` prints `PASS` (camera, bot matrix, `run` thread 0.2636, arm 0.5, `look` 0.6074257 from pitch `Player+0x7c4`, image `Moving`/`Deactivate` 1.0 scale 1, all 41 bot node matrices within 2.3e-4); one row (the weapon's node array) is printed as `NOTE` because the original animates the mounted shape at draw, after the read (it equals the port's Activate pose to 1.5e-4). Pictures: `work/t-028/run2/move-move3.png`, `work/t-028/port/move.png`, `work/t-028/compare-move-full.png`.
- **Pose 2 (Fire), numbers: PARTIAL, Oracle not met.** Read at the Fire entry: name string `fire`, state 4, image sequence index 1, scale 1.6666667, position written to 0.5 by the capture: `compare-fire-entry.py` `PARTIAL-PASS`. The shot's explosion sent the `GuiTSCtrl` to an Observer camera, so the camera, root thread, nodes and a usable picture of the bot in Fire were not read (`work/t-028/compare-fire-full.png` shows the explosion view). Launch 1's Fire attempt failed on a `schedule` call in the injected script.
- **Cannon:** geometry inputs are equal (camera, bot, all bot nodes including `Mount0`, weapon nodes at the same keys), the orange mask is 250 px (original) and 347 px (port), centroid offset 1 px, so the residue is shading or detail-level selection, both unmeasured; no geometry change was justified. Visual difference found: in `Moving` the original draws no weapon, the port does.
- **Launch budget:** both launches used. **Not done:** pose 2's camera, root thread and nodes; the reviewer verdict and follow-up tasks. **Next:** a third launch (needs the orchestrator's approval) that reads the bot through the object pointer taken before the trigger, holds the camera before the shot leaves, and also reads the mounted image's draw state in `Moving`; then the independent reviewer.

### Attempt 3: 2026-10-31, re-analyst (Sonnet), pose 2 (Fire), detail levels, cannon

- **Tried:** Two Proton launches (`work/t-028/capture4.py`, `capture5.py`; every write in `work/t-028/run3/provenance.md`). Finding: the camera leaves the bot at `StartFire`, not at the shot or at `Fire`: `WeaponImage::onStartFire` -> `onStartFire()` -> `processStageEnd()` -> `focusOnObject(Player)` makes the Observer camera the control object (`script:base/server/weapon.cs:78-93`, `game.cs:364-368,341-352,850-865`), and `shootFrom` moves it onto the projectile 800 ms after the shot (`weapon.cs:172`). Fix of the capture: a listed `Con::evaluate` script redefines `GameConnection::focusOnObject` and `controlObject` as empty functions, so the bot stays the control object; the trigger is held 3.2 s with an upward pitch (the explosion is seconds away); at the ghost's Fire entry the image delay is held and the image thread is set to position 0.5, scale 0; the bot is read through the object pointer taken before the trigger and the first frame after the entry is the capture, with a screenshot of that frame. Launch 1 pitch -1.0 (close view), launch 2 pitch -0.35 (ordinary chase camera) and 4 idle frames for pose 1 with detail levels read (`TSShapeInstance+0xb8/+0xbc`). Port: the seam gained an optional tenth field `imageScale` (`dev-pose.ts`, `bot-animator.ts`, `match-engine.ts`, test in `dev-pose.test.ts`) because the capture froze the thread's scale; `apps/game/e2e/pose.ts` pins pose 2 (`FIRE`) and checks it.
- **Pose 2 (Fire), numbers:** `cd work/t-028 && python3 -I compare-poses.py fire` prints `PASS` (every row `ok`: camera position/forward/FOV, bot matrix, root `shotrifleroot` 0.0874 scale 1, arm `shotriflelook` 0.3747, `look` 0.5, image `fire`/`Fire` 0.5 scale 0, 41 body nodes within 2.7e-4, 4 weapon nodes within 1.2e-4). The same for launch 1's close view (`compare-poses.py fire-close`: `PASS`). With pose 1 (`compare-numbers.py final`, `PASS` in attempt 1) and pose 3 (`compare-poses.py move`, `PASS` in attempt 2) all three poses' numbers match. Pictures: `work/t-028/run3/a3b-fire-fire1.png` (original), `work/t-028/port/fire.png`, side by side `work/t-028/run3/compare-fire-full.png`; close view `run3/a3l1-fire1.png`, `port/fire-close.png`, `run3/compare-fire-close-full.png`; pose 1 detail frames `run3/a3b-idle-idle1..4.png`.
- **Cannon (250 vs 347 px):** settled as shading, not detail level or geometry. The cannon is at detail level 0 (what the port draws) at pose 1's camera (`idle1..4`: level 0, intra 0.565-0.572); silhouettes by hue match (51916 vs 50814 px, extents 627-922 in both, IoU 0.965, the port's dev overlay hides 1100 px); the original's cannon is half as bright (RGB 61,46,23 vs 123,93,43), and the `r > 100` orange threshold counts fewer of its pixels (1236 vs 11478 in the close view for matching silhouettes). The bot is darker in the original too (0.46-0.70 of the port by surface). No renderer change: the port's shared sun and ambient terms (`node-materials.ts`) are outside this task's paths; recorded as a defect that needs a task.
- **New finding:** the original draws `Bot01Shape` at detail level 2 (size 60 of 145..3) at both 0.68 and 4.5 units, the cannon at level 0 to 2; the port draws the largest detail only. The level does not follow distance (`HYPOTHESIS`: forced or capped; not traced in the binary).
- **Not done:** the independent reviewer's verdict and the follow-up tasks (lighting of bot and weapon, detail-level selection, `Moving` weapon draw = T-106) are the orchestrator's; the handoff note, glossary and progress entries were outside this attempt's paths. Verification commands are in the report.
- **Launch budget:** both launches used.

## Visual review (2026-10-31, re-architect, independent: made none of the captures)

**Verdict: PASS.** Geometry, pose, mount, animation and silhouette match in all three poses. Brightness, detail
level and the `Moving` weapon draw are tracked in T-107, T-108 and T-106.

Images compared (original left, port right): pose 1 `work/t-028/compare-final-full.png`, pose 3
`work/t-028/compare-move-full.png`, pose 2 `work/t-028/run3/compare-fire-full.png` and
`run3/compare-fire-close-full.png`. The numbers PASS as stated in attempts 1 to 3 (re-run by the orchestrator).

| #   | Difference                                                                                                                                                                                                                          | Pose                        | Verdict                                                                                                                                      |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Bot and cannon about half as bright in the original.                                                                                                                                                                                | all                         | Defect, T-107                                                                                                                                |
| 2   | Original faceting is a little coarser (detail level 2). The port draws level 0. Silhouettes still overlap; the close view shows the same outline and panel lines.                                                                   | all, clearest in fire-close | Defect, T-108                                                                                                                                |
| 3   | In `Moving` the original draws no weapon; the port draws the cannon over the right shoulder.                                                                                                                                        | 3                           | Defect, T-106                                                                                                                                |
| 4   | Body shape and proportions match: helmet, visor, chest plate, arm and leg armour, and the black recesses on the back plate. Screen position and size also match (pose 1 bot spans about x 445-550, y 355-535 on both sides).        | all                         | Match                                                                                                                                        |
| 5   | Pose and animation match. Pose 1: idle `shotrifleroot` stance, cannon held at the right hand. Pose 3: the run frame has arms spread and legs mid-stride. Pose 2: aim stance, with the cannon raised by the hand and muzzle forward. | 1-3                         | Match                                                                                                                                        |
| 6   | Mount matches: the cannon sits at `Mount0` at the same position, orientation and size. In the close view the muzzle face and rear rim line up.                                                                                      | 1, 2                        | Match                                                                                                                                        |
| 7   | Weapon node array one frame behind in the original's move read.                                                                                                                                                                     | 3                           | Acceptable: read-order artefact (attempt 2)                                                                                                  |
| 8   | Terrain texture, sky and lighting direction on the ground differ (the port uses `dev terrain`).                                                                                                                                     | all                         | Acceptable: outside this task's subject (the bot)                                                                                            |
| 9   | The original's HUD and `Player (1)` nameplate with health bar are absent; the port shows dev panels and a `Bot 2` debug label. The label covers part of the lower body in poses 1 to 3 but does not hide a silhouette difference.   | all                         | Acceptable for this task (HUD, not bot rendering). No nameplate task found in `docs/tasks/`; the orchestrator decides whether one is needed. |
| 10  | Scene objects are missing from the port: the `BOTZIN` blimp with its smoke trail (pose 1 minimap inset, pose 2 right edge) and the far props.                                                                                       | 1, 2                        | Acceptable: world content, not the bot                                                                                                       |

No difference in geometry, pose, mount, animation or silhouette was found beyond T-106 to T-108.

## Triage (2026-10-30, re-architect)

**Decision: rescope (keep for the MVP).** The subject moves from bot12 to `Bot01Shape`. The Title, Objective,
Oracle and Depends on were rewritten here.

- **Previous Oracle:** "the original (in Wine, or directly on Windows) and the T-009 spike are captured with the same
  pose, sequence time and a matched camera; a reviewer agent that did not make the captures compares them and lists
  every difference in geometry, texture, material and animation, each marked acceptable or a defect with a follow-up
  task". Previous dependency: T-010.
- **Why.** The MVP bot is `Bot01Shape` (`research/game-rules.md`, "MVP content"), and the renderer to check is
  `apps/game` (T-057, T-059), not the T-009 spike. The old oracle trusted that the camera matched. The new one
  requires both sides to print the same numbers first, so the reviewer compares like with like.
- **Deferred out of this task:** bot12 parity. Trigger: `Bot12Shape` enters the content pack after the MVP, which
  also resumes T-010 (bot12 is MASE-only).

## Closed (2026-10-31, orchestrator)

PASS: numbers for all three poses re-run by the orchestrator (`compare-numbers.py final`, `compare-poses.py move`,
`compare-poses.py fire`: PASS), `test:e2e` PASS, independent visual review PASS. Follow-ups: T-106 (weapon in Moving),
T-107 (shape brightness), T-108 (bot LOD), T-109 (nameplate and health bar), T-110 (blimp and other missing scene
objects).
