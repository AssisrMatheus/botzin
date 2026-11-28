# T-503: Match warm-up stage (every bot, weapon and effect of the match, before the sim starts)

- **Goal:** G1
- **Agent:** re-analyst (implementation), re-analyst (oracle mode, separate worker), re-architect (validator)
- **Oracle:** `bun apps/game/e2e/warm-up-measurement.ts stage` on the real GPU (written by the oracle worker, never by the
  implementation worker) plus `pnpm --filter @botzin/game test src/scenes/match/warm-up` and the match compose tests
- **Attempts:** 2/3
- **Depends on:** T-393, T-371

## Objective

Owner request (2026-11-28): after the match's loading and before its real "ready", a new warm-up step stages, under the
loading overlay and with the match's own canvas and camera, every bot, every weapon firing effect and every explosion
and on-hit effect that this match can show, side by side in front of the camera, so their pipelines compile before the
player sees the match. Only the bots and weapons of this match's roster, not the whole game's. Also staged (owner,
same day): bot death (blow-up) effects, the care package and its effects, and the on-hit heal and damage effects. While
the stage runs, at most the map music plays: no effect sound. After the stage is torn down and the GPU queue has
drained, the match becomes ready: the sim spawns and places the bots and starts; the shell tells the sim (or the net
session) when it may start.

## Done when

