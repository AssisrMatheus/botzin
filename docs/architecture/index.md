# Architecture

> **Status:** Partial. The repository layout is built; the runtime is planned.

## Pages

| Page                                               | Covers                                                                                                                    |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| [`cloudflare.md`](cloudflare.md)                   | Publishing the browser client, offline content and shared room services                                                   |
| [`workspaces.md`](workspaces.md)                   | The contract for a new app, package or tooling workspace                                                                  |
| [`tooling.md`](tooling.md)                         | Who owns what: Turbo, ESLint, Prettier, hooks, tests, commands                                                            |
| [`vendor.md`](vendor.md)                           | What lives in `vendor/`, licences, and how to use it                                                                      |
| [`reverse-engineering.md`](reverse-engineering.md) | How we analyse the original game: evidence, safety, models                                                                |
| [`validation.md`](validation.md)                   | Oracles: how a task's result is checked, and how checks are protected                                                     |
| [`agent-loop.md`](agent-loop.md)                   | How agents exchange work through task files and handoffs                                                                  |
| [`orchestrator-prompt.md`](orchestrator-prompt.md) | The orchestrator's `/loop` prompt, and what to set up before a session                                                    |
| [`levers.md`](levers.md)                           | Dev and debug levers: grouped parameter panels and variant switchers for humans and agents                                |
| [`scenarios.md`](scenarios.md)                     | Match scenarios: set spawns, facing, wind and starting round to reproduce a situation (T-164)                             |
| [`logging.md`](logging.md)                         | Log levels, line format, colours, redaction and filter, in TS, Rust and C++                                               |
| [`doc-links.md`](doc-links.md)                     | Links between code, tests and docs: citation forms, `Covers` sections, the commit gate, graph edges                       |
| [`../specs/game/shell.md`](../specs/game/shell.md) | The game app shell: Astro host, WebGPU canvas, Solid HUD, one bus, world labels                                           |
| [`../specs/ui/index.md`](../specs/ui/index.md)     | The DOM UI packages, the match HUD, Storybook and UI tests; rules in [`../best-practices/ui.md`](../best-practices/ui.md) |

## Repository layout

> **Status:** Built

| Path              | Holds                                                                                                                                                                           | Kind             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `apps/<dir>`      | Deployable apps: the Astro host that serves the game, the Storybook of the UI components (`apps/storybook`), and later any serverless function or service (signaling, accounts) | `@botzin/<dir>`  |
| `packages/<name>` | Reusable code: shared by two or more workspaces, or a library with a public contract (asset loaders, the WASM bridge)                                                           | `@botzin/<name>` |
| `tooling/<name>`  | Scripts, reusable CLIs, mini apps and automation used by the process: asset re-exporters, unpack/extract scripts, Ghidra helpers, task automation. Never deployed               | `@botzin/<name>` |
| `vendor/`         | External sources we reference: the original game, engine sources, Blender add-ons, other repositories. Git-ignored                                                              | Not a workspace  |
| `work/`           | Scratch output: dumps, extracted scripts, converted assets. Git-ignored                                                                                                         | Not a workspace  |
| `binaries/`       | Binaries we build or fetch that fit neither `vendor/` nor `tooling/` (INV-STRUCTURE-004). Git-ignored. Never original or dumped game binaries                                   | Not a workspace  |
| `docs/`           | Project memory (this folder)                                                                                                                                                    | —                |

### Dependency direction

Set by INV-STRUCTURE-001: any workspace may import, call or bind any other, except that an app never imports
another app. Two apps talk through a shared package or a network contract.

Turborepo and pnpm reject cyclic workspace dependencies, so when two pieces need each other, move the shared part
into a third package.

### Generated files

| File             | Generated from | Committed | Why                   |
| ---------------- | -------------- | --------- | --------------------- |
| `pnpm-lock.yaml` | `pnpm install` | Yes       | Reproducible installs |

## Runtime

> **Status:** Planned. See ADR 0003 and the platform invariants.

```text
┌───────────────── browser ─────────────────┐
│  apps/<host> (Astro, static, from a CDN)  │
│   ├─ three.js WebGPURenderer  ◄─ snapshot │
│   │     ▲ glTF / WebP·AVIF / Ogg loaders  │
│   ├─ JS bridge ──── input/events ──►      │
│   └─ WASM: Torque engine + Botzin game    │
│          simulation, TorqueScript, net    │
│               │ ▲                         │
└───────────────┼─┼─────────────────────────┘
                ▼ │  WebRTC data channels (P2P)
            other peers   (+ serverless signaling / TURN)
```

- **Simulation is deterministic** for the same inputs and tick count, so peers stay in sync. Simulation code takes
  time and randomness as arguments (`@botzin/eslint-config/simulation` enforces this in TypeScript).
