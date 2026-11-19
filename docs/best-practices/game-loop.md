# Game loop, input and performance

> **Status:** Built

General practices for the browser side of the game: the frame loop, timing, input, determinism at the WASM
boundary, workers, profiling and mobile. Renderer rules (three.js, WebGPU, TSL, assets) are in
[`threejs.md`](threejs.md); language rules in [`typescript.md`](typescript.md) and [`rust.md`](rust.md).

The split is fixed by ADR 0003, ADR 0011 and INV-STRUCTURE-005: the Rust simulation in WASM owns every rule and
advances in fixed ticks; TypeScript is the shell that reads input, steps the simulation, draws its snapshots and runs
the Solid HUD. The target is 60 fps on a mid-range phone (ADR 0012).

## The frame loop

One loop drives the shell. Each frame does the same steps in the same order:

1. **Read time** from the loop callback's timestamp (or `performance.now()`), never `Date.now()`: it is monotonic and
   sub-millisecond.
2. **Clamp the frame delta** to a maximum (the match engine uses `MAX_FRAME_MS`). After a stall or a hidden tab, the
   game resumes instead of simulating seconds in one frame.
3. **Feed time to the simulation in fixed ticks.** Add the delta to an accumulator; while it holds a whole tick,
   step the simulation once and subtract the tick. Cap the steps per frame so a slow device drops time rather than
   falling into the "spiral of death" where catching up costs more than the time it catches up.
4. **Interpolate.** The leftover fraction `alpha = accumulator / tick` places every entity between the last two
   snapshots. The render rate is unlocked and independent of the tick (`docs/requirements.md` G1).
   Not only entity positions: camera centres and angles in every mode, animation progress and transitions, and
   effects that follow sim state too (INV-PLATFORM-007). A new value read from the sim gets a previous copy taken
   each tick and a getter at `alpha`; a cut (respawn, new camera target or mode) sets previous = current.
5. **Draw** the scene, then let the HUD read the same snapshot. The HUD never drives the simulation.

**Rules:**

- **One loop.** `renderer.setAnimationLoop(frame)` is the only frame callback (see `threejs.md`). Systems register
  with it; none starts its own `requestAnimationFrame` or `setInterval`.
- **Use `Timer`, not `Clock`,** if you need three.js's time helper: `Clock` is deprecated since r183. `Timer` reads
  delta and elapsed time once per `update()` and, after `timer.connect(document)`, avoids a huge delta when the tab
  comes back.
- **The rAF rate is the display's rate.** It may be 60, 90, 120 Hz or throttled; never assume 60. Nothing visual is
  tuned in "per frame" units; use seconds.
