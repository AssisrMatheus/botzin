# Scratch and worktree cleanup, 2026-11-21

The main checkout is the sole remaining Botzin worktree. All 54 linked checkouts were removed. A nested collision-test fixture also had a linked checkout. Its edited file and run output are recoverable beside the fixture in `mut-run-0-evidence/`.

Use the install in `vendor/Botzin!!!/` as the shared source for original game files. The 33 historical task installs now contain their differences and evidence. `work/removed-vendor-files.jsonl` records each removed path, its matching vendor source, SHA-256 and file mode. Old launch scripts that expect complete task installs need the shared inputs.

`work/checkout-recovery-20261121/<checkout>/checkout.txt` identifies the original path, commit and branch. For a dirty checkout, apply `index.patch` with `git apply --index` at that commit, then apply `working.patch` with `git apply`. Extract `untracked.tar` at the checkout root. Each file is present when applicable. Saved task outputs are in `scratch/` and `app-scratch/`. Detached commits also have refs under `refs/cleanup/20261121/`.

The roster checkout's Astro dev server on port 4321 was stopped for removal. The largest renderer stack log is losslessly compressed at `work/t-327/exp/out/rend/renderer-1512188.log.zst`.
