# Links between code, tests and docs

> **Status:** Built. Tool `tooling/doc-links` (`@botzin/doc-links`), commit gate in `.husky/commit-msg`, graph edges
> added by `.husky/graphify-update.sh`. Decision: [ADR 0030](../adr/0030-code-doc-links.md).

Agents find their way through the repository by following references: from a function or a test to the invariant,
spec, requirement or ADR it implements or checks, and back from a rule to the code and tests that carry it. Prose
and model-inferred links drift; links written in a fixed form and checked by a machine do not. This page sets the
forms; `doc-links` checks them, enforces them at commit time, reports which rules tests pin, and adds the links to
the code graph as `EXTRACTED` edges.

## The network

| Node                    | Lives in                                                                     | Identified by                                   |
| ----------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------- |
| Invariant               | `docs/invariants/<domain>.md`                                                | `INV-<DOMAIN>-NNN` (heading `## INV-…: <rule>`) |
| Requirement             | `docs/requirements.md`                                                       | `docs/requirements.md#<heading>`                |
| Spec                    | `docs/specs/<area>/<topic>.md`, architecture pages that describe code        | `docs/<path>.md#<heading>`, `## Covers`         |
| Decision                | `docs/adr/NNNN-*.md`                                                         | `ADR NNNN`                                      |
| Task                    | `docs/tasks/{open,blocked,done}/T-NNN-*.md`                                  | `T-NNN` (never the path: the file moves)        |
| Research (the original) | `docs/research/*.md`                                                         | `docs/research/<topic>.md#<heading>`            |
| Code                    | `apps/`, `packages/`, `tooling/`                                             | path, `path::Symbol`                            |
| Unit test               | `*.test.ts`, `*.spec.ts`, `tests/`, `*_test.rs`, Rust `#[cfg(test)]` modules | path                                            |
| End-to-end test         | `apps/*/e2e/` (harnesses, Classic, MVP checks)                               | path                                            |

| Edge                 | Written as                                                         | Checked by                        | Graph relation |
| -------------------- | ------------------------------------------------------------------ | --------------------------------- | -------------- |
| Code to rule         | A citation (forms below) in the comment above the item             | `doc-links check`, commit gate    | `cites`        |
| Test to rule         | The same citation in the test's comment or name (`INV-NET-003: …`) | `doc-links check`, commit gate    | `validates`    |
| Spec to code         | A `## Covers` section of code paths                                | `doc-links check`, commit gate    | `covers`       |
| Doc mentions code    | A code path in backticks or a link; `path::Symbol` for an item     | none (history may name old files) | `references`   |
| Task to its oracle   | The task's `Oracle` names the test or harness (a code mention)     | the validator                     | `references`   |
| Research to original | `script:<path>:<line> "<token>"`, `bin:0x<va>`                     | `cite-check` (T-035)              | none           |

## Citing docs from code

- **Forms.** A repository-relative markdown path under `docs/`, with an optional heading anchor:
  `docs/specs/game/shell.md#hud-scale`. The anchor is GitHub's slug of the heading (lower case, spaces to `-`,
  punctuation dropped, `-1`, `-2` for repeats). A path relative to the file (`../../docs/…`) also works. Ids:
  `T-NNN` (task), `INV-<DOMAIN>-NNN` (invariant), `ADR NNNN` or `ADR-NNNN` (decision).
- **Where.** Put the citation in the doc comment right above the item it governs (rustdoc `///`, JSDoc). The tool
  attaches it to the first line below the comment block that is not a comment, attribute or decorator, so the graph
  links that function, type or constant, not only the file. A module-level citation goes in `//!` or the file's
  opening comment. A short form for a rule the code implements:

  ```ts
  /** spec: docs/specs/game/shell.md#hud-scale */
  export function hudScale(viewport: Viewport): number {
  ```

- **Cite specs, requirements, invariants and ADRs for the what, tasks for the history.** A rule says what the code
  must keep; a task id says where a change came from. **Never cite a task by its file path**: task files move between
  `open/`, `blocked/` and `done/`, so the check rejects `docs/tasks/…/T-NNN-….md` and asks for `T-NNN`.
- **Why, not what.** Rationale goes in a comment that starts `WHY:` or `NOTE:` next to the code it explains; graphify
  makes those rationale nodes linked to the code.
- Inside a Rust `#[cfg(test)] mod … { … }` block, doc paths count only on comment lines: test fixtures write
  made-up doc paths in strings.

