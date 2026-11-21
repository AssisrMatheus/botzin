# Agent runtimes, 2026-11-21

The working tree adds native project hook registrations for Codex, Antigravity, Oh My Pi and Pi. T3 Code
uses the registrations of the selected provider. The shared skill files remain in `.agents/skills/`.
The [runtime setup](../architecture/tooling.md#hooks-in-other-agent-runtimes) lists each client's lifecycle
and trust requirements.

Codex Code Mode and Pi Codemode are project defaults. Oh My Pi enables JavaScript eval in project config.
This machine's Claude user settings request Code Mode. Anthropic requires first-use confirmation in an
interactive terminal and supports a narrower set of models and surfaces. T3's Claude SDK and Antigravity
have no equivalent Code Mode toggle.

The T3 delegation guidance in [AGENTS.md](../../AGENTS.md) uses native same-provider children with inherited
settings and T3 durable delegation for background, custom-provider and isolated worktree cases. Each child
uses its own checkout's config, so a child in a new worktree needs these changes in its base commit.

## Verification

- Codex 0.171 app-server found eight hooks at the repo root and in `packages/sim`. It reported no loading
  errors and flagged the hook definitions for fingerprint review. It listed all 11 project skills and
  reported both Code Mode settings enabled.
- Pi 1.6.0 and Oh My Pi 19.1.0 discovered all 11 skills. Both CLIs are installed in this user's local bin.
  The Antigravity 1.5.14 ACP runtime initialized. Its standalone session probe required authentication.
- Hook tests passed 41/41. Workspace typechecking and tests passed. Repository lint and format checks
  reported existing failures outside the changed files. Targeted lint, format and doc-links checks passed.
