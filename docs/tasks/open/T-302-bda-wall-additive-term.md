# T-302: deadcolony's bda walls carry the original's additive term near the camera

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the source of an additive term on `bda.dif`'s walls at deadcolony `bda-spawn` (about +13 luma
  near the camera, fading with distance; the original's wall pixels regress on the port's with slope 0.94 to 1.00 and
  offsets +13.0, +12.2, +9.2, contrast unchanged) is found in the original's code (cited: candidates a second additive
  pass, the fog-coordinate texenv `bin:0x599660`, or a light added after the texture), ported with a unit test, and
  cells 126-131, 147-150 and 168-169 pass the cell rule with the bot masked; other interior frames not worse; Classic
  10/10.
- **Attempts:** 0/3
- **Depends on:** T-287

## Objective

Split out of T-287 (2026-11-12): the port's interior haze equals the original's, so the remaining wall gap is not haze.
It is additive, not a multiplicative lighting factor (T-287 attempt 2's "x2.2" reading was wrong; validator regression).

## Done when

- [ ] Source cited
- [ ] Port and test
- [ ] Wall cells pass

## Notes / evidence

- T-287's debug hooks (`window.__interiorFog()`, `__interiorFogShow`, `?interiorhazeonly`, dev only) isolate the haze.
- The Proton read of `w`: `work/t-287/original/run/`.

## Questions

## Attempt log