- **A networked match does not run on rAF.** Browsers stop `requestAnimationFrame` in hidden tabs, so a rollback or
  lockstep match steps on its own timer (the match engine's `pump`) and only drawing pauses. A local match may pause
  with the tab.

Sources: [Gaffer On Games: Fix your timestep](https://gafferongames.com/post/fix_your_timestep/),
[MDN: requestAnimationFrame](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame),
[three.js Timer (r187)](https://github.com/mrdoob/three.js/blob/r187/docs/pages/Timer.html.md).

## Visibility and pausing

- **Listen to `visibilitychange`.** When `document.hidden` turns true, stop drawing, mute or suspend audio, and
  release held input. On return, reset the frame clock (`lastMs = undefined`) so the first delta is zero.
- **Timers are throttled in hidden tabs.** `setTimeout` and `setInterval` may run as rarely as once a second or
  less. Pages with an open WebRTC connection or playing audio are throttled less (MDN), but don't rely on any rate:
  the network layer must tolerate a peer that falls behind (ADR 0010, adaptive input delay).
- **Release input on `blur`.** A key held when the window loses focus never fires `keyup`; clear the held set on
  `blur` and on `visibilitychange`.
- **Render only when something changes** outside a match (menus, loading, a paused game). An idle screen that draws
  at 120 Hz drains the battery for nothing.

Sources: [MDN: Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API),
[three.js manual: Rendering on demand](https://github.com/mrdoob/three.js/blob/r187/manual/pages/rendering-on-demand.html).

## Input

Input is data. The shell turns browser events into a per-tick command for the simulation; the simulation never sees
a DOM event.

1. **Events record, the tick consumes.** Event handlers only update an input state (held keys, pointer position,
   pressed this frame). Once per tick the shell turns that state into the tick's input record, the same record the
   network sends and rollback replays.
2. **Physical keys:** match on `KeyboardEvent.code` (`KeyW`), not `key`, so the layout (AZERTY, ABNT2) doesn't move
   the controls. Show the player `key` in the UI.
3. **Pointer Events for mouse, touch and pen,** one code path. Use `getCoalescedEvents()` when aiming needs every
   sample between frames; otherwise the last position per frame is enough.
4. **Touch:** set `touch-action: none` on the canvas so the browser doesn't scroll or zoom, and size touch targets in
   CSS pixels.
5. **Mouse look:** request the Pointer Lock API from a user gesture and handle the user leaving it (`Esc`).
6. **Gamepads are polled** with `navigator.getGamepads()` once per frame; there is no event per button.
7. **Never `preventDefault` globally.** Scope it to the canvas so the HUD's forms and accessibility keep working.

Sources: [MDN: KeyboardEvent.code](https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent/code),
[MDN: getCoalescedEvents](https://developer.mozilla.org/en-US/docs/Web/API/PointerEvent/getCoalescedEvents),
[MDN: touch-action](https://developer.mozilla.org/en-US/docs/Web/CSS/touch-action),
[MDN: Pointer Lock API](https://developer.mozilla.org/en-US/docs/Web/API/Pointer_Lock_API),
[MDN: Using the Gamepad API](https://developer.mozilla.org/en-US/docs/Web/API/Gamepad_API/Using_the_Gamepad_API).

## Determinism

Lockstep and rollback (ADR 0006, ADR 0010) only work if every peer computes the same next state from the same
inputs. These rules apply to the Rust simulation; the TypeScript side keeps them by not touching game state.

- **The tick is a pure function:** `next = tick(content, state, inputs)`. No wall-clock time, no I/O, no async, no
  reading from the renderer or the DOM.
- **Seeded randomness lives in the state.** A small seeded generator (for example PCG or xorshift) is part of the
  state, so rollback restores it with everything else. Never `Math.random` or an OS source inside the tick.
- **Ordered iteration only.** Rust's `HashMap` uses a randomly seeded hasher, so its iteration order differs between
  runs. Iterate `Vec`s, sorted keys or `BTreeMap`; sort entities by id before any order-dependent step.
- **Same binary, same floats.** Basic WASM float arithmetic is IEEE-754 and the same on every engine, except the bit
  pattern of NaNs. Keep NaNs out of state, don't enable relaxed SIMD, and compute `sin`, `sqrt` and friends inside
  the WASM module, never through JavaScript's `Math`. Every peer must run the same `.wasm` build; a native build may
  round differently (`HYPOTHESIS` until a cross-browser parity test covers it).
- **Rollback-friendly state:** plain data with no pointers into JS, cheap to copy, kept in a fixed ring of recent
  ticks. Hash the state each tick and compare hashes between peers to detect a desync at the tick it happens.
- **Presentation may differ between peers.** Particles, camera shake and sound use their own randomness and time;
  they are never read back.

Sources: [Gaffer On Games: Deterministic lockstep](https://gafferongames.com/post/deterministic_lockstep/),
[Infil: rollback netcode explained](https://ki.infil.net/w02-netcode-p5.html),
[WebAssembly design #619: NaN bit patterns](https://github.com/WebAssembly/design/issues/619),
[Rust: HashMap (random hashing)](https://doc.rust-lang.org/std/collections/struct.HashMap.html).

## The WASM boundary

- **Cross it once per tick, in bulk.** Pass a tick's input as one record and read the snapshot as one block, not one
  call per entity.
- **Read snapshots without copying** where you can: a typed-array view over WASM memory. Re-create the view after
  any call that may grow memory: `WebAssembly.Memory.grow` detaches the old `ArrayBuffer`, and a stale view reads
  zero length.
- **The snapshot is read-only to TypeScript.** Copy what you keep across ticks (the previous snapshot for
  interpolation) into preallocated buffers.

Sources: [MDN: WebAssembly.Memory.grow](https://developer.mozilla.org/en-US/docs/WebAssembly/Reference/JavaScript_interface/Memory/grow).

## Libraries and physics

Use a library only when the original's code does not already handle the job and a native port is not the better path.
The evidence decides; record the choice in an ADR comparing at least one other candidate. For animation,
[anime.js with its three.js adapter](https://animejs.com/documentation/adapters/threejs-adapter/) is only for tweens
and UI or presentation motion, never character skeletal animation (DTS sequences stay ported) or gameplay state;
no tween drives anything the simulation reads.

Gameplay physics stays in the deterministic Rust/WASM simulation. Use [Jolt](https://github.com/jrouwe/JoltPhysics)
with cross-platform determinism enabled, through a Rust binding or C++ compiled into the same WASM module
([ADR 0007](../adr/0007-rust-workspace-and-wasm-linkage.md); [ADR 0014](../adr/0014-no-engine-base-torque3d-mit-only-cpp.md)
for any C++). JoltPhysics.js is only for renderer-side effects that never feed back into the simulation.

## No garbage in the loop

A garbage-collection pause of a few milliseconds is a dropped frame on a phone.

- **Avoid allocation per frame or per tick:** no object or array literals, closures, spread, `map`/`filter` chains,
  template strings or `.clone()` in the loop. Reuse scratch objects and preallocated arrays. A minimal measured
  residue is accepted (owner, 2026-11-19): profile again after each big milestone and refactor what makes sense, never
  chase absolute zero at the cost of time or maintainability ([threejs.md](threejs.md#memory-leaks-and-object-pools)).
- **Pools with caps** for reusable objects created by gameplay events. Each pool, geometry, material, texture, render
  target, listener and subscription has an owner that releases or disposes it on despawn, match end and teardown.
  A task adding pooled or GPU objects names the cleanup path and adds a check that `renderer.info` memory counts and
  pool sizes return to baseline after a match restart (see [object pools](threejs.md#memory-leaks-and-object-pools)).
- **Events on the bus reuse payload objects** or carry primitives in hot paths; the HUD subscribes to coarse state,
  not to every frame.
- **Check it:** record a 30-second match in the DevTools Performance panel with memory enabled; the JS heap should be
  flat between GC sawteeth that are small and rare. A rising floor is a leak; tall teeth are per-frame garbage.

Sources: [Chrome DevTools: Performance panel](https://developer.chrome.com/docs/devtools/performance).

## Workers

- **Move parsing and decoding off the main thread** (original Torque formats, large JSON, image decode with
  `createImageBitmap`). The main thread keeps input, the loop and the draw.
- **Transfer, don't copy.** Send `ArrayBuffer`s and `ImageBitmap`s as transferables in `postMessage`.
- **`SharedArrayBuffer` needs cross-origin isolation** (`Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp`), which restricts third-party embeds and some CDNs. Adopting it, or
  moving the simulation or rendering (`OffscreenCanvas`) into a worker, is an architecture change and needs an ADR.
- **Workers don't make work cheaper,** they move it. Measure the main thread first.

Sources: [web.dev: Off the main thread](https://web.dev/articles/off-main-thread),
[MDN: Transferable objects](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects),
[MDN: SharedArrayBuffer security requirements](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/SharedArrayBuffer).

## Profiling

Measure before optimising, and measure the right clock.

- **CPU:** the DevTools Performance panel, with CPU throttling (4× or 6×) to approximate a phone. Wrap the loop's
  phases in `performance.mark` / `performance.measure` (the match engine already emits `botzin:sim` and
  `botzin:render` with `debugPerformance`) so they show in the timeline.
- **GPU:** create the renderer with `trackTimestamp: true`, then read `renderer.resolveTimestampsAsync('render')`
  (`TimestampQuery.RENDER`; `'compute'` for compute). Chrome quantises timestamps to 100 µs unless the "WebGPU
  Developer Features" flag is on; GPU-time oracles also follow ADR 0012's clock rules.
- **rAF intervals are not GPU time.** They are paced by vsync and say nothing about headroom.
- **Counts:** `renderer.info.render.drawCalls`, `triangles` and `renderer.info.memory` (`threejs.md`).
- **On the phone:** profile a real device over USB with `chrome://inspect` (Android) or Safari Web Inspector (iOS).
  Desktop throttling does not reproduce a mobile GPU.

Sources: [Chrome DevTools: Performance panel](https://developer.chrome.com/docs/devtools/performance),
[Chrome: WebGPU developer features](https://developer.chrome.com/docs/web-platform/webgpu/developer-features),
[Chrome: remote debugging Android](https://developer.chrome.com/docs/devtools/remote-debugging),
[MDN: performance.mark](https://developer.mozilla.org/en-US/docs/Web/API/Performance/mark).

## Mobile: battery, heat and support

- **Budget for the throttled phone, not the cold one.** Phones lower their clocks after minutes of sustained load.
  Test performance over a 15–30 minute session, not the first minute (`HYPOTHESIS`: the duration comes from native
  mobile guidance, not a browser measurement).
- **Resolution is the biggest lever.** Shaded pixels scale with the pixel ratio squared. Keep the render scale a
  setting, and lower it (or drop optional effects) when frame time rises for several seconds.
- **Don't draw what didn't change** (menus, pauses), and stop the loop when hidden.
- **Unlock audio on the first user gesture.** Browsers start an `AudioContext` suspended until the user interacts.
- **WebGPU support is narrower on phones:** Chrome on Android 12+ with Qualcomm or ARM GPUs since Chrome 121, Safari
  on iOS 26. Everything else gets the clear refusal required by INV-PLATFORM-001 and G1.

Sources: [web.dev: WebGPU supported in major browsers](https://web.dev/blog/webgpu-supported-major-browsers),
[MDN: Web Audio best practices](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Best_practices),
[Android Developers: hardware scaler](https://android-developers.googleblog.com/2013/09/using-hardware-scaler-for-performance.html).
