# 0028. Event-driven lighting rebakes: static geometry, lighting changed only by discrete events, one debounced and amortised rebake path shared with the levers

- **Status:** Proposed (re-architect, 2026-11-14, Modern rendering design revision); needs the independent review
  (T-317). Supersedes in part [ADR 0025](0025-modern-sky.md) (Context "every sky table bakes once at load";
  Decision 1, first bullet "sun set once per match"; R6's "only at load and on a `sky` lever change").
- **Date:** 2026-11-14

## Context

- **Owner, 2026-11-14 (verbatim):** "the per match bake is actally a per-change bake. In a match, things might still
  change, like, the sun position could change. BUT, it wont be per frame or on real time, but maybe, for gameplay
  purposes, an event might teleport the sun to make a map darker, or add a moon, etc. But it happens once on an event
  in a match. But that means that a match might have any number of changes happening, just that they wont be in real
  time on a clock etc. its an event that might happen, which triggers those rebuilds on a debouncer(similar to if the
  dev are modifying levers/controls)".
- **Owner, 2026-11-14:** the map never changes; projectiles and explosions never deform terrain or change a static
  (T-143, [`../research/terrain-damage.md`](../research/terrain-damage.md)).
- **What the docs said before.** ADR 0025 (Accepted with R1-R9): the sun is "set once per match", "every sky table
  bakes once at load", and a developer's lever re-runs the bake "once more". `time-of-day-weather.md` D2 and section
  3.3: every sun-dependent bake runs once at match load. A developer lever re-runs them through one registry
  (`SKY_DEPENDENTS`) with coalescing, then one swap and never a mix. The back copies exist only in debug builds.
  `global-illumination.md` traced probes every frame and recomputed terrain maps "on a crater".
- **What already exists to build on.** The sky state is simulation state (owner, `time-of-day-weather.md` D1): hashed,
  written to the fixed frame's sky block with a `skyRevision` the sim increments on each change (ADR 0024 layout).
  `SetSky` is a simulation debug command, refused against a peer (D11, INV-LEVERS-001). Levers are a debug-only
  registry with `apply` hooks ([ADR 0019](0019-levers.md), [`../architecture/levers.md`](../architecture/levers.md)).
- **Rules that bind it.** Nothing the renderer computes feeds the simulation (INV-LEVERS-001, ADR 0017 item 3.4);
  levers exist only in development and debug builds (INV-LEVERS-001, INV-LEVERS-002); everything drawn moves at
  the frame rate and a presentation-only effect advances by the frame's own time (INV-PLATFORM-007); no allocation
  per frame (`best-practices/threejs.md`).

## Decision

1. **Two kinds of state.** Geometry (terrain, interiors, static shapes) is constant for the whole match: what
   depends on geometry alone is built at load and never again, except when a quality setting changes its size.
   **Lighting inputs** (the sun or moon direction, the sky and cloud coverage, wetness, static and event lights, and
   the look values of the lighting modules) change only through **discrete change events**, any number per match,
   never on a clock and never per frame.
2. **Every change reaches one scheduler, from three sources:**
   - (a) **The frame's sky block.** A new `skyRevision` is one event. It covers the match setup, the `SetSky` debug
     command and any later gameplay event that writes `MatchState.sky`. Designing those gameplay events, and any sky
     block fields they need (an extra light, a moon forced on), is outside this ADR. They stay simulation state,
     hashed, so every peer bakes the same lighting.
   - (b) **A render lever** whose `apply` is `rebake` (ADR 0019). It schedules through the same path in debug and
     development builds.
   - (c) **A quality setting** that changes a bake's size or count. Its `rebuild` reallocates, then schedules a
     rebake.
3. **A change event is a fixed record**, preallocated, filled in place: a renderer-local `revision`, the `source`,
   an **input mask** (one bit per lighting input) and a copy of the new lighting state. A second change before the
   bake starts ORs its mask in and overwrites the state: latest value wins.
4. **One dependency registry**, `LIGHTING_DEPENDENTS`, generalises `SKY_DEPENDENTS`. Each entry names the inputs it
   reads, its outputs, its owner module and its kind (a CPU uniform write, or a GPU bake split into chunks). An
   event runs every entry whose inputs intersect the mask, in dependency order. The table is in
   [`../modern-rendering/lighting-rebakes.md`](../modern-rendering/lighting-rebakes.md). A test fails when a Modern
   feature creates a lighting-dependent resource that no entry lists.
5. **Debounce.** A trailing window `rebake.debounceMs` (proposal 150 ms) restarts on each event. A cap,
   `rebake.maxWaitMs` (proposal 500 ms), forces a start during a continuous burst such as a lever drag. Both are
   levers in the `rebake` group, with these source defaults in production.
6. **Amortised bake, old result shown.** GPU entries run in fixed-size chunks within `rebake.frameBudgetMs` of GPU
   time per frame (proposal: 1 ms on the host, scaled by the device's class, calibrated once at load). They write
   into **target** copies while every frame keeps drawing the **display** copies and the old uniforms. CPU entries
   compute into a staged state that is not yet applied.
7. **Blend, no pop.** When every entry has finished, the frame crosses from the old lighting to the new over
   `rebake.blendMs` (proposal 600 ms), advanced by frame time (INV-PLATFORM-007):
   - baked textures and buffers: `display = mix( previous, target, t )` by one small compute pass per frame, only
     during the blend;
   - uniforms (colours, exposure, fog): interpolated in place;
   - the light's direction: interpolated by the same `t`. Cascades already render every frame.

   At `t = 1` the roles swap without a copy. `rebake.blendMs = 0` gives the old one-frame swap.

8. **Latest wins, with progress guaranteed.** A new event cancels a running bake only while the bake has done less
   than half its chunks. Past half, the bake finishes and blends, and the new event waits in the one pending slot.
   A blend in progress is never cancelled: the next bake blends from whatever is displayed.
9. **A latency bound.** `rebake.maxLatencyMs` (proposal 2,000 ms from the debounced start to the end of the blend at
   the tier defaults). When the remaining chunks would overrun it at the current budget, the scheduler raises the
   per-frame budget for the rest of the bake: a heavier frame is preferred to the drawn lighting lagging the hashed
   state for longer.
10. **Deterministic bakes.** A bake's result is a function of the lighting state, the static geometry and the
    settings only. Ray sets are fixed per probe or texel, never indexed by the frame count, and chunk order and
    count do not change any value. So a rebake equals a fresh load at the same state, and "change and back" equals
    the first bake (on one GPU and driver; GPU float results may differ across vendors, which is allowed because
    the simulation never reads them).
11. **Memory: allocated once, in every build.** Target and previous copies of every baked resource are created at
    load beside the display copies, sized for the largest level of the setting, in production as well. Gameplay
    events can happen there, which is what changes from `time-of-day-weather.md`'s debug-only back copies. A change
    allocates nothing. A match restart returns memory to its baseline.
12. **Rendering only.** The simulation never reads a bake, the scheduler, the event record or a `rebake` lever.
    Determinism of the simulation is untouched. The sky state stays the only lighting input the simulation holds,
    and it holds it for fairness, not for any rule.

### What this supersedes in ADR 0025

- **Context, "every sky table bakes once at load":** the sky tables, the library cube and its unused PMREM bake at
  load and again on each lighting change event that sets the sun or coverage bit.
- **Decision 1, first bullet, "Sun set once per match ... nothing is driven by time":** the sun is set at load from
  the sky state and again on each change event, through `setSunDirection` then `Sky.update` as one entry of
  `LIGHTING_DEPENDENTS`. Still nothing is driven by time: changes come from events, never from a clock.
- **R6, "only at load and on a `sky` lever change":** read "at load and on each lighting change event". The shared
  options object and the per-frame star update stay as R6 says.
- Everything else in ADR 0025 stands: the library choice, R1 to R5, R7 to R9, the fixed view height, the fallback
  and its triggers. Trigger (c) of 0025, the load-time bake on the Low class, now also bounds a runtime rebake's sky
  entry.

## Why

- **The owner's model is events, not a clock.** A per-frame tracer (the old probe GI) pays every frame for a change
  that happens a few times per match, if at all. A bake per event pays once per change.
- **Debounce matches the lever path the owner named.** One scheduler for gameplay events, sky levers and render
  levers means one code path to test, and a lever sweep exercises exactly what a gameplay event will.
- **Amortise, then blend.** A one-frame rebake hitches on slow devices: about 55 ms on the Low class for the sky
  entries alone (`time-of-day-weather.md` section 3.3, estimates). A probe bake is larger still. The old spec's
  hard swap is a visible pop for a gameplay event that "teleports the sun". Spreading the work and crossfading costs
  one extra copy per baked resource and a tiny blend pass during the transition.
- **Alternatives rejected:**
  - (1) **Per-frame incremental GI with hysteresis** (the previous plan): continuous cost for no continuous change,
    and its result depends on frame history, so "change and back" was exact only after a special settle.
  - (2) **Precomputing several suns** (a horizon map with 16 azimuth sectors, `research/time-of-day-weather.md`):
    gameplay events can set any sun, a moon or extra lights, so no fixed set covers them. It also costs 16 times
    the memory.
  - (3) **A hard swap only** (the old `sky.sliced` mode): it pops.
  - (4) **Cancelling on every event:** a stream of events could starve the bake forever. The half-way rule
    guarantees progress.
  - (5) **A local, unhashed lighting override for gameplay events:** it would let peers draw different lighting,
    which the owner ruled out for the sky state (`time-of-day-weather.md` D1, owner answer 8).

## Consequences

- `time-of-day-weather.md` section 3 and D2 become "the bakes, per lighting change". Its section 3.3 now points to
  `lighting-rebakes.md` for the scheduler, the dependency table, the debounce, the budget and the blend, and keeps
  the sky levers. `SKY_DEPENDENTS` is renamed `LIGHTING_DEPENDENTS` and gains the entries of the GI and shadow pages.
- Probe GI, the terrain horizon shadow (now a static sun-shadow bake) and the terrain sky visibility become bakes
  ([ADR 0027](0027-three-mesh-bvh-bake-time-tracing.md)). The per-frame list shrinks to what truly moves: bots,
  projectiles, effects, water, clouds drifting with the gameplay wind, cascades, screen-space passes and the fog
  volume.
- Gameplay lighting events are future and partly undecided (owner, 2026-11-14), but the model must support any number
  of them per match, on any input, without changes outside each event's own sim field and input bits.
- Production builds carry the target and previous copies: a fixed memory cost per tier, listed per entry in
  `lighting-rebakes.md`.
- Peers apply a change at slightly different wall-clock times, by their bake speed, bounded by
  `rebake.maxLatencyMs`. The owner accepted this for competitive matches (2026-11-14): no shared display tick
  (`lighting-rebakes.md`, "Owner answers").
- Lever `apply` gains a `rebake` value beside ADR 0019's `live`, `rebuild` and `restart` (ADR 0019 is Proposed): the
  registry calls the lever's write, then the scheduler with the lever's input bits. The lever panel needs no change.
