# Botzin docs

Project memory for people and agents. Code says _how_; these pages say _what_ and _why_.

## Rules about these documents

1. **Code wins.** When a doc and the code disagree, the doc is stale. Fix the doc in the change that revealed the
   drift; never change working code to match a doc.
2. **Status marker.** Every page opens with `> **Status:** Built | Partial | Planned | Deprecated`. A `Planned`
   section describes work that doesn't exist yet and is never cited as current behaviour.
3. **One source per fact.** A fact with an owner is linked, never copied.
4. **Docs change with code.** A doc changes in the same commit as the code it describes. A spec names that code in
   a `## Covers` section, and the commit-msg hook holds the two together ([`architecture/doc-links.md`](architecture/doc-links.md)).
5. **One subject per page**, named after the area an agent touches. Split a page when its routing row needs "and".
6. **Every folder has an `index.md`** that routes to its files, and this page routes to every folder.

If a later session would have to ask the owner for the same context, give it a route from the task to the evidence
and decision. Correct stale guidance on its owning page when you find it. [How a recurring workflow improves](architecture/agent-loop.md#improving-a-recurring-workflow).

## Where to read

| You are…                                                              | Read first                                                                                                                         |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Starting any task**                                                 | [`invariants/index.md`](invariants/index.md), then [`progress.md`](progress.md) and the latest [`handoff/`](handoff/index.md) note |
| Naming anything (code, docs, commits)                                 | [`glossary.md`](glossary.md)                                                                                                       |
| Picking up or creating work                                           | [`tasks/index.md`](tasks/index.md)                                                                                                 |
| Analysing the original game binary, scripts or assets                 | [`architecture/reverse-engineering.md`](architecture/reverse-engineering.md), [`research/index.md`](research/index.md)             |
| Reading or adding something under `vendor/`                           | [`architecture/vendor.md`](architecture/vendor.md)                                                                                 |
| Adding an app, package or tooling workspace                           | [`architecture/workspaces.md`](architecture/workspaces.md)                                                                         |
| Changing Turbo tasks, lint, format, hooks or tests                    | [`architecture/tooling.md`](architecture/tooling.md)                                                                               |
| Writing or reviewing TypeScript                                       | [`best-practices/typescript.md`](best-practices/typescript.md)                                                                     |
| Running a repeatable command, or writing a tool                       | [`../tooling/index.md`](../tooling/index.md), [`best-practices/tooling-scripts.md`](best-practices/tooling-scripts.md)             |
| Checking a result, or writing an oracle                               | [`architecture/validation.md`](architecture/validation.md)                                                                         |
| Citing a rule from code or a test, or adding a spec's `Covers`        | [`architecture/doc-links.md`](architecture/doc-links.md)                                                                           |
| Running or briefing agents on a task                                  | [`architecture/agent-loop.md`](architecture/agent-loop.md)                                                                         |
| Making or revisiting a hard-to-reverse decision                       | [`adr/index.md`](adr/index.md)                                                                                                     |
| Working on the WASM ↔ three.js split, networking or hosting           | [`architecture/index.md`](architecture/index.md), [`requirements.md`](requirements.md)                                             |
| Working on the engine, scenes, asset loading or shared rendering code | [`specs/game/engine/index.md`](specs/game/engine/index.md)                                                                         |
| Releasing, or anything that names a sim, client or assets version     | [`specs/release/versions.md`](specs/release/versions.md)                                                                           |

## Contents

| Path                                             | Holds                                                                                                    |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| [`requirements.md`](requirements.md)             | Goals, non-goals, risks                                                                                  |
| [`invariants/`](invariants/index.md)             | The owner's decisions. Agents never change them                                                          |
| [`glossary.md`](glossary.md)                     | Shared vocabulary: Torque terms and Botzin's PT/EN terms                                                 |
| [`progress.md`](progress.md)                     | Status per goal and milestone                                                                            |
| [`architecture/`](architecture/index.md)         | How the repository and the port are built                                                                |
| [`specs/`](specs/index.md)                       | Contracts the code implements: the app shell, the engine and scenes series, networking, release versions |
| [`best-practices/`](best-practices/index.md)     | How code is written here                                                                                 |
| [`adr/`](adr/index.md)                           | Decisions and why they were made                                                                         |
| [`research/`](research/index.md)                 | Findings about the original game, with evidence                                                          |
| [`fonts/`](fonts/index.md)                       | Fonts of the original's text and where the port gets them                                                |
| [`upscaling/`](upscaling/index.md)               | Upscaling surveys: UI and HUD art, textures                                                              |
| [`modern-rendering/`](modern-rendering/index.md) | Specification of the Modern preset's rendering features (post-MVP)                                       |
| [`tasks/`](tasks/index.md)                       | One file per unit of work                                                                                |
| [`handoff/`](handoff/index.md)                   | End-of-session notes                                                                                     |
| [`mail/`](mail/index.md)                         | Agent inboxes: per-task `T-NNN.md` and `orchestrator.md`                                                 |
