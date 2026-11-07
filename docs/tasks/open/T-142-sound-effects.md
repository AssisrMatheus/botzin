# T-142: All MVP sound effects

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `docs/research/sounds.md` lists every sound the MVP map, bot, weapon, HUD and match flow can play (AudioProfile and AudioDescription datablocks and every `play*`/`serverPlay*`/`alxPlay` call in `work/scripts/decompiled/base/`, with the event that triggers each, volume, 3D or 2D, looping), cited; (2) every listed sound plays on its event in the port (`apps/game/src/audio/`), converted to Ogg by a repeatable tool under `tooling/` (INV-ASSETS-001) or the existing pipeline, with 3D sounds positioned on the emitter; (3) a unit test maps each sim event to its sound and parameters from the table; (4) in the dev app, an `agent-browser` run with a recording audio-graph hook lists the sounds played over a scripted local exchange (one shot, hit, death, turn change) and every expected one appears; (5) the completion line passes.
- **Attempts:** 0/3
- **Depends on:** T-060

## Objective

Every sound effect the original plays for the MVP's map, bot, weapon, HUD and match events plays in the port.

## Done when

- [ ] Every oracle item passes

## Notes / evidence

- **Scope split (orchestrator, 2026-11-07):** SingleCannon's own sounds (fire, explosion, `weapon_switch` on equip) are implemented by T-150. This task still lists them in `sounds.md`, cites T-150 for their implementation, and covers every other MVP sound.

MVP push (owner, 2026-11-07): one map, one bot, one weapon, Classic preset, plays and sounds like the original,
roughly similar UI, no lobby. Validate from the code (AGENTS.md); a played browser match only as the final milestone.

Also (orchestrator, 2026-11-07, from T-141): T-141 copied the HUD images by hand (commands in its Attempt log). The
repeatable asset tool this task uses or extends (`tooling/asset-pack` if it fits) must also produce those HUD images,
per INV-ASSETS-001, and the dev route must serve its output.

## Questions

## Attempt log
