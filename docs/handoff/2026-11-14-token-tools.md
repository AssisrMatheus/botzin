# Token tools: rtk and graphify, 2026-11-14

The owner asked to install [rtk](https://github.com/rtk-ai/rtk) and [graphify](https://github.com/Graphify-Labs/graphify)
for Claude Code and Codex, through their hooks, in a way that keeps the prompt cache hitting, uses rtk pipelines where
they fit, and is transparent to agents and people. Full description:
[`architecture/tooling.md`](../architecture/tooling.md#agent-token-tools-rtk-and-graphify).

## What landed

- Installed on this host: rtk 1.2.0 (`~/.local/bin`, checksummed install script), graphify 0.9.109
  (`uv tool install "graphifyy[mcp,watch]"`). `rtk trust --yes` run for `.rtk/pipeline.toml`.
- `.rtk/pipeline.toml`: `rtk:posthook` plus passthrough rules for the root `pnpm lint` and `git diff` / `git show`.
- Claude Code: `pre-bash.ts` asks rtk for the compact form and still wraps heavy commands in `job.ts` (one rewriter, no
  race); `post-tool.ts` (rtk output compression); `graphify.ts` (graphify's guard, plus a detached rebuild when the graph
  is missing or older than HEAD). New tests in `pre-bash.test.ts`.
- Codex: `.codex/hooks.json` → `.claude/hooks/codex-bash.ts`, checked in a real `codex exec` run (`git status` ran as
  `rtk git status`). `codex-agent.sh` passes `--dangerously-bypass-hook-trust`.
- `.graphifyignore` (keeps `originals/` out), `graphify-out/` git-ignored, `.husky/graphify-update.sh` from
  post-commit, post-merge and branch checkouts. The `graphify` skill in `.agents/skills/` with its `.claude/skills` link.

## For the owner

- **Interactive Codex** asks once to trust the project hook (`.codex/hooks.json`); accept it, or rtk stays off there.
- **Other machines** need the two installs and `rtk trust --yes` (commands in `tooling.md`); without them every hook
  behaves as before.

## Uncertain

- The hook-trust bypass in `codex-agent.sh` follows the `--yolo` owner rule; revert that one line if you would rather
  approve the hook once in the TUI.
- The graph holds the code, plus Markdown by structure (headings, links, cited ids); what a doc's prose says, and
  images, need graphify's LLM pass, which is not automatic.
- rtk's `cap` step shortens very long output (the full text stays available through `rtk recall`). If an agent misses
  a detail in a capped log, it can recall it or rerun with `rtk bypass`.
