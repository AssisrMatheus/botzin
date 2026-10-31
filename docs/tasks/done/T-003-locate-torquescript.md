# T-003: Locate and recover the TorqueScript

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** per DSO, decompile → recompile with **Botzin's own script compiler run inside Wine** (harness from the proposed T-020) → byte-identical to the extracted file in `work/scripts/embedded/`. Prints `PASS`/`FAIL` per file, with the first differing section and offset. A file that does not decode to EOF is a FAIL. Fallback, used only if T-020 shows the original cannot write a DSO: our own recompiler built from the frozen opcode table (proposed T-021). Results from the fallback are labelled `round-trip (own compiler)`.
- **Attempts:** 2/3
- **Depends on:** T-001, T-020 (done: NO-DSO), T-021 (done: frozen opcode table). No longer T-002.

## Objective

Find where the game's scripts live (Q4), extract them, and decompile any DSO bytecode back to `.cs` that is proved
faithful, so game rules can be cited from script paths and line numbers.

## Done when

- [x] Location and storage format documented in `research/scripts.md` (attempt 1)
- [x] All embedded scripts extracted to `work/scripts/` (attempt 1: 160 records, `work/t-003/manifest.csv`)
- [x] Every DSO under `server/` and `weapons/` passes the oracle (MVP rules come from these 72 files; do them first) (attempt 2: 72/72, `round-trip (own compiler)`)
- [x] All 160 DSOs pass the oracle; the per-file result table is in `work/t-003/roundtrip.md` (attempt 2: 160/160, `round-trip (own compiler)`)
- [ ] Index of game-specific scripts versus stock Torque scripts

## Notes / evidence

Look for embedded zips, `.cs.dso` strings, or the `ResManager` path hooks in the unpacked image. Scripts may also be fetched from the updater server.

### Oracle review, 2026-10-30, re-architect

**Decision.** The round-trip oracle stays: it is the only check that proves a decompilation is faithful. What changes
is the compiler. We use the compiler that already ships in Botzin's binary, run inside Wine, instead of a rebuilt
TGE 1.3 compiler. That removes the dependency on T-002, which can't run its own oracle (no 1.3 tree, no MSVC 2005).

**Why the original's compiler is reachable** (evidence, `work/bin/botzin.patch.exe`):

- The script compiler is linked in: `FUN_0043bb40` (VA `0x43bb40`) writes version `0x21` and the tables
  (`research/scripts.md`), and the assert path `..\engine\console\compiler.cc` (file offset `0x31c3d0`) and
  `precompile size mismatch` (`0x31c574`) are present.
- `exec` is present and still handles DSOs: `Executing %s.` (`0x31ce78`), `Loading compiled script %s.`
  (`0x31ce88`), `.dso` (`0x31ced0`), `exec: invalid script file %s.` (`0x31ceac`). In the stock 1.2 tree,
  `exec` compiles a `.cs` that has no newer `.dso`, writes `<file>.dso`, then loads it
  (`vendor/Torque-Marble-Blast-Gold/engine/console/consoleFunctions.cc`, around line 878).
- The game already runs loose `.cs` files: the community patch ships `base/hostServer.cs` and `base/joinServer.cs`.
- The stock `compile()` console function was removed: `Compiling %s...` is absent from the image. The strings
  `compileDir`, `compile`, `genIResStub` and `-compileall` at `0x38beec` and nearby lie inside the embedded
  `main.cs.dso`. The provisional decompile shows `compileDir("base"); compile("main.cs"); genIResStub();` under
  `$compileall` (`work/scripts/embedded/main.cs`, lines 377-388). `HYPOTHESIS`: that was Green Land Studios' build
  path for the embedded resource table. It is not callable in the shipped build, so the harness must go through `exec`.

`HYPOTHESIS`: that Botzin's `exec` writes the `.dso` to disk, as stock does. Nobody has observed it: no loose `.dso`
is in the prefix, maybe because the patched game was never run. T-020 settles this first.

**Why not the alternatives.**

- _Rebuilt stock compiler (old oracle):_ it needs T-002's tree and toolchain, which we don't have, and a
  stock compiler can differ from Botzin's anyway.
- _Every opcode decodes per a table recovered from the interpreter:_ this is still required (it is the decode gate
  in the oracle line). It is not enough on its own: it proves that the bytes parse, not that the `.cs` text is
  right.
- _Decompile → our own recompiler:_ the decompiler and recompiler share one opcode table, so a wrong table can
  cancel out on both sides and still give a byte-identical round trip. It is kept only as the fallback, and only if
  the table comes from a separate task (proposed T-021). That task freezes the table before decompiler work starts,
  with each opcode's handler address in the `CodeBlock::exec` switch and its operand count taken from the handler's
  `ip` advance. The T-003 worker never edits that table.

**Rules for the worker.**

- The comparison is strict: header, both string tables, both float tables, code stream, line-break table and
  identifier fix-up table. The decompiler must put statements on the original line numbers (the line-break table
  stores them).
- A difference that repeats the same way across every file (for example the line table or table order) suggests the
  shipped compiler differs from the one that built the embedded DSOs. Stop and mail `re-architect`. Don't
  normalise the comparison.
- The Age of Time gist has no licence: don't commit it, vendor it, or copy code from it. The decompiler is ours, as
  a `tooling/` workspace. DSO Sharp (BSD-3-Clause) may be used as a second opinion.