- **Renderer assets** (INV-ASSETS-001): the renderer loads glTF, WebP/AVIF and Ogg, or an original format directly
  where a three.js loader for it works (Vanilagy/MarbleBlast, MIT, parses `.dts`/`.dif` in TypeScript). Formats
  without a working loader go through a converter under `tooling/`, as `../odinlite-game` does (its
  `docs/specs/exporter/file-formats.md`: `.glb`, WebP embedded in the GLB, Opus in `.ogg`). T-004 decides, per format,
  which route. The WASM engine may read original formats for collision and terrain. Original and converted files stay
  in `work/` ([release asset staging](../specs/release/versions.md#static-release-staging)).
- **Network messages are MessagePack** with odinlite's extension codec (INV-NET-004). The codec lives in its own
  package, below the `Transport` interface, so swapping P2P for a relay or server never changes the bytes.
- **Torque packets inside MessagePack** (orchestrator decision, 2026-10-30, owner delegated it): game messages are
  encoded as MessagePack structures inside WebAssembly (INV-STRUCTURE-005); the TypeScript transport carries the
  resulting frames as opaque bytes and never decodes them. Only the host fallback of INV-NET-002, if it keeps
  Torque's `NetConnection`, may put a Torque `BitStream` packet in one binary field of such a frame; the frame is
  still MessagePack, so this satisfies INV-NET-004. It is dropped if rollback is adopted.
- **Torque's fixed tick** (32 ms in stock Torque) is kept unless an ADR changes it.
- **Multiplayer model:** rollback first, host-peer fallback; both modes, the gates (T-026, T-027, T-029, T-030)
  and where each part runs are in ADR 0006 (Proposed until reviewed).
- **Rendering is decoupled from the tick** (INV-NET-002, `requirements.md` G1, G4): the simulation runs at a locked tick; the
  renderer runs unlocked and interpolates between the last two snapshots by the tick fraction. The local player is
  predicted ahead of confirmed state and reconciled on correction; remote entities are interpolated. Stock Torque
  already does both (`ProcessList` tick interpolation, `GameConnection` move prediction), so the evidence of how the
  original does it is part of the port (`HYPOTHESIS` until checked in the dump).
- **The snapshot format** between WASM and JS is a versioned contract, to be written in `research/` when the bridge
  exists.
  Proposed: [ADR 0011](../adr/0011-mvp-simulation-in-rust-content-state-snapshot.md) (MVP simulation in Rust; content,
  state and snapshot schemas in `packages/game-schema`).

### Transport

> **Status:** Built (T-017). Code: `packages/transport` (`@botzin/transport`).

- **One interface**, `Transport` (`src/transport.ts`): `peers`, `onPeerJoin`/`onPeerLeave`, `send`/`broadcast`,
  `onFrame`, `stats`, `close`, on two channels, `reliable` (ordered) and `unreliable` (unordered, no retransmission).
  Failures are returned as error values (`UnknownPeerError`, `FrameTooLargeError`, `BackpressureError`,
  `ChannelNotOpenError`), never thrown. It is model-neutral: per-tick input exchange between all peers (rollback,
  INV-NET-002) and a host fallback both fit.
- **Frames are opaque `Uint8Array`s** (INV-STRUCTURE-005): WebAssembly encodes and decodes game messages, the
  transport never looks inside. `@botzin/codec` encodes only the transport's own control messages (the `hello`/`ack`
  readiness handshake). Wire frame: one tag byte (`0` control, `1` game bytes), then the body. Size limits per channel
  (`MAX_FRAME_BYTES`) are checked before sending and before decoding anything received.
- **Implementations:** `createTrysteroTransport` (`src/trystero.ts`; Trystero Nostr strategy, ADR 0008, superseding 0004) and
  `createMemoryHub().join()` (`src/memory.ts`; in-process, optional unreliable loss). Both go through the same
  framing in `src/frame.ts` and `src/send.ts`, so a relay or server implementation changes no game code
  (INV-PLATFORM-004).
- **Trystero mapping:** Trystero only finds peers and owns the `RTCPeerConnection`; the transport opens two negotiated
  data channels on it (id 8 `ordered: true`; id 7 `ordered: false, maxRetransmits: 0`). A peer is announced only
  after a `hello`/`ack` exchange on the reliable channel, because a negotiated channel opens locally before the remote
  has created its end.
- **Security** (INV-NET-003): the room id and secret are 128-bit values from `crypto.getRandomValues`, carried in the
  URL fragment (`#r=<id>&s=<secret>`, `src/room-url.ts`). The secret is Trystero's `password`: it encrypts every
  SDP (AES-GCM) and Trystero's challenge-response proves it before a peer is admitted. `iceMode` defaults to
  `relay-only` when TURN servers are given and to `direct` otherwise, so the transport works with no TURN.
- **One contract suite** (`src/contract.ts`) runs unchanged against every implementation: the peer with the lower
  `localId` drives 1 000 frames per channel, the other echoes. `bun test` runs it on the memory hub;
  `pnpm --filter @botzin/transport test:e2e` runs it in two headless Chromium processes on one room URL (needs
  network access to public Nostr relays and a Chromium binary; see `e2e/run.ts`), and `test:e2e:wrong-secret` checks
  that a peer with a different secret never joins.

### Game data and persistence

> **Status:** Planned. The rules are INV-DATA-001 and INV-DATA-002 in `invariants/data.md`.

- **Definitions** (bots, weapons, items, maps) are JSON objects with a schema, loaded as data. They hold no runtime
  state and no methods. Torque's datablocks are the closest original equivalent.
- **State** that changes during play (health, position, ammo, round, score) is also JSON. It is kept separate
  from the definition it refers to, and is what peers sync and snapshot.
- **Game logic** is functions that take definitions, state, inputs, time and randomness, and return the next state.
  This fits the deterministic-simulation rule above.
- Engine code kept from Torque is not reshaped into this model. The bridge between the two is a translation layer.
- **Persistence**, when a feature needs it, goes through one DB adapter interface. Only the adapter and the seed
  know the SQL dialect; SQLite is the first adapter. The library behind the adapter (a query builder or ORM that
  supports both SQLite and MySQL) is an ADR to write when the first persisted feature appears.
