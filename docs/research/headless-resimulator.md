# Headless re-simulator and validator entry (T-135)

ADR 0020, Decision 4 (validation, in order, cheapest first) and Decision 7 row C. Code: `packages/validator`
(`botzin-validator`: library, `botzin-validate` CLI, `.wasm` entry), `tooling/sim-derive` (`sim-derive`: derives the
data the validator holds, records the test replays, builds the tamper set), and the `botzin_sim_state_hash` export
in `packages/sim/src/ffi.rs`. Replay format: [`replay-format.md`](replay-format.md).

## Where it lives, and why

- **`packages/validator`**, not `tooling/`: the validator is deployed (the validation service of row G, a Workers
  isolate or a managed function) and is ported-rule code that runs the sim, so `docs/architecture/workspaces.md`
  makes it a package (never deployed tooling). It has a library, a CLI and a `cdylib` (`botzin_validator.wasm`, built
  by `rust-gate build-wasm`) in one crate, like the other crates the shell loads.
- **`tooling/sim-derive`**: it serves the process (reads the original files, writes derived data under `work/`,
  builds fixtures) and is never deployed. The validator never imports it; the dependency runs the other way
  (`sim-derive` uses the validator's manifest type and runs its tests against the validator).

## What the validator holds (INV-NET-010)

The validator holds no original or converted file. The sim reads two things from the originals, and `sim-derive`
reduces each to exactly that:

| Document       | Sim reads                                              | Derived document                                                                                                                                              |
| -------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `world_1.ter`  | `Terrain::heights` only (`TerrainWorld::from_content`) | A `.ter` v3 with the 65 536 heights, zero material flags, no names, no alpha maps, no scripts: 394 581 -> 196 625 B                                           |
| 6 statics' DTS | `Collision-N` meshes (`CollisionShape::parse`)         | A DTS of the same version with only the collision meshes (visual meshes are null meshes; texture data, normals, bounds, materials zeroed): 89 905 -> 11 993 B |
| Content pack   | All of it (rules)                                      | Unchanged (see Questions)                                                                                                                                     |

`sim-derive derive` (and every `fixtures` run) checks the result through the sim's own readers: the heights are equal,
and each derived shape builds the **same hull planes bit for bit** (100 planes over the 6 shapes), the same bounds,
extent, centroid and triangles, and answers 4 000 segment casts per shape with bit-equal `t`, point and normal.

The **manifest** (`manifest.json`, `botzin_validator::docs`) maps the SHA-256 of each original (what a replay header
names, T-134) to the derived document and records the derived document's own SHA-256. The validator re-hashes every
document it is given on every run.

## The verdicts

`validate()` returns `Valid` (ticks, final hash, winner and scores from the validator's own final state when the
engine can read them) or `Invalid { tick, reason }`. Order of checks: decode (strict keys, types, ranges) -> cap
(`end.capped`) -> signatures -> sim build -> the three documents (named, then intact) -> seed and client ids against
the setup -> chunk shape -> create the match -> `tickMs` -> re-simulate.

- **Where a change is found.** A replay attests inputs and state only at checkpoints (every 30 ticks, T-134), so the
  verdict tick is the first checkpoint at or after the change. At each checkpoint the digests are compared first
  (client order), then the state hash.
- **Tail (closed).** The recorder writes a final checkpoint (hash and digests) at the last tick when it is not a multiple of 30, and an export cut earlier ends on the last whole chunk. The validator requires one checkpoint per whole chunk plus that final one, and the tamper set has `tail-input-added` (an input added in the tail: digest mismatch at the end tick).

### The tamper set (13 cases, built by `sim-derive`, real world, 18 750 ticks)

| Case                                   | Verdict                   | Tick   |
| -------------------------------------- | ------------------------- | ------ |
| pristine                               | valid                     | 18 750 |
| one input changed (yaw +0.05)          | digest mismatch, client 0 | 2 250  |
| same, digests recomputed by the forger | state hash mismatch       | 2 250  |
| one chunk hash flipped (low bit)       | state hash mismatch       | 9 390  |
| one chunk digest byte flipped          | digest mismatch, client 1 | 9 390  |
| one content / terrain / shapes byte    | corrupt document          | 0      |
| header terrain hash changed            | unknown document          | 0      |
| header sim build changed               | unknown sim build         | 0      |
| header seed changed                    | header mismatch (seed)    | 0      |
| a signature present                    | signatures unverifiable   | 0      |
| file truncated                         | malformed                 | 0      |

The same codes and ticks come out natively in debug and release, from the shipped sim `.wasm` run by `wasmtime`, and
from `botzin_validator.wasm` under Bun (`cases.json` carries them; the Bun test reads it). **A broken signature is not
testable yet**: there are no signatures (row E). The validator rejects any replay that carries one, so it never accepts
a signature it did not check.

## Engines

- **`NativeEngine`**: links `botzin-sim` and ticks `Session::replay_step` in place (no codec, no state copy, no
  snapshot). The `.wasm` entry is this engine compiled to `wasm32`.
- **`WasmEngine`** (`host.rs`): loads the shipped `botzin_sim.wasm` by hash (`<sha256>.wasm`, hashed again, so a module
  that is not what its name says is an unknown sim build) and drives `botzin_sim_*` through `wasmtime`. It uses the new
  `botzin_sim_state_hash` export (returns `u64`, a `BigInt` in JavaScript).
- **Entry build id.** `build.rs` hashes `packages/sim/dist/botzin_sim.wasm` into `BOTZIN_SIM_BUILD`, so
  `botzin_validator.wasm` names the sim build it embeds by that hash (`botzin_validator_build_ptr/len`). Without the
  file the id is `unset`, which no replay names.
- **Library choice.** `wasmtime` `=50.0.1` (already pinned with these features by `botzin-rollback-gate` and
  `botzin-determinism-spike`, Cranelift JIT, all three desktop OSes) over `wasmi` (interpreter, smaller, but one to two
  orders of magnitude slower, which risks the 100x bar).

## Speed (AMD Ryzen 7 7800X3D, Linux, 18 750 ticks = 600 s of play, real world, median of 5)

| Run                                                                                            | Time    | Per tick | x real time |
| ---------------------------------------------------------------------------------------------- | ------- | -------- | ----------- |
| Native, linked sim (`botzin-validate bench --native`; replay recorded by native peers)         | 0.066 s | 3.5 us   | 9 079       |
| Shipped sim `.wasm` under `wasmtime` (`bench --sim-dir`; module compiled once, run incl. docs) | 0.223 s | 11.9 us  | 2 694       |
| `botzin_validator.wasm` under Bun 1.4.3 (`bun test`, `VALIDATOR_FIXTURES=work/t-135/real`)     | 0.111 s | 5.9 us   | 5 401       |

The T-127 spike measured 1 501x under Bun and 2 543x natively for the sim as it was; the in-place step
(`replay_step`) and the T-125 allocation work are why this is faster. Not measured: Windows and macOS (no host here;
the code uses only `std` paths and `wasmtime`, which supports both). T-036 owns those hosts.

## Allocation (MEMORY)

The validator's own loop (cursors, running SHA-256 contexts, checkpoint finalising on the stack) makes **0**
allocations over 4 000 ticks (`the_resimulation_loop_allocates_nothing`, a stub engine isolates it). With the native sim
in the loop, a cold session makes **1** allocation over 4 000 ticks. The `WasmEngine` encodes each tick's inputs into a
256-byte stack buffer (`engine::encode_inputs`, checked equal in meaning to the codec by the sim accepting it); the
shipped `botzin_sim_step` itself decodes and clones the state, which is the sim's cost, not the validator's.

## Finding: the native and the `.wasm` sim differ in the last bit

The T-134 recorder was first run with in-process (native) peers. The shipped `.wasm`, run by `wasmtime` over the same
inputs, matched on the flat synthetic world and **diverged on the real world at tick 3 980**
(`work/t-135`, scratch run): native `0x1cf6dbbca64fc342`, `.wasm` `0x50887857f6f1c787`, turn phase `Releasing` (a
shot leaving the muzzle). `Session::step` and `replay_step` agree natively, so it is not the step path.
`HYPOTHESIS` (not bisected): the sim calls `f32::sin`, `cos`, `sin_cos` and `acos` (`muzzle_rig.rs:184-187`,
`flight.rs:80-81`, `action.rs:218`, `player_cast.rs:12`, `damage_model.rs:160`), which are the host libm natively
(glibc) and the `compiler_builtins` libm in `wasm32`; they can differ in the last bit. Consequences:

- A replay for the `.wasm` validator must be recorded by `.wasm` peers, as in the browser. `sim-derive fixtures
--sim-wasm` does this (`WasmPeer`, `wasmtime`, the T-134 `Recorder` fed the confirmed inputs from the frames and the
  confirmed hashes from `botzin_net_hashes`). The in-process recording stays for the T-134 session path.
- The T-127 spike's statement that a native recording validated in WebAssembly held for the sim and content it ran;
  it does not hold now. **ADR 0020 Decision 5 has a native observer (dedicated server, "about 12.6 us per tick native")
  that would disagree with browser peers on such ticks.** The observer and any native tool that re-simulates must run
  the `.wasm`, or the sim must stop using the platform libm (INV-NET-002 spirit). This needs a decision (Questions).

## Stepped validation (T-528)

A Durable Object gets a small CPU budget per alarm, so the validator also runs one match over many calls.
`Validation::begin` (`packages/validator/src/validate.rs`) makes every check that needs no simulation (release, build,
documents, header, shape, signatures, seed) and creates the match; each `Validation::step(engine, budget)` simulates at
most `budget` ticks and compares the checkpoints on the way; the verdict comes once the last tick reproduced. The one-shot
`validate_with_releases` and `validate_ranked` are this type stepped once with an unlimited budget, so both give the same
verdict by construction; `stepped_validation_matches_one_shot_validation` (Rust, signed replay, valid and tampered) and
the Bun test (every fixture and tamper case at 30, 97 and 1 000 000 ticks per step) pin it.

The `.wasm` entry exposes it as `botzin_validator_begin(ranked, manifest, content, terrain, shapes, replay)` and
`botzin_validator_step(budget)`; both return `0xFFFF_FFFF` while ticks remain, else the one-shot code (21 when no stepped
validation runs). The match stays in the module's memory between calls; the documents can be released after `begin`. A
valid verdict leaves its outcome as JSON at `botzin_validator_outcome_ptr` (`Outcome::to_json`: winner, round, bots per
client, CPU seats, and per seat client, team, account, level, kills, alive, dropped, won, fired), which the
`MatchValidator` awards from.

The sim state itself cannot be serialised from the validator without a sim export, so a host that loses the module's
memory between steps (an evicted isolate) starts the match again from tick 0; the result is the same by determinism.

## Commands

```text
pnpm --filter @botzin/sim build && pnpm --filter @botzin/validator build
cargo build --release -p botzin-sim-derive -p botzin-validator
sim-derive derive   --content packages/game-schema/fixtures/content.mvp.json --terrain work/assets/data/missions/world_1.ter --shapes-dir work/assets/data/shapes --out work/t-135/derived
sim-derive fixtures --content ... --terrain ... --shapes-dir ... --sim-wasm packages/sim/dist/botzin_sim.wasm --ticks 18750 --out work/t-135/real
botzin-validate check work/t-135/real/peer0.replay --docs work/t-135/real/docs --sim-dir work/t-135/simdir     # <sha256>.wasm
botzin-validate bench work/t-135/real/peer0.replay --docs work/t-135/real/docs --sim-dir work/t-135/simdir
cd packages/validator && VALIDATOR_FIXTURES=work/t-135/real bun test src
```

`pnpm test` in `packages/validator` regenerates the synthetic fixtures (box shapes, flat terrain, no original file) and
runs the Bun test; `cargo test -p botzin-sim-derive` runs the nine Rust oracle tests, including the shipped `.wasm`
under `wasmtime` (needs `pnpm --filter @botzin/sim build` first).
