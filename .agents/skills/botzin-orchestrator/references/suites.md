# Closing suites

From the loop prompt: the closing suites run once per batch of validated tasks, not per task. Use one background
script or one background call per suite, each suite its own job in the slice, the suites side by side, and skip any
suite that has a valid run record. On a FAIL, attribute it to its task, fix it, and re-run only that suite.

In Claude Code, `.claude/hooks/closing-suites.ts` starts this set (minus the map modes, the original-data cargo
tests and the Storybook rows) by itself after a commit that finishes a whole task or section, and wakes the agent with the summary;
`bun .claude/hooks/closing-suites.ts --plan --from <rev>` shows what it would do. Run the rest by hand.

## The set

From `apps/game` unless noted. Run on the real GPU; add `--swiftshader` only when that route fails, and say so.

| Suite                       | Command                                                          | Passes when                           |
| --------------------------- | ---------------------------------------------------------------- | ------------------------------------- |
| Classic                     | `bun run e2e/classic.ts`                                         | 10/10                                 |
| e2e default                 | `bun run e2e/run.ts`                                             | every check                           |
| restart                     | `bun run e2e/run.ts --mode restart --strict`                     | PASS                                  |
| restart, planted control    | `bun run e2e/run.ts --mode restart --plant --strict`             | **FAIL** (the control must catch it)  |
| MVP, twice                  | `bun run e2e/run.ts --mode mvp`, two passing runs on one key     | both pass                             |
| presets                     | `bun run e2e/presets.ts`                                         | PASS                                  |
| waiting camera              | `bun run e2e/waiting-camera.ts`                                  | PASS                                  |
| server-rendered island      | `pnpm --filter @botzin/game test:ssr` (builds, no browser)       | PASS on `/en/` and `/br/` (T-418)     |
| production UI atlases       | `pnpm --filter @botzin/game test:prod-atlases` (release build, real GPU; needs `asset-pack atlas` + `bundle`) | `PASS prod-atlases`, no `/__dev/` (T-424) |
| dev UI atlases              | `pnpm --filter @botzin/game test:dev-atlases` (dev server, a match, real GPU; needs `asset-pack push`) | `PASS dev-atlases`: `ui/atlases` through `/assets/dev/index.json`, glyph digits, no `/__dev/ui/atlas/` (T-427) |
| Storybook glyphs (root)     | `pnpm --filter @botzin/storybook build`, then `... test:glyphs` (also `--url <origin>` for a running one) | `PASS storybook glyphs: 3/3` (T-427) |
| map modes                   | `bun run e2e/run.ts --mode map-<stem>`, one per playable map     | each plays 2x2 to a verdict           |
| original-data tests (root)  | `cargo test --workspace -- --ignored`                            | PASS                                  |
| completion line (root)      | `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test`  | PASS                                  |
| story snapshots (root)      | `pnpm --filter @botzin/storybook build`, then `... snapshots`    | `PASS storybook snapshots`            |
| HUD parity (root)           | `snapshots:parity` per `HUD_PARITY` entry (`specs/ui/hud.md`)    | each at 95%                           |

`bun run e2e/run.ts --list` prints the current modes (lowercase stems, for example `map-islands`). Trust it over this
table.

## Running them

- Run each command plainly with `run_in_background`. The hook puts it in `botzin.slice` with its class's time limit
  (Classic 600 s, e2e 720 s, MVP 1200 s, cargo and suites 900 s), and the harnesses mute, clean up and log the
  adapter themselves. No `flock`, no `systemd-run`, no waiting loop.
- Wrap each one in a run record so a second request reuses the result:
  `../../target/debug/run-record run --suite classic --adapter rtx3070 -- bun run e2e/classic.ts` (from `apps/game`;
  the tool finds the repository root, and the command runs where you are). Add `--input` for the `work/` files the
  suite reads (Classic: its goldens and captures; maps: `work/converted/`).
- Every failure, timeout or memory kill comes back as exit 2 with a one-line reason. Read the reason, then the
  record's `<suite>.log` with `rg` or `tail`. A timeout or memory kill is invalid, never a FAIL: run it again. A
  wall-clock timing FAIL also gets one more run.

## On a FAIL

The run record shows the key and the diff the run saw. To tell which task broke a suite, run it on a clean copy:
`git archive HEAD` plus only that task's diff, with the `work/` inputs linked and `node_modules` hard-linked, and
note in the run record that a copy was used.
