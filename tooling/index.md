# Tooling

> **Status:** Built

Every reusable script, CLI and mini app under `tooling/`. Check here before writing a one-off command; add or update
a row and a usage block in the same commit as the tool. Rules and the output contract:
[`docs/best-practices/tooling-scripts.md`](../docs/best-practices/tooling-scripts.md).

Every tool logs through the shared loggers (`@botzin/log` in TypeScript, `botzin-log` in Rust); format and
levels: [`docs/architecture/logging.md`](../docs/architecture/logging.md). `cite-check` already does.

## Tools

| Tool                                  | Package                    | Language         | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------- | -------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [asset-headers](#asset-headers)       | `@botzin/asset-headers`    | TypeScript (Bun) | Reads and validates the headers of DTS, DSQ, DIF, TER and `.fnf` files, decodes `.mv` movie paths to the last byte, and prints versions per file                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| [dts-to-gltf](#dts-to-gltf)           | `@botzin/dts-to-gltf`      | TypeScript (Bun) | Converts DTS shapes and the DSQ animations beside them to `.glb` (skeleton, skin, materials, WebP textures, one glTF animation per sequence), and verifies the result (T-011 oracle)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| [dso-compile](#dso-compile)           | `@botzin/dso-compile`      | TypeScript (Bun) | Runs Botzin's engine in Wine (direct on Windows) to see whether it writes a `.dso` for a `.cs`, and checks the binary statically (T-020 oracle: PASS, NO-DSO or FAIL)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| [dso-disasm](#dso-disasm)             | `@botzin/dso-disasm`       | TypeScript (Bun) | Reads Torque DSO version 33 files and disassembles them with the frozen opcode table recovered from Botzin's interpreter; checks every operand in range (T-021 oracle: PASS or FAIL)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| [dso-decompile](#dso-decompile)       | `@botzin/dso-decompile`    | TypeScript (Bun) | Decompiles DSO version 33 to `.cs`, and compiles `.cs` back to DSO version 33 with our own compiler (the T-003 fallback oracle: decompile, recompile, byte-identical to the original; PASS or FAIL per file)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| [rust-gate](#rust-gate)               | `@botzin/rust-gate`        | TypeScript (Bun) | Runs the Rust gates for every crate (`lint`, `typecheck`, `test`, `format`, `build-wasm`), installs the pinned cargo tools, and proves each gate bites on an injected fault (T-023 oracle)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [cite-check](#cite-check)             | `@botzin/cite-check`       | Rust             | Scans `docs/research/*.md` for `script:<path>:<line> "<token>"` citations and checks each resolves to a line of `work/scripts/decompiled` containing its token; prints failures, then one PASS or FAIL line (T-035 oracle)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [doc-links](#doc-links)               | `@botzin/doc-links`        | Rust             | Checks the links between code, tests and docs: every `docs/<path>.md#<heading>`, `T-NNN`, `INV-<DOMAIN>-NNN` and `ADR NNNN` citation in `apps/`, `packages/` and `tooling/` resolves, and every spec `## Covers` entry is existing code (`check`); both directions for one path or id (`refs`); progress table from task folders (`task-counts`); code, unit-test and e2e citations per invariant, spec and ADR (`matrix`); the commit-msg gate (`commit`); EXTRACTED edges in the graphify graph (`graph`)                                                                                                                                                                                                                                                      |
| [content-import](#content-import)     | `@botzin/content-import`   | Rust             | Builds `packages/game-schema/fixtures/content.mvp.json` (the MVP content pack) from the decompiled scripts, `world_1.mis` and the unpacked executable: ruleset, every registered bot and its `PlayerData` (including every value the movement update reads, T-174), every weapon registered by `scanItems`, the map with its 34 `TSStatic` shapes, the field items (`respawnItems`, `item.cs`, the bounds of `itempack_g2.dts`; T-145); `check` compares it with the committed fixture, `facts` lists the file and line of every value (T-046 oracle)                                                                                                                                                                                                            |
| [asset-pack](#asset-pack)             | `@botzin/asset-pack`       | Rust             | Lists every asset that the MVP (`world_1`, `Bot01Shape`, `SingleCannon`, the field items `BoobyTrap`, `DoubleDamage`, `HealthPack`) names, each with its `script:` citation; converts shapes (through `dts-to-gltf`), images (WebP) and sounds (Ogg copied) into `work/converted`; checks every output; prints one PASS or FAIL line with counts (T-060 oracle)                                                                                                                                                                                                                                                                                                                                                                                                  |
| [trace-capture](trace-capture)        | `@botzin/trace-capture`    | Rust             | Captures golden traces from the original under Proton by breakpoints on the WineDbg GDB proxy (`capture`) checks a stored run (`verify`: the T-042 conditions, hardened in T-053, plus `--scenario`), and rebuilds an older run's missing records from its `gdb.log` (`amend`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [gft-convert](#gft-convert)           | `@botzin/gft-convert`      | Rust             | Reads Torque `.gft` bitmap fonts strictly (stock `GFont` v1) and writes the PNG sheet plus a metrics JSON (`convert`); `measure` prints a string's advance and glyph rows (T-115 oracle 2: `Player (1)` is 47 px, `P` 8 rows)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| [dif-to-gltf](#dif-to-gltf)           | `@botzin/dif-to-gltf`      | Rust             | Parses every Torque DIF v44 interior to its last byte through the `botzin-dif` library (`packages/dif`, which the sim reuses for interior collision, T-228) and writes detail level 0 as `.glb` (one primitive per material, texgen UVs, embedded PNG/JPEG textures, `_SURFACE` index per vertex); `verify` reads the surface count back from each `.glb` (T-012 oracle; the Khronos check is `dts-to-gltf validate`)                                                                                                                                                                                                                                                                                                                                            |
| [frame-compare](#frame-compare)       | `@botzin/frame-compare`    | Rust             | Scores a port frame against a capture of the original by the 95% look rule (`docs/architecture/validation.md`): share of compared pixels within a per-channel tolerance (default 24), with named rectangle masks (HUD), key-colour masks and a bright-speck mask (random snowflakes) counted apart, a per-cell grid, the mean bias, a diff image and port, original and diff side by side; `cells` scores by the owner's cell rule (T-215); `--masked-out <dir>` on `cells` writes each frame with the masked pixels 60% blue; `region` prints mean colours (T-197); `look` prints tonal measures (luma percentiles, saturation, local contrast) of PNG or JPEG frames (T-467); `sheet` writes a contact sheet of labelled frames or original/port pairs (T-532) |
| [review-board](#review-board)         | `@botzin/review-board`     | Rust             | Serves a manifest of visual decisions (items with images, highlighted regions, drag-needle compares with a masked version, choice buttons, notes) as one local web page for the owner to review from another machine; prints each answer on stdout (`READY`, `OPEN`, `ANSWER`, `RESULT`, `DONE`) and exits when the owner submits                                                                                                                                                                                                                                                                                                                                                                                                                                |
| [release](#release)                   | `@botzin/release`          | Rust             | Publishes and checks immutable local sim and client releases, channels and the local CDN (T-365)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| [pwa-stage](#pwa-stage)               | `@botzin/pwa-stage`        | Rust             | Writes the offline PWA metadata over a staged site: picks the release the channel names (client, its pinned assets, the sim that lists it), checks every listed file's size and SHA-256, and writes `offline.json` (every file of that release, shell and mutable flags, navigation fallbacks) and the root `sw.js` stub that loads the client's `pwa-sw.js`; `--check` compares instead                                                                                                                                                                                                                                                                                                                                                                         |
| [run-record](#run-record)             | `@botzin/run-record`       | Rust             | Computes the run-record key of a suite (short HEAD hash plus 16-hex sha256 of the diff, untracked files, lockfiles, built WASM, browser version, adapter and `work/` input listing) and does "use the record, else run" under `work/runs/<key>/<suite>.lock`, tee-ing `<suite>.log` and writing `<suite>.result` (T-283)                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| [mutate](#mutate)                     | `@botzin/mutate`           | Rust             | Runs a task's fixed mutation oracle (T-397): reads a mutant list, applies one mutant at a time in scope-only worktree shards, runs the check through `run-record` with `--timeout auto`, restores byte for byte (sha256), prints KILLED or SURVIVED per mutant with the first failing line, duration and log, and judges the survivors against an equivalent list                                                                                                                                                                                                                                                                                                                                                                                                |
| [portability-scan](#portability-scan) | `@botzin/portability-scan` | Rust             | Scans package scripts, `.husky` hooks, `lint-staged.config.mjs` and the sources of every workspace for constructs that run on one OS only (POSIX utilities, `VAR=x cmd`, `cargo` by name, `/tmp`, `/proc`, `setsid`, `sha256sum`, slash-joined paths, `HOME`, `.cmd` shims) and prints each with `file:line`; one PASS or FAIL line (T-025 oracle)                                                                                                                                                                                                                                                                                                                                                                                                               |
| [sim-derive](#sim-derive)             | `@botzin/sim-derive`       | Rust             | Reduces the original terrain to its heights, each static's DTS to its collision meshes and each placed `.dif` to its collision document (`derive`), checks the result against the originals through the sim's readers (heights equal, hull planes bit for bit, 4000 casts per shape), and records two-peer test replays plus the validator's tamper set (`fixtures`); the validator's CLI is `botzin-validate` in `packages/validator` (T-135)                                                                                                                                                                                                                                                                                                                   |
| [openmase-local](#openmase-local)     | `@botzin/openmase-local`   | Rust             | Reproducibly stages the working v1.17 game copy, `base/prefs-openmase.cs`, `server/.env`, SQLite `botzin.db` (41 items + uppercase-MD5 seeded test accounts) and Go OpenMASE binary from `vendor/` into `work/openmase-local/` without modifying `vendor/`, manages the local OpenMASE server lifecycle (`server start                                                                                                                                                                                                                                                                                                                                                                                                                                           | stop | run`), reports read-only runtime and port status (`status`), and launches the staged client in optional OpenMASE mode or preserved offline (`-mase none`) mode (`launch`; Windows native, Linux Proton with `work/.proton.lock`, macOS Wine) |
| [texture-upscale](#texture-upscale)   | `@botzin/texture-upscale`  | Rust             | Exports every texture and billboard image at 4× for comparison across the original chaiNNer trial methods                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

## Usage

### texture-upscale

Run from the repository root with chaiNNer 0.26.1 and the weights listed in the [texture trial](../docs/upscaling/upscaling.md#what-is-installed).

```sh
cargo run -p botzin-texture-upscale -- --source originals --output work/texture-upscale --chainner binaries/chainner/chaiNNer-linux-x64/chainner --models binaries/chainner/models --pbr binaries/chainner/pbrify/PBRify_Remix-1.7.2/Models
```

`--chainner`, `--models` and `--pbr` accept local installation paths. The defaults for `--source` and `--output`
are shown above. The tool walks the source tree for PNGs and JPEGs, including localized art, sprites and animation
frames, and extracts embedded PNG lightmaps and previews from DIF interiors. Terrain and interior surface textures
use wrap padding. The manifest records the tiling decision per image.

Each input gets 17 full-resolution PNGs at four times its original width and height. The set comprises the nearest
reference, Lanczos, five individual models, two padding/alpha variants, four blends, and four derived material maps.
Browse `results/` by original directory. Filenames identify the source (including its extension), scale and method,
for example `game/base/data/terrains/rock.png__4x__PBRify-UpscalerV4-50pct_TextureDAT2-otf-50pct.png`.

- `manifest.json` maps each source to its expected exports, with dimensions and a source SHA-256.
- `status.log` records the published PNG count at startup, every ten minutes and at completion. Per-batch chaiNNer logs are under `logs/`.
- To resume, rerun the same command. It verifies existing PNG dimensions and decodes the images before reusing them. Changed inputs, weights or recipes require a fresh output directory.

### asset-headers

`pnpm --filter @botzin/asset-headers start <scan|file|movie> <path> [options]`

Bounds-checked readers that return errors as values. DTS (v19+), DSQ and TER are parsed to the last byte and fail on any
unread byte; DIF reads the resource header and first detail-level header; `.mv` is decoded to the last byte (T-013: records of `Actor` position/rotation keys and Huffman-coded script strings; the library exports `decodeMv`, `MvTrack`, `MvKey`, `MS_PER_TICK`; the string table is read from the unpacked executable); `.fnf` parses the
text format. Other extensions are counted, not inspected. Exit code 1 when any inspected file fails. Findings:
[`docs/research/asset-formats.md`](../docs/research/asset-formats.md). Paths are resolved from the directory you ran
`pnpm` in and printed repository-relative.

| Argument / option | Default                          | Meaning                                                                                                                                  |
| ----------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `scan <dir>`      | n/a                              | Inspect every file under `<dir>`; print summary, version table, files                                                                    |
| `file <path>`     | n/a                              | Inspect one file and print every field the reader found                                                                                  |
| `movie <file.mv>` | n/a                              | Decode a movie path and write it as JSON for the port to `--out` (T-110: `work/converted/data/movies/dirigible2.json`)                   |
| `--limit <n>`     | `50`                             | Rows of the per-file table to print (scan)                                                                                               |
| `--all`           | off                              | Print every row of the per-file table (scan)                                                                                             |
| `--out <file>`    | none                             | Also write the full per-file table to `<file>` (scan); the JSON file to write (movie, required)                                          |
| `--exe <path>`    | `work/unpacked/botzin.patch.exe` | Game executable that holds the Huffman table the `.mv` script strings need; without it a `.mv` with script keys fails with a clear error |

Example: `pnpm --filter @botzin/asset-headers start scan work/assets --out work/t-004/headers.md`

T-110: `pnpm --filter @botzin/asset-headers start movie work/assets/data/movies/dirigible2.mv --out work/converted/data/movies/dirigible2.json` writes the decoded keys (ticks, positions, quaternions, script strings) that `packages/movie` plays; the JSON is under `work/` and never committed.

T-013 oracle: `pnpm --filter @botzin/asset-headers start scan work/assets/data/movies --all` prints `result: PASS ... mv 11/11 files parsed`; the same check runs in `bun test` (`src/mv.test.ts`, skipped when `work/` is absent).

### dts-to-gltf

`pnpm --filter @botzin/dts-to-gltf start <convert|verify> <input> [options]`

Parses DTS v17 to v24 and DSQ v22 to v24 from stock TSShape behaviour (no code copied), writes glTF with
`@gltf-transform/core`, encodes textures with `sharp`. Every DTS node becomes a glTF node (`extras.dtsNode`), skinned
meshes sit at the scene root, Torque axes (+X right, +Y forward, +Z up) are rotated to glTF (+Y up, facing +Z) at the root nodes as `(x, y, z) -> (-x, z, y)` (a blend sequence's root-node rotation deltas are not mapped: the engine post-multiplies a blend delta, so it needs no map, T-028), texture V is not flipped, each DSQ whose node names all exist in
a mesh that has a zero stored normal gets a per-vertex `_DTS_DIFFUSE` attribute (0 at the zero ones, 1 elsewhere; the glTF normal itself is repaired, T-301: the original draws the stored array, so a zero normal takes no diffuse light), a DTS in the same directory is added as animations (stock `importSequences` rule), and a DSQ that the shape's `TSShapeConstructor` lists (read from the decompiled scripts) takes the name written there (T-067). `verify` is the T-011 oracle: it
runs the Khronos validator on every `.glb`, then compares node count, mesh count (including recorded null meshes) and
sequence durations with `@botzin/asset-headers`, and checks facing (T-041: DTS root nodes are proper rotations, `Eye` nodes look along +Z with +Y up); the first line is `PASS` or `FAIL`. Exit code 1 on any failure.
A translucent DTS material whose source texture has only transparent and opaque texels exports as a glTF alpha mask. Additive, subtractive and partially transparent materials keep blending.

DTS material slots backed by an IFL embed the listed frames in order, using the original slot's wrap and render
flags. The first material is bound to the geometry, followed by the frame materials it switches to
([Render kit](../docs/specs/game/engine/render-kit.md#materials)). For an existing converted tree, regenerate
`data/shapes/weapons/wall/wall.glb` from `wall.dts` with `convert`, then run `asset-pack build --mvp --weapon WallPistol`
to rebuild the `wall.ktx2.glb` used by the match.
Format notes and findings: [`docs/research/asset-formats.md`](../docs/research/asset-formats.md#dts-and-dsq-to-glb-converter-t-011).
Runs on Windows, Linux and macOS (INV-PLATFORM-005): `node:path` only, output paths printed with `/`; `sharp` ships
prebuilt binaries for all three.

| Argument / option           | Default                   | Meaning                                                                                                                        |
| --------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `convert <file.dts \| dir>` | n/a                       | Convert one DTS, or every DTS under a directory, mirroring the input layout under `--out`                                      |
| `verify <dir>`              | n/a                       | Check every DTS under `<dir>` against its `.glb` in `--out`                                                                    |
| `--out <dir>`               | `work/converted`          | Output root; refused unless inside `work/` ([release asset staging](../docs/specs/release/versions.md#static-release-staging)) |
| `--format <webp\|avif>`     | `webp`                    | Texture format; `avif` is written but the validator cannot check `EXT_texture_avif`                                            |
| `--scripts <dir>`           | `work/scripts/decompiled` | Scripts whose `TSShapeConstructor` blocks name the sequences; a missing directory skips the renaming                           |
| `--limit <n>`               | `20`                      | Rows of failures and notes to print (verify)                                                                                   |
| `--only <name>`             | every file                | Base name of a `.dts` or `.dsq` to check, repeatable (verify); the rest of `<dir>` is ignored (T-240)                          |

Example: `pnpm --filter @botzin/dts-to-gltf start convert work/assets && pnpm --filter @botzin/dts-to-gltf start verify work/assets`

### dso-compile

`pnpm --filter @botzin/dso-compile start <compile|static> [file.cs] [options]`

Copies the patched install to `work/t-020/game` once, then runs `botzin.patch.exe -mase none -prefs <probe>` twice (Wine
plus Xvfb on Linux when `xvfb-run` exists, Wine on macOS, direct on Windows, [analysis safety rules](../docs/architecture/reverse-engineering.md#safety)), waits for the engine to
reach server initialisation, kills the Wine session, and collects any `.dso`. The first output line is `PASS` (identical
version-33 DSOs), `NO-DSO` (the engine ran the probe, wrote nothing, and the static checks show `exec` has no compile branch
and `FUN_0043bb40` has no caller) or `FAIL`. Exit code 1 on `FAIL`. Findings, including why it is `NO-DSO` today:
[`docs/research/scripts.md`](../docs/research/scripts.md#compile-harness-t-020-2026-10-30). Needs Wine on Linux and macOS.
Never writes under `vendor/`; each run takes about 8 s once the Wine prefix exists (the first run builds it, allow 2 min).

| Argument / option   | Default | Meaning                                                  |
| ------------------- | ------- | -------------------------------------------------------- |
| `compile <file.cs>` | n/a     | Run the harness on one probe script                      |
| `static`            | n/a     | Print only the static findings on the game copy (no run) |
| `--runs <n>`        | `2`     | Engine runs to compare                                   |
| `--timeout <s>`     | `150`   | Per-run limit before the engine is killed                |

Example: `pnpm --filter @botzin/dso-compile start compile work/t-020/probe.cs`

### dso-disasm

`pnpm --filter @botzin/dso-disasm start <check|dump|table> [path] [options]`

Reads a `.dso` to its last byte (version `0x21`, four string and float tables, compact code words, line pairs, ident
table) and decodes the code with `src/opcode-table.json`: the 83 handlers of Botzin's `CodeBlock::exec` (`0x435f70`, jump
table `0x437790`), each with its handler address and operand kinds. `FUN_00435f70` evidence and the per-opcode operand
derivation: [`docs/research/scripts.md`](../docs/research/scripts.md#opcode-table). `check` is the T-021 oracle: the first line
is `PASS` or `FAIL`; a file passes when decoding ends exactly at the last code word and every string and float index is in its
(global or function) table, every jump target and line-pair ip is an instruction boundary, function bodies end at their end
ip with `OP_RETURN`, and the ident table points exactly at the ident operand slots. Exit code 1 on `FAIL`. Pure TypeScript,
reads files only (INV-PLATFORM-005, [analysis safety rules](../docs/architecture/reverse-engineering.md#safety)); input DSOs stay under `work/` ([release asset staging](../docs/specs/release/versions.md#static-release-staging)).

| Argument / option | Default | Meaning                                                                          |
| ----------------- | ------- | -------------------------------------------------------------------------------- |
| `check <dir>`     | n/a     | Decode every `.dso` under `<dir>`; print PASS or FAIL, failures, per-opcode uses |
| `dump <file>`     | n/a     | Print table sizes, the disassembly of one file, then any problems                |
| `table`           | n/a     | Print the frozen opcode table (opcode, name, handler, operands)                  |
| `--limit <n>`     | `20`    | Failing files and problems per file to print (check)                             |

Example: `pnpm --filter @botzin/dso-disasm start check work/scripts/embedded`

### dso-decompile

`pnpm --filter @botzin/dso-decompile start roundtrip <dso-dir> [options]`

The T-003 fallback oracle, labelled `round-trip (own compiler)`. For every `.dso` under `<dir>` it decompiles the file to a
`.cs` under `--out` (same relative path, without `.dso`), then reads that `.cs` back from disk, compiles the text with our
own compiler (`src/compiler.ts`: a lexer, parser and the stock precompile/emit structure, opcode numbers from
`tooling/dso-disasm/src/opcode-table.json`) and compares the result with the original file byte for byte, line table
included. The compiler's only input is script text; `src/compiler.ts`, `parser.ts`, `lexer.ts` and `ast.ts` import neither the
DSO reader nor the decompiler (a test enforces it). The first output line is `PASS` or `FAIL` plus the summary
(`N/160 files byte-identical; server/ and weapons/ M/72`), then the failure classes, then one line per file with the stage
(`decompile`, `print`, `compile`, `compare`) and, for a mismatch, the first differing section and offset. A file that does not
decode to EOF is a `decompile` failure. Exit code 1 when any file fails. Findings and the compiler facts the round trip
established: [`docs/research/scripts.md`](../docs/research/scripts.md#decompiler-and-own-compiler-t-003-attempt-2). Pure
TypeScript, reads and writes files only (INV-PLATFORM-005); `--out` and `--report` are refused outside `work/`
([release asset staging](../docs/specs/release/versions.md#static-release-staging)).

| Argument / option | Default                   | Meaning                                                         |
| ----------------- | ------------------------- | --------------------------------------------------------------- |
| `roundtrip <dir>` | n/a                       | Run the oracle over every `.dso` under `<dir>`                  |
| `--out <dir>`     | `work/scripts/decompiled` | Where the decompiled scripts go                                 |
| `--report <file>` | none                      | Also write the full report (failure classes and per-file table) |

Example: `pnpm --filter @botzin/dso-decompile start roundtrip work/scripts/embedded --report work/t-003/roundtrip.md`

### rust-gate

`pnpm exec rust-gate <command>` from a crate directory (crate scripts call it), or
`pnpm --filter @botzin/rust-gate start <command> [crate-dir]`

The Rust half of each root command (ADR 0007, [`docs/best-practices/rust.md`](../docs/best-practices/rust.md)).
Gates run cargo in the current directory and stop at the first failing step; cargo's output goes to stderr. If
`cargo` is not on `PATH`, it is taken from `$CARGO_HOME/bin` (default `~/.cargo/bin`). Runs on Windows, Linux and
macOS: `node:path` and `spawnSync` only, no shell.

| Command                   | Default               | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lint`                    | n/a                   | `cargo machete`, `licences`, `cargo deny check advisories bans sources`, clippy (`-D warnings`) on the host and `wasm32-unknown-unknown`                                                                                                                                                                                                                                                                                                                                                                |
| `typecheck`               | n/a                   | `cargo check --all-targets` on both targets, `cargo doc --document-private-items` with `RUSTDOCFLAGS=-D warnings`                                                                                                                                                                                                                                                                                                                                                                                       |
| `test`                    | n/a                   | `cargo test`, then `cargo test --target wasm32-unknown-unknown` through `wasm-bindgen-test-runner` (Node)                                                                                                                                                                                                                                                                                                                                                                                               |
| `format` / `format-check` | n/a                   | `cargo fmt --all` (`--check`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `build-wasm`              | n/a                   | Stripped release build to `wasm32-unknown-unknown` (no `name` or other custom sections, local paths remapped to `botzin/` and `cargo/`), copies the cdylib `.wasm` to `./dist/`, prints size and SHA-256                                                                                                                                                                                                                                                                                                |
| `licences`                | n/a                   | Fails when any dependency declares neither `license` nor `license-file` (any licence is allowed; `publish = false` crates skipped)                                                                                                                                                                                                                                                                                                                                                                      |
| `cargo <args>`            | n/a                   | Runs `cargo <args>` in the current directory, finding it in `$CARGO_HOME/bin` when it is not on `PATH`; package scripts call this, never bare `cargo` (T-025)                                                                                                                                                                                                                                                                                                                                           |
| `tools` / `setup`         | n/a                   | Lists / installs (`cargo install --locked`) the pinned `cargo-deny`, `cargo-machete`, `wasm-bindgen-cli`                                                                                                                                                                                                                                                                                                                                                                                                |
| `inputs [--fix]`          | check                 | Checks that every Rust crate's `turbo.json` tasks list the sources of each workspace crate it depends on (dev-dependencies included; `dist`, `node_modules`, `.turbo` excluded). `PASS rust-gate inputs` means they do; a miss exits 1 with an `## Error` block naming the crates. `--fix` rewrites those `turbo.json` files (run `pnpm format` after)                                                                                                                                                  |
| `negative [crate-dir]`    | `packages/hello-wasm` | Copies repository inputs to a temp dir (excluding build outputs, agent state and external data), updates its one-crate lockfile offline, and injects independent generic faults; the clean copy must pass every gate; then each fault (undocumented public or private item, misformatted file, clippy warning, `unsafe` without `// SAFETY:`, dependency with no declared licence, unused dependency, `#[allow]` attribute) must make its gate fail with the rule's marker. First line `PASS` or `FAIL` |

Example: `pnpm --filter @botzin/rust-gate start negative packages/hello-wasm`

The negative gate restricts both `members` and `default-members` in its copied Cargo workspace to the crate under test.

### portability-scan

`pnpm --filter @botzin/portability-scan start [--root <dir>] [--known <file>] [--limit <n> | --all]`

Reads every `package.json` script (split into simple commands at `&&`, `||`, `;`, `|`), every `.husky/` hook, the root
configuration files and the sources (`.ts`, `.js`, `.mjs`, `.rs`, `.sh`, `.py`) of each workspace under `apps/`,
`packages/` and `tooling/` (not `node_modules`, `target`, `dist`; not its own directory). Findings carry
`<path>:<line>` and one kind: `bashism`, `shell-spawn`, `shell-script`, `shell-builtin`, `posix-utility`,
`direct-toolchain`, `env-assign`, `shell-expansion`, `tilde-path`, `path-command`, `hardcoded-path`, `tmp-path`,
`linux-binary`, `home-env`, `path-delimiter`, `cmd-shim`, `path-join`, `posix-quoting`. Each finding is **open**
(fails the scan), **covered** (pnpm's `shellEmulator: true` makes `VAR=x cmd` portable; a platform check in the file
or within three lines covers Wine, `xvfb-run` and similar; a `USERPROFILE` read covers `HOME`), **allowed** (a
`portability-ok: <kind> -- <reason>` comment on the line or the line above; the reason is required) or **tracked**
(listed in `tooling/portability-scan/known-findings.txt` as `<path> <kind> <task>`; entries match by path and kind, and
an entry that matches nothing fails the scan so the file cannot rot). Rules are text heuristics, not a parser:
hooks are read as POSIX `sh` (Git runs them with the `sh` that Git for Windows bundles), so only bash-only syntax and
non-portable programs or paths are flagged there. Output: counts, one table per disposition, counts by kind, then
`PASS portability-scan: ...` or `FAIL portability-scan: ...`. Exit code 0 on PASS, 1 on FAIL, 2 on a usage or I/O
error. Gates: `pnpm --filter @botzin/portability-scan lint|typecheck|test` (the logic is a library; its tests also run
under WebAssembly).

| Argument / option | Default                                       | Meaning                      |
| ----------------- | --------------------------------------------- | ---------------------------- |
| `--root <dir>`    | nearest parent holding `pnpm-workspace.yaml`  | Repository to scan           |
| `--known <file>`  | `tooling/portability-scan/known-findings.txt` | Findings a task already owns |
| `--limit <n>`     | `100`                                         | Rows per table               |
| `--all`           | off                                           | Every row                    |

Example: `pnpm --filter @botzin/portability-scan start`

### cite-check

`pnpm --filter @botzin/cite-check start [--docs <dir>] [--scripts <dir>]`

Reads every `*.md` directly under the notes directory (not recursive), finds each `script:<path>:<line> "<token>"`
citation, loads `<path>` under the scripts root and requires line `<line>` (1-based) to contain `<token>`. The token ends
at the first unescaped quote; `\"` stands for a quote and `\\` for a backslash. `script:<path>` in prose is skipped; a mention
with a path but no line or token is reported as malformed; `..` or an absolute path fails. `bin:0x<hex>` citations are
counted, not resolved. Zero citations is a FAIL, not a pass. Failures print first as
`FAIL <note>:<line> script:<path>:<line> "<token>": <reason>`, the last line is
`PASS cite-check: <n> script citations in <m> notes resolve, 0 failures (<b> bin: citations not checked)` or a `FAIL` line.
Exit code 0 on PASS, 1 on FAIL, 2 on a usage error or a missing directory. Cross-platform (`std::path` only); the logic is
a library, so its tests also run under WebAssembly. Gates: `pnpm --filter @botzin/cite-check lint|typecheck|test`.

| Argument / option | Default                          | Meaning                                 |
| ----------------- | -------------------------------- | --------------------------------------- |
| `--docs <dir>`    | `<repo>/docs/research`           | Notes to scan                           |
| `--scripts <dir>` | `<repo>/work/scripts/decompiled` | Root the citation paths are relative to |

Example: `pnpm --filter @botzin/cite-check start`

### gft-convert

`pnpm --filter @botzin/gft-convert start convert <font.gft> --out <dir>` and
`pnpm --filter @botzin/gft-convert start measure <font.gft> <text>`

`convert` writes `<dir>/<stem>.png` (`<stem>.<n>.png` with several sheets, the PNG bytes of the file) and `<dir>/<stem>.json`
(cell height, baseline, remap table, one record per glyph). `measure` prints the cell, each glyph's size and
`xOrigin`/`yOrigin`/advance, and the string's advance. The reader fails on a wrong version, truncation, a bad sheet or
trailing bytes. Layout: [`docs/research/gft-fonts.md`](../docs/research/gft-fonts.md). Relative paths resolve from where you
ran `pnpm`. Output is original-derived: keep it under `work/` ([release asset staging](../docs/specs/release/versions.md#static-release-staging)). Last line is `PASS` or `FAIL`; exit 0, or 2 on a
usage or I/O error. A library, so its tests also run under WebAssembly. Gates: `pnpm --filter @botzin/gft-convert lint|typecheck|test`.

Example: `pnpm --filter @botzin/gft-convert start convert work/assets/client/ui/cache/Arial_14.gft --out work/converted/client/ui/cache`

### dif-to-gltf

`pnpm --filter @botzin/dif-to-gltf start convert <dif-file-or-dir> --out <dir> [--textures <dir>]` and
`pnpm --filter @botzin/dif-to-gltf start verify <dif-dir> <glb-dir> [--only <name.dif>]...` (`--only` checks just those file names; the asset pack uses it per interior, T-264)

`convert` parses each `.dif` with `botzin-dif` (fails on any unread byte), converts detail level 0 and writes
`<dir>/<path relative to the input>.glb`: one primitive per material, positions and normals in glTF axes (`(x, y, z) ->
(-x, z, y)`, as `dts-to-gltf`), texture coordinates from the surface texgen planes, polygons re-wound counter-clockwise,
PNG or JPEG textures found beside the DIF and in its parents up to `--textures` (default: the nearest `interiors`
ancestor) embedded unchanged, and a custom `_SURFACE` attribute holding each vertex's source surface index. Lightmaps are
deferred (see [`docs/research/asset-formats.md`](../docs/research/asset-formats.md), "DIF"). `verify` re-parses each DIF
and reads the `_SURFACE` values and `extras.botzin.surfaces` back from its `.glb`: PASS when the distinct surface count
equals the parsed count. Structure check with the Khronos validator, which the Rust tool does not embed:
`pnpm --filter @botzin/dts-to-gltf start validate <glb-dir>` (new `validate` command, 0 errors required per file).
Output is original-derived: keep it under `work/` ([release asset staging](../docs/specs/release/versions.md#static-release-staging)). Last line `PASS` or `FAIL`; exit 0, 1, or 2 on a
usage or I/O error. Gates: `pnpm --filter @botzin/dif-to-gltf lint|typecheck|test` (and `@botzin/dif`).

Example: `pnpm --filter @botzin/dif-to-gltf start convert work/assets/data/interiors --out work/converted/interiors`

### frame-compare

`pnpm --filter @botzin/frame-compare start compare <port.png> <original.png> [--tolerance 24] [--shift 0] [--mask name=x,y,w,h]... [--key r,g,b,d]... [--specks <luma>] [--speck-radius 4] [--grow 2] [--pass 95] [--grid 4] [--diff <png>] [--side <png>]` and
`pnpm --filter @botzin/frame-compare start cells <port.png> <original.png> [--cell 50] [--masked-out <dir>] [--bound 13] [--min-unmasked 0.5] [--mask name=x,y,w,h]... [--masks <json>] [--specks <luma>] [--speck-radius 4] [--grow 2] [--region name=x,y,w,h]... [--heat <png>]` and
`pnpm --filter @botzin/frame-compare start region <frame.png> <x,y,w,h>...` and
`pnpm --filter @botzin/frame-compare start look <frame.png|jpg> [name=]x,y,w,h...` and
`pnpm --filter @botzin/frame-compare start sheet --out <sheet.png> [--columns 3] [--width 480] [--title <text>] [--tags ORIGINAL,PORT] [--scale 2] <label>=<frame.png>[,<frame.png>]...`

`compare` counts a port pixel _within_ when every RGB channel is within `--tolerance` of the original's pixel (with
`--shift n`, of any original pixel in the `2n+1` square). Pixels inside a `--mask` rectangle, near a `--key` colour in
either image, or bright specks in either image (`--specks t`: luma above the 75th percentile of the ring at
`--speck-radius` by more than `t`; random snowflakes) are left out and counted on their own; key and speck masks grow by
`--grow`. It prints the share within, the compared and masked pixel counts, the named masks, the mean signed bias per
channel and both mean lumas, and a grid of per-cell shares; `--diff` writes the diff (blue masked, red failing by the
largest channel difference, grey within) and `--side` port, original and diff side by side. `region` prints each
rectangle's mean RGB and luma. `look` (T-467) reads a PNG or JPEG and prints, per named rectangle, the Rec. 601 luma at
p1, p5, p50, p95 and p99, the mean, the mean HSV saturation, the local contrast (mean luma standard deviation of the
rectangle's 8x8 blocks) and the share of pixels below luma 32: the tone of a port frame against a reference frame (crop
the UI out with the rectangle; measure both at the same scale, since the local contrast depends on it). `sheet` (T-532) puts many frames in one picture: each argument is a tile, `label=frame.png` (PNG or JPEG) or a pair
`label=left.png,right.png` drawn side by side under the `--tags` (default `ORIGINAL`, `PORT`); tiles are scaled to
`--width` (a pair splits it), keep the first frame's aspect, fill `--columns` per row, and carry their label in a
built-in 5x7 pixel font (upper case; `--scale` sets the pixel size) with an optional `--title` line; a missing file
draws as a grey `MISSING` tile, so a sheet can be made before every capture exists. It prints `PASS frame-compare: sheet
of N tiles (M frames missing), WxH`. Example (T-532): `pnpm --filter @botzin/frame-compare start sheet --out
work/t-531/sheets/port-world_4.png --title "PORT WORLD_4" world_4-flat-2=work/t-531/port/world_4-flat-2.png ...`.
`cells` is the owner's cell rule (2026-11-11, `docs/architecture/validation.md`, "Whole-scene frame comparisons use the cell
rule"): the frame is cut into `--cell` px cells (row-major index, 16x12 at 800x600); the masks (`--mask`, `--masks` JSON
`[{"name":"hud","rect":[x,y,w,h]}]` or `{"masks":[...]}`, and the speck mask of either frame) apply to both frames; a cell is
compared when at least `--min-unmasked` of its pixels are unmasked, and passes when the mean R, G, B and luma (0.299, 0.587,
0.114) of the port over the unmasked pixels are each within `--bound` (0..255 units, inclusive) of the original's. A cell
belongs to a `--region` when its centre is inside it (no region: the whole frame, named `frame`); a region passes when it
compared a cell and none fails (a region with nothing compared FAILs), and the report passes when every region does. The
output lists each region's compared and failing cells, then each failing cell in a region with its rectangle and deltas
(port minus original); `--heat` writes port | original | verdicts (green pass, red fail, blue masked, dim outside the
regions). Relative paths resolve from where you ran `pnpm`. First line `PASS` or `FAIL`; exit 0,
1 on `FAIL`, 2 on a usage or I/O error. Frames of the original are original-derived: keep them and the outputs under
`work/` ([release asset staging](../docs/specs/release/versions.md#static-release-staging)). A library, so its tests also run under WebAssembly. Gates:
`pnpm --filter @botzin/frame-compare lint|typecheck|test`.

Example (T-197): `pnpm --filter @botzin/frame-compare start compare work/t-197/port/snow-pink.png work/t-185/original/frames/snow-pink.png --mask hud-top=0,0,1024,50 --specks 40 --side work/t-197/frames/snow-pink.png`

### review-board

#### Texture and material review

From the repository root, run `cargo run -p botzin-review-board -- textures work/texture-upscale/manifest.json`.
Open `http://127.0.0.1:8791/` for albedo or `/pbr` for materials. An optional port follows the manifest.
The 3D view requires the workspace’s installed three.js dependency, the original assets under `originals`, and
the converted GLBs under `work/converted`. Override the asset directories with `--originals DIR` and
`--converted DIR`. Generated terrain geometry is cached alongside the manifest in `pbr-review-cache/`.

Drag to orbit, scroll to zoom, and move the divider to compare the original material with the enabled layers.
Choose an original asset when several use the same texture. Where mission placement is available, the scene
selector switches between map surroundings and the isolated asset. Assets without a linked mesh use a labeled
flat preview. Baked lightmaps and self-illuminating materials compare colour only. Terrain patches isolate the
chosen layer at its original UV scale, with blended terrain and nearby placed objects surrounding the patch.
Approve material or Space saves the decision and advances. Reopening resumes at the first outstanding texture.

The database `texture-selections.sqlite3` sits beside the export manifest. The `selections` table holds albedo
answers. Each row of `pbr_selections` stores a source path and JSON containing the chosen owner, settings, and
exact enabled layer files relative to the manifest directory. Read the decisions with Bun from the repository root:

```sh
bun -e 'import {Database} from "bun:sqlite"; const db=new Database("work/texture-upscale/texture-selections.sqlite3",{readonly:true}); for(const {source,decision} of db.query("SELECT source, decision FROM pbr_selections ORDER BY source").all()) console.log(source, JSON.parse(decision).files)'
```

#### Golden review

`pnpm --filter @botzin/review-board start serve <manifest.json> [--host 127.0.0.1] [--port 8790] [--timeout-min 120]`

The owner reviews visual decisions in a browser on another machine; the agent that launched the tool reads its stdout
and the tool exits by itself. Default bind is loopback; `--host 0.0.0.0` serves the LAN, where the owner opens
`http://<lan-ip>:<port>/` (the page needs no CDN). Run it in the background and
read the log. Never leave it running: it exits 0 on submit, 3 on timeout, 2 on a usage or manifest error.

Manifest (unknown fields are errors; paths are absolute or relative to the manifest; every listed file must exist):

```json
{
  "title": "str",
  "intro": "str, blank-line paragraphs",
  "items": [
    {
      "id": "unique str",
      "title": "str",
      "body": "str",
      "look_for": "str, shown above the images as What to check",
      "images": [
        {
          "path": "str",
          "caption": "str",
          "highlights": [{ "x": 0, "y": 0, "w": 10, "h": 10, "label": "str" }]
        }
      ],
      "compares": [
        {
          "caption": "str",
          "left": "png",
          "right": "png",
          "left_masked": "png?",
          "right_masked": "png?",
          "left_label": "left",
          "right_label": "right",
          "highlights": []
        }
      ],
      "choices": ["approve", "reject"],
      "note": false
    }
  ]
}
```

Only `title` and `items` (with `id` and `title`) are required. Highlights are in the image's own pixels and scale with
it. A compare is two same-size PNGs (the masked ones too; startup fails otherwise) in one frame with a drag needle:
`left` is shown left of it. The page has an Outlines toggle, a Full / Masked toggle (key `M`) that swaps compares to the
masked files where listed, arrow keys to nudge the needle (shift for more), and Full screen. An item with no `choices`
needs no answer; the Submit button enables when every item with choices has one. Choices can change until submit.

Endpoints: `GET /` (page, prints `OPEN`), `GET /manifest.json` (page data and current answers, no file paths),
`GET /img/<item>/<n>` (listed image), `GET /cmp/<item>/<n>/<slot>` (slot 0 left, 1 right, 2 left masked, 3 right masked,
only when listed), `POST /answer` (`{"id","choice","note"}`, `choice` null clears), `POST /submit` (409 with the
missing ids until complete). Nothing else is served; POSTs from another origin are refused.

stdout, one line each, flushed at once: `READY http://<host>:<port>/`; `OPEN <Browser/OS>` per page load;
`ANSWER {"id":..,"choice":..,"note":..}` per change; on submit `RESULT [<answers>]` (one-line JSON array in item order)
then `DONE`; on timeout `TIMEOUT [<answers>]`. The final array is also written to `review-result.json` beside the
manifest. Gates: `pnpm --filter @botzin/review-board lint|typecheck|test`.

### doc-links

`pnpm --filter @botzin/doc-links start task-counts` prints the Markdown progress table from the current task folders.

`pnpm --filter @botzin/doc-links start check [--orphans] [--limit <n> | --all]`
`pnpm --filter @botzin/doc-links start refs <code path | docs/<path>.md[#heading] | T-NNN | INV-<DOMAIN>-NNN | ADR NNNN> [--limit <n> | --all]`
`pnpm --filter @botzin/doc-links start matrix [--limit <n> | --all]`
`pnpm --filter @botzin/doc-links start commit <commit message file>`
`pnpm --filter @botzin/doc-links start graph [--graph <file>]`

Rules and forms: [`docs/architecture/doc-links.md`](../docs/architecture/doc-links.md) (ADR 0030). Reads the working tree
(tracked and untracked, non-ignored files) through `git ls-files`. Citations are found in `.rs`, `.ts`, `.tsx`, `.mts`,
`.cts`, `.js`, `.mjs`, `.cjs`, `.astro` and `.wgsl` files; each is code, unit test (`*.test.*`, `*.spec.*`, `tests/`,
`*_test.rs`, a Rust `#[cfg(test)] mod`) or e2e test (`e2e/`). `check` prints counts, a `## Broken links` table (file,
line, link, problem) and `PASS|FAIL doc-links check: <n> citations in <m> files, <c> Covers entries, <b> broken`;
`--orphans` adds the pages under `docs/specs/` and `docs/architecture/` no code cites and with no Covers section.
`refs` prints `## Cites`, `## Covered by` and `## Mentioned by` for a code path (a directory ends with `/`), or
`## Cited by` (with each citation's role and the line of the item it documents) and `## Covers` for a doc or id.
`matrix` prints tables of code, unit-test and e2e citations per invariant, spec, cited requirements heading and ADR (rules
nothing cites are named on a `Cited by nothing (<n>):` line under their table), the invariants no test cites, and a
`matrix:` summary line. `check` is the last step of the root `pnpm lint` (`pnpm lint:links`). `commit` (run by `.husky/commit-msg`) fails on a broken link in
a staged file or pointing at a staged doc, and on staged code covered by an unstaged spec unless the message has a
`Spec-unchanged: <why>` trailer; merges skip the drift check; prints only a `PASS` line when clean. `graph` (run by
`.husky/graphify-update.sh` after `graphify update .`) removes the edges of its last run (`_origin: doc-links`) and adds
`cites`, `validates`, `covers` and `references` edges, written atomically. Exit code 0 on PASS, 1 on FAIL, 2 on a
usage, git or I/O error (`## Error` with the next step). Host only (it runs git). The hooks call it through `.husky/doc-links.sh`, which runs `target/debug/doc-links` directly
when it is newer than its sources (about 0.1 s) and falls back to `cargo run`. Gates:
`pnpm --filter @botzin/doc-links lint|typecheck|test`.

### run-record

`pnpm --filter @botzin/run-record start key [--root <dir>] [--adapter <name>] [--input <path>]...`
`pnpm --filter @botzin/run-record start run --suite <name> [--adapter <name>] [--input <path>]... [--timing] [--timeout <secs>|auto[:<factor>]] [--timeout-fallback <secs>] [--command-prefix <text>] [--wait <secs>] [--summary <text>] -- <command> [args]...`
`pnpm --filter @botzin/run-record start stats --suite <name> [--command-prefix <text>] [--root <dir>]`

Implements AGENTS.md "Jobs", "Speed". `key` prints `key: <short HEAD>-<16 hex>` and the digest of each input
(diff, untracked, lockfiles, wasm, browser, adapter, work-inputs), so a changed key shows which input moved. `run` holds
`work/runs/<key>/<suite>.lock`, then prints `USED` and the valid `<suite>.result`, or runs the command (stdout and
stderr teed to `<suite>.log`) and prints `RAN` and the new `<suite>.result` (summary line, exact command as JSON, exit
code, status, start and end time). `--wait` bounds the lock wait (default 1800 s; then a `LOCK TIMEOUT` line and exit 4, never 0, 1, 2 or 3). Its exit code is the recorded one (1 when none; 3 is an INVALID run, see below), 2 on a usage or I/O error. A
record is invalid, and the command runs again, when the key, the command or its flags differ; the run was killed
(signal or exit 137), timed out (`--timeout`) or has no summary line; it exited 3 with `INVALID` in its summary line (T-334: a run that measured nothing, such as the allocation gate's spoiled window); or `--timing` is set and the exit code is
non-zero. The exit code decides pass or fail, never a summary line. The summary line is `--summary <text>` (last line
containing it) or, built in: `PASS|FAIL game e2e`, the last `... summary: ...` line (Classic, MVP, restart), cargo's `test result:` line (the first `FAILED`, else the last with passed tests), bun's `N pass` line, else the last
`PASS`/`FAIL` line. `--input` lists the `work/` inputs the suite reads
(Classic: its goldens and captures; maps: `work/converted/`); without it the listing part is empty. `--input` never follows symlinks: a link is listed once as `<path> -> <target>`
(a Proton prefix holds `pfx -> .` and `z: -> /`; T-308). On Linux, `run` outside `botzin.slice` relaunches itself
into it with `systemd-run --user --scope` (unit `bz-run-record-<pid>`, `RuntimeMaxSec` twice `--timeout` plus 120 s,
default `--timeout` 1800 s); skipped on Windows and macOS, inside the slice, with `BOTZIN_NO_SLICE=1`, or when
`systemd-run --user` or the slice is missing. The Claude Code hook also classes any `run-record run|key` call, by
any path or `pnpm --filter @botzin/run-record start`, as a heavy job. Gates:
`pnpm --filter @botzin/run-record lint|typecheck|test`. The argument parser and the run planning (`src/cli.rs`) and the
statistics (`src/stats.rs`) live in the library, so `cargo test` covers them; `src/main.rs` only calls them and does I/O.

Dynamic time limits (T-396). `stats` prints the count, min, p1, p50, mean, p90, p99 and max (seconds) of the passing
runs of a suite (exit 0, status `exited`) found in `work/runs/*/<suite>.result` under any key; `--command-prefix` keeps
the runs whose command line (arguments joined by spaces) starts with the text. Percentiles are nearest-rank:
the sorted value at rank `ceil(p/100 * n)`, so each is one of the measured durations. Durations come from the record's
`started` and `ended` (whole seconds). `run --timeout auto[:<factor>]` sets the limit to the p99 of those runs times
the factor (default 3; up to three decimals), rounded up, never below 30 s. The samples are the runs whose command
starts with `--command-prefix` (when given), else the runs with exactly the same command (with `{timeout}` unsubstituted);
there is no whole-suite tier, because commands of one suite differ in weight (`--only cdn` against a full run) and a
limit from the light ones would cut a valid heavy run. The first set with at least 5 runs is used, and with none
`--timeout-fallback <secs>` (default 1800) is the limit. The
limit and its derivation (samples, p99, factor or fallback) are printed as a `timeout:` line and written to the
`limit:` line of `<suite>.result`. A command argument exactly `{timeout}` is replaced by the limit in seconds, for a
harness's own `--timeout` (a number or `auto` both work; `{timeout}` without `--timeout` is a usage error); the record
keeps the `{timeout}` form, so a different limit never makes a record look like another command. When the command has a
`{timeout}` argument, run-record's own kill waits a grace of 30 s past the limit, so the harness stops its servers and
browsers itself (exit 124, `TIMED OUT` in its summary, as `apps/game/e2e/harness-lifecycle.ts` does); a run that exits
124 or whose summary line contains `TIMED OUT` is recorded with the timed-out status (invalid, never reused, no sample),
the same as run-record's own kill. `auto` is resolved before the slice relaunch, so `RuntimeMaxSec` follows the kill
time (limit plus grace). A run cut by the limit stays a timed-out (invalid) record and is no sample. A fixed `--timeout <secs>` or none behaves as before.

Example: `pnpm --filter @botzin/run-record start run --suite unit-sim --adapter rtx3070 -- cargo test -p botzin-sim`

### mutate

`pnpm --filter @botzin/mutate start run --list <mutants.json>... [--file <key>=<path>]... [options] -- <check command>`
`pnpm --filter @botzin/mutate start check-list --list <mutants.json>... [--file <key>=<path>]...`
`pnpm --filter @botzin/mutate start equivalent --results <results.json> --equivalent <file>`

The way to run a validator's fixed oracle (`docs/architecture/validation.md`, "Validator rounds"; T-397). The list is a
JSON array of `{id, file, find, repl|replace, occ|occurrence, desc, check}`: `file` is a key of a `--file <key>=<path>`
map or a path under the root; `find` must match the target once, or at `occ` (from 0) when it matches more than once;
`check` replaces the run's check for that mutant. Several `--list` files join into one run (ids must stay unique).
Before anything runs, every anchor is checked against the snapshot of the target files (sha256 of each, written to
`<out>/orig.sha256`; a second start with the same `--out` refuses when a target differs from it), then the
unmutated check runs as a baseline in each tree (`--no-baseline` skips it), and its duration sets the `auto` limit.

| Option                    | Default                          | Meaning                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--shards <n>`            | `1`                              | Worktree shards; the list is split round-robin, one thread and one worktree each, results merged in list order                                                                                                                                                                                                                                                 |
| `--in-place`              | off                              | Run in the main tree instead (one worker): the live mutant is in the main tree's files, so use it only when nothing reads them                                                                                                                                                                                                                                 |
| `--suite <name>`          | none                             | Run the check through `run-record run --suite <name> --root <tree> --timeout auto` (records, slice, `{timeout}` rules, T-396)                                                                                                                                                                                                                                  |
| `--timeout <spec>`        | `auto`                           | `<secs>`, `auto` or `auto:<factor>`: run-record's p99 limit when its history has one, else the baseline's duration times 3, at least 30 s (1800 s with no baseline); a hang is KILLED(timeout). The tool's own backstop is the limit plus 120 s, and through `--suite` with `auto` at least 3600 s plus 120 s, so it never ends a check before run-record does |
| `--cwd <dir>`             | `.`                              | Where the check runs, relative to the tree                                                                                                                                                                                                                                                                                                                     |
| `--scope`, `--paths`      | `apps packages tooling`          | The sparse-checkout cone of a worktree, and the paths whose uncommitted changes and untracked files it carries                                                                                                                                                                                                                                                 |
| `--link`, `--copy`        | none                             | Paths under the root linked or copied into every worktree (read-only `work/` inputs); `--link` copies instead where symlinks are not permitted (Windows)                                                                                                                                                                                                       |
| `--port <file>=<p>[,<p>]` | none                             | Port literals in `<file>` shift by shard index times `--port-step` (default 10) in each worktree                                                                                                                                                                                                                                                               |
| `--clean`                 | off                              | Worktrees from HEAD alone: no uncommitted diff, untracked file or lockfile is carried; for a main tree that is mid-edit (targets must still equal the main tree's)                                                                                                                                                                                             |
| `--no-install`, `--keep`  | off                              | Skip `pnpm install --frozen-lockfile --prefer-offline` in a worktree; keep the worktrees (logs are archived either way)                                                                                                                                                                                                                                        |
| `--only <id>`             | all                              | Run only these mutants                                                                                                                                                                                                                                                                                                                                         |
| `--equivalent <file>`     | none                             | Text or Markdown list of equivalent survivors (`- V16: reason`, `V20 reason`, `\| T04 \| reason \|`, `R01: deferred: <named later task>`)                                                                                                                                                                                                                      |
| `--out <dir>`             | `work/mutate/<unix time>`        | `results.txt`, `results.json`, `orig.sha256`, and per shard `<id>.log`, the baseline log and `archive/`                                                                                                                                                                                                                                                        |
| `--run-record <path>`     | `<root>/target/debug/run-record` | The run-record binary (`run-record.exe` on Windows: the platform's executable suffix is added)                                                                                                                                                                                                                                                                 |

A worktree is `git worktree add --no-checkout` at HEAD with a sparse cone, plus the main tree's uncommitted diff, its
untracked files (`turbo-*.cfg` excepted), both lockfiles, `packages/*/dist` except `*-spike`, `apps/*/.env.local`, the
links and copies, then `pnpm install`. Every carried file and every target is compared with the main tree's sha256
before any mutant runs, and the main tree's targets are compared with the snapshot again at the end: a mutant live in
the main tree when a worktree is made, or any write to it, fails the run. After a shard the logs and run records under
the worktree's `work/` go to `<out>/shard-<i>/archive/`, then the worktree is removed. A worktree is named
`work/wt/mut-<pid>-<8 hex>-<shard>`, unique per run (never from `--out`), made with `mkdir` so that a run removes only a
worktree it created: a path that already exists is refused and left alone, with its logs.

One mutant is live at a time, in one file; the check is a child in its own process group. SIGINT, SIGTERM and SIGHUP
(and Ctrl-C on Windows) set a flag: the runner ends the check's process group, restores the live mutant, verifies every
snapshotted file's sha256 and exits 130 with the partial results; the same restore runs on an error or a panic. Nothing
is killed by name pattern. Per mutant the line is `<id>: KILLED|KILLED(timeout)|SURVIVED [desc] <first failing line>
(<s> s) <log>`; the first failing line is the first bun `(fail)` line, else a `FAILED`/`FAIL` line, a panic, an
`error` line, else the last line. The summary lists the killed count, the timed-out ids and the survivors; `PASS` only
when every mutant is killed, or every survivor is on the `--equivalent` list with a reason (a named deferral counts);
exit 0 PASS, 1 FAIL, 2 error (an anchor that does not match once, a failing baseline, a snapshot mismatch, a check
run-record recorded as `status: killed`), 130 stopped. A check recorded as `status: killed` (SIGKILL, the slice's memory
kill) is invalid, never KILLED: it runs once more with the mutant still live (the first log kept as
`<id>.invalid.log`), and a second one ends the run with exit 2 (the baseline too).
`check-list` checks the anchors alone; `equivalent` re-judges a `results.json`.

Gates: `pnpm --filter @botzin/mutate lint|typecheck|test`. The logic and its tests live in the library (`cargo test -p botzin-mutate`).

### release

The local release server routes browser visits to dated game pages through the public locale entry so room recovery and stable selection also work with older bookmarks.

`pnpm --filter @botzin/release run version:workspaces` consumes pending Changesets, stamps affected workspaces with the UTC package version and updates their changelogs, aligns Cargo members with their adjacent package manifests, and refreshes both lockfiles. A package bump records the UTC release identifier in `release.json`. Empty notes are consumed without changing that identifier. `pnpm --filter @botzin/release run preview:workspaces` lists the affected packages. Use `pnpm --filter @botzin/release start preview-workspaces [--since <git ref>]` to list affected packages before the deployment workflow assigns its timestamp.

`pnpm --filter @botzin/release start <sim|client|channel|check|serve> [options]`

`sim` publishes the named sim version from `sim-derive` output and a sim WASM; it requires `--version` (dated: `year-month-day-hour.min.sec`, local time, no zero padding, e.g. `2026-11-17-22.4.9`), `--assets` (the exact asset snapshot this simulation accepts), `--clients` (the exact client versions it accepts, comma separated, each dated, none twice; written to `release.json` as `clients`), `--frame`, `--input`, `--derived` and `--wasm`, and either `--map <id>` (`--derived` is that map's folder) or `--maps <id,id,...>` (`--derived` holds one folder per map, all derived with the same content pack; T-498). `client` publishes a build and updates `releases.json` (listed in numeric order); it requires `--version` (dated), `--assets` (dated), `--frame`, `--input` (each a comma-separated list of layouts in the build's order, e.g. `--input 1,2`) and `--build`. The build must contain a `client.json` with the same version, assets pin and ABI. `channel` changes a channel and requires `--kind <sim|client>`, `--name` and `--version` (dated). A version that is zero padded, semantic, `dev` or not a real date and time is refused. `check` validates releases, references, hashes and derived documents. `serve` runs the local static server.

| Option                | Default          | Meaning                             |
| --------------------- | ---------------- | ----------------------------------- |
| `--root <directory>`  | `work/cdn`       | Local CDN directory under `work/`   |
| `--address <address>` | `127.0.0.1:8765` | Loopback listen address for `serve` |

Output is a `PASS release <command>` line on success or `FAIL release: <reason>` on error; exit 0 for success and 1 for failure. `serve` runs until stopped and serves immutable version folders with year-long cache headers and channels with `no-cache`. It answers GET and HEAD (other methods 404), resolves `/en` and `/br` to the stable client and `?version=<client>` to its dated locale page, serves the client the `stable` channel names at `/`, and answers a missing file with 404 and `no-cache`.

Example: `pnpm --filter @botzin/release start check --root work/cdn`

Gates: `pnpm --filter @botzin/release lint|typecheck|test`.

#### Export the game content CDN

Run the converters and stage the release on the workstation with the local game inputs. The Rust exporter keeps the dated asset bundles, simulation files, channel pointers and offline content manifest at the same paths as the staged release. It stages replay validation records from the derived inputs for the selected simulation. Each retained version passes its manifest and hash checks. Repeating an export checks previously exported immutable files.

Full local staging runs `snapshot-assets` on the completed bundle tree. It checks the retained snapshots in `work/cdn-upload/botzin/assets/` and any `--previous` release. It compares paths and bytes including bundle metadata, excluding only the asset index’s own version label. Identical content reuses its existing version. On a fresh workstation, restore the current asset pin before staging so the exporter can compare against it. A change receives a new UTC `year-month-day-hour.min.sec` ID independent of the shell and simulation release dates. An interrupted upload can reuse the same snapshot. The stage prints `VERSIONS client …, assets …, sim …` and writes the selected asset version in both release descriptors.

1. Stage the local game release. For its assets and simulation pins, run `pnpm --filter @botzin/pwa-stage start --root work/cloudflare-site --export-content work/cloudflare-site/offline/<assets-pin>/<sim-pin>.json`.
2. Run `pnpm --filter @botzin/release start export-cdn --root work/cloudflare-site --derived work/sim/dev --out work/cdn-upload/botzin`. Always reuse this workstation’s complete export tree. The R2 upload retains dated files for older clients and replays. Restore the retained export before publishing from a fresh machine.
3. Run `pnpm --filter @botzin/release start upload-r2 --root work/cdn-upload/botzin` on the workstation. Its Wrangler login uploads the export to the private `botzin-game-content` R2 bucket under the `botzin/` prefix. See the [R2 upload and verification procedure](release/cdn/UPLOAD.md). Keep public object keys identical to the export's relative paths under that prefix. The public base `https://assets.assisr.com/botzin/assets` serves each asset release at `<base>/<assets-version>/`. The GitHub and Cloudflare build jobs publish no game objects.
4. A complete export may also carry the four account e-mail PNGs under `email/<hash>/`. The account deployment checks those public URLs before publishing. When changing the CDN route itself, deploy its read-only Worker separately with the pinned Wrangler CLI.

```sh
pnpm --filter @botzin/classic-directory-worker exec wrangler deploy --config ../../tooling/release/cdn/wrangler.jsonc
```

Verify the live manifest from the game origin against the local SHA-256. The response header `X-Botzin-Content-Host: cloudflare-r2` identifies the R2-backed CDN route.

Once the upload is verified, copy the staged `assets` and simulation payload IDs into `apps/game/content-origin.json` and set `simSource` to the source commit that built the exported simulation. Commit that pin change to publish the client. Application-only releases reuse the existing content pin. The browser reads the files by relative path below the deployment’s HTTPS content origin.

### pwa-stage

`pnpm --filter @botzin/pwa-stage start --root <site tree> [--channel stable] [--site-root /] [--client-base /client] [--sim-base /sim] [--assets-base /assets] [--check]`

Runs after the release stage on the final tree (`stage:release` output, default `work/cloudflare-site`). It reads
`<client base>/channels/<channel>.json`, that client's `client.json` (the assets pin) and `<sim base>/channels/<channel>.json`,
requires the sim's `release.json` to list the client and the client build to hold `pwa-sw.js`, checks every file the
sim's `release.json` and each bundle manifest list against its size and SHA-256, then writes `offline.json` and `sw.js`
at the tree's root, each through a temporary file. Other version folders, dotfiles, `_headers`, `_redirects` and
`_routes.json` are left out. Serve `sw.js` and `offline.json` with `Cache-Control: no-cache`. The format is
[`docs/specs/release/offline.md`](../docs/specs/release/offline.md#the-offline-manifest).

| Option          | Default    | Meaning                                                                |
| --------------- | ---------- | ---------------------------------------------------------------------- |
| `--root`        | (required) | The staged site tree, served at the site root                          |
| `--channel`     | `stable`   | The channel whose release is cached                                    |
| `--site-root`   | `/`        | The URL path the tree is served at (`PUBLIC_BOTZIN_SITE_ROOT`)         |
| `--client-base` | `/client`  | `PUBLIC_BOTZIN_CLIENT_BASE`                                            |
| `--sim-base`    | `/sim`     | `PUBLIC_BOTZIN_SIM_BASE`                                               |
| `--assets-base` | `/assets`  | `PUBLIC_BOTZIN_ASSETS_BASE`                                            |
| `--check`       | off        | Compare with the files on disk; fails with "is stale" when they differ |

Output: `PASS pwa-stage: release <id>` with the versions, the shell and content file counts and bytes, and the files
left out; `FAIL pwa-stage: <reason>` and exit 1 on a missing or inconsistent file.

Example: `pnpm --filter @botzin/pwa-stage start --root work/cloudflare-site`

Gates: `pnpm --filter @botzin/pwa-stage lint|typecheck|test`.

### sim-derive

`pnpm --filter @botzin/sim-derive start derive --content <json> [--terrain <.ter>] --shapes-dir <dir> [--interiors-dir <dir>] --out <dir> [--map world_1]` and
`pnpm --filter @botzin/sim-derive start fixtures --out <dir> --ticks <n> (--sim-wasm <file> | --sim-build <sha256>) [--synthetic | <derive options>] [--map world_1] [--signed <max ticks>]` and
`pnpm --filter @botzin/sim-derive start stage --docs <dir> --out <dir>`

`--map` is the content's map id (the mission stem): whose statics' shapes are read and, for `fixtures`, the `mapId` of the
recorded match's setup. Maps with a terrain block require `--terrain`. Omit it for interior-only maps such as `world_2`,
which write and hash an empty `terrain.ter` document. The default map is `world_1`.

`derive` writes the data the re-simulating validator holds (INV-NET-010) into `--out` (`manifest.json`, `content.json`,
`terrain.ter`, `shapes.blob`): the terrain with only its heights, each static's DTS with only its `Collision-N` meshes, the content pack
unchanged, and a manifest mapping the SHA-256 of the originals (what a replay names) to them. A map with `replicators` (T-230) also puts each replicated shape's DTS into the blob like a static's (so the server's placement and its collision re-run on the derived documents), and `derive` finds a file whose path differs from the content's only in case (`Rocks/` for `rocks/`, as the original's case-insensitive lookup does). A map with `interiors` (T-228) also puts each `.dif` it places into `shapes.blob` as a compact `BZIC` collision document (the BSP tree, convex hulls with their poly-list strings and coordinate bins, nothing a renderer could draw from; read from `--interiors-dir`, default `--shapes-dir`, key as in the content, e.g. `buildings/platform/platform.dif`). Before it writes it proves the
result equal to the originals (same heights; same hull planes bit for bit; same casts; for an interior the same tables, hull polygons, hull queries and 4000 casts). `fixtures` also records a match of `<n>` ticks
between two rollback peers over a 60 ms, 2 % loss link and writes `peer0.replay`, `peer1.replay`, the tamper set
(`case-<name>.replay`) and `cases.json` (name, verdict code, tick, corrupted document byte). With `--sim-wasm` the peers are the shipped
sim `.wasm` run by `wasmtime` (the replay the `.wasm` validator accepts; the native sim differs in the last bit of `sin`/`cos`/`acos` on the
real world, `docs/research/headless-resimulator.md`); with `--sim-build` they are the in-process sessions. `--synthetic` needs no original
file. `--signed <max ticks>` (with `--sim-wasm`, T-528) also plays a ranked match between two `.wasm` peers whose script equips
and fires, cuts it at the sim's verdict and writes it signed by both seats (accounts `acc-red` level 1 and `acc-white` level 2)
as `signed.replay` with `signed.json` (verdict tick, seats): the `MatchValidator`'s eligible fixture; the synthetic world
reaches its verdict at tick 3402, so `--signed 4000` suffices. `stage` copies a derived documents directory (what `derive`
writes) into the content-addressed layout the `MatchValidator` fetches from the game's static assets: `<kind>/<sourceSha256>.json`
(the manifest entry `{ sourceSha256, sha256 }`, kind `content`, `terrain` or `shapes`) and `blobs/<sha256>` (the derived bytes;
T-530: the content pack as its binary image and every interior with its hull polygons baked, which the validator reads
faster; the entry names them by their own hash); publish it under the site's `/validation/` path. Relative paths resolve from the working directory (under `pnpm --filter` that is the package directory: write `../../work/...`).
Output is original-derived: keep it under `work/` ([release asset staging](../docs/specs/release/versions.md#static-release-staging)). Last line `PASS` or `FAIL`; exit 0, 1 on `FAIL`, 2 on usage.
Gates: `pnpm --filter @botzin/sim-derive lint|typecheck|test` (the test needs `pnpm --filter @botzin/sim build` first).

The validator's CLI: `pnpm --filter @botzin/validator start check <replay> --docs <dir> (--sim-dir <dir> | --native)` re-simulates a replay and
prints the verdict and tick (`PASS` valid, `FAIL` invalid with the tick and reason; exit 0, 1, 2); `bench` times it as a multiple of real time.
`--sim-dir` holds shipped sim modules named `<sha256>.wasm`; the one the replay names is loaded and hashed again.

Example: `pnpm --filter @botzin/sim-derive start fixtures --synthetic --sim-wasm ../sim/dist/botzin_sim.wasm --out ../../work/t-135/synthetic`.
The snow map: `pnpm --filter @botzin/sim-derive start derive --content ../../packages/game-schema/fixtures/content.mvp.json --terrain
../../work/assets/data/missions/iceland.ter --shapes-dir ../../work/assets/data/shapes --out ../../work/t-191/iceland-derived --map iceland`.

### content-import

`pnpm --filter @botzin/content-import start <generate|check|facts> [--root <repo>] [--out <file>]`

The committed fixture is this tool's output, not a hand-written file (ADR 0011, review item 2). It reads
`work/scripts/decompiled` (`base/main.cs`, `missionList.cs`, `server/*.cs`, `weapons/{assaultrifle,singlecannon}.cs`,
and every mission of `MissionList`, `data/missions/<stem>.mis`) and `work/unpacked/botzin.patch.exe`. Each value is found by a chain of anchors in the
function that holds it (no value text is typed into the tool); `registerItem` rows and `PlayerData`, `ProjectileData` and
`ShapeBaseImageData` datablocks, including each image's `itemType` for action animation, are parsed with their inheritance; the mission file is parsed as a tree of `new` blocks;
the tick (`bin:0x72132c`, `0x721020`) and gravity (`bin:0x7228a8`) are read from the executable's sections. The importer reads every registered bot, its inherited explosion, optional debris shape and the node and sequence data in its shape directory. Absent script fields take engine defaults. Unrecovered values are marked `HYPOTHESIS` with the research task.
Schema v5 (T-221) adds, per map, `environments.<map>.track` (`MissionInfo.track`) and the `AudioProfile` datablocks the `AudioEmitter`s name (`base/server/audioProfiles.cs`), so the port plays each mission's own music and emitters from the pack.
Schema v6 (T-224) imports terrain maps from `MissionList` (`base/missionList.cs`). `emptySquares` is optional
and defaults to no holes (`deadcolony`).
`environments.<map>.terrainDetailTexture` is the `TerrainBlock.detailTexture` as written and absent when the mission sets none (`swamp`: no default is invented), a `KillTrigger` with no `damageType`
(`Islands.mis:836`) reads the empty string, and `environments.<map>.datablocks` also holds the `LightningData`, `ParticleEmitterNodeData` / `ParticleEmitterData` / `ParticleData` chain, `ActorData` (with its emitters)
and `StaticShapeData` the objects name (`base/server/{environment,chimneyfire,fxdata}.cs`), after the earlier `PrecipitationData` and `AudioProfile` entries.
Schema v8 (T-228): each map with `InteriorInstance`s holds `maps.<map>.interiors[]` (`interior` = `interiorFile` without `~/data/interiors/`, `position`, `rotation`, `scale`, optional `name`; omitted for a map with none, so `world_1` and `iceland` are byte for byte as before).
Schema v9 (T-230): each map with `fxShapeReplicator`s holds `maps.<map>.replicators[]` (every field `CreateShapes` reads, as the mission writes it: `shape` = `shapeFile` without `~/data/shapes/`, `seed`, `shapeCount`, `shapeRetries`, the radii, the `allowOn*` flags, `alignToTerrain`, `interactions`, the slope, scale and rotation ranges, `offsetZ`; plus `staticsBefore` and `interiorsBefore`, the `TSStatic` and `InteriorInstance` blocks before it in the file, which the server's placement sees; omitted when empty; a missing field is an error, no constructor default is guessed).
Schema v10 (T-239) includes every mission in `MissionList`. An interior-only mission omits the terrain file and
placement fields. Each `PhysicalZone` is imported with its authored polyhedron, placement and modifiers.
Schema v7 (T-227): each `maps.<map>.water[]` block also holds `waveMagnitude` and `removeWetEdges` (`WaterBlock` fields; a missing field takes the stock constructor value 1.0 / false, recorded as a declared constant).
For mounted weapons, the importer samples the bound DTS sequences through Activate and Reload. It writes the deployed
`muzzlePoint` and `muzzleForward` in attachment coordinates. The optional `reloadMuzzlePoint` and `reloadMuzzleForward`
each override the corresponding deployed value when the reload pose differs at Torque's component precision.
`generate` writes the pack (default: the fixture; `--out` is refused outside `work/` unless it is the fixture, [release asset staging](../docs/specs/release/versions.md#static-release-staging)),
then run `pnpm format`. `check` compares generated and committed JSON by value and lists every difference; `facts` prints one line per
value with its `script:<path>:<line>`, `bin:0x<address>` or declared-constant origin. The last line is `PASS` or `FAIL`; exit code 1 on
`FAIL`, 2 on a usage or I/O error. Tests fail when the fixture drifts, when a value has no recorded origin, or when a missing anchor does not fail the
import. They read `work/`, so they are `#[ignore]`d (listed as ignored with their reason, never `ok`) in a clean checkout; run
them with `cargo test -p botzin-content-import -- --ignored`, which fails when `work/` is absent (T-255). Logs through `botzin-log`.

| Argument / option | Default                                          | Meaning                            |
| ----------------- | ------------------------------------------------ | ---------------------------------- |
| `generate`        | n/a                                              | Write the content pack JSON        |
| `check`           | n/a                                              | Compare with the committed fixture |
| `facts`           | n/a                                              | Print the origin of every value    |
| `--root <repo>`   | found from the working directory                 | Repository root                    |
| `--out <file>`    | `packages/game-schema/fixtures/content.mvp.json` | Output of `generate`               |

Example: `pnpm --filter @botzin/content-import start check`

### asset-pack

`pnpm --filter @botzin/asset-pack start [build|list|encoders|lighting|interior-lighting|sounds|hud|menu-layout|atlas|reviewed-ktx|bundle|check-bundles|push] [--root <repo>] [--out <dir>] [--version <id>] [--app <dir>]... [--lang <dir>] [--selections <jsonl>] [--tiers <list>] [--jobs <n>] [--force] [--dry-run] [--ktx <path>] [--mission <stem>]... [--weapon <name>]... [--mvp]`

`pnpm --filter @botzin/asset-pack start reviewed-ktx --selections <jsonl> [--out <dir>] [--ktx <path>] [--tiers <low,medium,high,ultra>] [--jobs <n>] [--force] [--dry-run]` bakes the reviewed 4x world textures (`game/base/data/`, omitting UI chrome, mission banners and DIF lightmap pages) into versionable KTX2 tiers (`<stem>.<tier>.ktx2` and `<stem>.<tier>.ktx2.glb`) beside the classic files under `--out` (`work/converted` by default, `work/texture-contract.md`). Downscales in linear light with alpha-weighted box filtering (straight alpha, top-row-first `rd` orientation, full mipmaps via `ktx create` 4.4.2 with `--threads 1` per worker across parallel jobs), encodes `low`/`medium` with `BasisLZ` (UASTC for raw water and `<= 16 px`) and `high`/`ultra` with UASTC LDR 4x4 (PSNR `>= 38 dB` retry without RDO), deduplicates identical higher tiers via the runtime fallback ladder, validates every KTX2 (`ktx validate`) and GLB (`check_glb`), and caches fingerprints in `reviewed-ktx-fingerprints.json`. `bundle-lobby` stages any tier GLBs and KTX2 files found beside classic files in `work/converted/data/`.

From the repository root, `cargo run --locked -p botzin-asset-pack --bin material-maps -- <texture-upscale> [<ktx> [<jobs>]]` bakes the generated material maps after `reviewed-ktx`. It checks the four channel digests in [the portable recipe](../docs/upscaling/reviewed-material-maps.jsonl) against the exported PNGs. The encoder defaults to `ktx` 4.4.2 on PATH and four workers. Each distinct tier uses linear RGB UASTC with a full mip chain. Normal maps retain XYZ, and scalar maps replicate their value across RGB. The index in `work/converted/material-maps.json` binds loose routes and named glTF images to independent KTX2 files below `work/converted/material-maps/`. Repeating the command verifies the cached output hashes and repairs missing or damaged files.

`cargo run --locked -p botzin-asset-pack --bin classic-ktx -- --root . --jobs 4` fills missing Classic KTX2 files in `work/converted/`. It verifies the level-zero pixels of raw standalone textures and CPU-readable lightmaps. It encodes glTF images at original resolution with UASTC for `KHR_texture_basisu`. An existing compressed texture keeps its encoded bytes. Use `--dry-run` to inspect coverage or `--verify-only` to audit the outputs.

`cargo run --locked -p botzin-asset-pack --bin reviewed-hud -- <review-corpus> <ktx-executable>` stages the match HUD art in `work/converted/reviewed-hud/`. It verifies manifest SHA-256 digests, copies DOM font pages, and writes lossless original and reviewed KTX2 for radar, trajectory and damage-number sprites. Nearest-neighbor selections keep the original for every quality.

`bundle --out work/cdn/assets` groups the converted MVP assets and every registered bot into immutable logical bundles, writing their
manifests and a release index; `check-bundles` validates schemas, dependencies, roles, sizes and hashes. Both default
to `work/cdn/assets` and accept `--version <dated>` (`year-month-day-hour.min.sec`, local time, no zero padding, e.g. `2026-11-17-22.4.9`); bundling
defaults to the current local time, checking defaults to the newest version by its numbers (never as text). An existing version is refused, and verified unchanged bundles point to an
older version. Releases are staged and checked before an atomic rename; `dev` is reserved for the development server
and is never a release or a reuse source. Inputs are the asset plan and `work/converted`; run the pack first, and
`atlas` too: the `ui/atlases` bundle (the UI's icon atlases, image and manifest each, T-413) is required.

The default `build` stages match models, lobby previews, constructor sequences and gesture sounds for every registered bot. Run `bundle` to produce `bots/<directory>` manifests. Each has a single `player` role and a single `preview` role. A bot with a `debrisShapeName` also has a `debris` role. Model skins and animations are embedded in the GLBs. [Roster and source locations](../docs/research/bot-roster.md).

`pnpm --filter @botzin/asset-pack start bundle-lobby [--version <dated>] [--out <dir>]` stages an immutable
`lobby/world` pack from the prepared local assets. Output defaults to the git-ignored `work/private-lobby/assets/`.
`check-lobby` verifies the selected version or latest at that base, including reused manifests and their file hashes.
See [private lobby assets](../docs/specs/game/scenes/lobby.md#private-release-assets) for inputs and host configuration.

`pnpm --filter @botzin/asset-pack start push [--version <dated>] [--out <released root>] [--app apps/<name>]...` (T-427, ADR 0043) is the one command that hands released assets to the apps: after `atlas` and `bundle`, it checks a released version (newest by its numbers under `work/cdn/assets`, or `--version`; `dev` is refused), copies its `index.json`, every manifest the index names (older version folders included) and every listed file byte for byte into each app's git-ignored `public/assets/` (`apps/game` the whole version; `apps/storybook` only `ui/atlases` and its dependencies, without the version's `index.json`; or each `--app apps/<name>[=<bundle>,...]`), keeps a file already there with the same bytes, refuses one that differs (INV-RELEASE-003) and a folder `git check-ignore` does not ignore ([release asset staging](../docs/specs/release/versions.md#static-release-staging)), checks the copy as `check-bundles` does, and writes `public/assets/dev/index.json`, the development pointer to that version (read by the game's dev server, a build without versions and Storybook). Plain file copies, no symlinks; runs on Windows, Linux and macOS. Output: one line per app (`<app>/public/assets: <version> (N files copied, N already there), dev/index.json -> <version>`), then `PASS push` or `FAIL push: <reason>` (exit 1).

`pnpm --filter @botzin/asset-pack start menu-layout` reads the decompiled GUI files from `originals/scripts/decompiled/base/client/ui/` and writes their ordered controls, parent indices and field values to `work/converted/client/ui/menu-layout.json`. Its sibling `menu-text-{en,br}.json` tables, `menu-art/{en,br}/` overlays and `menu-missions/` banners form the private static menu assets.

`pnpm --filter @botzin/asset-pack start atlas [--out <dir>]` (T-416) builds the UI icon atlases: reads `packages/design-system/src/atlases.json`, crops each member from its original image (language copy `work/lang/en-us`, then `work/assets`), turns a member's `keyOut` colour transparent, shelf-packs with a 1 px gutter (tallest first, then name: same inputs, same bytes) and writes `client/ui/atlas/<atlas>.webp` (lossless) and `<atlas>.json` (`{ size, cells }`) under `work/converted`. It decodes each atlas back and compares every cell pixel for pixel; a missing source or a crop outside its image fails naming the member. Then (T-424, ADR 0042) it packs every inked glyph of the HUD's fonts (`HUD_GLYPH_FONTS`: `Ozone_24`, `Ozone_38`, read from `gft-convert`'s output in `work/converted/client/ui/cache`) into `client/ui/atlas/glyphs.webp` and `glyphs.json` (per font the converter's metrics with the atlas as its one sheet and each glyph at its cell), verified the same way; a missing font fails naming it. Output lines: one per atlas (the glyph line names its fonts), then `PASS asset-pack atlas: N icon atlases, N icons, 1 glyph atlas, N glyphs, ...`. `bundle` puts all three atlases in `ui/atlases`.

`pnpm --filter @botzin/asset-pack start lighting --input <cache.ml> --out <work/output.webp>` decodes a
version 16 cache (one mission chunk, one terrain chunk whose PNG is ended by its `IEND`, then zero or more interior
chunks, type 1, skipped by their sizes and **not decoded**: that is the DIF/interior work, T-012; the walk and its
evidence are in `docs/research/world-lighting.md`, "Interior layouts") into a 512×512 lossless WebP containing the original five-bit lumel channels in display order (red = bits 5-1, green = bits 10-6, blue = bits 15-11; `bin:0x603e02`).
The output is restricted to `work/` and is not a display-colour image. Other layouts (an unknown chunk type, a cut chunk, a chunk count that does not match, a byte after the last chunk) are refused. Checked byte-exact on every map's cache (T-229).
The port's dev server serves `work/converted/data/terrains/<map>_light.webp` for each map (`world_1`, `iceland`, `Islands`: T-232, `--input`/`--out` as absolute paths because pnpm runs in the package directory).
Use an `.rgb5551` output suffix to write the packed little-endian bitmap for comparison with an original memory dump.

`pnpm --filter @botzin/asset-pack start interior-lighting --input <cache.ml> --mission <stem> --out <dir> --dif <file>...` (T-270)
rebuilds each placed interior's lightmaps from the cache's interior chunks (type 1, in the mission's `InteriorInstance` order):
one `--dif` (a copy under `work/`) per interior chunk, in chunk order; each chunk's CRC must match its `.dif`
(CRC-32, initial `0xFFFFFFFF`, no final complement), and its page counts and sizes must match. Each instance's pages are
`base + diff` per byte, wrapping at 8 bits (`bin:0x5d6c10`), written as one lossless WebP atlas per instance
(`<stem>_interior<k>_lm.webp`). Rule and evidence: `docs/research/world-lighting.md`, "Interior lighting (T-270)".

Roots: the mission `world_1` (every property of every object), the MVP datablocks `Bot01Shape`, `SingleCannon`, `BoobyTrap`, `DoubleDamage`, `HealthPack`, the client's `new AudioProfile(AudioClockEnding)` (the 2D clock warning, `gui/timeout.ogg`, T-142), and (unless `--mvp` is passed) every `$ItemType::Weapon`, `$ItemType::Engineering` and `$ItemType::Bot` class registered in `base/main.cs` `scanItems()`, plus the port’s playable `Bot07Shape`. It follows
datablock names, parents, the functions of a datablock's namespaces, and helper free functions called from a datablock's own namespace (such as `spawnTeleportEffect` -> `TeleportEffectData`), expands `~/`, `./` and `base/` paths the way the engine
does (extension-less textures try `.jpg`, `.png`, `.gif`, `.bmp`; names match ignoring case), and adds the textures a `.ter` and a `.dml`
name and the `.dsq` files a `TSShapeConstructor` names. `build` writes under `work/converted` (refused outside `work/`,
[release asset staging](../docs/specs/release/versions.md#static-release-staging)): `.glb` through `dts-to-gltf` (run when missing or when its SHA-256 fingerprint in `shape-fingerprints.json` over `tooling/dts-to-gltf/src/**`, `package.json`, and the source `.dts`/`.dsq`/`.ifl` bytes changed, reporting reconverted shapes under `## Reconverted shapes (fingerprint changed)`; then `verify --only` per directory, naming just the shapes and `.dsq` files the plan lists, so a fresh output folder passes: T-240), lossless WebP (lossy for JPEG)
compared with the source after decoding, KTX2 textures and `.ktx2.glb` copies (`.ktx2.glb` skips when unchanged and rebuilds whenever its `.glb` was reconverted or differs from the SHA-256 recorded in `shape-fingerprints.json`) checked as described in the README (`ktx2-manifest.json` keeps the entries of earlier builds whose file still exists: building one mission no longer drops another's textures, T-234), Ogg copied unchanged and decoded to the end, PCM WAV (such as `guidedmissile_projectile.wav`) validated and encoded to deterministic Ogg Vorbis via `ffmpeg` (`-fflags +bitexact`) and decoded to the end, a JSON manifest for the `.dml`; the `.ter` is
read directly (`packages/terrain`), the `.mv` is decoded to the last byte by `asset-headers file` (`decodeMv`, T-013, through `pnpm`; needs Bun and the unpacked exe) and written as `data/movies/<name>.json` by `asset-headers movie` (the same command, so the output is byte-identical to a hand run, T-262), and each `.dif` goes through `dif-to-gltf` to `data/interiors/<path>.glb` beside the shapes (embedded original PNG/JPEG textures, structure and embedded images checked, `dif-to-gltf verify --only` reads the surface count back; T-264). A reference with no file in the install is `absent`, not
missing. The last line is `PASS` (0 missing and the mission's 34 `TSStatic` objects equal the content pack's) or `FAIL`; exit code 1 on `FAIL`,
2 on a usage or I/O error. `start` is a release build, and needs `pnpm install` once. Encoder comparison and choices:
[`tooling/asset-pack/README.md`](asset-pack/README.md). Logs through `botzin-log`.

| Argument / option  | Default                          | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `build`            | n/a (the default command)        | Resolve, convert, check, print the table and the verdict                                                                                                                                                                                                                                                                                                                                                                                          |
| `list`             | n/a                              | Resolve only: every asset with its citation and datablock chain, nothing written                                                                                                                                                                                                                                                                                                                                                                  |
| `sounds`           | n/a                              | Resolve, then copy and decode only the sounds (every `.ogg` the roots name, with its citation); needs no KTX                                                                                                                                                                                                                                                                                                                                      |
| `hud`              | n/a                              | Copy the in-match HUD's PNGs to `client/ui/hud/` (T-142): since T-425 only the canvas radar and compass (`radar_base`, `compass`); no bar, panel, gauge or slot bitmap (kept test `no_hud_image_is_a_bar_or_panel_bitmap`, ADR 0044); each is cited by the script line that names it (`playGui.gui`), read from the language copy first and `work/assets` second, copied unchanged and decoded; `build` runs it too when the language copy exists |
| `--lang <dir>`     | `work/lang/en-us`                | Copy of the install's `lang/en-us` folder, which overlays `base/` (the 800x40 and 800x72 HUD bars live only there); copy it with `cp -r "<install>/lang/en-us" work/lang/en-us`                                                                                                                                                                                                                                                                   |
| `encoders`         | n/a                              | Size table of candidate image and audio encoders; scratch under the output root                                                                                                                                                                                                                                                                                                                                                                   |
| `--root <repo>`    | found from the working directory | Repository root                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `--out <dir>`      | `work/converted`                 | Output root                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `--mission <stem>` | none (`world_1` only)            | Also resolve and convert `base/data/missions/<stem>.mis` for any `MissionList` stem (repeatable, the file name's case as in the list: `Islands`; T-224 ran all ten; T-192: `--mission iceland` adds the snow map's `.ter`, its `snow`, `snow_rock`, `icecrack` textures, the `sky_iceland` faces, the rain textures, `dirigible8.mv` and the statics). The default output does not change; the statics check sums the maps named                  |
| `--weapon <name>`  | all registered gameplay roots    | Also resolve and convert an extra weapon/datablock `<name>` (repeatable; e.g. with `--mvp` or for an unregistered datablock)                                                                                                                                                                                                                                                                                                                      |
| `--mvp`            | off (full registered roots)      | Restrict resolution to the MVP roots (`world_1`, `Bot01Shape`, `SingleCannon`, `BoobyTrap`, `DoubleDamage`, `HealthPack`, `AudioClockEnding`, plus any explicit `--mission`/`--weapon`) so the MVP-specific oracle stays usable                                                                                                                                                                                                                   |
| `--ktx <path>`     | `ktx` on `PATH`                  | KTX-Software 4.4.2 executable; wrong or missing version exits 2                                                                                                                                                                                                                                                                                                                                                                                   |

Example: `pnpm --filter @botzin/asset-pack start`

For T-094, install [KTX-Software 4.4.2](https://github.com/KhronosGroup/KTX-Software/releases/tag/v4.4.2)
for the host OS. On Linux x86-64, extract the official `KTX-Software-4.4.2-Linux-x86_64.tar.bz2` to a user-local
directory and add its `bin` directory to `PATH`; `ktx --version` must print `ktx version: v4.4.2`. Windows and macOS
installers are on the same release page. The `build` command encodes twice and fails if a KTX2 file or GLB differs.

<!--
One block per tool, in the order of the table above:

### trace-capture

`pnpm --filter @botzin/trace-capture start verify <run-dir> [--scenario <golden-2 | file>] [--scripts <dir>]`
`pnpm --filter @botzin/trace-capture start amend <src-run-dir> <dst-run-dir> [--scripts <dir>]`
`pnpm --filter @botzin/trace-capture start capture <game-exe> <out-dir> --port <n> [options] -- <launcher> [args...]`

Relative paths resolve against the directory you ran the command from (pnpm's `INIT_CWD`), so
`pnpm --filter @botzin/trace-capture start verify work/traces/t-042-golden-1a` works from the repository root.

`capture` starts the proxy (`<launcher>`, for example `umu-run .../winedbg.exe --gdb --no-start --port <n>`, then the
game copy under `work/` and `-mase none`), waits for the proxy to listen (it tries to bind the port on loopback, so no connection is made and the proxy keeps its one GDB client; any OS), and
drives GDB over pipes. Breakpoints: projectile tick `bin:0x4b5a90`, end of `Projectile::onAdd` `0x4b33b7` (the launch,
read from the `+0x784` fields the engine just wrote), collision dispatch `0x4b2390`, `getImageLastPower` `0x4c8130`,
muzzle vector `0x4c53c9`, `applyDamage` `0x4c2ec0`, the `MissionArea` lookup `0x4b5baf` (T-062: `EAX` is the object; read 1
at the shot's first server tick, filed before `launch`, read 2 of the same object before `impact`, as `mission_area
<object> <x> <y> <w> <h> <bottom>`, a null object as `0x00000000 - - - - -`), plus one-shot breakpoints for the player tick and return addresses.
Every projectile ticked in a shot window is read (`+0x40` flags, counter) and listed as `object` and `ticked`; the
datablock's `muzzleVelocity` and `velInheritFactor` are read; the bots are read after the previous shot closed when
possible (`bots_read turn-start`), else after the fire path. Memory is only read, except the optional `--equip-script`,
which runs TorqueScript through `Con::evaluate` when `--equip-flag` appears: its write is listed in `run.txt` with the
numeric server tick (a count of tick sweeps at the heartbeat breakpoint) and one `effect` record per declared
`--equip-effect` and server player (a script that changes state must declare its effects). `wineserver -k` runs on every
exit path. Linux and Proton only; other hosts get an error (INV-PLATFORM-005). The run directory holds `run.txt`
(provenance), `shot-N.txt` (canonical text, every line cites a `bin:0x` address), `gdb.log` and `progress.txt`.
Addresses and evidence: `work/t-042/attempt3-static.json`, `work/t-053/static.json`. Record syntax:
`tooling/trace-capture/tests/fixtures/review/MANIFEST.md`.

T-072 added three explosion records and one fire-path record (`tooling/trace-capture/src/explosion.rs`, citations in
`src/addr.rs`). While a shot is `Closing` (from the collision dispatch to the first player tick after it) the recorder
stops at `calcExplosionCoverage` (`bin:0x4ed7cf` entry, `ECX - 0x9c` is the target; `bin:0x4ed800` first container cast
hit; `bin:0x4ed843` the cast up by 1.0 missed; `bin:0x4ed886` returns 1.0; `bin:0x4ed898` returns 0.0) and writes
`coverage <target> <x> <y> <z> <path> <result>` per target of the radius search, `path` one of `clear`, `up-blocked`,
`over-blocked`, `over-clear` (a stop sequence the decompiled function does not have is written `odd-...` and fails
`verify`). It stops at `Player::applyImpulse` (`bin:0x4a1f30`, entry and return) and writes `push <bot> <position x3>
<impulse x3> <mass> <velocity before x3> <velocity after x3>`, then holds the shot open and writes
`motion <bot> <index> <position x3> <velocity x3>` at each of that bot's next 30 player ticks (`bin:0x40b55f`,
velocity at `+0x850`), up to 400 player-tick stops. The fire path also writes `shooter_velocity <x> <y> <z>` (shooter
`+0x850`), which removes the "no shooter_velocity" caveat. `verify` checks the syntax and sequence of these records in
check 1 (a `coverage` result must follow its path, a `push` velocity must equal `before + impulse / mass` within
2e-6 relative, `motion` indexes count 0, 1, 2, ... after a `push` of the same bot). A script that calls `getImageLastPower`
or `getMuzzleVector` from the injected input hits the fire-path breakpoints and starts a bogus shot (no `aim`,
`after-fire` bots): never call either from an action (T-072 launch 1).

Check 3 (`trajectory`) applies the MissionArea counter clamp (T-054 Notes "Counter clamp rule", `bin:0x4b5bde`): each shot
needs two equal `mission_area` records (cited `bin:0x4b5baf` and `bin:0x497b60+0x4c/0x50/0x54/0x58/0x68`, read 1 before
`launch`, read 2 before `impact`); with `L` = `field lifetimeTicks` and `T = L - 32`, the counter after a tick sample is
`T` when the area is non-null, the sample position is outside it and `counter + 1 < T`, else `counter + 1`; the impact
counter follows the same rule from the last tick sample, and a tick counter `>= L` fails (`lifetime`). A missing
`mission_area` fails; traces captured before T-062 (`t-042-golden-1a`, `t-054-golden-2` attempt 2) therefore FAIL check 3.

Check 3 also accepts a flight of exactly one `tick` record (T-069, Rule A, `bin:0x4b5a90` first-tick collision, arming
`+0x36c`) only when the `impact` counter is the clamp rule applied to that tick, `field armingTicks` is present and below
the impact counter, and the impact point is within `1.05 x |v| x 0.032` of the tick position (`|v|` from the tick); the
messages name `armingTicks` or `reach`. Zero ticks still fail. Check 4 accepts a `damage` whose `before` differs from the
bot's last recorded level (Rule B, respawn reset `bin:0x708a5e` -> `0x4a8920` -> `0x4a2ec0` -> `setDamageLevel`
`0x4c29e0`) only when `before` is 0.0, the last level equals that record's `max` (a kill) and the record's position is
more than 1 unit from the bot's last recorded position (the `bot` record or the previous `damage`); the chain then
continues from 0. Neither rule prints a `caveat`.

`verify` prints one `PASS`/`FAIL` line per check (provenance, shots, trajectory, damage, `scenario` when
`--scenario` is given, and `events` when the run has an `events.txt`), naming the shot, tick and field that failed, then one `caveat` line per limit of the evidence it
accepted (a dump instead of a retail executable, a ghost classified only by stack frame, bots not read at the turn start,
a launch check that assumes a shooter at rest, `caveat` records declared in `run.txt`), then `PASS` or `FAIL`. Exit 0 on
PASS, 1 on FAIL, 2 on an error. `--scenario` takes the preset `golden-2` (a flight of 45 or more ticks, 3 distinct aim
pitches within 0.01 rad, damage to a bot other than the shooter, a kill) or a file of `key value` lines
(`min_flight_ticks`, `min_pitches`, `pitch_tolerance`, `other_target_damage`, `kill`, and, since T-072,
`blocked_coverage` (a `coverage` whose first container cast hit), `direct_hit` (an impact on a bot that is damaged at least
twice), `push_ticks <n>` (a `push` followed by `n` `motion` samples of that bot) and `leaves_area` (a counter clamped after
a sample outside the `MissionArea`); `#` comments).

T-005 adds a run-wide record file, `events.txt` (`src/events.rs`: the record grammar and the table of the engine
addresses each record is read from; `src/event_checks.rs`: the checks). Its records carry `<order> <tick>` first
(`order` counts 1, 2, 3 without gaps and is the only value the recorder writes itself; `tick` is the engine's raw server
`lastTick` at `bin:0x93c828` (`ProcessList+0x270`), never decreasing) and cover `frame`, `event_post`, `event`, `proj_tick`,
`move_in`, `move_used`, `process_add`, `process_remove`, `process_after`, `process_list`, `command_in`, `command_out`,
`mount_state`, `mount_call`, `mount_names`, `action`, `image_tick`, `image_state`, `set_image_ammo` and `fire`; every field but `order` is a raw read at the cited address. `verify` reads `events.txt` when
it exists and adds a sixth check, `events`: record syntax and order, each `action` linked to its `write` and `effect` in
`run.txt`, and the scenario's event keys, each asserting a cited outcome (a contradicting run FAILs): `bots_min <n>`,
`mounted_at_first_tick yes|no`, `equip_mounts yes` (every bot equipped after its first unlock edge; each `serverCmdEquipItem`
dispatch, bracketed by `command_in`/`command_out`, follows an unused equip action of the bot it controls; every equip action is
dispatched; each slot-0 mount lies inside such a dispatch), `image_state_names <script>` (the 31 names decoded from the datablock equal
that script's `stateName[0..n]`), `shots_before_dry_fire <n>`, `turn_unlocks <n>`, `refill yes|no`,
`locked_trigger_ignored` (needs a locked `Power` attempt and an unlocked `Power`), `frames_min <n>`, `frame_order`,
`tick_order`, `projectile_order` (the recorded process lists equal a model of snapshot, `onAdd` appends, `processAfter` calls and the stock sort; each engine
tick's bot and projectile records follow the list; a projectile named by a `processAfter` is stepped with a timed image advance before and after it), `event_lifo` (ties must come from a
declared `schedule` action), `image_timeouts <seconds>...`. A goal that needs a situation fails when the run lacks it.
`finding` lines show what was measured and settle nothing. `--scripts <dir>` (default `work/scripts/decompiled`) is the
script tree `image_state_names` reads. A scenario with event goals fails when the run has no `events.txt`. State tokens
of `image_tick`/`image_state` match the script's names ignoring ASCII case (the engine's `StateData.name` is the
case-insensitive StringTable entry, for example `activate` from the DTS sequence names; T-005 blocked review); the 31
`mount_names` must match exactly.

#### trace-events (T-005 capture side, second binary of the crate)

`cargo run --locked --package botzin-trace-capture --bin trace-events -- capture <game-exe> <out-dir> --port <n> --action-dir <dir> [options] -- <launcher> [args...]`

Records the run-wide `events.txt` (the records above, every field but `order` a raw read at its cited address, `tick`
from `bin:0x93c828`) and, in the same run, the per-shot `shot-N.txt`; also writes `run.txt` (provenance: every
`Con::evaluate` write with its raw tick and declared `effect` lines), `progress.txt` and `gdb.log`. Sources:
`src/events_main.rs` (CLI), `src/evcapture.rs` (driver, action files), `src/evrec.rs` (stop script and record writer).
The crate's `default-run` stays `trace-capture`, so the `start` script is unchanged. Linux and Proton only, like
`capture`. Check the run with `pnpm --filter @botzin/trace-capture start verify <out-dir> --scenario <file>`.

| Option (`trace-events capture`) | Default | Meaning |
| --- | --- | --- |
| `--port <n>` | required | Port of the WineDbg GDB proxy |
| `--action-dir <dir>` | required | `action-N.txt` files and `finish.txt`. Optional first line `when <cond> <n> ...` (`bots`, `edges`, `equips`, `fires`, `dryfires`, `after`, `dry_after`, `fire_after`), then `<selector>:<call>@script:<path>:<line>` effects (`botN`, `all`), then TorqueScript. `finish.txt` holds one `when` line that ends the capture |
| `--shots <n>` | `5` | Shots the per-shot recorder expects |
| `--gdb <path>` | `gdb` | GDB executable |
| `--idle-secs <n>` | `900` | Give up after this long without a stop |
| `--notes <file>` | none | Input notes copied into `run.txt` |
| `--exe-origin <retail-sha256> <how>` | none | The retail file a dumped executable derives from |
| `--wineserver <path>` | none | `wineserver` run with `-k` on every exit path |

Example run: `work/traces/t-005-run3` (T-005 attempt 3).

#### trace-moves (T-082, third binary of the crate)

`cargo run --locked --package botzin-trace-capture --bin trace-moves -- capture <game-exe> <out-dir> --port <n> --action-dir <dir> [options] -- <launcher> [args...]`
`cargo run --locked --package botzin-trace-capture --bin trace-moves -- verify <run-dir> --scenario <file>`

Records the move pipeline of the original, stamped with move ids, in `moves.txt` (grammar and the `bin:` address of every
read in `src/moves.rs`; recorder `src/moverec.rs`; driver `src/mvcapture.rs`; checks `src/move_checks.rs`; CLI
`src/moves_main.rs`). Every field but `order` is a raw read in the stop that stopped at the cited address; `tick` is the raw
server `lastTick` (`bin:0x93c828`). Records: `frame`; `collect` (`GameConnection::pushMove` `bin:0x48d660`, the client's
`Move`, the client tick `0x93caa8`, queue `first` and `size`, so the id is `first + size`); `send` and `rate`
(`moveWritePacket` `0x48d270`: `+0x500` next id, queue ids with send counts, the packet rate and delay words `0x904148`,
`0x90414c`); `recv_in` and `recv` (`moveReadPacket` `0x48d480`, and its two returns `0x48d57b`/`0x48d596` where `EBX` is
still the connection); `getmoves` (`getMoveList` `0x48d3b0`) and `credit` (`incMoveCredit` `0x48d1a0`) on the server
connection, each with the control object `+0x348`; `gate` and `gate_pass` (`NetConnection::checkPacketSend` `0x5edbc0`: `curTime`,
`+0xfc`, `+0x134`, force, the rate and delay words; a packet built after the `windowFull` test); `ptick` (`Player::processTick` `0x4b0120`: the move id at `+0x30`, position, velocity and the six `canJump`
words); `place` (`Player::setTransform` `0x4a5d90`, the matrix position); `jump_gate` (`updateMove`, after `canJump`
`0x4ad171`); `action`. `capture` writes `moves.txt`, `run.txt` (provenance as `trace-events`, plus `prefs_file`: whether
`base/prefs.cs` existed at launch, with its SHA-256), `progress.txt`, `gdb.log`. The action files are as for `trace-events` with
the conditions `players`, `collects`, `sends`, `places`, `moves`, `actions`, `jumps`, `frames` and `after <ticks>`.
`moves N` counts server `ptick` records with a move, which happen only once the player is the control object
(`bin:0x48de3c`). `actions N` counts the actions run so far (set by the driver), so `finish.txt` can wait for all of
them. `after` counts ticks since the previous action. `places N` counts only `place` records made after the first
`ptick` with a move: the game's spawn placement comes earlier and is not counted. Every `place` is still recorded,
and the `place` goal check of `verify` is unchanged. An action runs at a server
frame stop, and a `setTransform` must come from a scheduled event, because breakpoints are disabled inside an injected
evaluate. Linux and Proton only, like `capture`.

`verify` prints one `PASS`/`FAIL` line per check, then one `finding` line per measurement (these settle nothing), then `PASS`
or `FAIL` (exit 0, 1; 2 on error). Checks: `syntax`, `provenance` (always), then those the scenario asks for with
`<name> yes`: `client_cadence`, `packet_model`, `send_gate` (the gate `curTime >= last - credit + delay`, the credit update, `delay = 1024 / clamp(rate, 8, 32)`, each `send` after one passing check), `queue_model` (each `getmoves` consumes `min(queue, credit)` moves in queue
order at one tick; credit is refilled by the frame's tick count and capped at 30; only a control object that is a player produces ticks, and a missing one zeroes the queue; no tick window anywhere), `idle_gap`,
`move_integrity`, `jump_rule` (`canJump` re-derived from the recorded words), and from the goal lines `place <x> <y> <z>` (each
teleport: no player tick before the next frame, the next tick is at the first later `getmoves` with `min(queue, credit) >= 1` and starts at the placed position) and `frames_min`, `moves_min`, `jumps_min`, `denied_jumps_min`.
Scenario and actions of T-082: `work/t-082/scenario.txt`, `work/t-082/actions/`, launcher `work/t-082/run.sh`; the replay that consumes `moves.txt`: `packages/sim/tests/move_delay_golden.rs` (ignored until the capture exists; `BOTZIN_T082_TRACE` names the run directory).

`amend` replays `<src>/gdb.log` against `<src>/run.txt` and `shot-N.txt` and writes a new `<dst>` with the records the
older capture lacked: numeric write tick, `effect`, `exe_origin`, `shooter`, `object`/`ticked`, `launch` from the
`+0x784` fields, tick citations of the flags read, `muzzleVelocity`/`velInheritFactor` (from the decompiled scripts under
`--scripts`, default `work/scripts/decompiled`), the `disabled` byte width, and `caveat` records. It fails when a read in
the transcript is not at the address the decompilation gives or an old record differs from the transcript; it never
writes into `<src>`. Example: `trace-capture amend work/traces/t-042-golden-1 work/traces/t-042-golden-1a`.

| Option (`capture`) | Default | Meaning |
| --- | --- | --- |
| `--port <n>` | required | Port of the WineDbg GDB proxy |
| `--shots <n>` | `3` | Shots to record at least; one must damage a bot |
| `--gdb <path>` | `gdb` | GDB executable |
| `--idle-secs <n>` | `900` | Give up after this long without a breakpoint |
| `--notes <file>` | none | Input notes copied into `run.txt` |
| `--equip-flag <file>` / `--equip-script <text>` | none | Run the script in the game once the file exists |
| `--equip-effect <call>@<script:path:line>` | none | One state change of the equip script, repeatable; required with `--equip-script` |
| `--action-dir <dir>` | none | Read `action-1.txt`, `action-2.txt`, ... at player-tick stops. First line lists space-separated `<selector>:<call>@<script:path:line>` effects; selector is `all`, `shooter`, or `other` (relative to the first recorded shooter). Remaining text is evaluated as TorqueScript. A `done-N` file acknowledges each action. Script bytes, tick and declared effects are recorded in `run.txt`. |
| `--exe-origin <retail-sha256> <how>` | none | The retail file a dumped executable derives from; required when it is not a retail hash |
| `--weapon-fallback <why>` | none | Required reason when the weapon is not `SingleCannon` |
| `--wineserver <path>` | none | `wineserver` run with `-k` on exit |

The action queue's player-tick polling was exercised live in T-054 attempt 3. Publish each complete action by an atomic
rename: an incomplete `action-N.txt` can terminate the capture. The heartbeat breakpoint remains persistent; its clock
counts visits by the first observed player object, not simulation time. Player deletion and address reuse limit its
interpretation as a server-tick count. Effects associate declared selectors with players observed in completed shots;
they do not prove each script's actual targets or the pre- and post-write state. Check those against the live evidence.

Example: `work/traces/t-042-golden-1/scripts/launch.sh` (run from the repository root, with Xvfb on `:94`).

### openmase-local

`pnpm --filter @botzin/openmase-local start <stage|build|init-db|status|server|launch> [options]`

Reproducibly stages and runs the optional local `Botzin.OpenMASE` runtime under `work/openmase-local/` (or `--out`
inside `work/`, refused outside `work/`, [release asset staging](../docs/specs/release/versions.md#static-release-staging)) from a fresh checkout with `vendor/` assets present, never
modifying `vendor/` ([analysis safety rules](../docs/architecture/reverse-engineering.md#safety)) and preserving normal offline launches (`-mase none`). Cross-platform
(INV-PLATFORM-005, [analysis safety rules](../docs/architecture/reverse-engineering.md#safety)): Windows launches `botzin.patch.exe` directly; Linux holds `work/.proton.lock`
and runs `umu-run` (Proton); macOS holds `work/.proton.lock` and runs `wine`. The CLI never calls `systemd-run`
itself; on Linux hosts, wrap heavy invocations (`stage`, `build`, `server run`, `launch`) externally in `botzin.slice`
(see [`docs/research/openmase-local.md`](../docs/research/openmase-local.md)).
Gates: `pnpm --filter @botzin/openmase-local lint|typecheck|test`.

| Subcommand / option            | Default                                  | Meaning                                                                                                   |
| ------------------------------ | ---------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `stage`                        | n/a                                      | Idempotently stage game copy, `base/prefs-openmase.cs`, `server/.env`, `botzin.db` and build `bin/openmase` |
| `build`                        | n/a                                      | Run `go build -C vendor/Botzin.OpenMASE/src -o <out>/bin/openmase[.exe] .`                                |
| `init-db`                      | n/a                                      | Create SQLite tables, load `vendor/Botzin.OpenMASE/sql/items.sql` if empty, seed `tester`/`tester2`       |
| `status`                       | n/a                                      | Read-only check of vendor inputs, staged files, DB row counts and OpenMASE ports (33600/33650/27999/28002) |
| `server <start\|stop\|run>`    | n/a                                      | Start background server (`stdin=null`, log under `work/`), stop via PID file, or run foreground           |
| `launch`                       | `--mode openmase`                        | Launch staged `botzin.patch.exe` in optional `openmase` mode or preserved `offline` (`-mase none`) mode   |
| `--out <dir>`                  | `work/openmase-local`                    | Output directory inside `work/`                                                                           |
| `--force`                      | off                                      | Overwrite staged files and reset `botzin.db` (`stage`, `init-db`)                                         |
| `--rebuild` / `--skip-build`   | off                                      | Force Go rebuild or skip Go build during `stage`                                                          |
| `--mode <openmase\|offline>`   | `openmase`                               | Optional local OpenMASE vs. preserved offline launcher (`launch`)                                         |
| `--dry-run`                    | off                                      | Print the resolved platform command and environment without launching the game (`launch`)                 |

Example: `pnpm --filter @botzin/openmase-local start stage && pnpm --filter @botzin/openmase-local start status`

### <tool>

`pnpm --filter @botzin/<name> start <subcommand> [options] <args>`

| Argument / option | Default | Meaning |
| ----------------- | ------- | ------- |
| `<input>`         | —       | …       |
| `--limit <n>`     | `50`    | …       |

Example: `pnpm --filter @botzin/<name> start list work/file.bin --limit 20`
-->

From the repository root, `cargo run --locked -p botzin-asset-pack --bin reviewed-icons -- <texture-upscale>` rebuilds the approved weapon atlas at the original cell layout and stages the small bot portraits. It verifies the selected PNG digests. Original-only weapon states continue to address the Classic atlas at every texture quality.
