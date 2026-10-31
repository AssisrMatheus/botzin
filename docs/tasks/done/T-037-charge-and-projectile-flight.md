# T-037: Shot charge curve and projectile flight

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** `research/physics.md` gives the charge-to-launch-speed curve and the projectile integration (gravity, wind, drag if any, tick step, collision test) for the MVP weapon `SingleCannon` (fallback `AssaultRifle`), each step cited (`bin:0x…` with REA evidence, or `script:` citations that pass `cite-check`); and a Rust reference implementation's trajectory for at least 3 recorded shots from the original (offline mode in Wine: launch position, aim, charge and the impact point, captured with REA dynamic tools or a trace) lands within 0.5 world units of each recorded impact
- **Attempts:** 3/3
- **Depends on:** T-035 (done), T-042 (trace capture; attempt 3 waits for it)

## Objective

MVP goal 3 for the projectile. The charge handler is at `bin:0x4c8130`, not decompiled yet (T-035).

## Notes / evidence

`research/game-rules.md` (turn phases, aiming limits and wind); stock TGE `Projectile` and `ShapeBase` in `vendor/` for comparison (copy no code). Dynamic analysis through Wine is allowed (INV-ORIGINALS-004).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** compared the stock Marble Blast Gold and TGE 1.4 projectile tick, checked the rifle and weapon scripts, and opened the unpacked image in REA with Ghidra 12.1.2.
- **Oracle:** FAIL: charge accumulation and original flight integration remain unresolved; no original shots or replay crate were produced.
- **Output:** REA `analyze_function(0x4c8130)` reports no procedure at that address; `inspect_native_instruction` decodes `MOV EAX,dword ptr [ESP + 0xc]`, and `resolve_containing_procedure` finds none. A data reference from `0x709399` points there. Ghidra default analysis did not define the registered handler as a function.
- **Learned:** the scripts multiply rifle muzzle velocity 100 by the last image power and add 0.3 times object velocity (`script:base/server/weapon.cs:155 "%projectile.muzzleVelocity * %perc"`, `script:base/server/weapons/assaultrifle.cs:95 "muzzleVelocity = \"100\""`, `script:base/server/weapons/assaultrifle.cs:96 "velInheritFactor = \"0.3\""`). The power rate field is 0.3333; its units and clamp are not established. Stock gravity and raycast are comparison evidence only, not evidence of Botzin's integration.
- **Next:** recover the missing function boundary or inspect instructions and its image-state update; locate the original projectile tick, then capture at least three Wine shots and implement and validate a reference crate.
- **Checks:** cite-check PASS (399 script citations); `rust-gate negative packages/ballistics-ref` FAIL because the crate does not exist. The task-completion line passed after adding the installed Cargo directory to PATH.
- **Post-log rerun:** lint passed; format failed because the concurrently added `packages/determinism-spike` manifest had no `src/lib.rs`. The chained typecheck and test did not run on this rerun. The earlier complete run passed.

### Attempt 2: 2026-10-30, re-analyst (Codex)

- **Tried:** defined `0x4c8130` in a temporary Ghidra project, followed the image update and projectile vtable in REA, compared both stock projectile trees, started offline `world_1` in Wine on Xvfb, attempted a script hook and debugger attachment, and built a partial Rust reference crate.
- **Oracle:** FAIL. `cargo test -p botzin-ballistics-ref` passes 3 calculation tests, but no original launch/impact shot pairs were captured or replayed; therefore the 3-shot 0.5-unit condition has not been run and remains unmet. Collision handling and environment-field provenance are incomplete.
- **Output:** `work/t-037/ghidra.log` shows `0x4c8130` is a slot-checked last-power getter; REA decompiled the actual image update `0x4d51f0`, its state transition `0x4d49f0`, and projectile tick `0x4b5a90`. REA evidence is in `work/t-037/rea-evidence.json`. The tick uses 32 ms, gravity, a wind-dependent increment, drag, and a segment cast. Charge is incremented by an image-state float times 32 ms and clamped 0–1; mapping that float to the rifle's 0.3333 rate is still a hypothesis.
- **Runtime evidence:** the initial `work/t-020` harness copy was missing shapes and crashed on offline entry. Copying the retail `base` assets into `work/t-037/game` let an unmodified executable enter solo `world_1` (`work/t-037/screen8.png`). `-prefs` executes with `noCalls`, so the trace hook never activated. Native GDB attach returned `ptrace: Operation not permitted` (`work/t-037/gdb-attach.log`); WineDbg attached but encountered a WOW64 exception. A separate one-byte `isSecureBuild` instrumented copy was tested, but is not original-shot evidence and yielded no trace.
- **Next:** obtain three original shots using a working Wine-aware debugger or instrumentation method; record source velocity and environmental parameters alongside launch position, aim, power and impact. Resolve the image-state rate mapping and fields at projectile offsets `0x68c`, `0x690`, `0x6ac`, implement the map collision/bounce path, and replay against the unchanged oracle. Do not treat the crate's synthetic unit tests as shot replays.
- **Checks:** cite-check PASS (408 script citations); `rust-gate negative packages/ballistics-ref` PASS (9/9). Separately, `pnpm typecheck` and `pnpm test` PASS; Prettier check of the permitted Markdown files PASS. `pnpm lint && pnpm format && pnpm typecheck && pnpm test` stopped at lint: four pre-existing errors in `tooling/dts-to-gltf/src/facing.ts` and `uv.test.ts`; later commands in the chain did not run. No out-of-scope fixes were made.

### Review: 2026-10-30, orchestrator (attempt 2)

