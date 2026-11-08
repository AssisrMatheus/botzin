# T-150 SingleCannon effects (re-analyst), 2026-11-07

T-150 attempt 1 (not committed; the task file is still in `docs/tasks/open/`, move it to `done/`).

- What exists: `apps/game/src/effects/` (datablocks generated from the decompiled scripts and re-checked by a test; the explosion, debris, splash and shake rules; one GPU particle layer per emitter datablock over the Rust emitters; the projectile, shockwave and debris shapes), wired in `renderer/match-engine.ts` (`loadSingleCannonEffects`, `onTick`, `advance`, `render`, `applyShake`). Evidence and every value: `docs/research/singlecannon-effects.md`.
- Sim: `GameEvent::Explosion.normal` and the new `GameEvent::WeaponEquipped` (cargo tests added, 228 sim tests and the golden hash unchanged). Rebuilt `packages/sim/dist` and `packages/movie/dist`.
- The Rust emitters gained `burst`, `restart` and an oriented record (`packages/movie`); the dev server serves `/__dev/particles/*` and the projectile and debris shapes.
- Classic row 1 re-blessed (reason: the shot frame now draws `projectile.dts` with its light and trail instead of the orange ball; the tick-0 frame is unchanged, delta 0). Row 9 (restart memory) is the known flake: it failed twice and passed on rerun, the extra entity is a field item that appeared while the settle loop was still waiting on `calls`.
- Two e2e edits beyond the new check, both forced by the task: `e2e/audio.ts` counts `weaponEquipped` as a sounding event (the scripted tray press now plays `weapon_switch`), `e2e/materials.ts` lists the new unfogged particle and splash meshes as environment owners, as T-110 did for the smoke.
- Uncertain (`HYPOTHESIS`, all in the research page): the light's intensity (lever `effects.lightGain`), the debris spin's Euler order, that the control object is the followed bot for the shake, the white quads of the splash emitter with no texture, `pointInWater` as the water test. A look comparison with the original was not made (code first).
- Next: T-142 (the remaining sounds), then look at a real capture of an explosion beside the original's if a visual task asks for it.
