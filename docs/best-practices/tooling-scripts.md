# Tooling scripts

> **Status:** Built

When to turn a command into a tool under `tooling/`, and how its output is shaped so agents can read it.

## The rule

**Prefer a reusable tool under `tooling/` over a one-off `python`, `bash` or `node -e` call** when either is true:

- the task will run more than once (by you, another agent, or a later session), or
- the command is long enough that its flags, paths or parsing would need to be rediscovered.

A one-off inspection (`ls`, `grep`, reading one file) stays a direct call. When in doubt, write the tool: the next
agent finds it in [`tooling/index.md`](../../tooling/index.md) instead of reinventing it.

- **Language:** whatever fits the job (TypeScript on Bun, Python, Go, Rust, shell). A non-Node tool still gets a
  `package.json` that exposes its tasks to Turbo ([`architecture/workspaces.md`](../architecture/workspaces.md)).
- **One workspace per tool family:** `tooling/<name>`, package `@botzin/<name>`. Add a subcommand to an existing
  tool before creating a near-duplicate.
- **Register it:** add or update its row and usage block in [`tooling/index.md`](../../tooling/index.md) in the same
  commit that adds or changes the tool. A tool missing from the index does not exist for the next agent.
- **Invariants still apply.** A tool never runs an original or dumped binary outside Wine, never writes under
  `vendor/`, and reads copies under `work/` (`invariants/originals.md`).

## Output contract

Tools are read by LLM agents first and people second. Standard output is plain, organised, markdown-like text.

| Do                                                                                                                | Why                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open with `# <tool> <subcommand>: <subject>`, then a short `key: value` summary (input, counts, result)           | The agent gets the answer before the detail                                                                                                                          |
| One `##` section per kind of result; tables for lists of records; fenced blocks for hex, code or raw text         | Headings and tables are easy to scan and quote                                                                                                                       |
| Bound the output by default (`--limit`, sensible default) and say so: `Showing 50 of 1203. Use --limit or --all.` | Large dumps waste context; a silent cut looks like the whole answer                                                                                                  |
| Print the evidence fields a claim needs: path, address, file offset, size, hash                                   | Results can be cited as evidence without re-running                                                                                                                  |
| Deterministic order and formatting for the same input                                                             | Output can be diffed and used by oracles                                                                                                                             |
| Repository-relative paths                                                                                         | Stable across machines, short                                                                                                                                        |
| Large results go to a file under `work/`; stdout reports its path and a summary                                   | Keeps stdout small while keeping the full data                                                                                                                       |
| Progress, logs and warnings go to **stderr**; stdout carries only the result                                      | Agents can capture the result cleanly                                                                                                                                |
| No ANSI colours, spinners, progress bars, emoji or box-drawing on stdout                                          | They cost tokens and carry no information                                                                                                                            |
| Never prompt interactively; every input is an argument or flag                                                    | Agents cannot answer prompts                                                                                                                                         |
| On failure: exit non-zero and print `## Error` with what failed, the input, and the next step to try              | The agent can recover without guessing                                                                                                                               |
| `--help` prints the same markdown shape: synopsis, arguments, options with defaults, one example                  | Help is discoverable without reading the source                                                                                                                      |
| Optionally `--json` for output another tool consumes                                                              | Chaining tools should not parse markdown                                                                                                                             |
| Keep the verdict, the failures and the summary on lines of their own, in the same words every run                 | rtk's output compression drops repeated and decorative lines and keeps the rest ([agent token tools](../architecture/tooling.md#agent-token-tools-rtk-and-graphify)) |
| A doc comment on every entry point and subcommand (rustdoc, TSDoc)                                                | graphify indexes them, so `graphify query` finds the tool by what it does                                                                                            |

Example:

```text
# dso-strings list: work/scripts/main.cs.dso

input: work/scripts/main.cs.dso
size: 18432 bytes
strings: 312 (showing 3, use --limit)

## Strings

| Offset | Table  | Value         |
| ------ | ------ | ------------- |
| 0x0040 | global | $pref::Player |
| 0x0052 | global | onServerJoin  |
| 0x0067 | func   | %client       |
```
