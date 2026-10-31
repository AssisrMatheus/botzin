# Requirements

> **Status:** Built

## Context

- **Game:** Botzin, Green Land Studios (Brazil). Last client version is 1.17 (2007-03-16, per `news.txt`).
- **Permission:** The owners granted permission to reverse-engineer it. They don't have the original source.
- **Engine:** GarageGames Torque. The engine source is open source. Which exact version Botzin used is still unconfirmed (see `research/open-questions.md`).
- **Kind of game:** An online game with login, lobby, shop/avatar and an updater. Gameplay features artillery-style weapons (guided missile), wind, shields, drones and surprise boxes. Rules for turns and rounds are not yet documented.

## Goals

### G1: Renderer on three.js + WebGPU

- Rendering uses three.js `WebGPURenderer` (`three/webgpu`), with shaders in TSL.
- The render loop runs at an unlocked frame rate, decoupled from the simulation's locked fixed tick (owner, 2026-10-30). The renderer interpolates between simulation snapshots, so motion is smooth at any refresh rate.
- For the MVP the rendering follows the original's look, not necessarily its implementation (owner, 2026-10-30). The renderer must be built so these can be added after the MVP without rewriting it: real-time shadows, god rays, bloom and HDR, and fog and volumetrics.
- No WebGL path. three.js falls back to WebGL2 by default; that fallback must be disabled, and unsupported browsers get a clear message instead.
- Torque asset formats are loaded into three.js: DTS (shapes), DSQ (animations), DIF (interiors), TER (terrain), IFL, DML, and GFT/fonts for the UI.

### G2: Recover game-specific modules

- Document how the game works: match flow, turns, rounds, rules, scoring, weapons, items, wind, physics parameters, and game state.
- Separate stock Torque code from Botzin-specific code (in C++ and in TorqueScript).
- Every rule recorded in `research/` must cite its evidence.

### G3: WebAssembly build + bridge

- Compile the engine and the recovered game code to WASM (Emscripten unless an ADR says otherwise).
- Torque's simulation, scripting and game logic run in WASM.
- A bridge layer passes scene state from WASM to three.js (transforms, shape instances, animation state) and input/events back.
- The original OpenGL rendering path is not used.

### G4: Networking

- Replace Torque's UDP `NetConnection` transport with a browser-capable transport, preferably peer-to-peer (WebRTC data channels).
- Keep Torque's higher-level net model (ghosting, events, datablock transfer) where practical.
- Choose a library through an ADR, after evaluating candidates.
- Client-side prediction is required (owner, 2026-10-30): the local player's inputs apply on the next local tick, and are reconciled when the authoritative state arrives. Remote entities are interpolated (or extrapolated) between received snapshots.

### G5: Hosting

- Static assets, WASM and JS are served from a CDN.
- Server-side pieces are serverless and minimal: signaling and TURN at most.
- Gameplay traffic is peer-to-peer.

## Non-goals (for now)

- Byte-matching decompilation of `botzin.gll`.
- Reviving the original login, shop or updater servers. Whether to replace them is open (see `research/open-questions.md`).
- Native desktop builds.

## Known risks

- **The game server may have owned the rules.** If the original server was authoritative, part of the game logic was never in the client. We'd have to reconstruct it from client behaviour, scripts and observation.
- **The engine binary is packed.** `botzin.gll` must be unpacked before static analysis.
- **TorqueScript isn't on disk.** Scripts are probably embedded in the packed binary or were downloaded at runtime.
- **The original servers are offline.** OpenMASE (`vendor/Botzin.OpenMASE`) emulates the meta-server and should let the client log in locally (T-010).
- **The renderer may not be cleanly separable.** If the engine is TGE 1.x, rendering is immediate-mode OpenGL spread across many classes, with no GFX abstraction layer like Torque 3D's.