## Tests that check the docs

A test that checks a rule cites it, the same way code does: in the comment above the test, or in its name
(`test('INV-NET-003: refuses ws:// to a non-loopback host', …)`, `/// spec: docs/specs/release/versions.md#static-release-staging` above a Rust `#[test]`,
the `Oracle` of an e2e check). [`invariants/index.md`](../invariants/index.md) already asks for invariant tests named
by id; the same holds for a spec heading or a requirement. `doc-links` reads where each citation sits (code, unit
test, end-to-end test) and:

- `doc-links matrix` lists, for every invariant, spec, requirements heading and ADR, how many citations come from
  code, unit tests and e2e tests (rules nothing cites are named on one line under their table), and names the
  invariants no test cites. A rule only code cites is implemented but
  not pinned; a task that adds or changes such a rule adds the test that pins it.
- In the graph, a test's citation is a `validates` edge, so `graphify explain "INV-NET-003"` lists the tests next to
  the code.

## Covers sections

A spec (anything under `docs/specs/`) and an architecture page that describes code lists the code it governs:

```markdown
## Covers

- `apps/game/src/shell/` the shell modules
- `apps/game/src/renderer/world-labels.ts`
```

- One list item per path; the first code span is the path. A directory ends with `/` and covers every file under it.
- Paths are under `apps/`, `packages/` or `tooling/` and must exist.
- Research notes (`docs/research/`) describe the original game, which does not change when the port does, so they
  are cited by code and carry no `Covers` section. Invariants state rules, not implementations, and carry none
  either; code and tests cite them.

## Specs stay anchored to code

A spec is kept and edited as its code changes (spec-anchored, as opposed to a spec written once and abandoned).
"Docs change in the same commit as the code they describe" ([`docs/index.md`](../index.md)) is enforced for every
page with a `Covers` section: a commit that changes covered code also changes the spec, or says why the spec still
holds.

## The commit gate

`.husky/commit-msg` runs `doc-links commit <message file>` after commitlint. It fails the commit when:

1. a staged file has a citation that does not resolve, or a citation anywhere points at a staged doc and no longer
   resolves (a heading renamed, a doc moved or deleted); or
2. a staged path is covered by a spec that is not staged.

The second check is waived by a trailer in the commit message, for changes that leave the contract as it is
(formatting, a rename inside a module, a fix that makes code match the spec):

```text
refactor(game): split the HUD feed out of match-hud

Spec-unchanged: the HUD contract in docs/specs/game/shell.md is the same; only the file layout changed.
```

Merges are not checked for drift. Never bypass the gate with `--no-verify`; fix the link or update the spec.

## Speed and where it runs

| Where                       | Runs                                              | Time (2026-11-17, about 930 files) |
| --------------------------- | ------------------------------------------------- | ---------------------------------- |
| `.husky/commit-msg`         | `sh .husky/doc-links.sh commit <message file>`    | about 0.1 s                        |
| `pnpm lint` (last step)     | `pnpm lint:links` (`doc-links check`)             | about 0.2 s                        |
| `.husky/graphify-update.sh` | `sh .husky/doc-links.sh graph`, in the background | about 1.5 s                        |

`.husky/doc-links.sh` runs the built binary (`target/debug/doc-links`) when it is newer than its sources and the root
`Cargo.toml` and `Cargo.lock`, so a commit never waits on Cargo's build-directory lock while another job compiles;
otherwise it goes through `cargo run`, which rebuilds it first (about 2 s once). The crate is built with `opt-level = 2`
in dev builds (root `Cargo.toml`), which makes the scan about six times faster than an unoptimised build.

## Code graph edges

`.husky/graphify-update.sh` runs `graphify update .` and then `doc-links graph` after every commit, merge and branch
checkout. `doc-links graph` removes the edges of its previous run (`"_origin": "doc-links"`) and adds:

| Relation     | From                                         | To                                                                  |
| ------------ | -------------------------------------------- | ------------------------------------------------------------------- |
| `cites`      | The cited code item (function, type) or file | The doc heading, or the doc, task, ADR or invariant page or heading |
| `validates`  | The test item or test file                   | The same                                                            |
| `covers`     | The spec's `Covers` heading                  | Each covered code file                                              |
| `references` | The doc heading above the mention            | The mentioned file, or its symbol for `path::Symbol`                |

