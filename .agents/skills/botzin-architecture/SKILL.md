---
name: botzin-architecture
description: Map of how the Botzin port fits together. Covers the Rust/WASM simulation and the TypeScript three.js shell, the fixed binary sim frame between them, the content pipeline from original files to packs (content-import, asset-pack, sim-derive), the renderer pipeline seams and presets, levers, the networking stack (rollback, P2P and relay transports), and which ADR or spec owns each decision. Use it when planning a change that crosses modules, deciding where a feature, value or file belongs, tracing how data reaches the screen, filing tasks for a new map or feature, or answering "how does X work in the port".
---

# Botzin architecture

A map for finding the right module and the page that owns each decision. It points; it doesn't restate. When this
page and the code disagree, the code is right. The full pages are
[`docs/architecture/index.md`](../../../docs/architecture/index.md), [`docs/requirements.md`](../../../docs/requirements.md)
and the ADR table in [`docs/adr/index.md`](../../../docs/adr/index.md).

## The split

```text
original files (originals/, work/)            browser
  scripts .cs/.dso, .mis, .ter, .dts, .dif      apps/game (Astro, static)
        │                                         ├─ TypeScript shell: three.js WebGPU renderer, Solid DOM HUD, audio, I/O
        ▼  tooling/ (Rust, run offline)           │      ▲ reads the fixed binary sim frame in place (ADR 0024)
  content-import → content pack JSON              │      │
  asset-pack     → glTF / WebP / Ogg / KTX2       ├─ WASM: packages/sim (Rust tick functions over JSON content and
  sim-derive     → collision data, replays        │        state, ADR 0011), terrain, movie, dif, dts-collision
                                                  └─ transport: P2P (Trystero) or relay, opaque encrypted frames
```

- **WebAssembly owns everything but the shell.** Rules, simulation, collision and the game's network messages run in
  Rust compiled to WASM. TypeScript is only the shell: rendering, DOM UI, audio and I/O (INV-STRUCTURE-005). New or
  rewritten game code is Rust. WASM never renders (INV-PLATFORM-003).
- **The sim is deterministic.** It takes time and randomness as arguments. Equal inputs give equal outputs on every
  platform, which rollback (INV-NET-002) and ranked re-simulation (INV-NET-006, `packages/validator`) depend on.
- **Data-oriented content** (INV-DATA-001): definitions (bots, weapons, items, maps) are JSON with a schema
  (`packages/game-schema`, generated from Rust types), kept apart from the state that changes in play. Per-map and
  per-bot values come from that data, never from code constants.
- **The sim steps at its tick; everything drawn moves at the frame rate** (INV-PLATFORM-007). The shell interpolates
  between ticks.

## Where things live

Owner pages are under `docs/` unless they name another folder.

| Area                                     | Code                                                     | Owner page                                                     |
| ---------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------- |
| Match rules, turns, physics, items       | `packages/sim`                                           | ADR 0011, `research/game-rules.md`, `research/physics.md`      |
| Shell: canvas, HUD, store and bus        | `apps/game/src/shell`, `apps/game/src/match`             | `docs/specs/game/shell.md`, ADR 0023 (Classic HUD scale)       |
| DOM UI: components, containers, HUD events | `packages/ui`, `apps/game/src/shell/match-hud`, `apps/game/src/scenes/match/hud-events.ts` | `docs/specs/ui/hud.md`, `docs/specs/ui/components.md`, ADR 0037, ADR 0040, INV-UI-001 |
| UI behaviours, design system, locales    | `packages/ui-behaviours`, `packages/design-system`, `packages/i18n` | `docs/specs/ui/behaviours.md`, `docs/specs/ui/design-system.md`, `docs/specs/game/i18n.md`, ADRs 0033, 0035, 0036 |
| UI stories and tests                     | `apps/storybook`, `packages/ui-testing`                  | `docs/specs/ui/storybook.md`, `docs/specs/ui/testing.md`, ADRs 0038, 0039 |
| WASM ↔ shell frame                       | `apps/game/src/scenes/match/sim/frame-reader.ts`, `packages/snapshot` | ADR 0024                                                     |
| Renderer, pipeline stages, presets       | `apps/game/src/renderer`, `packages/graphics-presets`    | ADR 0015, ADR 0018, `best-practices/threejs.md`                |
| Effects, particles, decals               | `apps/game/src/effects`, `packages/movie`                | ADR 0021/0022, `research/world-emitters.md`                    |
| Audio                                    | `apps/game/src/audio`                                    | `research/sounds.md`                                           |
| Terrain                                  | `packages/terrain`, `packages/terrain-view`              | `research/asset-formats.md`                                    |
| Interiors (DIF) and their collision      | `packages/dif`, `tooling/dif-to-gltf`                    | `research/interior-collision.md`                               |
| Shape collision                          | `packages/dts-collision`                                 | `research/statics-foliage.md`                                  |
| Levers and debug commands                | `packages/levers`, `apps/game/src/debug`                 | `architecture/levers.md`, ADR 0019, INV-LEVERS-001/002         |
| Match scenarios (reproduce a start)      | `apps/game/src/debug/scenario-command.ts`                | `architecture/scenarios.md`                                    |
| Networking                               | `packages/transport`, `packages/relay-transport`, `apps/relay`, `packages/codec*`, `packages/input-codec` | `invariants/networking.md`, ADRs 0008, 0009, 0010, 0013, 0020 |
| Ranked re-simulation                     | `packages/validator`                                     | ADR 0020, INV-NET-006/010                                      |
| Logging                                  | `packages/log`, `packages/log-rs`                        | `architecture/logging.md`                                      |
| Browser harnesses                        | `apps/game/e2e`                                          | `architecture/tooling.md`, `botzin-browser`                    |
| Offline tools                            | `tooling/*`                                              | `tooling/index.md`                                             |

