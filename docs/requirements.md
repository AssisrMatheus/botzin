# Requirements

> **Status:** Built

## Context

- **Game:** Botzin, Green Land Studios (Brazil). Last client version is 1.17 (2007-03-16, per `news.txt`).
- **Permission:** The owners granted permission to reverse-engineer it. They don't have the original source.
- **Engine:** GarageGames Torque. The engine source is open source. Which exact version Botzin used is still unconfirmed (see `research/open-questions.md`).
- **Kind of game:** An online game with login, lobby, shop/avatar and an updater. Gameplay features artillery-style weapons (guided missile), wind, shields, drones and surprise boxes. Rules for turns and rounds are not yet documented.

## Goals

### MVP definition (owner, 2026-11-07)

The first MVP is: the Classic preset (looks, plays and behaves like the original), one bot, one weapon, one map, all
of their sound effects, a UI roughly similar to the original's built from its own image files (not final or 1-to-1
yet), and no lobby, room or profile. Work outside this list waits until the MVP is done.

**Match size (owner, 2026-11-08).** The MVP milestone is a match between two players in two browsers, each controlling
two Bot01 bots (four in total, as the original's `serverCmdSelectNumBotz` allows), with SingleCannon on world_1, the
Classic preset, and every SingleCannon projectile, effect and sound working as in the original.

**Difficulty (owner, 2026-11-07).** The MVP includes the original's three difficulty rooms, under their original names NOVICE, ADVANCED and PRO,
each with the rules and helper tools the original gives it, chosen with a URL query parameter (`?difficulty=novice|advanced|pro`; NOVICE when absent; there is no lobby).

### G1: Renderer on three.js + WebGPU

- Rendering uses three.js `WebGPURenderer` (`three/webgpu`), with shaders in TSL.
- The render loop runs at an unlocked frame rate, decoupled from the simulation's locked fixed tick (owner, 2026-10-30). The renderer interpolates between simulation snapshots, so motion is smooth at any refresh rate.
- For the MVP the rendering follows the original's look, not necessarily its implementation (owner, 2026-10-30). The renderer must be built so these can be added after the MVP without rewriting it: real-time shadows, god rays, bloom and HDR, and fog and volumetrics.
- **Graphics presets (owner, 2026-11-07).** Rendering and the in-game UI come as modular presets the user can switch
  between: **Classic**, **Modern** and the user's own **Custom** settings. The MVP ships Classic only.
  - **Classic** is the original's look 1-to-1: same lighting, baking (lightmaps), fog and so on, at the canvas's own
    rendering resolution, with the original 4:3 in-game UI. It is still built with modern engine code (WebGPU, TSL
    shaders, GPU parallelism, batching) for performance and so code is shared with Modern; only the target look is
    the original's.
  - **Modern** is a re-imagined look with a classic feel: the same models and textures, an improved UI based on the
    classic one (not 4:3, with quality-of-life additions), real-time lighting, HDR, glow and bloom, emissives, updated
    particle effects, modern anti-aliasing, raymarching, global illumination, voxelized volumetrics, fog, god rays and
    ambient occlusion, still heavily batched and parallel. Every Modern feature is researched and profiled when it is
    implemented.
  - **Custom** lets the user pick individual settings across both.
- WebGPU is the primary backend wherever an adapter exists; browsers without WebGPU fall back to three.js's WebGL 2 backend with the Classic look only (INV-PLATFORM-001, ADR 0066). Browsers with neither get a clear "unsupported browser" message instead.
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

- **Match integrity and anti-cheat (owner, 2026-11-07).** The game must protect the integrity of every match as far as
  a browser game can, over every transport (P2P, the relay, and a hosted server later; the client supports all of
  them).
  - Accepted: client modifications that change only the player's own view (visual changes, their own perspective),
    and, without a hosted server, the extra access a player who hosts may have. The browser is a fragile, inspectable
    platform; the design assumes the client can be read and changed.
  - Required: research existing solutions and design ours so a running match can be shown valid, and so a ranked
    match's state or replay, when uploaded, is re-simulated and validated by a validation service. That service does
    not run live matches; it replays the recorded inputs through the same deterministic sim faster than real time,
    since it waits for no player.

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
