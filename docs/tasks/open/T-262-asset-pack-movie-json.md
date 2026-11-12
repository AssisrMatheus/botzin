# T-262: `asset-pack build` writes each mission's movie JSON

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `asset-pack build --mission <stem>` writes `data/movies/<name>.json` for every `Movie` the mission
  places (the same output as `asset-headers movie`, byte-identical for `dirigible2`, `dirigible4`, `dirigible5`,
  `dirigible7`), so `?map=<stem>` needs no manual step; a fresh-folder build of the nine terrain missions passes.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

T-232, T-233 and T-234 each ran `asset-headers movie` by hand after `?map=` failed with a 404 on the movie JSON.

## Done when

- [ ] Build writes the movie JSON
- [ ] Byte-identical to `asset-headers movie`; fresh build passes

## Notes / evidence

- `tooling/index.md` (asset-headers `movie`); T-110.
- 2026-11-12 (orchestrator): folded into T-264 (asset-pack work together); this task closes with T-264.

## Questions

## Attempt log
