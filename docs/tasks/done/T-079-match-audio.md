# T-079: Match audio (Ogg sounds from the original's audio profiles)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `apps/game` plays the original's sounds for the MVP events (weapon fire, projectile flight loop if any, explosion, damage/death, turn change), chosen from the decompiled `AudioProfile`/datablock references (cited) and loaded as the converted Ogg files from `work/converted/` in dev; positional where the original's profile is 3D; triggered only from snapshot events (no game rule in TS, INV-STRUCTURE-005); an agent-browser test with a Web Audio spy asserts each event starts the cited sound, and the console is empty
- **Attempts:** 1/3
- **Depends on:** T-060 (done), T-077 (done)

## Objective

MVP goal 5 includes sounds; none play yet.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** `apps/game/src/audio/` (cited table, listener, Web Audio player with PannerNode), one call in `match-engine.ts` `onTick` and `dispose`,
  a dev route `/__dev/sound/<dir>/<name>.ogg` in `astro.config.mjs`, unit tests with a fake `AudioContext`, and `e2e/audio.ts` (Web Audio spy,
  expected buffers decoded by the test). Spec: `docs/specs/game/shell.md` "Audio".
- **Oracle:** `pnpm --filter @botzin/game test:e2e` and `bun test`: PASS. The audio lines: shotFired 1/1 (singlecannon_firing.ogg, AudioClose3d 10/30),
  explosion 1/1 (singlecannon_explosion.ogg, AudioDefault3d 20/60), clockWarning 1/1 (gui/timeout.ogg, 2D), 3 starts for 3 sounding events, console empty.
- **Learned:** the original has no turn-change, damage or flight sound: `playPain` and `playDeathCry` name `PainCrySound` and `DeathCrySound`, which no
  script defines; the kill plays `PlayerExplosionSound` 1000 ms later; the clock warning is the 2D `gui/timeout.ogg`, which the asset pack lacks. TGE zeroes a 3D source
  beyond `maxDistance` (`alxUpdateMaxDistance`), which Web Audio's inverse model does not, so a gain node does.
- **Next:** none for the oracle. Open: ambient `AudioEmitter` loops and the bgm track, a kill in the browser test, the camera's real position as listener.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/game test:e2e` → `PASS game e2e` with the audio checks (shotFired →
  `singlecannon_firing.ogg` 3D AudioClose3d; explosion → `singlecannon_explosion.ogg` 3D AudioDefault3d; clock warning
  → `gui/timeout.ogg` 2D); `apps/game` `bun test` 74 pass. Damage and turn change are silent in the original (the named
  `PainCrySound`/`DeathCrySound` are never defined); `killed` covered by unit test. Ambient loops and BGM: T-080.
