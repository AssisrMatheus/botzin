# T-030: Rust simulation rollback gate

Run from the repository root with `~/.cargo/bin` on `PATH`:

```text
pnpm --filter @botzin/rollback-gate gate
```

The command compiles the release Rust simulation with `wasm32-unknown-unknown`, launches isolated Chrome via
`agent-browser`, runs the sync test, measures every save and every full eight-tick restore/replay/resave, and sends
all 10,000 hashes to the native wasmtime comparator. The native binary repeats the sync, timing and rollback checks.
A nonzero exit denotes failure. Chrome's timer is quantized (cross-origin isolation enables its higher resolution);
measurement includes the scalar WebAssembly call. Run on each target machine to establish the slowest p95.

`fixtures/match.log` is a compact JSON array containing the input frames **recorded from actual outgoing messages**
from a match between two automated `NetSession` peers. It is not a recording of human players. The recorder uses
three-tick message delay, the production rollback session, seed `[31, 32]`, `world_1`, two clients with
`Bot01Shape` and `SingleCannon`, the imported MVP content, `BallisticFlight` and a flat ground plane at z=60.
It confirms both peers, reconstructs each logged frame, and checks every straight-replay hash against both peers'
confirmed hashes before writing the file. The recorded session confirmed 10,000 ticks, recorded 1,484 held-fire
inputs, reached turn 22, had up to one projectile, and performed 150 and 152 rollbacks respectively. It is a
simulation match, not a browser-to-browser or human match; flat terrain does not represent the deployed map.

The recording is reproducible with:

```text
cargo run --release -p botzin-rollback-gate --bin record -- packages/rollback-gate/fixtures/match.log
```

Its SHA-256 is `1d7b39fad3eb2e3a14544648b017aae2ac05620d686a806429a02b3ef4e50748`.
Both WebAssembly runtimes execute the same gate module linking the real `botzin-sim` crate; the module embeds the
content and recording and has zero imports. This is not byte-for-byte the separately linked app `botzin_sim.wasm`.
The per-state byte estimate counts requested allocations of a freshly cloned state, not allocator metadata or retained
capacity. The ring actually has nine slots **plus** a live state; both nine- and ten-copy estimates are printed.

## world_1 runtime gate (T-075)

```text
pnpm --filter @botzin/rollback-gate gate --world
```

This mode reads `work/assets/data/missions/world_1.ter` and the DTS shapes named by the MVP content's 34
static placements from `work/assets/data/shapes/`. It records a fresh 10,000-tick automated two-peer match,
checks every confirmed peer hash, and requires projectile explosions caused by both a terrain and a static
collision. It writes the runtime-only asset/input bundle and Chrome hash trace under `work/t-075-gate/`; the
original bytes are neither embedded in the WebAssembly module nor committed. Chrome, wasmtime and native receive
the same bundle. As in T-030, this is an automated match, not a human or browser-to-browser recording.

The default command continues to run the flat-ground recording. The original assets must already be available
under `work/assets/` for the world mode; a missing or invalid file, a missing impact category, a divergence, or a
threshold violation fails the command.
