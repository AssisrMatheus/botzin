# T-240: `asset-pack build` passes into a fresh output folder

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `asset-pack build --mission <stem>` into an empty output folder ends `PASS` for every terrain
  mission whose assets are all convertible (rows waiting on T-012 reported as `waiting`, not as failures), the shape
  check verifies exactly the shapes the pack converted, and the output for `world_1` and `iceland` is byte-identical to
  today's.
- **Attempts:** 1/3
- **Depends on:** T-224

## Objective

Limit the build's shape verification to the shapes the pack lists, so a clean build can pass. Found by the T-224
validator (`research/content-pipeline-every-mission.md`).

## Done when

- [x] `dts-to-gltf verify` step checks only listed shapes and their `.dsq` merges
- [x] Fresh-folder build PASS on the nine terrain missions (DIF rows `waiting`)
- [x] `world_1` and `iceland` output unchanged

## Notes / evidence

- Today a fresh build fails on `no windarrow.glb`, `no player_view.glb` and the `.dsq` merges that need them; the pre-T-224
  binary fails the same way (47 missing).

- Follow-up to file (DIF rows): "asset-pack converts placed interiors with dif-to-gltf and reports them as converted"; today they are `waiting` (labelled `T-012`, which is done).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

**Change.** `dts-to-gltf verify` takes `--only <name>` (repeatable; base names of `.dts` and `.dsq`): it checks only those
`.glb` files and only those `.dsq` merges, and the `dsq-coverage` check covers only the listed `.dsq` (`tooling/dts-to-gltf/src/verify.ts`,
`main.ts`). Without `--only` it is unchanged (T-011 oracle). `asset-pack` (`tooling/asset-pack/src/produce.rs`) builds, per folder, the
list of shapes and `.dsq` its plan names, converts every listed shape of the folder that is missing, then calls `verify --only`
once with that list (`ShapeTool::verify` gained an `only` parameter). Before, `verify <folder>` read every `.dts` of the install
folder (47 missing in a fresh output folder: `windarrow`, `player_view`, the `.dsq` merges that need them).
A shape that fails to convert fails again when its own turn comes, so its row still reports the error. A unit test
(`the_shape_check_covers_only_the_listed_files_after_converting_them_all`) pins the list, the single call per folder and the
convert-before-verify order.

**DIF rows.** Wiring `tooling/dif-to-gltf` into `asset-pack` (plan, converter seam, check, KTX2 pass) is more than a reporting
change, so the six `.dif` rows stay `waiting`; the label still says `T-012`, which is done (the converter exists). Follow-up
to file: "asset-pack converts placed interiors with dif-to-gltf (T-012 converter) and reports them as converted".

**Proof** (release binary of the old code copied to `work/t-240/asset-pack-base` before the edit; ktx 4.4.2 from `~/.local/opt/ktx-4.4.2/bin`;
every output folder under `work/t-240/`).

- Old code, fresh folder, `--mission iceland`: `FAIL ... 47 missing` (`base-iceland.log`), as the task notes.
- New code, same command: `PASS ... 56 converted, 13 copied, 27 merged into glTF, 4 read directly, 0 waiting, 1 absent, 0 missing; 37 TSStatic objects match` (`new-iceland.log`).
- New code, one fresh folder per terrain mission (`work/t-240/per-stem.sh`, `per-stem.txt`): `world_1` (default), `iceland`, `Islands`,
  `world_3`, `world_4`, `world_5`, `swamp`, `metalworld_2`, `deadcolony` all `exit=0 PASS`, 0 missing; waiting rows only for the DIF files
  (`metalworld_2` 2, `deadcolony` 4, all "for T-012"). One build of all nine at once: `PASS ... 207 assets ... 6 waiting (6 for T-012), 0 missing`.
- Byte identity: all 107 files of the old code's fresh iceland output are byte-identical in the new fresh output (which has 20 more:
  the `.ktx2`/`.ktx2.glb` of the shapes the old run failed). The new fresh `world_1` output (106 files) and `iceland` output (127 files)
  equal the files in the live `work/converted` byte for byte, except `ktx2-manifest.json`, which in the live folder also keeps the other
  missions' entries (T-234). Fresh iceland by `--mission iceland` alone equals the earlier new run (sha256 of every file).
- Gates: clippy `-D warnings` on `botzin-asset-pack`, `cargo test -p botzin-asset-pack` 31 passed + 3 `#[ignore]`d (T-255);
  `pnpm --filter @botzin/dts-to-gltf lint` and `typecheck` clean.
- Completion line: `work/t-255/completion2.log` (same run as T-255): format, typecheck, test pass; `lint` fails only in `packages/movie` and `packages/ballistics-ref`, which this task did not touch.

### Validation (re-architect Opus, 2026-11-12)

**Verdict: PASS.**

- A T-264 worker is editing `tooling/asset-pack` in the working tree, so the check built `botzin-asset-pack` (release) from
  `git archive HEAD` (asset-pack unchanged since `c5946eb`) into `work/t-230-255-val/head-tree`, separate target dir.
- `asset-pack build --root . --out work/t-230-255-val/fresh-iceland --mission iceland` into an empty folder: exit 0,
  `PASS ... 56 converted, 13 copied, 27 merged into glTF, 4 read directly, 0 waiting (none), 1 absent from the install, 0 missing;
37 TSStatic objects match`. The sha256 of all 127 files equals the worker's `work/t-240/new-iceland`.
- `cargo test -p botzin-asset-pack` at HEAD: 31 passed, 3 ignored (T-255), including
  `the_shape_check_covers_only_the_listed_files_after_converting_them_all`.
- The other eight missions' fresh builds were not re-run (`work/t-240/per-stem.txt` read: nine `exit=0 PASS`, DIF rows `waiting`
  only). World_1 byte identity against the live folder is the worker's evidence and was not re-run.
- The DIF follow-up the worker named is filed as T-264 (oracle item 1).
- Log: `work/t-230-255-val/t240.log`.