The table is a starting point. For one file or one doc, ask the links instead:
`pnpm --filter @botzin/doc-links start refs <code path | docs/<path>.md | T-NNN | INV-… | ADR NNNN>` lists what the
code cites and which specs cover or mention it, or which code cites a doc and what it covers; the same links are
`cites`, `covers` and `references` edges in the code graph
([`architecture/doc-links.md`](../../../docs/architecture/doc-links.md#finding-links-both-ways)).

## Content pipeline: from the original to the port

Each step is a tool under `tooling/` with its usage in [`tooling/index.md`](../../../tooling/index.md):

1. **`content-import`** reads the decompiled scripts, the mission file and the unpacked executable and writes the
   content pack (ruleset, bot `PlayerData`, weapons, items, map objects, environment), each value cited.
2. **`asset-pack --mission <stem>`** lists every asset a mission names and converts shapes (`dts-to-gltf`), interiors
   (`dif-to-gltf`), images and sounds into `work/converted/`.
3. **`sim-derive --map <stem>`** reduces terrain, static shapes and interiors to the sim's collision data, checks them
   against the originals through the sim's readers, and records test replays.
4. The app loads `?map=<stem>`. Original and converted files stay in `work/` or `originals/`, never in a build
   ([release asset staging](../../../docs/specs/release/versions.md#static-release-staging)).

A new map follows the recipe in `docs/research/second-map.md` and the T-189 (iceland) and T-223 (every mission) task
families: a parent task per map with child tasks per missing feature. A new kind of mission object needs a new field
in the content schema, a reader in the sim or the renderer, and a check that re-reads the `.mis`.

## Before changing a boundary

- Read the ADRs the change touches. An Accepted ADR changes only through a new ADR that supersedes it
  (`botzin-docs`).
- A new library needs an ADR comparing at least one alternative, with pmndrs first when one fits. Gameplay physics
  stays in the Rust sim; JoltPhysics.js is for renderer-side effects only.
- An app never imports another app; shared code goes into a package (INV-STRUCTURE-001).
- Check the invariant files for the domain (`docs/invariants/`). A conflict stops the task and goes to the user.
- A boundary change updates the spec whose `## Covers` section lists the code, in the same commit
  ([`architecture/doc-links.md`](../../../docs/architecture/doc-links.md#specs-stay-anchored-to-code)).

## Code, tests and docs links

Links between code, tests and docs ([`docs/architecture/doc-links.md`](../../../docs/architecture/doc-links.md)): the
`doc-links` tool checks them (`pnpm --filter @botzin/doc-links start check|refs <path or id>|matrix`). Cite in one
short form in the comment above the item: `// spec: docs/specs/<area>/<topic>.md#<heading>` (or `INV-<DOMAIN>-NNN`,
`ADR NNNN`, `T-NNN` for history, never a task's path); a test cites the rule it pins the same way. Every spec has a
`## Covers` section listing the code it governs. Specs stay spec-anchored: changing covered code updates the spec in
the same commit, or the message carries `Spec-unchanged: <why the spec still holds>` (the commit-msg hook checks).
