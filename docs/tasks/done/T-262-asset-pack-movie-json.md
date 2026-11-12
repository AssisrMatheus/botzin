# T-262: `asset-pack build` writes each mission's movie JSON

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `asset-pack build --mission <stem>` writes `data/movies/<name>.json` for every `Movie` the mission
  places (the same output as `asset-headers movie`, byte-identical for `dirigible2`, `dirigible4`, `dirigible5`,
  `dirigible7`), so `?map=<stem>` needs no manual step; a fresh-folder build of the nine terrain missions passes.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

T-232, T-233 and T-234 each ran `asset-headers movie` by hand after `?map=` failed with a 404 on the movie JSON.

## Done when

- [x] Build writes the movie JSON
- [x] Byte-identical to `asset-headers movie`; fresh build passes

## Notes / evidence

- `tooling/index.md` (asset-headers `movie`); T-110.
- 2026-11-12 (orchestrator): folded into T-264 (asset-pack work together); this task closes with T-264.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

Done with T-264 (see its attempt 1): `asset-pack build` writes `data/movies/<name>.json` by running `asset-headers movie` itself. `cmp` equal to a
hand run for dirigible2/4/5/7; fresh-folder build of the eight terrain missions plus world_1 PASS (`work/t-264/fresh.log`).

### Validation (re-architect Opus, 2026-11-12)

**PASS.** Fresh-folder build of the nine terrain missions (`work/t-264-val/fresh.log`, heavy lock): `PASS asset-pack ... movie 8 ... 0 waiting`,
every placed `Movie` written to `data/movies/<name>.json`. A separate `asset-headers movie` run on `work/assets/data/movies/<n>.mv` into
`work/t-264-val/hand/` is `cmp`-identical for dirigible2, dirigible4, dirigible5 and dirigible7 (`IDENTICAL` lines in `fresh.log`).
The `?map=metalworld_2` and `?map=deadcolony` starts loaded dirigible5 and dirigible6 with no manual step and no 404 (page errors `[]`).
