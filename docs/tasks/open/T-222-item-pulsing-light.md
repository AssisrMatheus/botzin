# T-222: Field items' pulsing red light, if the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the original's binary shows, with cited addresses, whether an `Item` whose datablock sets
  `lightType = "PulsingLight"` registers a light that the client draws (stock TGE `Item::registerLights`,
  `vendor/tge14/$HWNDPARENT/engine/game/item.cc:255-273`, checked against Botzin's binary and the Lighting Pack's light
  manager), and what that light lights (terrain, shapes, interiors) and with which falloff; and (2) if it does, the port
  draws it on Classic from the datablock values (`lightColor`, `lightRadius`, `LightTime`, pulse
  `0.5 + 0.5 sin(pi t / lightTime)`), with a unit or parity test on those values, each cited; or, if it does not, the
  finding is recorded in `docs/research/` and `modern-rendering/emissives.md` marks the light Modern only. Classic 10/10,
  `test:e2e`, `test:e2e:mvp` 7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 0/3
- **Depends on:** —

## Objective

The pickups light their surroundings on Classic exactly when, and as, the original does.

## Done when

- [ ] Binary evidence: the item light is drawn by the original, or not (cited addresses)
- [ ] If drawn: ported from the datablock, with tests; if not: recorded as Modern only
- [ ] Suites pass (orchestrator)

## Notes / evidence

- Owner (2026-11-11, answering `modern-rendering/emissives.md` question 5): "IF the original glow in the original
  engine, then yes, if not, modern only".
- Data: `BoobyTrap`, `DoubleDamage`, `HealthPack` set `lightType = "PulsingLight"`, `lightColor 1.0 0.0 0.0`,
  `lightRadius 3`, `LightTime 500` (`script:server/item.cs:185-188`, `:253`, `:287`). The shape `itempack_g2` has no
  self-illuminated material. No code in `apps/game/src` reads `lightType` today.
- Evidence order: decompiled code and data first; a memory read or one capture of the original only if the code cannot
  answer whether the light reaches the frame (no Proton launch without the owner's approval; reuse frames under `work/*/`
  that show an item near the ground first).

## Questions

## Attempt log
