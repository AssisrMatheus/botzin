# T-248: Particle datablock values quantised as the client holds them

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when one shared packing step, cited from the binary's `ParticleData` / `ParticleEmitterData`
  pack/unpack, applies the client-side quantisation (colours 7-bit truncated, sizes 14-bit, times 8-bit, gravity 12-bit;
  theta/phi rounded, as the binary does) to both the world emitters (T-225) and the SingleCannon effects (T-154/T-172);
  unit tests pin named values (alpha 0.1 -> 0.0945, 0.25 -> 0.244) from the cited rule; `research/world-emitters.md`
  is corrected (the "under 1%" claim, `clientLifetime`'s swapped pack addresses); Classic 10/10, moved frames viewed.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

The T-225 validator (2026-11-11) found the port uses the server-side datablock values where the client sees packed
ones; colours differ by up to 5.5%.

## Done when

- [ ] Pack rules cited from the binary
- [ ] One shared quantisation step for world emitters and weapon effects
- [ ] Unit tests on named values; research note corrected
- [ ] Classic 10/10

## Notes / evidence

- T-225 validation entry (`tasks/done/T-225-particle-emitter-nodes.md`), `work/t-225-val/quant.log`.
- T-266 launch (2026-11-12, `work/t-229/provenance.md` "T-266"): the original's client holds swampSmoke grey 0.496 and
  alpha keys 0.0866, 0.0709 (7-bit quantised) where the port uses 0.5, 0.1, 0.08 - measured values for this task's test.

## Questions

## Attempt log
