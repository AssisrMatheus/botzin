# T-240: `asset-pack build` passes into a fresh output folder

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `asset-pack build --mission <stem>` into an empty output folder ends `PASS` for every terrain
  mission whose assets are all convertible (rows waiting on T-012 reported as `waiting`, not as failures), the shape
  check verifies exactly the shapes the pack converted, and the output for `world_1` and `iceland` is byte-identical to
  today's.
- **Attempts:** 0/3
- **Depends on:** T-224

## Objective

Limit the build's shape verification to the shapes the pack lists, so a clean build can pass. Found by the T-224
validator (`research/content-pipeline-every-mission.md`).

## Done when

- [ ] `dts-to-gltf verify` step checks only listed shapes and their `.dsq` merges
- [ ] Fresh-folder build PASS on the nine terrain missions (DIF rows `waiting`)
- [ ] `world_1` and `iceland` output unchanged

## Notes / evidence

- Today a fresh build fails on `no windarrow.glb`, `no player_view.glb` and the `.dsq` merges that need them; the pre-T-224
  binary fails the same way (47 missing).

## Questions

## Attempt log
