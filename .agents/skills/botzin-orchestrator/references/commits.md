# Commits

The orchestrator commits. Workers never run `git add`, `commit`, `restore`, `mv` or `stash`: they share one index and
one tree, and a worker's commit has swept in other workers' staged files before.

## One task, one commit

- One Conventional Commit per finished task (and per finished piece of a larger one: small commits are a standing
  permission). The scope is the workspace directory: `feat(game): ...`, `fix(sim): ...`, `docs: ...` for docs only.
  The subject is lowercase and at most 100 characters, and ends with the task id: `... (T-289)`. End the message with
  the attribution lines the session gives.
- The commit holds the task's code, its tests, its docs, the task file moved to `done/`, and the `progress.md` lines
  about it.
- Write the message to its own file and commit with `git commit -F work/orch-<date>/msg-<T-NNN>.txt`.

## Staging only the task's paths

The commit lock is the one lock you write yourself: `flock -x work/.tree.lock` (from the loop prompt's COMMITS)
keeps two commits, or a commit and a WASM swap under `packages/*/dist/`, from interleaving. Stage and commit in one
command, so nothing else gets into the index between the two:

```sh
flock -x work/.tree.lock sh -c 'git add -- <paths> && git commit -q -F <msgfile> || { git reset -q; exit 1; }'
```

- **A file shared by two tasks:** stage only this task's hunks. `git diff -- <file> > work/orch-<date>/<T-NNN>.patch`,
  delete the other task's hunks from the patch, then `git apply --cached <patch>` instead of `git add <file>`.
- **After `git mv`:** stage the new path, not the old one. Otherwise `git add` aborts and only the rename lands.
- **A held lock:** queue the commit with `run_in_background` and `flock -w 1800 -x work/.tree.lock ...`; it runs the
  moment the lock is free, with no waiting loop. The old queue scripts under `work/.orch-queue/` use the retired heavy
  and e2e locks and a `sleep` loop, so don't reuse them as they are.

## When the hook fails

The pre-commit hook runs `pnpm typecheck` and lint-staged; in Claude Code a failed commit comes back as exit 2 with
the reason. Never pass `--no-verify` (the Bash hook refuses it). The commit-msg hook also runs `doc-links commit`
([`docs/architecture/doc-links.md`](../../../../docs/architecture/doc-links.md#the-commit-gate)): stage the updated spec, or
add `Spec-unchanged: <why>` when the spec still holds.

- A failure in **your** task's files: send it back to the worker.
- A failure in **another worker's** unfinished file: tell that worker to make its file clean, and commit later.
- A failed commit can leave a lint-staged backup stash (`git stash list`). Check that the files are intact, then drop
  it.
- Don't commit while a browser suite runs and `apps/game` has unstaged changes: lint-staged rewrites the unstaged
  files, Vite reloads, and the run breaks.

## Markdown that trips the lint

- Wrap `[a, b]` in backticks in task notes, or markdownlint reads it as a link reference.
- Mail and log headings follow the levels in `botzin-mail`.
