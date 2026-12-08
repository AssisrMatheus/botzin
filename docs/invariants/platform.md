# Invariants: platform

> **Status:** Built

## INV-PLATFORM-001: Rendering is three.js, WebGPU primary with a WebGL 2 Classic fallback

> **Status:** Active · **Decided:** 2026-10-30, project goals · **Amended:** 2026-12-08, owner: WebGL 2 Classic fallback
> where WebGPU is missing

- The game renders through three.js.
- WebGPU is the renderer wherever the browser has an adapter.
- A browser without WebGPU renders on three.js's WebGL 2 backend as a fallback shell with the Classic look.
- A browser with neither gets the "unsupported browser" message.
- No code path prefers WebGL 2 over an available WebGPU, except the explicit test knob (`?renderer=webgl2`).

<details><summary>Wording before the 2026-12-08 amendment</summary>

> **Status:** Active · **Decided:** 2026-10-30, project goals

The game renders through three.js on the WebGPU backend. There is no WebGL path, including three.js's automatic
WebGL2 fallback. A browser without WebGPU gets an "unsupported browser" message.

</details>

## INV-PLATFORM-002: The engine and game logic run as WebAssembly

> **Status:** Active · **Decided:** 2026-10-30, project goals

The Torque engine and the recovered game code are compiled to WebAssembly and run in the browser.

Owner clarification (2026-10-30, T-044): recovered game logic and engine behaviour may be re-implemented in Rust and
compiled to WebAssembly; that satisfies this rule. Torque's own C++ is compiled in only where a piece cannot be
reproduced (ADR 0011).

## INV-PLATFORM-003: WebAssembly never renders

> **Status:** Active · **Decided:** 2026-10-30, project goals (ADR 0003)

The WebAssembly side produces game state; the JavaScript side renders it with three.js. WebAssembly code never
calls a graphics API.

## INV-PLATFORM-004: Playing never requires a server we operate

> **Status:** Active · **Decided:** 2026-10-30, project goals · **Amended:** 2026-11-07, owner: dedicated servers
> become an option

- The client is served from a CDN.
- Peer-to-peer and player-hosted matches always work without any server we operate for gameplay.
- Dedicated game servers are optional: run by us or self-hosted by players, and they run on Windows, Linux and macOS
  (INV-PLATFORM-005).
- Every other server-side piece (signaling, relay, accounts, replay validation) is serverless or managed.

<details><summary>Wording before the 2026-11-07 amendment</summary>

> **Status:** Active · **Decided:** 2026-10-30, project goals

The client is served from a CDN. Gameplay traffic goes between players peer-to-peer. Any server-side piece
(signaling, relay, accounts) is serverless or managed. No long-running game server we operate is required to play.

</details>

## INV-PLATFORM-005: Every binary, tool and server runs on Windows, Linux and macOS

> **Status:** Active · **Decided:** 2026-10-30, owner rule

Everything the project builds or uses to build, check and serve the port runs on Windows, Linux and macOS: built
binaries, tools under `tooling/`, scripts, hooks, dev servers and any server-side piece. No piece may depend on one
operating system's shell, paths or utilities. Where a piece needs a platform-specific dependency, it supports all
three, or it is replaced.

Scope (owner, 2026-10-30): the app and what produces it (`apps/`, `packages/`, `tooling/`, built binaries,
servers, project hooks and package scripts). The agents' own orchestration (`.claude/`, `.codex/`, such as
`.claude/scripts/codex-agent.sh`) is how the owner builds the port, not part of it, and is exempt.

## INV-PLATFORM-006: Browser automation uses agent-browser

> **Status:** Active · **Decided:** 2026-10-30, owner rule · **Amended:** 2026-11-07, owner: Claude in Chrome for real-GPU
> timing

Every browser automation the project writes (end-to-end tests, oracles, captures, screenshots) drives the browser
with [agent-browser](https://github.com/vercel-labs/agent-browser). Browser tests written before this rule with
Playwright move to agent-browser in T-039, which the orchestrator schedules once the tasks running on 2026-10-30
finish; new ones never use Playwright, Puppeteer or Selenium. Cross-engine checks
use the engines agent-browser supports (Chrome now; Safari through its WebDriver backend on macOS later).

Exception (owner, 2026-11-07): GPU timing measurements that need the host's real GPU use Claude in Chrome (the
owner's Chrome with its hardware adapter), because the agent-browser test browser renders on SwiftShader, a software
adapter (T-138). Tests, oracles and captures stay on agent-browser.

## INV-PLATFORM-007: The simulation steps at its tick; everything drawn moves at the frame rate

> **Status:** Active · **Decided:** 2026-11-09, owner rule after T-182

The simulation advances in fixed ticks and stays deterministic. Everything the player sees move, turn or animate
moves at the rendered frame rate, never in steps at the tick rate, in every phase and every camera mode. That covers
positions, rotations, camera centres and angles, animation progress and transitions, and effects that follow
simulation state. A drawn value that comes from the simulation is shown between its last two simulation states at the
frame's fraction of a tick. A presentation-only effect advances by the frame's own time. A cut (respawn, teleport,
new camera target or mode) snaps to the new state instead of blending from the old one. Interpolated values are
presentation only and never feed back into simulation state.

Amended 2026-12-04, owner ("Yes, immediate look"; "Not for now, let's start small"): the local player's camera look
angles are shell state: the camera shows them in the frame they change, and the simulation receives them per tick.
The own bot's drawn heading, weapon elevation and trajectory aid stay interpolated.

Why: the rule was missed twice, and each time the owner saw it on screen. Animation transitions stepped per tick
until T-155 (`5ec5c77`), and the orbit camera's angles did outside the `active` phase until T-182 (`015b68d`).
