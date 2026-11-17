# 0030. Checked links between code, tests and docs

- **Status:** Accepted (2026-11-17), after the independent `re-architect` review (orchestrator session 2026-11-17).
- **Date:** 2026-11-17

## Context

Agents work from references: code to the invariant, spec, requirement, ADR or task behind it, and back. On
2026-11-17 the code graph (`graphify-out/graph.json`, 19,696 nodes, 40,529 edges) had 1,105 doc-to-code edges, 1,042
of them `INFERRED` by the model pass, and 3 code-to-doc edges, although 124 source files named a doc path 159 times
and code cited task ids about 2,100 times, invariant ids about 330 times and ADRs about 210 times. Nothing checked
those citations: five `trace-capture` comments still pointed at task files that had moved to `done/`. Only one link
type was checked, the research notes' `script:` citations (`cite-check`, T-035).

Practice elsewhere: requirements tools (OpenFastTrace, sphinx-needs with sphinx-codelinks, StrictDoc, Eclipse S-CORE
docs-as-code) put stable ids in code comments and build the trace both ways; ReqToCode (arXiv 2603.13999) checks
the references at build time; Codocia and DocPulse map docs to code paths and flag drift in CI; spec-driven tools
(Kiro, Spec Kit) keep specs in git but do not link requirements to code. Böckeler's levels (spec-first,
spec-anchored, spec-as-source) name the property wanted here: spec-anchored. `../odinlite-game` links specs and code
by convention only (spec anchors in code comments, decision ids in code and tests, a dated traceability matrix and
drift register) and finds drift by audit.

## Decision

1. Code and tests cite rules in fixed forms: `docs/<path>.md#<heading>`, `T-NNN`, `INV-<DOMAIN>-NNN`, `ADR NNNN`,
   in the comment above the item they concern. Tasks are cited by id, never by path.
2. Specs and architecture pages that describe code list it in a `## Covers` section.
3. A Rust tool, `tooling/doc-links`, checks every citation and `Covers` entry (`check`), shows both directions
   (`refs`), reports which rules code, unit tests and e2e tests cite (`matrix`), and adds the links to the graphify
   graph as `EXTRACTED` edges (`cites`, `validates`, `covers`, `references`) after each rebuild (`graph`).
4. The commit-msg hook runs `doc-links commit`: broken links in staged files fail, and so does staged code covered by
   an unstaged spec, unless the message carries `Spec-unchanged: <why>`.
5. Root `pnpm lint` ends with `doc-links check`, so a broken citation fails lint as well as the commit.

Details: [`architecture/doc-links.md`](../architecture/doc-links.md).

## Why

- **A subcommand of `cite-check`.** Same family, but `cite-check` is T-035's oracle with a fixed contract
  (`docs/research` against decompiled scripts, tests run under WebAssembly); `doc-links` reads git and the whole
  tree, which a WebAssembly test cannot do. Kept apart.
- **An existing traceability tool** (OpenFastTrace, sphinx-needs, StrictDoc): each brings its own document format
  and toolchain (Java, Sphinx, Python) and ids for every requirement; the repository already has ids for
  invariants, tasks and ADRs and anchors for every heading.
- **Rely on graphify's model pass**: its doc-to-code links are `INFERRED`, cost model calls and are not checked.
- **Compile-time references** (generated TypeScript literal types and Rust constants for every id and anchor):
  stronger for code, but blind to comments and tests' names and costlier to keep current; left as a possible
  follow-up for the most important ids.
- **CI only**: there is no CI; the git hooks are where every commit passes.

## Consequences

- A citation that breaks fails the commit that breaks it; renaming a heading needs the citations updated.
- Covered code cannot change silently: each such commit updates the spec or states why it still holds.
- Agents get the spec of a function and the code of a spec from the graph or from `doc-links refs`, without grep.
- `doc-links matrix` shows which invariants and specs no test pins (19 of 33 invariants on 2026-11-17).
- The commit gate adds one `doc-links` run (about 0.1 s) to every commit; Cargo rebuilds the tool only when its
  sources changed.
