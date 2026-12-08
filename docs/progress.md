# Progress

> **Status:** Built

Update this file whenever a task changes state. Figures come from `tasks/`, never from estimates.

_Last updated: 2026-12-08_

T-556 (done) adds the WebGL 2 fallback renderer shell (owner, 2026-12-08): a browser without WebGPU, such as Safari 26 on macOS Sequoia, plays on three.js's WebGL 2 backend with the Classic look only; INV-PLATFORM-001 is amended and ADR 0066 supersedes ADR 0002. Safari itself is not yet run. [Renderer backends](specs/game/engine/renderer-backends.md).

T-555 (done) covers live seat recovery, host migration and ranked verification of an authenticated absence. [Match recovery](specs/game/scenes/match.md#reconnecting).

T-554 adds the Positional audio player setting (owner, 2026-12-04): off plays the blimp loop as the original does, on fades it linearly to 0 at its maximum distance; Classic onboarding stores off, Modern on. [Audio spec](specs/game/engine/audio.md#positional-audio-setting).

T-553 shows the local player's camera look in the frame the mouse moves (owner decision, INV-PLATFORM-007 amended) and computes a rollback room's tick fraction at the frame. It stays open until the owner confirms the feel. Measurements: `work/camera-rate/result.md`.

T-552 removes the first-use shader compiles behind match stutters and adds a stutter capture and harness. It stays open on two residual compiles and the look check. [Match stutters](handoff/2026-12-04-match-stutters.md).

T-551 adds optional generated surface maps for the reviewed world textures. The developer levers control normal, roughness and height independently. [Material maps](specs/game/engine/scene-levers.md#generated-material-maps).

T-550 integrates the December texture review with the renderer and versioned release assets. [Reviewed textures](handoff/2026-12-03-reviewed-textures.md).

[Localized match chat](handoff/2026-12-02-match-chat.md) covers death announcements and flood warnings.

Modern rendering batches static materials, caches static sun pages and blends foot targets. The optional relay supports HTTP/3 and local hosts can advertise lobbies on a disconnected LAN. [Rendering and networking checks](handoff/2026-12-02-skate-techniques.md).

T-549 adds an onboarding screen after the login screen: the player picks a Classic or Modern starting experience once. [Onboarding](handoff/2026-12-02-onboarding.md).

T-539 adds safe walking routes, teleport placement checks and spectator readouts for CPU matches. [CPU navigation](handoff/2026-12-02-cpu-ground-navigation.md).

T-518 adds CPU players: seats the simulation plays through a deterministic behaviour tree, at Novice, Advanced and Pro, added by the room host while a team has a free slot (ADR 0061, T-519 to T-522). [CPU players](handoff/2026-11-30-cpu-players.md).

T-512 puts accounts online on Cloudflare (D1, Turnstile, Email Sending): password reset by e-mail in the menus' look, the login screen's forgot and reset modes. [Account reset and Turnstile](handoff/2026-11-28-account-reset-turnstile.md).

T-507 opens the game on the original login screen (Portuguese art, both languages) with optional accounts: a Rust Cloudflare Worker on D1 that owns the whole player profile, guest play unchanged. [Optional accounts](handoff/2026-11-28-optional-accounts.md).

T-506 makes the attributes the player's own: a fixed 400-point budget set on Avatar, independent of the bot and validated by the room directory and the sim. [Player attributes](handoff/2026-11-28-player-attributes.md).

T-505 warms the teleport gun's fade and the wall gun's wall before a match starts.

T-504 stops the warm-up stage from leaking nameplate meshes and explosion counts across match restarts.

T-503 warms every bot, weapon and effect of the match before it starts, so no shader compiles mid-play. [Warm-up stage](handoff/2026-11-28-warm-up-stage.md).

T-502 lets a lone Classic host start a round and keeps room controls steady during settings changes. [Solo rooms](handoff/2026-11-27-solo-room.md).

T-501 adds shareable Classic lobby links for first-time guests. [Lobby sharing](handoff/2026-11-27-lobby-sharing.md).

T-500 adds original music, button sounds and volume previews to the Classic menu. [Menu audio](handoff/2026-11-27-menu-audio.md).

T-499 delivered Classic matches for up to ten players. Eight browsers passed room and match takeover, offline recovery and departure while reloading. [Classic teams](handoff/2026-11-24-classic-teams.md).

T-538 put bots' feet on the ground: a presentation-only ground drop, foot IK on every bot and a Foot IK setting, validated on 27 spots of five maps. [Bot feet handoff](handoff/2026-12-01-bot-feet-on-the-ground.md).

T-498 delivered the offline PWA and public two-player rooms. WebRTC and encrypted-relay matches passed tab takeover, disconnection and refresh on the staging server. [Hosted play](handoff/2026-11-24-hosted-play.md).

T-491 tracks the original out-of-match interface, optional OpenMASE launch, and two-player browser acceptance. T-492 through T-497 cover the implementation and evidence.

T-486 recovered the ten registered bots and added Bot07 as an owner-requested G1 selection. All eleven models ran in mixed-class matches on the RTX 3070. [Playable bot roster](handoff/2026-11-21-playable-bot-presentation.md).

T-485 completed the match keyboard map, camera and spectator controls, browser demos and shortcut editor. [Keyboard handoff](handoff/2026-11-21-match-keyboard.md).

T-484 completed all 23 registered weapons and four engineering items. Independent validation passed for the normal match client. [Weapon handoff](handoff/2026-11-21-original-weapons.md).

All ten missions now load in development. See the [map loading handoff](handoff/2026-11-21-map-loading.md).
T-239 remains open for the Space World frame comparison.

T-483 passed independent validation for Modern bot entry spray and wet footfalls. See the [capture and handoff](handoff/2026-11-21-bot-water-particles.md).

T-482 passed independent feature validation on the shoreline worktree. Repository lint and formatting remain open. See the [liquid rendering handoff](handoff/2026-11-21-shoreline-foam.md).

| Goal                          | Status                                                                                                                                                                | Tasks                                    |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| G1 Renderer (three.js WebGPU) | App shell (T-057), terrain (T-014), bot glTF (T-011, T-041), MVP asset pack (T-060)                                                                                   | T-004, T-009, T-011, T-012, T-014        |
| G2 Game modules recovered     | Rules, flight and damage ported bit-exact (T-045, T-047); movement ported (T-049); move delay and jump (T-082) and collision against statics and bots (T-081) settled | T-001, T-002, T-003, T-005, T-006, T-010 |
| G3 WASM build + bridge        | Local vertical slice runs: Rust sim in WASM drives the app (T-059)                                                                                                    | T-008                                    |
| G4 Networking                 | Two browsers play one match by URL with rollback (T-066), over P2P or a Rust relay chosen by configuration (T-085)                                                    | T-007, T-016, T-017, T-018, T-019        |
| G5 Hosting                    | Public HTTPS staging verified. Cloudflare deployment workflow ready                                                                                                   | T-498                                    |

## Tasks

| State   | Count |
| ------- | ----- |
| Open    | 102   |
| Blocked | 0     |
| Done    | 394   |

## Queued

- Engine, scenes, assets and versions (owner, 2026-11-17): specs `specs/game/engine/` and `specs/release/versions.md`,
  ADR 0031 and ADR 0032 (accepted with changes after the independent review, changes applied), INV-RELEASE-001 to 003;
  parent T-360 with children T-361 to T-372. Uncommitted docs only.
- 2026-11-17 engine refactor session 1: T-361, T-362, T-363, T-372 done (`e7e0e60`, `9c0dc3b`, `a089b5b`,
  `acbbf38`); T-364 done; T-365 running. Handoff: `handoff/2026-11-17-engine-refactor.md`.
- T-373 filed (owner, 2026-11-17): MessagePack only on the network; move the statics shape blob, the snapshot tail and
  the MessagePack step exports to fixed layouts, with a guard check. After T-335.
- MVP push (owner, 2026-11-07; `requirements.md` "MVP definition", "Match size": 2 players x 2 bots).
- Up to three workers within the memory floor.
- Session handoff: `handoff/2026-11-08-orchestrator-mvp-milestone.md`.
- Done this session: T-159 (two bots, `?bots=`), T-157 (wind arrow), T-156 (rooms, trajectory aid), T-160 (radar), T-161 (player list, debug panels collapsed), T-164 (match scenarios), T-163 (HUD weapon name; wind figure checked), T-162 (faster validation: e2e ~285 s, Classic 44 s); T-154 done (particle wind, trail origin, exact 8-bit additive pass ADR 0022; matched by the mean of five launches); T-153 done: the milestone passes 7/7 twice with 2 players x 2 bots.
- MVP stop condition: 1 (milestone 7/7 twice on `4c1faa0`) and 2 (e2e, Classic, completion line) met; 3 (real-GPU check, headed agent-browser on the RTX 3070: p50 4.20 ms, no rAF over 12 ms on warm runs, net heap under 1 MB/s) and 4 met; T-158 done.
- **The MVP stop condition holds.** Owner-reported fixes since: T-166 (first-turn input), T-167 (camera after impact), T-168 (turn messages).
- T-169 done (`4539718`): the orbit camera's rule read and measured on the live original (`research/camera.md` "Measured on the original (T-169)").
- Its live-capture follow-ups (`mail/T-169.md`): T-170 (camera from release to next turn), T-171 (turn-message size, HUD in flight), T-172 (explosion look, trajectory aid end marker; after T-170), T-173 (item drop frequency, owner report; after T-170).
- T-174 (jump physics and movement speed, owner report; sim, after T-170).
- T-170 and T-171 attempt 1 (2026-11-08) left uncommitted in the working tree, both FAIL on their full-suite item; see `handoff/2026-11-08-orchestrator-t169-followups.md`. 2026-11-09: the owner answered the HUD-scale question; the Classic preset scaling is filed as T-175 (after T-171).
- T-170 done (2026-11-09): bot orbit after the shot, item focus at endTurn; Classic row 1 re-blessed and MVP step 7 allows the one-time item template upload (orchestrator check changes).
- T-173 done (2026-11-09): the port already follows `respawnItems` (one item per endTurn while fewer than 4); 20-turn Rust test.
- T-171 done (2026-11-09): turn messages at native size, HUD blanks in flight (`GuiAngleHud::onRender` bin:0x4e2ea0), the clock restarts at 1 s on the shot; MVP step 2 checks alternation within a game (orchestrator check change).
- T-174 done (2026-11-09): the jump and movement match the original (390-tick capture, zero error); per-bot PlayerData values now come from the datablock.
- T-175 done (2026-11-09): the Classic HUD lays out the 800x600 frame in a centred 4:3 box scaled by box/800 at every size and DPR (ADR 0023); the 3D fills the window (owner).
- T-172 item 2 committed (2026-11-09): the aid only while the trigger is held, the reticleSpot end marker (depth-tested, sRGB); item 1 open (attempt 2 next).
- T-172 item 1 (2026-11-09): emitter and particle lifetimes quantised as the client holds them (`>> 5`, cited); the side-by-side look comparison dropped by the owner (random emitters; code and data match the original's); T-172 done (2026-11-09); the final stop-condition run passes on its tree (`handoff/2026-11-09-orchestrator-t172-done.md`).
- Session handoff: `handoff/2026-11-09-orchestrator-t170-t175.md`.
- 2026-11-09 (owner: T-132, T-165, T-175 gaps, in parallel): T-165 done (`f1952e3`): fixed binary sim frame read in place (ADR 0024, proposed), fewer draws, 87-90 KB per drawn frame (bound 92 KB). T-176 done (`2ff855c`): Classic HUD name tags scaled, chat, broadcast line, lag icon, crosshair. T-132 items 1-4, 6, 7 committed (`9350d99`, ADR 0018 programsSize amendment accepted by the owner); item 5 (real-GPU bloom timing) open. T-177 done: a waiting player has its own server-scripted orbit camera, no free camera or other-bot view (`research/waiting-player.md`). Filed: T-178 (waiting player's orbit camera), T-179 (gestures), T-180 (HUD feeds: networked chat, kill lines, lag icon, crosshair).
- 2026-11-09 (later): T-178 (waiting player's orbit camera), T-179 (gestures) and T-180 (HUD feeds, networked chat, kill lines) done in one commit (`4956661`). T-132's perf tooling (`ad85a53`); item 5 (real-GPU bloom timing) still open. ADR 0024 accepted. Session handoff: `handoff/2026-11-09-orchestrator-parallel-t132-t180.md`.
- 2026-11-09 (evening): T-181 done: gestures are the chat commands `/1`..`/10` (owner decision); suites `work/s-0109d/` pass.
- T-182 done: the orbit camera's angles interpolate between ticks (smooth turning outside `active`).
- Filed from owner reports: T-183 (death and booby-trap explosion visuals), T-184 (bot water splash and bubbles, underwater look), T-185 (footprints and foot puffs), T-186 (decouple client-only state such as the camera from the sim; after the MVP, ADR first).
- T-183 done: death and booby-trap explosions draw; dev-only `window.botzin.sim` debug commands place bots, spawn items, kill and destroy.
- T-184 done: bot splash, foam and bubbles; underwater camera look (tint values HYPOTHESIS). Filed T-187 (water sounds), T-188 (waiting-camera check samples the turn hand-over).
- T-185 partial: footprint decals (cap 256, 5 s fade, terrain only); foot puffs and dust absent in the original. Open: capture of the original on the snow map with a pink debug variant (owner).
- T-189 (owner): the port loads the snow map `iceland.mis`; split into T-190 to T-197 (`research/second-map.md`).
- T-185 attempt 2: the original captured on the snow map with a pink debug variant; footprint placement matches within 3.05e-5 m; one rule on every terrain. Look at 95% waits for T-197.
- T-188 done: the camera readout reports mode, phase and turn from one snapshot; waiting-camera 6/6 five times.
- T-190, T-192 done: per-mission map and environment data (schema v4), `asset-pack --mission`; turbo inputs of Rust packages fixed (`rust-gate inputs`).
- T-191, T-187, T-193 done: the sim on the snow map; bot water sounds as the original plays them (none assigned); the renderer reads each map's environment and `?map=iceland` starts a match on the snow map.
- Filed T-198 (player water drag and buoyancy), T-199 (sun flare quad at a low sun).
- T-194, T-195, T-198, T-199 done: iceland bridges, blimp and panels; iceland lightmap byte-exact against the original; player water drag and buoyancy in the sim; sun flare without a light box. Filed T-200 (haze band alpha).
- T-196, T-200 done: snow-map precipitation; haze band as bright as the original (Classic row 1 re-blessed, viewed). T-197 (frame compare) stopped at session end. Session handoff: `handoff/2026-11-09-orchestrator-t181-t200.md`.
- 2026-11-10: Modern preset rendering spec written (docs only, post-MVP): `modern-rendering/index.md`, built on the eight reference captures (exported headless, `modern-rendering/research/index.md`) and four research notes. Proposed tasks M-01 to M-16 and ADRs A to E in `modern-rendering/roadmap.md`; not yet filed as tasks. Session handoff: `handoff/2026-11-10-modern-rendering-spec.md`.
- 2026-11-10: Modern water and clouds specified with reference code (T-202, T-201; research and spec only, owner): `modern-rendering/water.md` (FFT core, hooks on the Classic water material, ripples, every level, oracles) and `modern-rendering/clouds.md` (baked 2.5D layer at Low up to a per-pixel march at Ultra). Foam: a baked procedural three-layer pattern, ambientCG CC0 set as fallback (`modern-rendering/research/foam.md`); foam look, cloud wind source, cloud-shadow timing and the sky under the clouds are open owner questions. Implementation tasks not yet filed.
- 2026-11-10: Modern time of day and weather specified (`modern-rendering/time-of-day-weather.md`, docs only): sun and weather in the sim's match state (default: the map's own), re-baked once per change through one registry, colours anchored to the mission's; each map's own weather (iceland rain, swamp and deadcolony lightning plus in-cloud flashes), fog and volumetrics following it. Owner answers recorded in `modern-rendering/roadmap.md`; foam is cartoon, Medium water moves vertex heights, clouds drift with the gameplay wind. ADR 0025 (`@pmndrs/sky` 0.6.0) accepted with conditions R1 to R9 after independent review. Filed T-203 (Classic lightning) and T-204 (Classic height fog from live fog volumes).
- 2026-11-10: T-197 attempt 2 fails the 95% look (60–72% per spot; sky and mountains pass, near terrain and water glint do not); five gap tasks proposed in its Notes for the owner, among them the T-200 aid/particle darkening (measured: 16 luma over 790 px). New `tooling/frame-compare`. T-185 and T-189 stay open. Handoff: `handoff/2026-11-10-t197-snow-map-close.md`.
- 2026-11-10: T-197 gaps filed (T-206 to T-209). T-208 done (aid and inverse-alpha particles keep frame alpha). T-205 water reflection and grid ported from the binary, Classic row 1 tick0 re-blessed by the owner; T-207 mission-area wire wall ported (`bin:0x497cc0`); both stay open for their frame score. T-206 found the T-185 original frames stale against their camera records. T-210 blocked at 4/4 (owner exception) after proving the frame-sync stops. T-211 done: one-frame apitrace snapshots of the original at 12 shots, windowed 800x600. T-212 done: 32-bit RenderDoc built and capturing GL through zink. Handoff: `handoff/2026-11-10-snow-gaps-original-snapshots.md`.
- 2026-11-11: T-213 done: the Classic weapon tray draws every weapon the bot carries (`_n` unmounted, `_d` mounted, slot numbers and ammo) from the sim's tray list (`packages/sim/src/tray.rs`, `Player::getInvString`); snapshot layout 6, frame layout 2; dev `?items=AssaultRifle,SingleCannon`. `dev:allocation` now sits at its 2.2 MB/s bound (2.18 to 2.22; rising since 2026-11-09); owner: growth is fine, per-frame allocation is not, so T-214 (post-MVP) replaces the MB/s gate with a per-site check. Owner tested and approved T-213 over the LAN. Handoff: `handoff/2026-11-11-t213-weapon-tray.md`.
- 2026-11-11: owner: snow-map frame scores move to the cell rule (`architecture/validation.md`): T-211's synced frames only, HUD and random content masked, 50x50 cells by mean colour within 13/255. Oracles of T-185, T-189, T-197, T-205, T-206, T-207, T-209 rewritten (`42a23c2`); T-215 (tool `cells` command, 12 port frames, scores) running.
- 2026-11-11: T-215 done: `frame-compare cells` (`7496c88`, `--masked-out` `903767d`), 12 port frames and cell-rule scores on T-211's frames (`work/t-215/scores-v6r14/`). New `tooling/review-board` (`bdf4665`): the owner reviewed the scores in a browser on the LAN (`work/t-215/review/review-result.json`). Owner closed T-205 (water) and T-206 (terrain colour "perfect"; the old gap was the camera mismatch). Filed T-216 (shadows, every caster), T-217 (sky near the sun), T-218 (skybox on the wall shots), T-219 (dev command to place a footprint, after T-216). T-207 keeps the near-wall falloff of opacity and colour (owner).
- 2026-11-11: T-220 filed (owner): a match restart releases every resource, timer and scheduled job, not only the shadows; now, except its Modern sun/lighting re-bake item (post-MVP with Modern).
- 2026-11-11: T-216 shadows (only the bot casts; Torque `Shadow`, `research/shadows.md`) and T-218 sky (camera-ray face lookup, `12a6326`) approved by the owner in review-board (`work/review-1111b/`); T-218 and T-216 done (row 3 follow-up `a03047a`: the fire capture waits for the fire state). Owner LAN test: iceland plays no music; T-221 (`41b1967`): each map plays its own music and emitters from mission data (schema v5), a map without audio data plays silently (owner); waits for the suites.
- 2026-11-11: T-207 done (`dd59662`): the wire wall's opacity is `1 - d/40` within 40 units (`bin:0x497e29`, already right); the muted look was the blend domain, now blended on encoded values like the original's 8-bit framebuffer; owner approved. T-221 done (`41b1967`). Owner: near-camera snowflakes are random and masked (cell rule). Suites on `d2eb393` + docs (`work/s-1111c/`): Classic 10/10, e2e (allocation 1.88 MB/s), MVP 7/7 twice, presets, waiting camera, completion line PASS. Next: T-217 (sky near the sun), T-219 (dev decal command) then T-209, T-220 (restart teardown), T-197 re-score. Handoff: `handoff/2026-11-11-cell-rule-review-board.md`.
- 2026-11-11 (later): T-219 done (`e06e27a`): dev-only `window.botzin.decals.place(position, yaw, ageMs)` places a footprint through the live decal path; the record's prints land within 8e-6 m. T-209 done (`9a529c5`): footprints blend on encoded 8-bit values like the original's framebuffer (T-211 GL trace); owner closed it with the shadow mask dropped on the print cell. T-220 done (`a447591`, `7ae980e`): item and projectile holders, the lighting registry and six other owners now release; `e2e/run.ts --mode restart` (and MVP step 7, Classic row 9) gates 47 counters flat across 3 restarts with a planted-leak control; every static is warmed at boot (381 uniform buffers, flat). Modern emissives pass specified (`modern-rendering/emissives.md`, M-21; owner questions open). Suites `work/s-1111e/` PASS. Handoff: `handoff/2026-11-11-t219-t209-t220.md`.
- 2026-11-11: owner answered the emissives questions (`modern-rendering/emissives.md`, "Owner answers"); T-222 filed (items' pulsing red light on Classic if the original draws it; binary check first). Modern muzzle flash recorded as a later idea.
- 2026-11-11: T-223 filed (owner): every mission in `MissionList` plays in the port. Inventory of the eight remaining
  missions in `research/all-maps.md`; shared tasks T-224 (content pipeline for every stem), T-225 (world particle
  emitters), T-226 (water blocks and liquid looks), T-227 (fluid accept mask), T-228 (interior collision), T-229 (terrain
  lightmaps from the original), T-230 (`fxShapeReplicator`), T-231 (sky cloud layers, flare blend); T-012 resumed, T-204
  widened to volumes 2 and 3; map tasks T-232 (Islands), T-233 (world_5), T-234 (world_4), T-235 (swamp), T-236
  (world_3), T-237 (metalworld_2), T-238 (deadcolony), T-239 (world_2, interior-only). One or two maps at a time.
- 2026-11-11: T-224 done (`ec06a55`..`97923e0`): every `MissionList` stem but world_2 imports (schema v6), `asset-pack
--mission` and `sim-derive --map` take any stem, dev routes by pattern, optional water, detail texture from content;
  world_1 and iceland byte-identical. T-227 attempt 1: fluid accept mask recovered and ported (`fluid_mask.rs`), world_4's
  `spawnpoint_9` spheres lie outside `Magma_2`'s accepted block; wiring into the live sim in progress. Owner approved one
  Proton launch per map (lightmap cache and synced frames).
- 2026-11-11 (later): T-224, T-227, T-226, T-204 done and passed by the Opus validator (owner rule: every task ends with
  an Opus `re-architect` check). T-244, T-225, T-242 worker-done, validators pending. Islands plays (`?map=Islands`, T-232:
  sim, replay, lightmap, environment pass; frame check and owner review next). Filed T-240 to T-244. Paused for a KWin
  restart. Handoff: `handoff/2026-11-11-t223-all-maps-start.md`.
- 2026-11-12 (overnight, owner asleep; lean Opus validators): seven maps start by `?map=` (Islands, world_5, world_4,
  swamp, metalworld_2, deadcolony with world_1 and iceland); world_3 untried, world_2 needs terrain-less maps. Done and
  validated: T-012 (DIF parser), T-228 (interior collision), T-230 (shape replicator), T-264 (interiors reach the app),
  T-229 (nine terrain lightmaps byte-exact), T-112 (terrain chunk LOD), T-245/T-217 (bans, sun flare on 8-bit values),
  T-246 (underwater 0.6, lava red), T-231 (cloud layers), T-251, T-261, T-225, T-244, T-242, T-247, T-252, T-257, T-255,
  T-265, T-240, T-262, T-243, T-249, T-254, T-253; T-260/T-263 refuted, T-258 split. Map checks 1-5 pass on Islands
  (validated), world_5, world_4, swamp, metalworld_2; frame checks open (Islands waits on the owner). Classic row 1
  re-blessed after T-245 and T-112 (validators recommended; owner to approve, backups kept). Owner review package:
  `work/review-1112-owner/` (24 items). Handoff: `handoff/2026-11-12-t223-night-maps.md`.
- INV-PLATFORM-007 (owner, 2026-11-09): the sim steps at its tick; everything drawn moves at the frame rate.
- T-132 done: bloom on-minus-off +0.75 ms GPU on the RTX 3070 in Helium (unlocked clocks, owner accepted).
- GPU timing on the real GPU uses Claude in Chrome.
- T-158 (2/3) waits until the MVP features land (owner, 2026-11-08): its 1.1 s stall is Chrome's WebGPU presentation on this host, noted and skipped; the heap bound is measured on a production build (2.49 MB/s against 1).
- Waiting: T-119 (parked by ADR 0017).
- Parked: T-078, T-104.
- Deferred: T-002, T-008, T-010, T-033, T-036, T-098.
- 2026-11-12 (T-223 orchestrator): T-270 and T-275 done; T-266 done, refuted. Filed T-282 (e2e harness on the real GPU) and T-283 (run-record tool); T-268 moved up. T-281's oracle item (1) rewritten for AGENTS.md "Jobs"; its slice relaunch awaits the owner (Q-HARNESS1).
- 2026-11-12: T-279 far plane wired (`7be47de`, Classic row 1 re-blessed; the golden also takes in T-236's world_1 foliage shift). T-283 run-record tool done (`180fc2f`). T-233 world_5 done (validator PASS, `map-world_5` PASS). T-236 and T-238: items 1-5 PASS, frames open; their gaps filed as T-284 to T-289. The owner accepted the three capture calibrations; T-271 raised. Filed T-290 to T-295.
- 2026-11-12 afternoon: T-281, T-283, T-268 (harness lifecycle, run records, dev cache); T-279 far plane; T-288, T-287, T-289 part, T-302 (deadcolony bot light, interior haze, local flare); T-272 (near water layout), T-276 (fog equals the original's), T-296 (HUD direction), T-271, T-233 done. Handoff: `handoff/2026-11-12-t223-afternoon.md`.
- 2026-11-14: the afternoon's tree landed without validators (`8146bfc` T-274, `c41586f` T-303, `62dd41f` T-284, `de63bdc` T-289, `99afdf7` T-282); task files reconciled and validators started. Filed T-306 (map frames at the original's 800x600) and T-307 (Classic rows 4 and 7 on the real GPU).
- 2026-11-14: host OOM killed the orchestrator tab: `run-record --input work/t-229` walked the Proton prefix's symlinks, launched through a wrapper script the hook did not wrap. T-308 done: listings never follow symlinks, the hook wraps every run-record form, `run-record run` relaunches into the slice (owner exception).
- 2026-11-14: T-306 done: map frames scored at the original's 800x600 (bilinear upscale, fitted; control 0 cells). Re-scores per map in T-234 to T-238; world_3 and world_4 `under-lava` regressed (T-309 filed).
- 2026-11-14: T-309 done (refuted): no commit regressed world_3 or `under-lava`; the old map baselines were SwiftShader and the real GPU renders under-fluid views grey and red-heavy (T-310 filed, sibling of T-307).
- 2026-11-14: T-311 done: real-GPU screenshots are raw sRGB (Chrome's Wayland colour management off in the harness; profile guard), like the original's Xvfb frames. Map re-scores on the real GPU: world_3 17/5/0 (was 189 each); Classic rows 4 and 7 pass on both adapters (T-307's blue was the encoding). T-310's canvas tag rejected. Filed T-312 (refusal check window on the owner's display).
- 2026-11-14: T-274 escalation: cause found (capture reused bone matrices outside a node frame), fixed in `match-engine.ts` (uncommitted); back to open with a narrowed oracle. Filed T-313 (labels), T-314 (allocation at real-GPU rates), T-315 (GPU memory errors), T-316 (capture history).
- 2026-11-14: T-274 done (validator PASS, real GPU). T-303 attempt 1 FAIL (`drawAlways` steadies a counter; warm at boot instead). T-282 boxes 1, 2, 4 PASS; box 3 waits on T-303. Handoff: `handoff/2026-11-14-t223-reconcile-captures.md`.
- 2026-11-14: Modern rendering revision (re-architect, docs only): the map never changes (T-143) and lighting rebakes per change event, not per match (owner). ADR 0027 (`three-mesh-bvh` bake-time tracing) and ADR 0028 (event-driven rebakes; supersedes ADR 0025 in part), both Proposed; new spec `modern-rendering/lighting-rebakes.md`; GI rewritten. Filed T-317 (ADR review) to T-321.
- 2026-11-16: owner review answers committed (`3b48e6d`). T-280 done (owner approved; settled frame 0 failing cells below y 450); its `bridges-lava` settle goes to T-299.
- 2026-11-16: T-299 oracle widened to world_3 `ship-bubbles` and the world_4 `bridges-lava` settle (owner review). Dispatched T-284 (wiring), T-289 (Proton read, 3/3), T-299 (bot pose).
- 2026-11-16: real-GPU captures blocked: the PC had no monitor connected (all DRM connectors `disconnected`), so headed Chrome on Wayland never painted and agent-browser failed with os error 11 (not contention; headless worked). Owner chose the SwiftShader fallback for this session's T-284, T-289 and T-299 captures; adapter recorded in each run record. T-289's Proton read done: the original's local flare draws at `bda-spawn` (TestLOS 1, fade 1.0), `5d0a2d2` kept, clock values filed in T-259.
- 2026-11-16: T-289 re-architect: the 1.3 flare gain is the flare phase; posed, `bda-spawn` 0 of 186 failing vs the Proton frame; oracle moved (`260829f`), back to open, waits on T-299. T-299 settle and `bridges-lava` accepted; attempt 3 on the `bda-spawn` body side. Filed T-322 (local player team colour, from T-299 cell 136).
- 2026-11-16: T-284 done (wiring validated, binary-checked; `ruins-columns` 17 -> 7 failing on SwiftShader; Classic 10/10, no re-bless); whale cells moved to T-323. T-299 blocked at 3/3 (cell 178 only); the 3 s place-to-shot of the original cut `bda-spawn` world cells 31 -> 2.
- 2026-11-16: T-299 done (re-architect fix, validation 3 PASS): every map shot is taken at the original frame's age from the record (`bda-spawn` 5502 ms, `ship-bubbles` 8255 ms); Bot01's 10 s idle sway explained the turned body; no fitted yaw. T-235 must re-score swamp `smoke-water` (its settle now stacks on the age).
- 2026-11-16: T-289 done (validator PASS, SwiftShader): flare clock posed per shot from the Proton read, `bda-spawn` 0 of 186 failing against the same-instant original frame; `flare.rs` sends flare colours as the original's ghost bytes (`U8(c*255+.5)`). Real-GPU rerun owed when a monitor is attached.
- 2026-11-16: second owner review submitted (`work/review-2026-11-16-second/review-result.json`, SwiftShader): whale "looks right", blimp frames and world_3 approved, deadcolony still wrong (`rocks-terrain` scaffold lighting, T-301: port bars about twice as bright and neutral, original dark and warm; bot shadow missing, filed T-324). Kelp again (T-285). Answers in T-236, T-238, T-284, T-285, T-301, T-323.
- 2026-11-16: closing suites (SwiftShader, no monitor): Classic 10/10, presets, waiting camera, `cargo test --workspace -- --ignored`, restart PASS; planted restart control FAIL as required; MVP pass 1 7/7; MVP twice 7/7 on one key (`cfb0da7-a7972860dfe6da35`); e2e default one wall-clock FAIL (`dev:match` fixed-loop timing under SwiftShader load), re-run alone PASS (same key). All closing suites pass on the final tree.
- 2026-11-16: monitor attached (HDMI, RTX 3070, 1440p): real-GPU reruns pass (Classic 10/10, presets, waiting camera, restart, MVP twice 7/7, `bda-spawn` 0 failing); default e2e fails only T-313 (labels) and T-314 (allocation 6.27 MB/s). Leftover orchestrator diagnostic browsers had held 5.6 GB of VRAM (stopped).
- 2026-11-16: T-324 done (`b760bae`, validator PASS): the bot's shadow lands on interiors as in the original (mask Terrain|Interior `bin:0x8fc274`); deadcolony `bda-spawn` shadow band +5.85 -> +2.37 luma; metalworld_2 patches match the original's darkening. A repo-root `bun test <file>` hung at 14.6 GB in the slice (stopped); run app tests from `apps/game`.
- 2026-11-16: T-285 done (`502dc32`, validator PASS): world_3's kelp list equals the original's memory read (1000 of 1000, 1.2e-4); the terrain answers replicator rays 2 squares past its block (measured; mechanism filed as T-325); `ruins-columns` cell 153 passes. Owner's widening: no other replicator missing on any MissionList map (`work/t-285/inventory.md`).
- 2026-11-16: T-301 attempt 2 validation FAIL only on the TSStatic registration (world_1 platform planks darker, Classic row 1 tick0 25 LSB); the bars fix (zero stored normals drawn with GL_NORMALIZE off, per-vertex `_DTS_DIFFUSE`) accepted, rocks-terrain 23 -> 0 failing. Attempt 3 lands the bars without the registration; filed T-326 (TSStatic light wiring, read the platforms in the original).
- 2026-11-16: T-301 attempt 3 validation FAIL only on inertness (the unused TSStatic branch in `shapeColor` still costs a per-mesh callback and a shader varying); Classic row 1 back to 0 LSB, deadcolony 0 failing. Moved to blocked/ at 3/3; re-architect removes the branch (T-326 owns the wiring).
- 2026-11-16: T-301 done (`f9aece0`, validation 3 PASS after a re-architect fix at 3/3): zero stored normals take no diffuse (per-vertex `_DTS_DIFFUSE` from dts-to-gltf; original draws the stored array with GL_NORMALIZE off); deadcolony `rocks-terrain` 23 -> 0 failing, all four shots pass; Classic row 1 0 LSB. TSStatic light wiring filed as T-326.
- 2026-11-16: closing suites on `a3b3f89`, real GPU (`work/runs/a3b3f89-*`): Classic 10/10, restart PASS, planted control FAIL as required, MVP 7/7 twice on `a3b3f89-249d178cbb44f29f`, presets, waiting camera, `cargo test --workspace -- --ignored` PASS; default e2e fails only T-313 (labels) and T-314 (allocation 16.7 MB/s); its `dev:match` wall-clock timing FAIL passed on the rerun alone. Owner review of T-301/T-324/T-285 served remotely (owner off-LAN, `calibre.assisr.com` route, `work/review-2026-11-16-third/`).
- Post-MVP: T-214 (per-frame and per-tick allocation in the port's code; owner, 2026-11-11: heap may grow with the app, but nothing allocates per frame).
- 2026-11-16 (allocation session): JOB = T-214 (profile, list, per-site gate), then T-314 children per module, then T-078 oracle re-scope. Baseline: 16.7 MB/s over 2409 frames, 6.27 MB/s over 601 frames (bound 2.2). T-214 oracle updated (retired locks, real GPU); attempt 1 dispatched.
- 2026-11-16: T-214 done (`c2183ea`, validator PASS after 4 checks): per-site allocation gate (`--mode allocation`, CDP sampling heap profile, real and manual clock); MB/s report-only. Real GPU: 16.7-16.9 MB/s over 2406 frames, 311 unaccepted port sites (real clock), 78 (manual, 2183 frames); 47 KB/frame three.js's own render, engine-attributed. Record `work/runs/c390e5e-890fc321cfacb9d2/t214-allocation.result`. T-314 split into T-327 to T-331 (one module each); T-327, T-328, T-330 dispatched.
- 2026-11-16: gate ruling (re-architect, `work/t-314-gate/proposal.md`): ~80% of "0 KB/frame" sites recur (per-frame or per-tick, hidden by rounding); flat boxed-double residue is real allocation. Owner approved a frame-counted settle (6 s and 3000 frames) and a `warm-up` acceptance kind with both checks; asked about a built server (T-333 measures). Filed T-332 (e2e server hot-updated despite `watch: null`: Vite's mergeConfig drops null) and T-333 (gate v2). T-327 to T-331 wait for v2.
- 2026-11-16: T-332 done (`0b22109`, validator PASS): the e2e server ignores every path (`watch: { ignored: ['**'] }`; Vite's mergeConfig drops `watch: null`); `e2e/hot-reload.ts` check; Classic row 9 passes beside a byte-identical touch loop (`work/runs/3de24ab-a1150198cb8a97d0/`). Workers may now edit `apps/game` while browser checks run.
- 2026-11-16: Classic row 1 FAIL (218/235 LSB) on the shared tree: the "Player (1)" nameplate and health bar are missing (`work/t-314-gate/row1-tick0-diff.png`); sent to T-327 (nameplate skip-when-unchanged suspected). Frames must not move.
- 2026-11-16: T-333 done (`8dc4245`, validator PASS): allocation gate v2 (ONE-OFF/SINGLE/RECURRING, `maxFrames`, frame-counted settle, fire every 2 s with a HUD shot witness, INVALID exit 3, warm-up kind, `--plant` control). Owner's built-server question: a build loads no match and names no port file (`research/allocation-gate-built-vs-dev.md`); the dev server stays. Row 1 FAIL earlier was T-327's bisect edit, not a real regression (rows 1-4, 8 pass, `work/runs/8dc4245-955fee1122cd5149/`). Filed T-334 (run-record and INVALID runs).
- 2026-11-16: T-334 done (`f87d1c8`, validator PASS): run-record re-runs an INVALID (exit 3) record; its lock timeout exits 4; an INVALID allocation window prints no FAIL line.
- 2026-11-16: T-327 blocked at 3/3 (real-clock nameplate 335 and radar 140 B/frame that node and headless Chrome don't show) -> re-architect (deopt trace). T-331 attempt 2: ruling that INV-DATA-001 does not require per-tick state replacement; bus and frame-reader redesigned in attempt 3; tick-input msgpackr encoding filed as T-335 (re-architect design first).
- 2026-11-16: handoff on the owner's word (no new task or agent): `handoff/2026-11-16-allocation-t214-t314.md`. T-327, T-330, T-331 blocked at 3/3 with one re-architect; T-329 worker still running; T-335 designed (ADR 0029), not implemented. Children's code uncommitted and unvalidated.
- 2026-11-17: allocation close-out session. Owner: gate settle fires from READY, window after 3 shots (T-336 filed);
  the re-architect's uncommitted edits accepted; compile-time doc refs, invariants only (T-337 filed). Levers check:
  the stale "4 levers" assertion (`e2e/levers.ts`, unchanged since T-137 while 13 real groups were added) now checks
  the 4 test levers and that list() and toJSON() agree on all 64; PASS `work/runs/dc77178-c2c1a35bbe29caa7/e2e-levers.result`
  (awaits the cheap validator pass).
- 2026-11-17: technique found (T-327 attempt 5, `research/hud-allocation.md`): three.js r186 stores `undefined` into a
  Vector3 through the canvas depth texture's size on the first frame, so every Vector3 x/y store boxes a double; a seed
  of `-1` before `init()` removes it (`work/t-327/exp/out/P5.json`). T-327, T-330, T-331 back to open with a second
  budget and a site list each; T-330 applies the seed in `webgpu.ts` first.
- 2026-11-17: T-329 attempt 3 ended at 3/3 before the seed and T-336 landed (movie `poseFrom` cell exports, ClipPlayer
  matches the mixer to 1e-9, Classic rows 1, 3, 4, 8, 9 pass); to blocked/, then a re-architect.
- 2026-11-17: T-336 done (validator PASS): the gate's settle fires from READY and opens the window after 3 shots and
  3000 frames. Levers check change PASS. ADR 0030 accepted with two wording fixes; T-338 filed (portable freshness
  check in `.husky/doc-links.sh`, INV-PLATFORM-005).
- 2026-11-17: T-331 second-budget attempt 1: `readEntities`, `healthRows`, footprints `onTick` to 0, `fillMatchHud`
  47 -> 2.9, Classic 10/10, restart 1/1; per-shot camera and audio code stays cold after 3 shots. Owner: settle N = 10
  shots; T-336 reopened (attempt 2).
- 2026-11-17: T-336 attempt 2 done (validator PASS): settle of 10 shots, 48 s on the real clock (`work/runs/dc77178-ed790c4b01b5707b/t336-n10`).
- 2026-11-17: the MVP time-out on the tree is T-331's frame-reader pooling, not T-335: `scripted-inputs.ts` keeps
  references to pooled poses across ticks (headless bisect against a `git archive` of HEAD, 10/2 vs 4/0 damaged and
  killed). T-331 fixes it and audits every consumer that keeps a record across ticks. Owner: finish the scoped tasks,
  no open-ended probing; workers capped to one more round each.
- 2026-11-17: owner: keep going to a clean gate. Gate runs, 120 s diagnostics and MVP now take turns under
  `work/.gpu-measure.lock` (two at once cut the settle to 3000-4000 frames and leave code cold). `Number.isNaN` boxes
  its argument (T-330). T-328 attempt 3 started.
- 2026-11-17: owner: find why a gate fails before rewriting code; reasonable residue becomes a rule-change proposal
  (one Opus write-up of every task's list), not a contortion (`mail/T-314.md`).
- 2026-11-17: "two gate runs on one key" cannot happen while four workers edit the tree; the batch validator runs the
  pair (and T-314's three) on the frozen tree after the last worker stops. T-339: growth was bounded (pools filling to
  their caps), now reserved at creation; movie memory flat at 9.24 MB over 150 s with shots.
- 2026-11-17: owner: move the nameplate projection to the GPU instead of hunting the boxed value (T-341 filed;
  `@pmndrs/glyph` considered, not adopted: GFT bitmap fonts, pre-release). T-340 filed (T-330's clean fixes,
  cell-based `castRayInto`).
- 2026-11-17: T-341 found and fixed a real behaviour bug on the way: after a match restart the GPU plates vanished
  (bar mesh not re-added after `scene/reset`; replacing `mesh.geometry` on a drawn mesh keeps the old render object).
  T-340: cell-based `castRayInto` removed every cast site; `?? 0` on typed-array reads and per-frame
  `uniform().value` stores also box.
- 2026-11-17: all workers done; the tree is frozen. Two Opus validators run on it: T-327..T-331, T-339..T-341 (gate 3x
  on one key, Classic 10/10, MVP, restart + plant, residue table `work/t-314-final/residue.md`) and T-335 with ADR 0029
  (net e2e baseline against HEAD). No commit until they finish (a commit changes the run key).
- 2026-11-17 close-out (owner: land all, T-314 open): T-329, T-335 (ADR 0029 accepted), T-336, T-339, T-341 done;
  T-327, T-328, T-330, T-331, T-340 landed as progress with the gate still failing. Final validation on the frozen
  tree: Classic 10/10 (no re-bless), MVP 7/7, restart + planted control, levers, hypot and clip-player exactness pass;
  the net e2e fails on HEAD too (environment-independent, needs its own task). Commits `bdbf1be`..`9554fca`; closing suites on `9554fca` in `handoff/2026-11-17-allocation-closeout.md`. Filed T-342 (net
  e2e never ready) and T-343 (damage counters, future).

## Running

Engine refactor T-360 (2026-11-17, orchestrator loop; spec set committed `c184f2b`):

| Task  | State                                                                                                                                                                                                                                            | Who                                         |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| T-361 | done (validator PASS, 2nd attempt)                                                                                                                                                                                                               | main loop                                   |
| T-362 | done (validator PASS, 3rd attempt)                                                                                                                                                                                                               | main loop                                   |
| T-364 | done (validator PASS, 2nd attempt)                                                                                                                                                                                                               | main loop                                   |
| T-363 | done (validator PASS, 2nd attempt)                                                                                                                                                                                                               | Codex re-analyst `t-363-bundles`            |
| T-372 | done (validator PASS)                                                                                                                                                                                                                            | Codex re-analyst `t-372-sim-derived`        |
| T-365 | done `3b07796` (Validation 5 PASS after escalation)                                                                                                                                                                                              | Codex re-analyst `t-365-release`            |
| T-368 | done `21ceb76` (Validation 2 PASS)                                                                                                                                                                                                               | main loop                                   |
| T-366 | done (Validation 5 PASS after escalation and attempts 5-6)                                                                                                                                                                                       | main loop                                   |
| T-369 | done `0a84352` (Validation 4 PASS); V65 null-action port fix                                                                                                                                                                                     | main loop + re-architect                    |
| T-395 | done (Validation 2 PASS, 82/84 mutants, B02 and R17 equivalent); dated versions                                                                                                                                                                  | Sonnet re-analyst                           |
| T-396 | done (Validation 2 PASS, 55/55 mutants); dynamic timeouts                                                                                                                                                                                        | Sonnet re-analyst                           |
| T-397 | done (Validation 2 PASS, 65/66 mutants, S08 equivalent); `tooling/mutate`                                                                                                                                                                        | Sonnet re-analyst                           |
| T-370 | done (session 8): every child validated (V1 to V6); `match-engine.ts` deleted; B4 on `2c0ff07` PASS (Classic 10/10, MVP 7/7, levers, restart, reload; e2e only the T-400 allocation checks) ([handoff](handoff/2026-11-18-engine-refactor-8.md)) | orchestrator + Sonnet and Codex re-analysts |
| T-367 | done (Validation 2 PASS, 54/55 mutants, T15 equivalent); versions on the wire                                                                                                                                                                    | Sonnet re-analyst                           |
| T-374 | r187 `b7eb461`, overlays `7178a46` `e0ca1e9`, uploads `385a51c`; E3, E5 left                                                                                                                                                                     | main loop                                   |
| T-375 | done `5d9cb67` (Validation 1 PASS)                                                                                                                                                                                                               | Sonnet re-analyst                           |

Earlier: nothing running. Open from the allocation session (T-314 stays open; the allocation gate still fails, ~900 B/frame across
~110 small sites, `work/t-314-final/residue.md`):

| Task  | State                       | Left                                                                                            |
| ----- | --------------------------- | ----------------------------------------------------------------------------------------------- |
| T-327 | open, gate                  | `glyphLayout` trigger; Chat re-wrap per render (in T-331's code)                                |
| T-328 | open, gate (2nd budget 2/3) | `onTick` per-tick residue, per-shot tails                                                       |
| T-330 | blocked, closes with T-340  | same residue as T-340                                                                           |
| T-331 | done (closed with T-400)    | the per-tick HUD re-render, now replaced by HUD events (T-413, ADR 0040)                        |
| T-340 | open, gate (2/3)            | `place`, `draw`, `frame`, `environment follow`; manual clock `scene-lighting`, `weaponModelFor` |
| T-337 | open                        | invariant ids as types (owner: minimal)                                                         |
| T-338 | open                        | portable freshness check in `.husky/doc-links.sh`                                               |
| T-342 | open                        | the net e2e never reaches READY, on HEAD too                                                    |
| T-343 | open (future)               | damage counters, GPU world space, read from the original                                        |

## Milestones

- 2026-11-21. [Pre-match lobby](tasks/done/T-490-pre-match-lobby.md) shipped on the integration branch. Independent clients reached public and private matches in all three team sizes.

- [x] Initial binary and asset survey (`research/binary-survey.md`)
- [x] Monorepo, lint and docs set up
- [ ] Original client logs in against a local OpenMASE
- [x] `botzin.gll` unpacked and loaded in Ghidra (T-001, `research/unpacking.md`)
- [ ] Engine version identified
- [x] TorqueScript located and decompiled (T-003: 160/160 byte-identical round trip, `research/scripts.md`)
- [x] One DTS shape rendered in three.js WebGPU (T-009; visual parity with the original is T-028)
- [ ] Torque engine builds to WASM
- [x] One match playable in the browser between two peers (T-066: rollback over the transport, equal hashes; physics still partly stubbed)
- 2026-11-19 engine refactor session 9: T-374 leak fix (`195b13d`); wasmtime 50.0.2 for RUSTSEC-2026-0566 to 0573
  (`2dc306d`); T-398 committed (`c847aaa`), awaiting validation. **T-360 done**: closing boundary on
  `195b13d-621d61a1fa6992ea` (every suite PASS, test:e2e failing only on T-400's two allocation checks, the released sim
  from the local CDN); released assets filed as T-402 (Q-T360-cdn). Running: T-394, T-401, T-371, T-400 (shell).
  Handoff: `handoff/2026-11-19-engine-refactor-9.md`.
- 2026-11-19 session 9, wave 1: T-371 (`79f54ce`, `e1ae805`; V9 PASS), T-398 (`c847aaa`, `7838e5a`; V10 PASS),
  T-401 (`092d937`, `83df83b`; V10 PASS) done; T-394 (`c385659`) back with a fix worker after V10's first-pass FAIL.
  The owner parked the HUD allocation work (T-331, T-327) until the HUD update after the refactor.
- 2026-11-19 session 9, wave 2: T-394 done (V11 PASS). T-400: the driver, rig, tick loop, sim frame export, shadow
  and frame arguments stop boxing per frame (`2610e94`, `97e3e44`, `e891e2e`, `3f2ea45`, `572a7d1`, `d4899ed`; V13 PASS);
  manual clock clean; the real-clock remainder is the owner's question Q-T400-accept (`work/t400/proposal.md`).
- 2026-11-19 session 9, close: **T-400 done** (V13, V14 PASS) with T-327, T-328, T-330, T-331, T-340. Owner rule: avoid
  per-frame allocation in the three.js canvas path, a minimal measured residue is accepted, re-profile after each big
  milestone, the React UI is outside the rule (`AGENTS.md`); the gate passes twice on `13578bd-22c36367338c4c5c`.
- 2026-11-19 session 9: T-210 and T-314 closed as superseded (owner); inventory of the rest in the session 9 handoff.
- 2026-11-19: **UI refactor milestone filed (owner): parent T-403**, phases T-404 to T-415, one Opus agent per phase in
  order; INV-UI-001 added (`invariants/ui.md`). It overrides the parked HUD tasks (T-331, T-327). Running: T-404
  (Astro latest v7).
- 2026-11-19 UI refactor session 1 (paused by the owner): T-404 to T-411, T-416 and T-417 built and committed, none
  validated yet; T-412 (UI testing) in progress and uncommitted; T-413 to T-415 not started. Handoff:
  `handoff/2026-11-19-ui-refactor-1.md`.
- 2026-11-19 UI refactor, later: T-412 (`225bc19`) and T-413 (`908f790`) built; T-414 (UI docs:
  `best-practices/ui.md`, AGENTS.md, skills, glossary, owner decisions taken by the orchestrator in the owner's absence,
  T-403 "Questions") built, uncommitted. Every phase T-404 to T-414 and side task T-416, T-417 is built and none
  validated: validation, suites and the review of ADRs 0033 to 0040 wait for T-415, the closing phase.
  Filed T-418: `@astrojs/solid-js` 8 when published (ADR 0034 Decision 7).
- 2026-11-20: **UI refactor milestone T-403 done.** T-415 closed it (`be417bd`, `0b0104a`; `37e5e40` eslint-config):
  e2e PASS, Classic 10/10, MVP 7/7, all 75 story baselines blessed, allocation gate 1 of 3 standalone runs (cluster
  T-419). Milestone validation PASS WITH FOLLOW-UPS (`work/t-415/validator.md`); follow-ups done in the closing pass
  (shell strings localized, PowerBar quarter-time bound, ADR notes) or filed: T-421 (AimDirection on turn events, or the
  owner keeps ADR 0040's exception), T-422 (HUD parity rows below 95%). T-403 to T-417 moved to `done/`. Open from the
  milestone: T-418 (SSR islands), T-419, T-420 (canvas HUD and UI scale), T-421, T-422. ADRs 0033 to 0040 reviewed,
  awaiting the owner. Handoff: `handoff/2026-11-20-ui-refactor-2.md`.
- 2026-11-20: **T-419 and T-421 done.** T-419: the match's entities are one class and each projectile visual keeps one
  handle, so V8 no longer discards the frame functions' optimised code (`docs/research/hud-allocation.md`); the
  `terrain-wasm.ts updateBlock` site is accepted under its own key with T-400 group E's bound, by the orchestrator in
  the owner's absence. T-421: the aim readout follows `aim/set` events on a change, no per-tick state (ADR 0040
  amended, still Proposed). Validator: `work/t-419/validator.md`. Open from the milestone: T-418, T-420, T-422.
- 2026-11-20: **T-420 and T-422 done.** The canvas HUD (radar, wind compass, plates) follows the UI multiplier through
  `scenes/match/hud/ui-zoom.ts`. HUD parity 25 of 25 rows at 95% or more: the inventory's first slot at 456, Tahoma 14
  at 12.6, one Score mask row, and Score and RoundTimer digits from the original's `.gft` font in development
  (`GlyphText`); the last two decided by the orchestrator in the owner's absence. Validator:
  `work/t-422/validator.md`. Open from the milestone: T-418 (waits on `@astrojs/solid-js` 8).
- 2026-11-20 (owner answers): INV-STRUCTURE-002 and 005 name Solid in place of React; ADRs 0033 to 0040 accepted;
  `@astrojs/solid-js` 8 is installed from Astro's `main` for T-418 (running). Filed T-423 (the original's Portuguese
  from the PT-BR build, running) and T-424 (the original's glyphs and HUD icons as atlases in production builds,
  after T-418). The debug panels stay in production builds for now (pre-production).
- 2026-11-20: **T-423 done.** `/br/` carries the original's Portuguese: 11 messages from the PT-BR build's
  `lang/pt-br.lng` (v1.16) and five `hud_*` labels read from its HUD bars, unaccented as the original draws them
  (`research/languages.md`, "The PT-BR build"); the language pack is under `originals/game-pt-br/`. Validator:
  `work/t-423/validator.md` (PASS on the second pass). Filed T-425 (the PT-BR HUD bars on `/br/`) and T-426 (the
  allocation gate fails at 60 Hz on unchanged HEAD; found by T-418, running).
- 2026-11-20: **T-418 done; the UI refactor milestone has no open task.** The game page mounts the shell as an Astro
  island through `@astrojs/solid-js` 8, built from withastro/astro `c302892` and kept as two tarballs under
  `apps/game/upstream/` (ADR 0041, supersedes ADR 0034 Decisions 2 to 4; move to the npm release once published).
  `/en/` and `/br/` carry the island's server-rendered markup (`pnpm --filter @botzin/game test:ssr`). Classic 10/10,
  MVP 7/7 (`work/runs/7180a91-13fb19eba7b4a2d8/`); validator `work/t-418/validator.md`, PASS on the second pass.
- 2026-11-20: **T-426 parked by the owner.** The default e2e fails only in `[dev] allocation` at the display's 60 Hz,
  on unchanged HEAD too; causes in `research/hud-allocation.md` ("The gate at 60 Hz"). Until it resumes, that one
  FAIL line does not fail other tasks' oracles. T-424 running.
- 2026-11-20: **T-424 done.** The `ui/atlases` bundle carries a `glyphs` atlas with every glyph of the HUD's two
  original fonts beside the `general` and `weapons` icon atlases, and a production build reads all three from the
  pinned assets version (ADR 0042; `pnpm --filter @botzin/game test:prod-atlases`). Score 97.29 and RoundTimer 96.77
  from the released bundle. Left to T-402: the same on a production match (the HUD mounts only in a match).
  Validator: `work/t-424/validator.md`, PASS on the second pass.
- 2026-11-20: **T-427 done** (owner: "atlases should be loaded on storybook and app, from public/assets"). `asset-pack
push` copies a checked release into each app's git-ignored `public/assets/`; each app reads the base from
  `PUBLIC_BOTZIN_ASSETS_BASE` at one seam (ADR 0043). Storybook draws the real icon atlases and the original's glyphs
  by default; kept checks `test:dev-atlases` (game) and `test:glyphs` (storybook). 19 of 79 story baselines differ by
  real icons or digits and wait for the owner's re-bless. The match's other `/__dev/` reads stay with T-402.
  Validator: `work/t-427/validator.md`, PASS on the second pass.
- 2026-11-20: **T-425 rewritten by the owner** (the match HUD is DOM components and CSS only, like the original in
  both languages); phase 1 measured both builds' bars (`research/hud-bars-both-languages.md`); phase 2 running.
- 2026-11-20: **T-425 implemented, not validated** (owner: "do not run any validation as this is ui only"). `/br/`
  draws the PT-BR build's bar look and its 70-unit bottom bar in CSS with the Portuguese labels at that build's
  positions (ADR 0044, Proposed); `CHAT` is Ozone 12; `hud.rs` packs only the radar and compass. Unit tests, lint
  and typecheck pass; the parity plan, snapshots, Classic, MVP and e2e were not run, so the task stays open.
- 2026-11-20: **Modern rendering milestone filed (owner): parent T-450**, phases T-451 to T-466 on branch
  `modern-rendering` (worktree `work/wt/modern`; ids T-450 to T-479 and ADRs 0050 to 0059 reserved). Base phases one
  at a time (T-451 settings and seams, T-452 validation scenes, T-453 frame backbone), then three parallel waves and
  a closing phase. Engine and three.js canvas only; no sim, shell or UI change. Running: T-451.
- 2026-11-20: **Modern base built (T-451, T-452, T-453)** on `modern-rendering`: ADR 0050 and the 23 per-setting
  levels with `classic`, the resolver and `graphics.*` levers; the four kitchen sinks, feature scenes, perf snapshot
  and `e2e/modern.ts`; the pre-pass, depth pyramid, velocity, frame inputs and the real-time lighting model. Batch
  validator `work/t-450/validator-base.md`: T-451 and T-453 PASS (done); T-452 FAIL on two guard tests and the FPS
  widget, fixed, second pass with wave A's batch. Wave A running in worktrees: T-454 shadows, T-455 fog, T-456
  resolve, T-457 output and lens.
- 2026-11-20: **Modern wave A, three of four built and merged** on `modern-rendering` (`23ebf54`): T-454 sun shadows
  (cascades, pcf/pcf-wide/pcss, contact shadows), T-455 analytic fog (closed form at low, march at medium, underwater
  medium), T-456 resolve and resolution (MSAA+FSR 1, SMAA, TAAU, TRAA, RCAS sharpness, dynamic resolution, frame
  cap). Narrow smokes only; the wave's batch validator (with T-452's second pass) is owed. Running: T-457 output and
  lens, T-460 sky and clouds, T-458 ambient and AO, T-459 reflections.
- 2026-11-20: **Modern rendering session 1 paused by the owner.** On `modern-rendering` (`aa62e55`): T-451, T-452,
  T-453, T-456, T-457 done; T-454 and T-455 open with one gap each; T-458, T-459, T-460 built and merged, not
  validated. Paused on their own branches as WIP: T-461 liquids, T-463 local lights and emissives, T-464 probe GI.
  Not started: T-462, T-465, T-466. Handoff: `handoff/2026-11-20-modern-rendering-1.md`.
- 2026-11-21: **Modern rendering milestone built (T-450), closing phase T-466 run** on `modern-rendering`. Done:
  T-451, T-452, T-453, T-456, T-457. Built and merged, waiting for the batched Opus validator: T-454, T-455, T-458 to
  T-465, T-467 (look calibration) and T-466 itself. T-466: Classic unchanged (suite 10/10, default e2e with the
  all-classic allocation gate), a match at every setting's highest level on world_1, iceland and swamp (shot, glow,
  explosion light, lightning, 0 console errors; `e2e/modern-match.ts`), motion vectors on a moving bot with no TRAA
  ghost, restarts and three settings cycles return every owned counter on three maps (leaks fixed in Liquids, Clouds and
  `@pmndrs/sky`'s targets, the BVH worker's listeners, the nameplate's screen-anchored registry), the sky's SH blended
  through rebake entry 7, port-own per-frame allocation cut, ADR 0056 (Ultra GI rebake budget). Open for the owner:
  the batched validator, the independent reviews of ADRs 0050 to 0056, and the look items in T-450 "Milestone state".
- 2026-11-21: **T-480 done.** Iceland snow tracks live sim wind in Classic and modern. GPU readback passed through a wind reversal on the RTX 3070.
- 2026-11-21: **T-481 done.** Modern snow releases wind-carried powder on exposed terrain. RTX 3070 contact, occlusion, tuning and restart checks passed.
- 2026-11-28: **T-516 done.** Rollback corrections slide instead of snapping: the match driver keeps a display-only
  offset per entity, found by comparing each snapshot's poses with the ones last drawn, and fades it over about 100 ms
  (ADR 0006; `netSmoothing` levers `tauMs`, `snapDistance`). No sim, snapshot or WASM change. `?lag=` gains
  `?jitter=` and `?loss=`. Recorded real-sim frames at 300 ms round trip: 120 jerky frames raw, 34 smoothed.
  Validator `work/t-516/validator.md` (FAIL on one untested yaw path, fixed and the mutant killed). No two-browser
  match was run.
- 2026-11-29: **T-517 built, open.** Modern look pass (owner: Modern "looks a bit like slop"): unclamped HDR composite,
  Khronos PBR Neutral and a bounded grade per map (ADR 0051 Amendment 2, Proposed), normalised thresholded bloom,
  fire-only embers, diffuse terrain, occluded roughness-aware reflections, original liquid surfaces at every level.
  Validator FAIL on hue and liquid means; part G fixed most; no second pass yet. Handoff:
  `handoff/2026-11-29-modern-look-pass.md`.
- 2026-11-30: **T-523 ranked points built and pushed, not validated** (owner request). Account points per ADR 0062
  (our table; the original's was server-side and lost), pending then committed or rolled back by a fresh
  `MatchValidator` Durable Object re-simulating the signed replay, room deleted at the report, ranking and badges from
  committed points, the room gate enforced by the directory, CPU badges, free-plan stepped validation. First validator
  FAIL fixed; the second pass was stopped by the owner. Handoff: `handoff/2026-11-30-ranked-points.md`.
- 2026-12-01: **T-531 e-mail verification** (owner request). A new account needs an e-mail address and cannot log in
  until its link is opened; the link also logs in (`POST verify`, 24 hour single-use token, earlier accounts count
  as verified). Mailed links take their site from `ACCOUNT_SITE_URL` only (loopback aside), closing a forged-`Host`
  hole in the reset link. Handoff: `handoff/2026-12-01-email-verification.md`.
