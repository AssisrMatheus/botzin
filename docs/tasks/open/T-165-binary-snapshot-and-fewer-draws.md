# T-165: A fixed binary sim snapshot and fewer draw calls (post-MVP)

- **Goal:** G1, G3
- **Agent:** re-architect
- **Oracle:** PASS when the per-drawn-frame allocation in a dev-server match falls from about 113-119 KB to a bound the orchestrator sets from the measurement (target: the 1 MB/s at 240 Hz that the owner first asked for, about 4 KB per frame), with what is drawn unchanged (Classic 10/10 without a re-bless), every sim value and hash unchanged, and `test:e2e`, `test:e2e:mvp` 7/7 and the completion line passing.
- **Attempts:** 0/3
- **Depends on:** T-158

## Objective

Post-MVP (not in the MVP stop condition since 2026-11-08): replace the per-tick msgpack snapshot at the WASM boundary with a fixed binary layout read in place, and cut three.js r186 per-draw work by drawing fewer objects (merged or instanced statics, fewer passes), per T-158's attempt 3 findings.

## Done when

- [ ] The oracle passes

## Notes / evidence

- T-158 attempt 3: 113 KB per drawn frame, about 97 KB inside three r186's own per-draw work (37 draws, 8 render passes; lights cache key per render call, a string key per texture binding), the snapshot about 0.5 MB/s.

## Questions

## Attempt log
