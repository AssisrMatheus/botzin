# T-065: Weapon image states drive bot animations

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** the renderer maps each bot's snapshot image state to the original's animation sequences (`shot*root`, `shot*look`, cited from the scripts or DTS sequence names) and plays them in the converted glTF; an agent-browser test asserts the active clip per state across a scripted shot
- **Attempts:** 1/3
- **Depends on:** T-059 (done)

## Objective

T-059 follow-up. Details: `work/t-059-mail.md`, `docs/tasks/done/T-059-local-vertical-slice.md`.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** read the original's animation wiring. `Player::setItemAnim` (`script:base/server/player.cs:1506-1513`) sets
  root `shot<itemType>root` and arm `shot<itemType>look` once when a weapon is equipped (`equipItem`, `:1445`); the image state
  machine plays `stateSequence` on the weapon's own shape (`singlecannon.cs:258-295`, stock `shapeImage.cc:1591-1615`: restart on
  entry, `timeScale = duration / timeout`, no sequence keeps the clip). So the mapping has two threads, not one: body (per weapon)
  and image (per state). Built `image-animation.ts` (data table of all 29 weapons: `itemType`, shape folder, per-state sequences;
  pure step function; 8 bun tests), `bot-animator.ts` (root loop, paused additive arm scrubbed by pitch, weapon mounted on
  `Mount0`, image clip with scaled time), `match.clips()` seam, and `e2e/animation.ts` (steps 32 ms per tick across one scripted
  SingleCannon shot and asserts the clips per state).
- **Oracle:** PASS for what the default dev server can serve: `pnpm --filter @botzin/game test:e2e` ends `ok [dev] animation: ...`
  (body `shotrifleroot`/`shotriflelook` in every state; image sequence per state activate -> `Activate`, ready/power/startFire keep
  it, fire -> `Fire`, reload -> `Reload`; 5 new checks). The clip on the weapon shape is asserted only when `weapons: true`; that
  route is not in `astro.config.mjs` (outside my write list, `docs/mail/T-065.md`). With a temporary config serving it the same
  test passed with `imageClip` `activate`/`fire`/`reload` and scales 2.67/1.67/1.25, console empty.
- **Learned:** the task text assumed `shot*root`/`shot*look` change per image state; they do not. `player.glb` has no
  `shotrangedroot` (3 `ranged` weapons). The `look` arm clips are `blend` deltas; played additive, the bot looked intact in one screenshot.
- **Next:** add the weapon route to `astro.config.mjs` (mail), then the e2e's fourth check asserts the clip on the weapon shape.

### Review: 2026-10-30, orchestrator (pending)

- The 5 new animation checks and 58 unit tests pass; the full e2e fails only the stand-on-terrain check, caused by
  T-064's statics in the sim (a bot on a platform); T-064 updates that check. Weapon-shape clip asserts need a dev route
  in `apps/game/astro.config.mjs`; the worker gets that file after T-064 lands, then the full oracle is re-run.

### Review fix: 2026-10-30, re-analyst (Sonnet)

- **Tried:** with the orchestrator's permission, added the `/__dev/weapons/<name>/weapon.glb` route (allow-list
  `^/weapons/(\w+)/weapon\.glb$`) and `weapons: existsSync(...)` to the manifest in `apps/game/astro.config.mjs`, keeping T-064's
  `/__dev/shapes/` route; rebuilt the sim wasm (`pnpm --filter @botzin/sim build`).
- **Oracle:** PASS. `pnpm --filter @botzin/game test:e2e` prints `PASS game e2e`, including `[dev] animation: the weapon shape plays
the clip of each entered state (weapon.glb), scaled duration / timeout: wrong []; scaled true`; `bun test` in apps/game 62 pass.
- **Next:** none for the oracle.

### Review: 2026-10-30, orchestrator (close)

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/game test:e2e` → `PASS game e2e`, incl. the weapon shape playing the
  clip of each entered state with duration/timeout scaling; `apps/game` `bun test` 62 pass. Mapping (body threads
  `shot<itemType>root/look`, image states activate/fire/reload/noammo) is a cited data table for all 29 weapons.
