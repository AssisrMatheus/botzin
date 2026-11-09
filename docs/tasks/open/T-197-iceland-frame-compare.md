# T-197: Frame of the port on `iceland` beside the original at 95%

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when a port frame on `iceland` and the capture of the original from the same camera are viewed side by side and agree at 95% (`docs/architecture/validation.md`), with the camera and state named, and T-185's footprint look is checked on it; orchestrator runs the suites.
- **Attempts:** 0/3
- **Depends on:** T-193, T-194, T-195 (T-196 optional)

## Objective

Prove the snow map looks like the original, so footprints can be judged on it.

## Done when

- [ ] The oracle passes
- [ ] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- Reuse the T-185 capture worker's frames under `work/`; do not launch Proton.
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log