- [x] The stage holds one bot per distinct roster `botDef`, each roster weapon (union of roster `items`, plus any weapon
      the port's care package can hand out) mounted, one projectile of each, and each weapon's explosion, debris, splash,
      flash light and trail started in view; plus one bot blow-up, one care package with its effects, and one heal and
      one damage on-hit effect (`warm-up.test.ts`).
- [x] The camera looks at the stage while it renders and is restored after; nothing the stage added stays in the scene,
      the pools and kits are back to their pre-stage state, and any render-side random state the effects consume is
      restored (`warm-up.test.ts`).
- [x] No sound handler or voice is started by the stage; the map music may run (`warm-up.test.ts`).
- [x] The sim does not advance before the stage ends: the local loop already advances only in `frame`; a networked
      match does not start its rollback session or pump before the stage ends (`scene.compose.test.ts` or the net tests).
- [x] Real-GPU oracle `stage` mode: after `scene:ready`, no new render pipeline is created through a scripted combat
      that fires every roster weapon, kills a bot, drops a care package and heals, except re-creations whose descriptor
      equals one the warm-up compiled (spec `shader-warm-up.md`, "Pipelines after activate").
- [x] `docs/specs/game/engine/shader-warm-up.md` describes the stage; its `## Covers` lists the new code.

## Notes / evidence

- Existing step: `apps/game/src/scenes/match/warm-up.ts` (T-393), called through `Scene.warmUp` between `create` and
  `activate`; spec `docs/specs/game/engine/shader-warm-up.md`. It only warms SingleCannon (`EFFECT_WEAPON`) and needs a
  sim snapshot (`latest()`), so a networked match whose session starts later gets no warm-up today.
- Roster: `RoomProfile` (`packages/transport/src/classic-room.ts`: `botDef`, `items`), `scenes/match/sim/match-setup.ts`.
  Bot templates: `matchWorld.botModels` (keyed by defId). Weapons and projectiles: `driver.ts` (`weaponModelFor`,
  `weaponShape`, `projectileModelFor`). Effects: `singlecannon-effects.ts`, `explosion-director.ts`,
  `explosion-flashes.ts`, `render-kit/effects/blow-up.ts`, `hud/combat-feedback-rules.ts`, item pack in `driver.ts`.
- Sim start: local `simLoop.start()` in `scene.ts` create, advanced only in `frame.ts`; networked `matchNet.connect` in
  `scene.ts` create, rollback session started on `joined` in `net/net-session.ts` with its own `setInterval` pump.
- Sound is driven only by sim events through `audio.ts` (`handleTick`); the stage must not route through it.

## Questions

## Attempt log

- **claude-sonnet-5-5 medium (attempt 1):** Built the stage as `scenes/match/warm-up-stage.ts` (roster, synthetic row snapshot,
  `runStage` with a `finally` teardown) and `warm-up-camera.ts`, called from `warm-up.ts` after the reveal frame; with no snapshot
  it runs alone. The stage uses the driver's own `place`/`clear` (+ new `loaded`), the cannon triggers through new
  `createMatchEffects.stageStart/stageAdvance/stageEnd` (no lightning, footprints or world emitters), `hud.stageFeedback/
clearFeedback`, and `effects.renderRandom` (new `Random.state()`); nothing touches `audio.ts`. Networked `matchNet.connect` moved
  into `scene.activate` (once), after the warm-up and its GPU wait; `WARM_UP_LIMIT_MS` 5 s to 8 s (spec "The stage").
  Checks: `bun test` of warm-up, warm-up-stage, scene.compose, effect-triggers, random, hud, driver: 217 pass, 0 fail (the
  spectator-view and weapon-presentation failures fail the same way in the main tree: no DOM, no `work/scripts`); `tsc --noEmit`
  clean for `src/`; eslint clean on the edited files; doc-links check PASS. Done-when 1-4 and 6 pinned by those tests and the spec.
  Done-when 5 (real GPU): `bun e2e/warm-up-measurement.ts stage` from `apps/game` gave `FAIL t503 stage new_pipelines=56
recreations=0 warm=0`. Cause: the oracle opens the page with `clock=manual` (line 227), and `warmUpMatch` returns at once for
  the manual clock (unchanged T-393 rule), so the stage never ran (`warm=0`). I did not change that rule (every manual-clock
  e2e would start drawing warm-up frames). Needs the oracle worker or the owner: run the scripted combat without
  `clock=manual`, or decide that the stage runs under the manual clock too. Not ticked.
- **claude-sonnet-5-5 medium (attempt 1, follow-up):** Orchestrator asked the stage to run under `clock=manual` too:
  `warmUpMatch` now takes the stage-only path when there is no snapshot or the clock is manual (test updated). Found and fixed a
  leftover: `driver.clear()` did not drop the row's plates and labels, so the teardown now places an empty snapshot first. Each
  stage frame also calls `hud.render(snapshot)` (plates, feedback, radar). Tests (warm-up, warm-up-stage, scene.compose) 83 pass,
  tsc and eslint clean. Oracle after this: `FAIL t503 stage new_pipelines=6 recreations=7 warm=60 total=73` (was 56, warm=0).
  The 6 late pipelines are all HUD-overlay draws into an `rgba8unorm` target with no depth (5 alpha-blended, cull none, labels
  `MeshBasicNodeMaterial_30`; 1 unblended, cull back, `_31`): the nameplate glyph and bar meshes, `HYPOTHESIS`; the stage frames
  draw `plates.warm` and `hud.render` and it did not close them, cause not found. In these runs `weapons_fired` was `none` or one
  weapon, `kills=0`, `feedback=none`, so the oracle's scripted combat does not reliably fire (oracle side). Done-when 5 stays open.

- **main loop, claude-opus-5-5 (attempt 2, 2026-11-28):** A diagnostic copy of the harness (deleted after use) printed the
  call stacks of the 6 late pipelines: none were HUD overlays. All came from `world/projected-shadow-view.ts`
  (`renderBitmap`, `prepareSlot`, the blur `QuadMesh`) through `matchWorld.finish()` in the frame's `draw`, which the
  stage frame never called. The stage frame in `scene.ts` now calls `matchWorld.finish()` before the HUD and the stack.
  Oracle `bun e2e/warm-up-measurement.ts stage` (real GPU, `work/t503-stage-v4.log`): `PASS t503 stage new_pipelines=0
recreations=12 warm=66 total=78`. Unit tests: warm-up, warm-up-stage and scene.compose give 83 pass, 0 fail. Coverage gap
  in the oracle's combat: `weapons_fired=none` (all three explosions seen), `kills=0`, `feedback=none` (`damaged=2`). Deaths and
  heal or damage feedback are staged and pinned only by `warm-up-stage.test.ts`, not seen in real-GPU combat.

- **validator (claude-opus-5-5), 2026-11-28: FAIL (Done-when 5 only).** Unit tests re-run (warm-up, warm-up-stage,
  scene.compose, effect-triggers, random): 139 pass, 0 fail. Done-when 1-4 and 6 hold: the row (`warm-up-stage.ts:98-232`),
  the `finally` teardown (feedback, `stageEnd`, random restore, empty place, `driver.clear`, camera, `warm-up-stage.ts:332-340`),
  no `audio.ts` path, `connectNet` run once in `activate` (`scene.ts:1343-1346`); the observer path (`scene.ts:282`) and
  reconnects do not go through it. No frame-path allocation added (stage code runs only in `warmUp`); Covers updated.
  Oracle re-run (real GPU, nvidia/ampere, muted, `high=false`): `PASS t503 stage new_pipelines=0 recreations=12 warm=66
total=78 bots=Bot02Shape,Bot01Shape weapons_fired=none explosions=SingleCannon,DualCannon,LightRocketLauncher kills=0
destroyed=0 care_packages=2 feedback=none`. Blocking gap: the oracle is vacuous for deaths and heal or damage feedback.
  `e2e/warm-up-measurement.ts:397` passes on `newPipelines.length === 0` alone and ignores its own `covered` check
  (`:310-316`). In 500 steps it saw no `killed` or `destroyed` and no `combatFeedback`, so the bot blow-up and the feedback
  labels never drew after `scene:ready`. `weapons_fired=none` even though 3 explosions were seen points to a broken counter
  (`:303`). Done-when 5 names "kills a bot ... and heals". The unit tests show these events are staged; they do not show the
  late pipelines match. Fix (oracle worker): make the combat reach a kill and a feedback (more shots, low-HP bots or a
  scenario command), and FAIL when `covered` is false.

- **oracle worker, gemini-4-neon low (2026-11-28):** Fixed `apps/game/e2e/warm-up-measurement.ts` (`stage` mode): opened
  as `&type=sandbox&bots=2` so `window.botzin.sim` is active, drained `window.botzin.net.events()` so intermediate-tick
  `shotFired` events are not missed across `advance(96)`, drove `BoobyTrap` + `HealthPack` via `sim.spawnItemNear` and
  `sim.kill` + `sim.destroy` after all three roster weapons fired and exploded, and gated the verdict on full coverage
  (reporting `missing=...` on coverage failure). Typecheck and eslint clean; real-GPU run (`work/t503-stage-v5.log`,
  nvidia/ampere, muted, `high=false`): `PASS t503 stage new_pipelines=0 recreations=11 warm=66 total=77
bots=Bot02Shape,Bot01Shape weapons_fired=SingleCannon,DualCannon,LightRocketLauncher
explosions=SingleCannon,DualCannon,LightRocketLauncher kills=2 destroyed=2 care_packages=3
feedback=damage,boobyTrap,healthPack,heal`.
- **orchestrator close (claude-opus-5-5, 2026-11-28):** The validator's one blocking finding (a vacuous oracle) is fixed by
  the oracle worker; the implementation is unchanged since the validator's pass on Done-when 1-4 and 6. Real-GPU run
  `work/t503-stage-v5.log` (nvidia/ampere): `PASS t503 stage new_pipelines=0 recreations=11 warm=66 total=77
weapons_fired=SingleCannon,DualCannon,LightRocketLauncher kills=2 destroyed=2 care_packages=3
feedback=damage,boobyTrap,healthPack,heal`. The mode now FAILs on missing coverage (`missing=...`) as well as on a late pipeline.