- **Oracle:** FAIL (no original shots captured). Static progress kept: charge `power = clamp(power + 0.3333 × 0.032,
0, 1)` per active tick (`HYPOTHESIS` on the rate mapping), flight integrates gravity, wind and drag then casts a
  segment every 32 ms; `packages/ballistics-ref` exists and passes `rust-gate negative`. Capture moves to its own task,
  T-042; attempt 3 waits for it. T-038 also depends on T-042.

### Attempt 3: 2026-10-30, re-analyst (Codex)

- **Tried:** re-decompiled `bin:0x4b5a90`, `0x4b2fc0`, `0x4d51f0`, `0x4d49f0`, `0x497b60` in REA/Ghidra, compared the earlier stock references, and implemented launch, fixed-step flight, the area clamp and raw segment collision through `WorldQuery`. No game launch.
- **Oracle:** trajectory condition PASS: all eight shots replay from their first sample with no resets; maximum per-tick position error 0.000237 (tolerance 0.05). T-042 shots 1–3 raw impact errors 0.100007, 0.100002, 0.100002; T-054 shots 1–5 0.100021, 0.099992, 0.100005, 0.099991, 0.100002 world units (limit 0.5). The 0.1 discrepancy is the original's normal offset. Charge-rate field mapping remains a hypothesis; the recorded values did not measure charge duration.
- **Limits:** `WorldQuery` returns no normal, so the reference cannot compute the precise dispatch point or an unarmed bounce and explicitly returns `UnarmedCollision`. The long arc stays inside the area; clamp boundaries have separate unit coverage. Shooter velocity was not recorded and launch validation assumes zero.
- **Checks:** `cargo test -p botzin-ballistics-ref` and the ignored golden test PASS. `cite-check` FAIL: unrelated `docs/research/asset-formats.md:219` cites `MoviePivot` on the wrong line. `pnpm lint && pnpm format && pnpm typecheck && pnpm test` stopped in lint on unrelated `docs/research/asset-formats.md:127` missing a fence language; later stages in that chain did not run. `rust-gate negative packages/ballistics-ref` PASS (9/9). Separately, `pnpm typecheck` and `pnpm test` PASS; Prettier check of the permitted Markdown files PASS.
- **Next:** extend the shared world query with collision normal and object information to model original dispatch and unarmed bounce; resolve the charge rate mapping from the original field registration. The task remains open by explicit instruction.

### Review: 2026-10-30, orchestrator (attempt 3)

- **Oracle:** FAIL on one clause. Replay part PASS, re-run: `botzin-ballistics-ref` tests incl. `--include-ignored` pass;
  8 golden shots (T-042 1–3, T-054 1–5) land within 0.1 units (the `+0.1 × normal` dispatch offset), per-tick
  position error ≤ 0.000237; `rust-gate negative` 9/9; `cite-check` PASS (465). But "each step cited" fails: the
  charge accumulation rate (`0.3333 × 0.032` per tick, state float at `0x40` = `statePowerRate`) is a `HYPOTHESIS`.
  At 3/3 → `blocked/`, to `re-architect`. Also open: `WorldQuery` gives no normal for unarmed bounces.

### Re-architect decision: 2026-10-30

- **Charge rate: cited, no launch.** The accumulator `bin:0x4d51f0` adds `state[0x40] * dt` (dt 0.032) and clamps via
  `bin:0x432bc0`. Every distinct released power in the golden traces (`power … @bin:0x4c8130+0x344`: `0x3eaebec3`,
  `0x3ecf8287`, `0x3f088508`, `0x3f7ded31`, `0x3f800000`) is bit-exact the `f32` sequence
  `p = clamp(p + f32(0.3333) * f32(0.032), 0, 1)` after 32, 38, 50, 93 and ≥ 94 ticks. Rates 1/3, 0.3332, 0.3334,
  0.33329 and 0.33331 match none, so the float at `0x40` is `statePowerRate` = 0.3333
  (`script:base/server/weapons/singlecannon.cs:270`). Written into `research/physics.md` "Rifle launch and charge".
  Unmeasured, and not needed by the oracle: the ±1-tick phase between the input event and the first and last charge
  tick.
- **Oracle status:** both clauses now pass. Flight replay was re-run by the orchestrator (attempt 3 review). Citations:
  `cite-check` PASS (466 script citations, 0 failures) after the physics.md edit. **Orchestrator: re-run the oracle
  and move T-037 to `done/`.** No fourth attempt is needed.
- **Split out, not part of this oracle:** the dispatch point `hit + 0.1 × normal` needs `WorldQuery` to return a
  normal. That is now **T-071**. The unarmed bounce is **out of the MVP**: SingleCannon records `armingTicks 0`
  (`field armingTicks 0x00000000 @bin:0x4b5a90+0x36c`, `work/traces/t-042-golden-1a/shot-1.txt`), and the tick
  dispatches once `armingTicks` is below the counter, which is ≥ 1 at the first cast (`research/physics.md`, T-069
  note). So the cannon never takes the unarmed path. Add no bounce task until a weapon with `armingTicks > 0` is in
  scope.
- **Rejected:** a new capture of per-tick charge (it costs a launch, and the existing values are already bit-exact);
  decompiling the `ShapeBaseImageData` state-array copy to map `statePowerRate[i]` → `state[i]+0x40` (it would add
  nothing to a bit-exact match, which rules out every other source of the float).

### Review: 2026-10-30, orchestrator (close)

- **Oracle:** PASS. The charge rate is now cited: every released power in both golden traces equals the f32 sum
  `clamp(p + f32(0.3333) × f32(0.032), 0, 1)` bit for bit (`bin:0x4d51f0` adds `state[0x40] × dt`; `bin:0x4c8130+0x344`).
  Re-run: `cite-check` PASS (466); `botzin-ballistics-ref` tests incl. ignored pass. No HYPOTHESIS left on the rate.
  Follow-up T-071: `WorldQuery` normals and the `+0.1 × normal` impact placement.
