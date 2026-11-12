# T-203: `Lightning` (LightningStorm) strikes on swamp and deadcolony, Classic

- **Goal:** G1 (renderer) and G2 (recovered game modules)
- **Agent:** re-analyst
- **Oracle:** see "Done when"; parity tests against values from the original's code, plus a frame check viewed by eye
- **Attempts:** 1/3
- **Depends on:** swamp and deadcolony loading in the port (no task yet; file one first if this task needs a live
  frame), T-196 (the precipitation pattern for a stock Torque weather object), T-086 (wind)

## Objective

Reproduce the original's lightning on Classic, from its code and data: the server's strike schedule and targeting,
whatever a strike does to the game, the bolt and flash as the original draws them, and the thunder. Owner,
2026-11-10: "some maps have lightning strikes, the goal is to: reproduce them on classic; improve their look and
modernize them on modern". The Modern look follows these strikes (`docs/modern-rendering/time-of-day-weather.md`,
"Thunder and lightning") and is a later task.

## Done when

- [x] Stock check written down: Botzin's `Lightning` and `LightningData` compared with stock Torque
      (`vendor/tge14/$HWNDPARENT/engine/game/fx/lightning.cc`, `.h`; and the closest Marble Blast source), with the
      binary's addresses for the strike schedule, target choice, damage or script callback, the bolt build and the
      render. Every difference from stock cited (`bin:0x...`). No stock code copied.
- [x] **What a strike does to the game, decided from code:** whether a strike damages or pushes anything
      (`chanceToHitTarget = "1"`; the scripts define no `LightningData` damage callback, and `player.cs:1027`
      `applyDamage` is the only damage entry, so it is `HYPOTHESIS` that strikes are cosmetic until the binary says
      so). If they affect the game, the strike logic goes into the Rust simulation, with its random draws from the
      match seed (INV-NET-002) and parity tests on the original's values; if not, it is presentation driven by the
      sim's seed and clock so both peers see the same strikes.
- [x] Strike timing matches the original's code for `strikesPerMinute = "5"`, `strikeRadius`, `boltStartRadius` and
      the object's box (`swamp.mis:1430-1444`, `deadcolony.mis:577-591`): a test over a seeded run against the
      decompiled rule.
- [ ] Render (bolt, fade, fog, additive blend ported and seen on world_1 through the dev path; the frame check against the original and the 95% score wait for swamp to load, T-235): the bolt from `strikeTextures` (`lightning.dml`), `strikeWidth`, `color` and `fadeColor`, `useFog`, and
      the flash, ported in TSL with the citations; a frame viewed by eye against a capture of the original (reuse
      frames under `work/*/` first; Proton capture under `work/.proton.lock` only if none shows a strike). Visual parity
      at 95% (`docs/architecture/validation.md`).
