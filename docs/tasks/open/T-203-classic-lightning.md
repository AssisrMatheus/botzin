# T-203: `Lightning` (LightningStorm) strikes on swamp and deadcolony, Classic

- **Goal:** G1 (renderer) and G2 (recovered game modules)
- **Agent:** re-analyst
- **Oracle:** see "Done when"; parity tests against values from the original's code, plus a frame check viewed by eye
- **Attempts:** 0/3
- **Depends on:** swamp and deadcolony loading in the port (no task yet; file one first if this task needs a live
  frame), T-196 (the precipitation pattern for a stock Torque weather object), T-086 (wind)

## Objective

Reproduce the original's lightning on Classic, from its code and data: the server's strike schedule and targeting,
whatever a strike does to the game, the bolt and flash as the original draws them, and the thunder. Owner,
2026-11-10: "some maps have lightning strikes, the goal is to: reproduce them on classic; improve their look and
modernize them on modern". The Modern look follows these strikes (`docs/modern-rendering/time-of-day-weather.md`,
"Thunder and lightning") and is a later task.

## Done when

- [ ] Stock check written down: Botzin's `Lightning` and `LightningData` compared with stock Torque
      (`vendor/tge14/$HWNDPARENT/engine/game/fx/lightning.cc`, `.h`; and the closest Marble Blast source), with the
      binary's addresses for the strike schedule, target choice, damage or script callback, the bolt build and the
      render. Every difference from stock cited (`bin:0x...`). No stock code copied.
- [ ] **What a strike does to the game, decided from code:** whether a strike damages or pushes anything
      (`chanceToHitTarget = "1"`; the scripts define no `LightningData` damage callback, and `player.cs:1027`
      `applyDamage` is the only damage entry, so it is `HYPOTHESIS` that strikes are cosmetic until the binary says
      so). If they affect the game, the strike logic goes into the Rust simulation, with its random draws from the
      match seed (INV-NET-002) and parity tests on the original's values; if not, it is presentation driven by the
      sim's seed and clock so both peers see the same strikes.
- [ ] Strike timing matches the original's code for `strikesPerMinute = "5"`, `strikeRadius`, `boltStartRadius` and
      the object's box (`swamp.mis:1430-1444`, `deadcolony.mis:577-591`): a test over a seeded run against the
      decompiled rule.
- [ ] Render: the bolt from `strikeTextures` (`lightning.dml`), `strikeWidth`, `color` and `fadeColor`, `useFog`, and
      the flash, ported in TSL with the citations; a frame viewed by eye against a capture of the original (reuse
      frames under `work/*/` first; Proton capture under `work/.proton.lock` only if none shows a strike). Visual parity
      at 95% (`docs/architecture/validation.md`).
- [ ] Thunder: `ThunderCrash1Sound` to `4` (`server/environment.cs:21-48`) chosen and delayed as the original does
      (distance / 330 m/s, `lightning.cc:534` stock; confirm in the binary).
- [ ] Levers for the look values; memory and pools return to baseline after a match restart; the completion line
      passes: `pnpm lint && pnpm format && pnpm typecheck && pnpm test`.

## Notes / evidence

- Mission data: `swamp.mis:1430` and `deadcolony.mis:577`, `new Lightning(LightBoltz)` with `dataBlock =
"LightningStorm"`, `strikesPerMinute = "5"`, `strikeWidth = "0.5"`, `strikeRadius = "30"`, `chanceToHitTarget =
"1"`, `boltStartRadius = "20"`, `useFog = "1"`; swamp's box `scale = "500 500 800"` at z 387.7, deadcolony's
  `"400 400 800"` at z 320.3 (`work/scripts/embedded/base/data/missions/`).
- Datablock: `server/environment.cs:41`, `LightningData(LightningStorm)`, one strike texture and four thunder
  sounds.
- Stock also has `weatherLightning.cpp` beside `lightning.cc`; check which one Botzin's binary carries.
- Modern side: `docs/modern-rendering/time-of-day-weather.md`, sections on weather and lightning (the flash map, the
  light buffer, the WCAG flash cap; "Reduce flashing" is off by default, owner 2026-11-10).

## Questions

## Attempt log