- A per-file `PASS` proves that the `.cs` text is faithful. It does not prove runtime behaviour, which is engine C++
  plus script. Rules taken from passing files cite `script path:line`. They become verified behaviour only through
  T-005 golden traces.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** Traced the embedded resource table with REA/Ghidra, extracted 160 DSO payloads and ran the Age of Time version-33 decompiler on all 160. Compared the compiler's serialization shape with the two stock trees and surveyed three existing decompilers. See `docs/research/scripts.md` and `work/t-003/manifest.csv`.
- **Oracle:** FAIL — 160/160 files produced output without errors; byte-identical recompilation was not run because the matching engine compiler has not been established (T-002 remains open).
- **Output:** `python3 -I work/t-003/dsodecomp.py work/scripts/embedded` → exit 0; 160 `wrote` lines.
- **Learned:** The image embeds a 160-entry resource table at VA `0x8a8360`; all extracted headers are version 33. The decompiler targets a different fork, so its semantic correctness is not established by its exit code. See `docs/research/scripts.md`.
- **Next:** Check opcode and loader compatibility against Botzin, test DSO Sharp, classify scripts against stock content, and perform the matching-compiler round trip after T-002.

### Review: 2026-10-30, re-architect (oracle review, not an attempt)

- **Changed:** Oracle line, Depends on, and Done when. The recompiler is now Botzin's own compiler under Wine
  (proposed T-020), with an own-compiler fallback that needs a frozen opcode table (proposed T-021). T-002 is no
  longer a dependency. Reasoning in Notes, "Oracle review".
- **Unchanged:** Attempts stay 1/3, and attempt 1's extraction stands. Its decompiler output is still provisional.
- **Next:** Don't start attempt 2 until T-020 reports whether `exec` writes a `.dso` in Wine.

### Attempt 2: 2026-10-30, re-analyst (Sonnet)

- **Tried:** The oracle's fallback route. Built `tooling/dso-decompile` (`@botzin/dso-decompile`): (a) a decompiler DSO v33 to `.cs` (three-stack abstract interpreter over the T-021 disassembly; statement starts from the line table, loops from backward `JMPIF`, `?:` by speculative evaluation) and (b) our own compiler `.cs` to DSO v33 (lexer, parser, stock precompile/emit structure from `vendor/Torque-Marble-Blast-Gold/engine/console/compiler.cc`, `gram.y`, `scan.l`; structure only; opcode numbers from `tooling/dso-disasm/src/opcode-table.json`, not edited). The compiler's only input is the decompiled `.cs` text, read back from disk; `compiler.ts`, `parser.ts`, `lexer.ts`, `ast.ts` import neither the DSO reader nor the decompiler (a test pins it). First run: 118/160; fixes were general (an identifier resolves to the first case-insensitive table entry, so its true spelling is the entry no code word reads as a string; statements inside functions stay on one printed line; loop test lookup picks the nearest loop). No file was special-cased and no oracle input changed.
- **Oracle:** PASS (fallback, labelled `round-trip (own compiler)`) -- `pnpm --filter @botzin/dso-decompile start roundtrip work/scripts/embedded --out work/scripts/decompiled --report work/t-003/roundtrip.md` printed `PASS round-trip (own compiler): 160/160 files byte-identical; server/ and weapons/ 72/72`. The Wine-compiler oracle is unavailable (T-020 `NO-DSO`).
- **Output:** `work/scripts/decompiled/` (160 `.cs`, one per DSO), `work/t-003/roundtrip.md` (failure classes and per-file table). Task-completion line: `@botzin/dso-decompile` passes lint, typecheck and its 18 tests (the corpus test recompiles all 160 files); `pnpm format` ran. The root `pnpm lint` fails in `@botzin/codec-rs#lint` and `pnpm test` in `@botzin/rollback-snapshot-spike#build` (`cargo: command not found` in a build script); both are other workers' Rust workspaces, outside this task.
- **Learned:** Botzin's compiler matches the stock 1.2 structure in every respect the corpus exercises (table order, identifier table order, parameters named after the written string table, line pairs only inside functions). Two facts the text cannot carry: 77 unused parameter names in 46 files are invented with the exact length (the last one per file is a guess), and one short tag string's `CE CE` padding is reproduced by a rule (`HYPOTHESIS`: one sample). Details: `docs/research/scripts.md`, "Decompiler and own compiler".
- **Limits:** The pass shares the frozen opcode table with the decompiler, so it cannot test the 10 opcodes no file uses, and it proves nothing about run-time behaviour (T-005). `switch`/`for` come back as `if`/`while` (same bytes).
- **Next:** The remaining Done-when item: the index of game-specific versus stock scripts (compare the decompiled files with the MBG and TGE 1.4 trees). A reviewer should read the decompiled MVP scripts (`work/scripts/decompiled/base/server/`, `weapons/`) against the line citations before rules are taken from them.

### Review: 2026-10-30, orchestrator (attempt 2)

- **Oracle:** PASS (fallback route, `round-trip (own compiler)`), re-run: `PASS round-trip (own compiler): 160/160
files byte-identical; server/ and weapons/ 72/72`. Oracle line unchanged. Diff check: the compiler, parser, lexer
  and AST import only the frozen opcode table (a test enforces it); the decompiled `.cs` files contain no comments, so
  no side channel carries bytes. Caveats on record: 10 opcodes unused by any file are untested; 77 unused parameter
  names are invented (lengths match); `0xCE` tag padding and "statement line = line of last token" are `HYPOTHESIS`.
  The remaining Done-when item (stock vs game-specific index) moves to T-034.