Every edge is `EXTRACTED` with confidence 1.0, so it outranks the model-inferred `references` edges graphify makes
from docs. `graphify explain "<symbol>"` then lists the spec a function implements, and `graphify explain
"<spec>.md"` the code a spec covers. When your uncommitted edits must be in the graph:
`graphify update . && pnpm --filter @botzin/doc-links start graph`.

## Finding links both ways

```sh
pnpm --filter @botzin/doc-links start refs apps/game/src/shell/hud-scale.ts   # what it cites; which docs cover or mention it
pnpm --filter @botzin/doc-links start refs docs/specs/game/shell.md           # which code and tests cite it; what it covers
pnpm --filter @botzin/doc-links start refs INV-NET-003                        # which code and tests cite an invariant
pnpm --filter @botzin/doc-links start matrix                                  # every rule with its code, unit and e2e citations
pnpm --filter @botzin/doc-links start check --orphans                         # every broken link; uncited spec pages
```

`refs` reads the working tree directly and needs no graph. Options and output:
[`tooling/index.md`](../../tooling/index.md#doc-links).

## Compared with odinlite-game

`../odinlite-game` (the reference project the shell spec already follows) keeps the same kinds of documents and links
them by convention:

| odinlite-game                                                                                                                                                                                                                                                                                                                 | Botzin                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/specs/` (99 pages): the behavioural contract, "written primarily for LLM agents"                                                                                                                                                                                                                                        | `docs/specs/`, architecture pages that describe code, `docs/requirements.md`                                                                                            |
| `> **Status:** Built \| Partial \| Planned \| Deprecated` **per section** (461 markers); unmarked sections inherit                                                                                                                                                                                                            | Per page ([`docs/index.md`](../index.md)), sections may add their own                                                                                                   |
| "Code wins": a spec that disagrees with the code is fixed in the change that found the drift                                                                                                                                                                                                                                  | The same rule, now enforced by the commit gate for `Covers` pages                                                                                                       |
| AGENTS.md table "Work touches → Read first" (code area → spec); root README workspace table with a Spec column; each workspace README "Specified in …"                                                                                                                                                                        | `## Covers` on the spec (spec → code) and `doc-links refs <path>` (code → spec), both checked                                                                           |
| Specs name code paths in prose and in "How it is implemented" sections (about 240 code paths)                                                                                                                                                                                                                                 | The same mentions become `references` edges; `Covers` is the checked list                                                                                               |
| Code comments cite spec anchors (`docs/specs/site/index.md#worker-level-isr-cache`, about 60 in 51 files) and decisions (`DEC-33` in code and tests)                                                                                                                                                                          | The same forms, with ADR, invariant and task ids, all resolved by the check                                                                                             |
| `docs/plans/project-development/`: a dated audit with a traceability matrix (work package → milestone, specs, evidence, acceptance; every `Partial`/`Planned` capability → a roadmap item, non-goal or decision), a gap and drift register (`SITE-D1` … retired with date and commit), a roadmap and open decisions (`DEC-n`) | Tasks with oracles (work packages), ADRs (decisions), `progress.md` (roadmap), and `doc-links matrix`, regenerated from the code at any commit instead of a dated audit |
| `packages/contract-checks`: cross-package seam tests named after the decision they pin                                                                                                                                                                                                                                        | Unit and e2e tests that cite the invariant or spec they pin (`validates`)                                                                                               |
| Skills that treat a spec as law (`data-model-conformance`, `typescript-code-review`)                                                                                                                                                                                                                                          | `botzin-docs`, `botzin-validation`, the validator pass                                                                                                                  |
| `docs/operations/` runbooks, `docs/references/` (file formats), `docs/design-system/`, `docs/evidence/` screenshots                                                                                                                                                                                                           | `docs/architecture/`, `docs/research/`, `work/` captures cited by tasks                                                                                                 |
| No machine check of any link; drift is found by audits                                                                                                                                                                                                                                                                        | `doc-links check`, the commit gate, and the graph edges                                                                                                                 |

What Botzin takes from it: specs written for agents, "code wins", code comments that cite spec anchors, decisions
cited in code and tests, a traceability matrix. What differs: the links are checked on every commit and recomputed
from the code, so the matrix is never a stale snapshot.

## Task counts

After filing or moving a task, run `pnpm --filter @botzin/doc-links start task-counts` from the checkout.
The command prints the Markdown table for [progress](../progress.md#tasks). It counts numbered task files directly
inside each state folder, including unstaged moves. A missing folder is an error. Review the table before updating progress.

## Covers

- `tooling/doc-links/` the tool