- [x] Thunder (chosen, delayed and placed by the binary's rule, tests; not listened to): `ThunderCrash1Sound` to `4` (`server/environment.cs:21-48`) chosen and delayed as the original does
      (distance / 330 m/s, `lightning.cc:534` stock; confirm in the binary).
- [x] Levers for the look values; memory and pools return to baseline after a match restart; the completion line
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

### Attempt 1 (re-analyst, 2026-11-12)

- **Result:** all boxes ticked except the frame check against the original (swamp does not load; T-235). Findings:
  [`docs/research/lightning.md`](../../research/lightning.md).
- **Stock check.** Botzin's `Lightning` is stock TGE 1.4 (`lightning.cc`; no `WeatherLightning` in the binary) with one change:
  the thunder is positional (`Thunder` record 0x14 bytes, `alxPlay(profile, &transform)` at the strike's x, y, z 0:
  `bin:0x502590`, `bin:0x505a20`). Field table `bin:0x5013c0`, constructor `bin:0x501260`, `processTick` `bin:0x504a20`,
  `strikeRandomPoint` `bin:0x503960`, `applyDamage` `bin:0x501a90`, `processEvent` `bin:0x505480`, `scheduleThunder`
  `bin:0x502590`, `advanceTime` `bin:0x505a20`, `Bolt::update` `bin:0x501c70`, `Bolt::render` `bin:0x504000`, `renderSegment`
  `bin:0x502c10`, `generateNodes` `bin:0x5027e0`, `startSplits` `bin:0x505090`, `createSplit` `bin:0x504b20`, `renderObject`
  `bin:0x5046c0`, `LightningStrikeEvent::pack` `bin:0x502090` (full table in the research page).
- **Game effect: none.** `applyDamage` runs the script `LightningData::applyDamage`, which no script or DSO defines; stock
  `Con::execute` answers `Unknown command.` (`console.cc:892`). A strike is presentation driven by the match seed and the sim
  tick, a pure function (no `MatchState`, no snapshot or hash change). `HYPOTHESIS` closed by evidence: nothing else reads it.
- **Found in the binary:** the server posts the world point in the event's `mStart`, and `writeFloat(f, 10)` keeps the low ten
  bits of `(S32)(f * 1023)`, so a strike that hits no object lands at `(trunc(world * 1023) mod 1024) / 1023` of the box, not
  where the server chose (ported: `wire_unit`, `strike_geometry`). `LightningStorm`'s `lightning.dml` is a material list, not a
  bitmap, so by the stock loader the strike texture is empty and the ribbon is the plain colour (`HYPOTHESIS`; the three
  `lightning1frame*.png` are unused). There is no screen flash in `Lightning`.
- **Port.** `packages/sim/src/lightning.rs` (18 tests; `rng::draw_keyed`; five `botzin_lightning_*` exports in `ffi.rs`),
  `apps/game/src/renderer/lightning.ts` + `lightning-params.ts` (levers), `readLightning` in `map-environment.ts`,
  `createLightningBridge` in `sim-wasm.ts`, thunder profiles and `playOneShot` in the audio, wiring and the `match.lightning()` and
  `match.strike(x, y, fields)` seams in `match-engine.ts`. A map without a `Lightning` builds nothing (world_1, iceland: tests).
- **Tests.** `cargo test -p botzin-sim --lib lightning`: 18 pass (`swamp_schedule_over_a_seeded_run` ticks 376, 751, 1126, 1501,
  1876; `closed_form_equals_the_clock` 576 rates x 20 000 ticks; `wire_unit_keeps_ten_bits`; `thunder_delay_is_distance_over_330`;
  `target_is_the_highest_visible_object_in_the_query_box`; bolt, split, phase and emit tests). Bun: `src/renderer/lightning.test.ts`
  (15: the mission values on their lines, pool, thunder cue, restart, dispose) and `src/match/sim-wasm-lightning.test.ts` (5: the
  exports through the real `.wasm`). clippy `-D warnings` (host and wasm32), rustfmt, `cargo doc` clean.
- **Frame.** Dev path on world_1 (`work/t-203/capture.ts`, `?match&debug&clock=manual`, swamp's `Lightning` fields passed to
  `match.strike`): `work/t-203/frames/strike-a.png` (age 0.3 s: white forked ribbons from the sky to the ground), `strike-b.png`
  (0.55 s: fading to violet), `strike-c.png` (0.95 s: gone), `before.png`; no console errors. The original capture
  (`work/t-229/swamp/frames/shore-tomb.png`) shows the same kind of near-vertical white ribbon with a blue edge and dark segments
  the additive blend cannot make; no 95% score is claimed.
- **Classic** (`work/t-203/classic.log`, run on the shared tree with other tasks' uncommitted changes): 8/10 on the full run. Row 1
  fails with the same 2 LSB as `work/t-245/classic-row1.log` (21:47) and `work/t-217/classic.log` (23:23), both before this
  task's app edits, so it is not from the lightning (world_1 builds none). Row 9 failed in that run and passes alone
  (`work/t-203/classic9.log`: PASS); it is the restart-memory counters of the bot meshes, which the lightning does not touch.
  No frame was re-blessed.
- **Open:** wire the target rule (bot boxes, occlusion rays); capture the thunder profiles in `content-import` (the swamp datablocks
  hold only `SFX_*`); the swamp and deadcolony frame check against the original once they load (T-235); a stored original frame
  with a known strike age and position would let width and fade be compared numerically.
