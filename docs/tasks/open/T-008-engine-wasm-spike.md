# T-008: Spike — build the engine with Emscripten

- **Goal:** G3
- **Agent:** re-analyst
- **Oracle:** `echo("hello");` prints in the browser console from the WASM build, in an automated browser test
- **Attempts:** 0/3
- **Depends on:** — (spike on a candidate base; T-022 decides the base from it)

## Objective

Compile the chosen engine base to WASM, headless (no renderer), running a console script.

## Done when

- [ ] Existing Torque Emscripten ports surveyed (Q3)
- [ ] Platform layer stubbed (window, input, net, file I/O via Emscripten FS)
- [ ] `echo("hello");` runs in the browser console

## Questions

## Attempt log

## Triage (2026-10-30, re-architect)

**Decision: defer.** Not needed for the MVP.

- **Why.** ADR 0011: "T-008/T-022 no longer block the MVP". No Torque C++ runs in the MVP tick. The local and
  two-browser slices already run the Rust simulation as WebAssembly (T-059, T-066). INV-PLATFORM-002 (owner
  clarification) is met by Rust compiled to WebAssembly.
- **Trigger to resume.** The ADR 0011 revisit trigger fires: a collision or player-movement parity task is blocked
  after 3 attempts, and its `re-architect` confirms that a Rust rewrite cannot pass. The closest candidate is T-049
  (player movement, 2/3 attempts, attempt 3 running).
- **When it resumes, rescope first.** `echo("hello")` from a headless engine is the wrong spike for that trigger.
  ADR 0011's review (item 8) wants one Torque piece behind `WorldQuery`, called as a step function, linked into the
  one module of ADR 0007 Decision 3. The spike must also name C++ that may legally be compiled in. The reference
  trees are unlicensed and read-only (copy no code), the owner has no TGE source, and Torque 3D is MIT. That choice
  belongs to T-022.
- **Unchanged.** Oracle, Attempts 0/3. Q3 stays open.

## Note (2026-10-30, re-architect): Q3 answered; rescoped; still deferred

- **Q3 answered** (`research/engine-version.md`, "WebAssembly ports of Torque"). No Emscripten or WASM port of TGE
  or Torque 3D exists. Torque 2D (MIT) has an in-tree Emscripten platform (`engine/source/platformEmscripten/`),
  which is useful only as a pattern for platform stubs. The "surveyed (Q3)" done item is met by that section.
- **Rescope (ADR 0014, Proposed).** The base is Torque 3D (MIT), the only Torque C++ that may be compiled in. The
  reference trees are never compiled. When the task resumes, replace the objective and oracle. Objective: one named Torque 3D piece (the piece ADR 0011's
  revisit trigger names, e.g. collision behind `WorldQuery`) as a step function behind a Rust seam, linked into one
  module (ADR 0007 Decision 3). The toolchain is chosen between Emscripten and `wasm32-wasip1` + wasi-sdk + `wasm-ld`,
  built on Windows, Linux and macOS (INV-PLATFORM-005). Oracle: that piece's golden-trace oracle against the original
  in Wine (`architecture/validation.md`, "Gameplay rule or formula") passes in an automated browser run
  (agent-browser), the same check a Rust rewrite of the piece would face. `echo("hello")` is dropped: ADR 0011 runs
  no TorqueScript in the tick.
- **Still deferred, stays in `open/`.** Trigger unchanged: ADR 0011's revisit trigger (T-049 is the nearest
  candidate), or a post-MVP goal that needs Torque code. Attempts 0/3.
