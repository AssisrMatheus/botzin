# TorqueScript recovery (2026-10-30)

> **Status:** Partial. Extraction done. Our own decompiler and compiler round-trip all 160 DSOs byte-identical (T-003 attempt 2, label `round-trip (own compiler)`); the index of stock versus game-specific scripts remains.

## Location and extraction

The unpacked image `work/unpacked/botzin.patch.exe` (SHA-256 `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`) contains 160 script resources directly in its image, not in its PE resource tree. Ghidra `FUN_0045b920` at VA `0x45b920` loops `0xa0` times over 520-byte records beginning at `0x8a8360`, adds resource entries, and copies a record pointer and length into them (REA `ev_74b69a695317fbcad6b293c849a99729f5b3e85262027566ba5b48ddbe90774c`). The first record has an empty directory, `main.cs.dso`, pointer `0x78c5b0`, length `0x1acf`; its payload starts `21 00 00 00` (REA `ev_a952b07c15c69e7f0b9391cd11ea31b0901b5c4b3d1f3bce8c5d4890855d26c0`, `ev_c7d34f31ac2bdfe513666e5fdf669a00105e9cfd0e38088f2f1634fa1b840d1d`). The full record table is REA `ev_c2584e58cf6986fb79a9080d8b662537f4f5d58dc23c7c4bf05614e43ade8e5c`; address-to-file mappings for table and first payload are REA `ev_f6e1aa8d518d3f342aa594d0a7285b53531e78641914db4cc54af36af02e3a21` and `ev_602e07f447d111d08cccd23b9b9130cb17bbd15047f63d1a10e6f7f8e834fe0f`.

All 160 bounded records were copied to `work/scripts/embedded/`; `work/t-003/manifest.csv` records paths, VAs, file offsets, sizes and SHA-256 values. `work/t-003/extract.py` reproduces the extraction for this exact dump. Every first u32 is 33. The image PE resource inventory has only one type-24 manifest (REA `ev_157d0bd6e2723a111bd201ece9f1fb99ae269b692838f3cef426e5fd001411af`). Whether other scripts exist is answered below ("Scripts outside the 160": none). A filename inventory of the Wine prefix and installer found no loose `.dso`; the two loose `.cs` files are the community patch's `base/hostServer.cs` and `base/joinServer.cs`, copied to `work/scripts/patch/base/`.

## Scripts outside the 160 (Q4, answered 2026-10-30, re-architect)

**Answer: no game script exists outside the 160 embedded DSOs.** The only other script files are the community
patch's two loose `.cs` files and the files the game writes itself. The evidence:

- **On disk.** A filename inventory of `vendor/Botzin!!!` (read-only, Windows system folders excluded) finds no
  `.dso`, `.mis`, `.gui`, `.zip`, `.vl2` or other archive. The only `.cs` files are `Install/patch_install/base/hostServer.cs` and
  `joinServer.cs`. The other non-asset files are not scripts: `lang/*.lng` are INI text (`[info]`, `[strings]`),
  `version.bin`, `lang.bin`, `news.txt`, `unins000.dat`, and `botzin.gau` (a packed Delphi PE, the updater,
  `binary-survey.md`).
- **Every literal `exec` resolves to an embedded DSO.** All `exec("…")` calls in `work/scripts/decompiled/` were
  checked against the decompiled tree, with `./` resolved to the calling file's directory and `~/` to its mod root
  `base/`. Every target exists except three, and all three are written by the game itself:
  `base/prefs.cs` (`$PrefFile`, written by `export("$Pref::*", $PrefFile, False)`, `base/main.cs:186`; also executed in
  journal/`noCalls` mode, T-020), and `base/defaults.cs` and `base/default.bind.cs` (`server/server.cs:134`,
  `client/optionsMenuGui.cs:373`, user-config paths with no shipped file). `base/missionList.cs` is written by
  `MissionList.save(…)` (`base/main.cs:528`).
- **The dynamic `exec`s load nothing new.** `main.cs:345/354` run `<mod>/main.cs` for `-mod` folders; only `base`
  ships. `missionLoad.cs:58` runs the mission file; the 10 `.mis` are embedded. `base/main.cs:258` runs `-prefs <file>`
  in `noCalls` mode. `sgLights.cs:15` scans `findFirstFile(%path)`, but its function is never called (T-020).
- **No download path for scripts in the engine.** The unpacked image has no `http://`/`ftp://` URL and no
  `.zip`/`.vl2` string (`strings` over `work/bin/botzin.patch.exe`). No decompiled script uses `HTTPObject`, `eval(`
  of received text, or `FileObject` writes other than `client/help.cs:30` (reads). Stock `missionDownload.cs`
  phases move datablocks, ghosts and lighting, not scripts. OpenMASE (`vendor/Botzin.OpenMASE/src`) has no `.dso`,
  download or update handling.
- **Updates replace the binary.** `news.txt` v1.17 lists "Modo de download das atualizações e do índice alterado".
  Updates were fetched by the Delphi updater `botzin.gau` with an index. Because the scripts are compiled into
  `botzin.gll`, a script update shipped as a new `botzin.gll`. `HYPOTHESIS`: the updater was not unpacked, and the
  update server is gone. Earlier versions' scripts would exist only in older `botzin.gll` builds, which we do not
  have.

Residual: script text sent at run time by the original 2007 MASE server cannot be ruled out statically. The client
has no `eval` of received strings, so such text could not run as code (`HYPOTHESIS` until T-010, the client against
OpenMASE, confirms that no message carries script).

## Compiler and version

REA `FUN_0043bb40` at `0x43bb40` writes `0x21`, resets tables, performs precompilation, writes four tables, serializes compact code words, writes line data and an identifier table (REA `ev_b4149f55c1807202885ff4b8a2b1e13b7a4db70696b7ab7980398db8faf3c2f1`). This corresponds in broad structure to `vendor/Torque-Marble-Blast-Gold/engine/console/compiler.cc:382` (version 33 in `console.h:168`); stock 1.4's `engine/console/codeBlock.cc:388` writes version 36 (`console.h:175`) and changes the four-table order. The Botzin table identities and opcode equivalence have not been proved by this comparison. T-002 has not produced a matching compiler. Attempt 2 closed that gap from the other side: our own compiler, written from the stock structure, reproduces all 160 files byte for byte (see [Decompiler and own compiler](#decompiler-and-own-compiler-t-003-attempt-2)).

## Opcode table

> **Status:** Frozen (T-021 attempt 2). Oracle PASS: `pnpm --filter @botzin/dso-disasm start check work/scripts/embedded`
> decodes all 160 DSOs (269,876 instructions) to EOF with every operand in range. Table:
> `tooling/dso-disasm/src/opcode-table.json` (sha256 `2a7c1c1f...a17fe` when frozen); `pnpm --filter @botzin/dso-disasm start table` prints it.

**Interpreter.** `FUN_00435f70` at `0x435f70` is `CodeBlock::exec` (assembly: REA
`ev_52e55c6b7e935fc0ab94bf198565f19f3e885698fd0e593180951a19f8e6c1ab`). The object-declaration diagnostic at
`0x71cf4c` is referenced at `0x43634d` (attempt 1: `ev_762a7245...`, `ev_9e7b6cdf...`, `ev_4c49b83d...`). The loop head is
`0x4361f0`: `eax = code[ip]` (`[ebp+0x18]` is `code`, `esi` is `ip`), `ip += 1` (`0x436207`), `cmp eax,0x52; ja 0x437607` at
`0x436210`, `jmp [eax*4+0x437790]` at `0x436219` (`ev_3dea1af6...`, `ev_061bf51b...`). Values above 82 go to the epilogue
(`0x437607`, same as `OP_RETURN`). Code words are `U32`: `ip` advances by one word per operand.

**Names.** The 83 handlers match, in order, the 83 non-`OP_INVALID` entries of stock `CompiledInstructions`
(`vendor/Torque-Marble-Blast-Gold/engine/console/compiler.h:8`, semantics in `compiledEval.cc`). Handler behaviour confirms
the order where it is distinguishable: `0x436f98` stores `0x44` (68, `OP_LOADIMMED_STR`) at `code[ip-1]`; `0x437092` stores
`0x47` (71, `OP_CALLFUNC`); the post-call peeks compare with `0x38/0x39/0x3a` (56 `STR_TO_UINT`, 57 `STR_TO_FLT`, 58
`STR_TO_NONE`); `CMPGR` (`0x4367ff`) is true when `f[sp] > f[sp-1]` as in stock. So Botzin's v33 instruction set is
the stock 1.2/MBG set with no added or reordered opcode. The names are therefore stock names, verified against handlers for
the operand-bearing opcodes and for the paired compare, arithmetic and conversion groups; the rest is by position.

**Operand counts** (ip advance from the handler; `advanceAt` in the JSON lists the `add esi` instruction addresses). All other
opcodes advance 0 words; their handlers contain no `esi` change and no `[code+esi*4]` read (`work/t-021/derive.py` walks every
path of every handler; output reproduced by the corpus decode).

| Opcode                                                                | Words after it | Operands                                                                                        | Handler                                        |
| --------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 0 `FUNC_DECL`                                                         | 6 + argc       | ident name, ident namespace, ident package, hasBody, end ip (jump), argc, then argc ident words | `0x436264`                                     |
| 1 `CREATE_OBJECT`                                                     | 3              | ident parent, isDatablock, failJump                                                             | `0x4362c1`                                     |
| 4 `ADD_OBJECT`, 5 `END_OBJECT`                                        | 1              | flag                                                                                            | `0x43650f`, `0x4366bf`                         |
| 6 to 12 `JMPIFFNOT`..`JMP`                                            | 1              | jump target (absolute code index)                                                               | `0x4366da`..`0x436792`                         |
| 36, 37 `SETCURVAR`, `_CREATE`; 48 `SETCURFIELD`; 69 `LOADIMMED_IDENT` | 1              | ident                                                                                           | `0x436b2a`, `0x436b42`, `0x436cbb`, `0x436fff` |
| 65 `LOADIMMED_UINT`                                                   | 1              | integer                                                                                         | `0x436f64`                                     |
| 66 `LOADIMMED_FLT`                                                    | 1              | float table index (`fld [table+idx*8]`, `0x436f8e`)                                             | `0x436f84`                                     |
| 67 `TAG_TO_STR`, 68 `LOADIMMED_STR`                                   | 1              | string table offset                                                                             | `0x436f98`, `0x436fe1`                         |
| 70 `CALLFUNC_RESOLVE`, 71 `CALLFUNC`                                  | 3              | ident fnName, ident namespace, callType                                                         | `0x437017`, `0x43709a`                         |
| 74 `ADVANCE_STR_APPENDCHAR`                                           | 1              | character                                                                                       | `0x43754a`                                     |

`FUNC_DECL` evidence: the call path reads `argc = code[ip+5]` (`0x435f9e`, `[eax+ecx*4+0x14]`) and starts the body at
`ip+6+argc` (`lea esi,[edx+edi+6]`, `0x4361a2`); the run-time declaration jumps to `code[ip+4]` (`0x4362b8`). The compiler
(`compiler.cc:2577`) puts `OP_RETURN` last and `end ip` just after it, so a linear decoder follows the body and must land
exactly on `end ip`. Zero-operand opcodes with shared handlers: 2, 3, 58, 72 jump straight to the loop head (`0x4361f0`) and
64 `UINT_TO_NONE` is the tail of `END_OBJECT` (`0x4366cf`); `BREAK` (82, `0x436220`) is a debugger hook the compiler never emits.

**Table layout** (`CodeBlock::read`, `0x4385a0`, matches stock 1.2 `compiler.cc:292`): version `0x21`; global strings (u32
size + bytes); global floats (u32 count + f64); function strings; function floats (`[edi+4], [edi+0xc], [edi+8], [edi+0x10]`);
u32 code size; u32 line pair count; code as bytes with `0xFF` introducing a u32 (`cmp al,0xff`, `0x4387c8`); line pairs as
`(line, ip)` u32 pairs; u32 ident count and, per ident, offset, count and the code words to patch. Inside a function body
(between `FUNC_DECL` and its end ip) string and float operands index the function tables; elsewhere the global tables.

**Quirks the reader must keep.** (1) An ident offset at or beyond the global string table size is loaded as the empty
string (`cmp eax,[esp+0x24]; jae` pushes `""` at `0x438879..0x438889`); the compiler emits these for names it never added to
the written table (for example the first argument of `clientCmdStartTurn`). (2) A null ident (no package or namespace) is not
in the ident table and its code word stays 0. (3) Ident table entries point at the ident operand words only, which makes the
corpus check strong: the set of ident-table ips must equal the set of ident operand slots exactly, and every other ident slot
must be 0. (4) `TAG_TO_STR` and `CALLFUNC_RESOLVE` rewrite the code in place at run time, not in the file.

**Oracle strength.** 73 of 83 opcodes appear in the corpus. Unused: `CREATE_DATABLOCK`, `NAME_OBJECT`, `ONESCOMPLEMENT`,
`SHR`, `AND`, `OR`, `SAVEFIELD_UINT`, `FLT_TO_UINT`, `PROCESS_ARGS`, `BREAK`. Their operand count (0) rests on the handlers
only (`HYPOTHESIS` for any other build, none known). The decode is strong for the other 73: a wrong operand count
would desynchronise the stream, break `end ip`, jump-target, ident-slot or line-pair boundary checks. This is a layout check,
not proof that the stock semantics of each opcode match; semantics were compared handler by handler for the table above only.

## Decompiler comparison and result

| Candidate                                                                                       | Licence                   | Latest release                                                               | Version and fit                                                                                                                                          |
| ----------------------------------------------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [DSO Sharp](https://github.com/Elletra/dso-sharp)                                               | BSD-3-Clause              | [2.1.0, 2024-10-26](https://github.com/Elletra/dso-sharp/releases/tag/2.1.0) | Advertises TGE 1.0–1.3 and 1.4 support. Strong candidate for v33; .NET 8 runtime/SDK unavailable locally, so not run.                                    |
| [Untorque](https://github.com/figment/Untorque)                                                 | MIT                       | [v0.1, 2014-10-05](https://github.com/figment/Untorque/releases/tag/v0.1)    | Built for Torque3D 3.5.1; its README warns other builds likely break; no v33 support established.                                                        |
| [Age of Time dsodecomp.py](https://gist.github.com/skylord123/6fa28f1ce6633213fea0d45d75cda4ba) | No licence stated in gist | No release; gist created 2026-06-01                                          | Python, version 33, but designed for an Age of Time fork with custom opcodes. Used locally as a temporary experiment, not incorporated into the project. |

`python3 -I work/t-003/dsodecomp.py work/scripts/embedded` exited 0 and reported 160 output files, one per `.dso`, with no errors (`work/t-003/decompile.log`). This is not proof of correct decompilation: the tool's custom opcode table may not match Botzin's and the source text has not been recompiled or compared. Treat every output as provisional. Attempt 2 replaced it: `work/scripts/decompiled/` comes from our own decompiler (below), and nothing from the Age of Time gist is used.

## Script index

`work/t-003/script-index.csv` lists each embedded path by directory category and flags same-basename files in the two reference trees. Categories: 10 missions, 32 client GUI, 31 other client, 43 server, 29 weapons, and 15 root/base. Basenames match 55 MBG and 72 TGE 1.4 reference files; this is only a candidate stock index, not evidence that contents are identical. Names without a match are not proof of game-specific origin. For example, `base/mase.cs.dso` and weapon names are game-specific candidates, while `main.cs.dso` and `base/server/missionDownload.cs.dso` are stock-derived candidates. Confirm each against reference content and bytecode before classifying it as stock or original.

## Decompiler and own compiler (T-003 attempt 2)

> **Status:** Built. Oracle `round-trip (own compiler)`: PASS, 160/160 files byte-identical, `server/` and `weapons/` 72/72.

Tool: `tooling/dso-decompile` (`pnpm --filter @botzin/dso-decompile start roundtrip work/scripts/embedded`, see
`tooling/index.md`). Per DSO it (1) decompiles to `work/scripts/decompiled/<path>.cs`, (2) reads that file back, (3) compiles
the text with our own compiler and (4) compares with the original in `work/scripts/embedded/`, header, four tables, code,
line-break table and identifier table included. The per-file table is `work/t-003/roundtrip.md`. A DSO that does not decode to
EOF is a failure before step 1 (the T-021 check runs inside the decompiler). This is the fallback oracle: T-020 found no route
that makes Botzin's own compiler write a `.dso` (`NO-DSO`, above).

**What the pass proves.** The `.cs` text, compiled by a compiler built from the stock TGE 1.2 structure
(`vendor/Torque-Marble-Blast-Gold/engine/console/compiler.cc`, `gram.y`, `scan.l`; structure only, no code copied) and the frozen
opcode table, gives the original bytes. The compiler's input is the text only: `compiler.ts`, `parser.ts`, `lexer.ts` and
`ast.ts` import neither the DSO reader nor the decompiler, and a test pins that. Because the opcode table is shared by both
sides (T-021), the pass says nothing about opcodes that no corpus file uses (`CREATE_DATABLOCK`, `NAME_OBJECT`, `ONESCOMPLEMENT`,
`SHR`, `AND`, `OR`, `SAVEFIELD_UINT`, `FLT_TO_UINT`, `PROCESS_ARGS`, `BREAK`); the compiler emits `ONESCOMPLEMENT`, `SHR`,
`SAVEFIELD_UINT` and `FLT_TO_UINT` from the stock rules, and their numbers rest on the table alone. It also does not prove run-time
behaviour (engine C++ plus script): a rule cited from a decompiled file stays unverified until a T-005 golden trace confirms it.
Cite decompiled rules as `work/scripts/decompiled/<path>:<line>`; the line is the original's, restored from the line table.

**What the text does not carry.** Comments, blank lines, formatting and any name the compiler never wrote down: 77 function
parameter names in 46 files are invented (`%p1zm`), because an unused parameter's name is only ever added to the string table
after the table is written (see the facts below). Their length is exact, except the last such name per file, whose length the
file cannot hold (the decompiler guesses 6). A constant that compiles the same whether written `1`, `1.0` or `"1"` is printed in
the form the instructions show (`"1"` in a string slot). `switch` and `for` loops come back as `if` chains and, in global code,
as an init statement plus `while`; the bytes are identical.

### Compiler facts the round trip established

Each holds for all 160 files and each was needed to reach byte equality, so the shipped compiler matches the stock 1.2 structure
in these respects (`HYPOTHESIS` only where marked):

- **Tables.** Strings and floats are added in precompile (tree) order and de-duplicated; identifiers go to the global string
  table case-sensitively (`precompileIdent`), then the identifier table adds them again case-insensitively at emit time and so
  resolves to the first entry that matches ignoring case. `wallpistol.cs` has `"Ammo"` (a string constant) before `ammo` (a field
  name); the field's identifier-table offset points at `"Ammo"` and the decompiler recovers `ammo` from the table entry no code
  word reads as a string.
- **Identifier table order.** Entries are written newest first; within one identifier the ips are written first, then the rest
  newest first (`compiler.cc:CompilerIdentTable::add`).
- **Parameters.** The global string table is written before code is emitted, so parameter names (added only when emitted) get
  offsets past the written end. At load such an offset reads as `""` (`0x438879..0x438889`, above).
- **Line pairs.** Only statements inside function bodies get a `(line, ip)` pair (`StmtNode::addBreakLine` checks `inFunction`);
  none of the 160 files has a pair outside a function. A `break` or `continue` outside a loop emits nothing and records nothing.
- **Statement lines.** `if`, `while`, `for` and `case` carry the line of their keyword; other statements the line of their last
  token. `HYPOTHESIS`: this is the stock scanner's behaviour (a node takes the current line when its rule reduces); it is consistent
  with `wallpistol.cs`, where a multi-line `new` statement is recorded at its last line. The printer keeps every statement inside a
  function on one physical line, so the rule cannot matter for the oracle.
- **Tagged strings** (`'tag'`, `OP_TAG_TO_STR`, 88 uses) are separate table entries, at least 7 bytes long. One short tag
  (`Kick`, `base/client/ui/kickPlayerDlg.gui.dso`) has `CE CE` after its NUL: allocator fill, not content. The compiler pads
  with `0xCE` (`HYPOTHESIS`: one sample; every other tag is 6 characters or longer).
- **Float constants as strings** use `printf("%g")` (`formatG`). `%i++` and `%i += 1` compile to the same bytes (`LOADIMMED_FLT 1`),
  so the printer writes `++` where it sees float `1` added or subtracted.
- **Grammar.** No `JMPIF` loop has its body before its test, so the corpus holds no `do ... while`; `JMPIFF` closes one loop (a float
  test). `switch`/`switch$` compile to chains of `==`/`$=` joined by `||`, indistinguishable from `if` chains.

### How the decompiler works (for the next reader)

- A three-stack abstract interpreter (unsigned, float, string) rebuilds expression trees; conversion instructions retag a value
  and the compiler re-derives them. `SETCURVAR_CREATE ... LOADVAR ... OP ... SAVEVAR` against `... SETCURVAR_CREATE ... SAVEVAR`
  tells `x += y` from `x = x + y`.
- Statement starts inside a function are the line-table ips. A backward `JMPIF` whose partner `JMPIFNOT` sits two words before
  its target marks a `while`/`for` loop; a `JMPIFNOT` followed by a `JMP` that fits a `?:` shape (both branches evaluate to one
  value) is an expression, otherwise an `if`.
- Global code has no line table, so loops there lose their `for` form and `break`/`continue` are told from `if`/`else` jumps by the
  enclosing loop's targets only.

## Compile harness (T-020, 2026-10-30)

> **Status:** Built. Result `NO-DSO`: Botzin's engine has no script route that writes a `.dso`.

Tool: `tooling/dso-compile` (`pnpm --filter @botzin/dso-compile start compile work/t-020/probe.cs`, see `tooling/index.md`).
It copies the patched install (`vendor/Botzin!!!` retail folder plus `Install/patch_install`) to `work/t-020/game`, runs
`botzin.patch.exe -mase none -prefs <probe>` in Wine under Xvfb (direct on Windows, [analysis safety rules](../architecture/reverse-engineering.md#safety)), waits for the
engine to reach `--------- Initializing BB: Server`, kills Wine and collects any `.dso`. Each run takes about 8 s.

### Static evidence (`work/unpacked/botzin.patch.exe`, sha256 `18a1eb2e...e46b`)

- The exec console function body is VA `0x441c60..0x442093` (objdump; Ghidra did not create a function there, so REA
  `procedure_pseudo_code` fails). It builds `<name>.dso` (`0x441dbc`), looks it up, reads the first word and keeps it only
  if it equals `0x21` (`0x441e37`). It then either prints `"Loading compiled script %s."` (string `0x71da88`, push at `0x441f9a`)
  and runs the stream, or prints `"Executing %s."` (`0x71da78`, push at `0x442002`) and calls the in-memory
  `compileExec`. Compare `vendor/Torque-Marble-Blast-Gold/engine/console/consoleFunctions.cc:803-980`.
- **Removed against MBG:** the `Con::printf("Compiling %s...")` + `code->compile(nameBuffer, ...)` block (the string does not
  occur in the image) and the `Platform::compareFileTimes` test. Two `getFileTimes` calls remain (`0x441df5`, `0x441e08`) but
  their results are never compared, so an existing v33 `.dso` always wins over a newer `.cs`.
- `compile()` and `compileDir()` are not registered console functions: the names exist only inside the embedded `main.cs.dso`
  identifier table. `FUN_0043bb40` (`CodeBlock::compile`) is reached only through its link thunk `0x40bc85` (`jmp 0x43bb40`), and
  nothing calls the thunk (no `E8`/`E9` rel32, no 32-bit absolute reference anywhere in the image). It is dead code.
- `isSecureBuild()` is `mov al,1; ret` at `0x495d60` (registered at `0x70800f`). In the decompiled `main.cs`, `-compileall`,
  `-genrelease`, `-mod`, `-game` and `-console` are therefore ignored, and `dev/` is never loaded.

### Runtime evidence (Wine 11.20 Staging, Xvfb, Mesa llvmpipe)

- The engine boots headless: OpenGL initialises on llvmpipe, OpenAL loads, all embedded scripts log
  `Loading compiled script ...`. Two runs of the harness log `Executing base/t020/probe.cs.`, no `Compiling` line, and no `.dso`.
- A loose `base/client/canvas.cs` with mtime 2099 was ignored: the log shows `Loading compiled script base/client/canvas.cs.`
  (the embedded DSO won), as the missing time comparison predicts.
- `-prefs <file>` and `base/prefs.cs` are run with `exec(file, "1", "1")`, i.e. journal mode and `noCalls`: top-level calls
  **and function declarations** are skipped, only assignments run. So `-prefs` can set `$Server::Dedicated = 1` (the dedicated
  server then starts and loads `base/server/player.cs` and the weapons), but it cannot run code.
- No hook was found that runs script with calls from a loose, non-journal `.cs`: every `exec` site on the startup and server
  path (`base/server/*.cs`, `player.cs`'s `bot*/player.cs`, `weapons/*.cs`) has an embedded DSO. `sgLoadLightDataBlocks`
  (which `exec`s loose `*.cs`) is never called from script or C++ (no reference to its name string outside the DSO data).
  `HYPOTHESIS` residual: a plain, non-journal `exec` of a `.cs` without any DSO prints `Executing` and writes nothing, as the
  disassembly says. This was not observed live.

### Consequences

- T-003's round-trip oracle (decompile, recompile with the original compiler, compare) is unavailable; use the fallback
  T-021 (own compiler from a frozen v33 opcode table, checked against the 160 embedded DSOs).
- `FUN_0043bb40` stays useful as a reference: it writes the DSO layout (`0x21`, four tables, code, line data, identifiers).
- Rerun the harness if a patched or newer binary appears; it prints PASS when two runs write identical v33 DSOs.

## Script origins (T-034)

> **Status:** Built (attempt 1). All 160 decompiled scripts classified; 10-row hand check agrees 10/10, but it was done by the
> same worker that wrote the classifier, so the independent re-check the task asks for is still pending.

Which of the 160 scripts in `work/scripts/decompiled/` (T-003 attempt 2 output; it holds 118 `.cs`, 32 `.gui` and 10 `.mis`
files, all produced by our own decompiler) are stock Torque, stock Torque edited, or Botzin's own. Counterparts come from
`vendor/Torque-Marble-Blast-Gold/example` (`MBG:`, 1.2 base) and `vendor/tge14/$HWNDPARENT/example` (`TGE14:`, stock 1.4):
561 stock `.cs`/`.gui`/`.mis` files, `engine/` excluded. Both trees are read-only references; nothing was copied from them.

**Result: 10 stock, 55 modified-stock, 95 game-specific.**

| Group                                                                     | Files | stock | modified-stock | game-specific |
| ------------------------------------------------------------------------- | ----- | ----- | -------------- | ------------- |
| root and `base/` (`main.cs`, `base/main.cs`, `mase.cs`, `missionList.cs`) | 4     | 0     | 1              | 3             |
| `base/client/*.cs`                                                        | 29    | 3     | 17             | 9             |
| `base/client/ui/` (`.gui` and profiles)                                   | 34    | 4     | 11             | 19            |
| `base/server/*.cs`                                                        | 25    | 3     | 15             | 7             |
| `base/server/weapons/`                                                    | 29    | 0     | 0              | 29            |
| `base/server/fx/`                                                         | 18    | 0     | 0              | 18            |
| `base/data/shapes/player/`                                                | 11    | 0     | 11             | 0             |
| `base/data/missions/`                                                     | 10    | 0     | 0              | 10            |

The 10 stock files are `client/actionMap.cs`, `client/cursor.cs`, `client/help.cs`, `server/audio.cs`, `server/camera.cs`,
`server/centerPrint.cs`, and the `.gui` files `FrameOverlayGui`, `LoadFileDlg`, `MessagePopupDlg`, `SaveFileDlg`: the
generic common-library dialogs and helpers. Everything with Botzin gameplay is game-specific: the 29 weapons, 18 effect
files, 10 missions, turn logic in `server/game.cs` and `client/game.cs`, the buddy/MASE network scripts and the menu GUIs.

### Method

`work/t-034/` holds the one-off scripts (`classify.py` tokenizer, `final.py` classifier, `mktable.py`, `showdiff.py`);
they are not a reusable tool (INV-STRUCTURE-006). Decompiled code has no comments and its own formatting, so text is not
compared. Each file becomes a token stream:

1. Strip `//` and `/* */` comments (stock only; the decompiled side has none).
2. Tokenize with a TorqueScript lexer (strings, identifiers, numbers, operators).
3. Normalise what the decompiler changes without changing meaning: lower-case everything (TorqueScript identifiers are
   case-insensitive); drop `(` and `)` (the decompiler removes redundant ones); `true`/`false` become `1.0`/`0.0`; a
   string that is only a number (`"1"`) becomes that number, and every number becomes a float (`1` and `1.0` agree).
   This was added after a first pass showed `true` versus `1.0` and `"0"` versus `false` as spurious diffs.
4. **Candidate search.** For each decompiled file, take the 5 stock files with the highest 4-gram multiset Jaccard
   similarity, plus every stock file with the same basename (case-insensitive, any directory of either tree).
5. **Score.** `difflib.SequenceMatcher(autojunk=False)` over the token lists gives `m`, the matched token count.
   `R = m / max(n_dec, n_stock)` is the symmetric similarity (1 - R is the diff size); `C = m / n_dec` is how much of the
   Botzin file is verbatim stock (high `C` with low `R` means Botzin kept a subset of a bigger stock file).
6. **Counterpart choice.** Highest `R` among the candidates; the best same-name stock file is preferred when its `R` is
   at least 0.30 and within 0.15 of the best (a name match plus overlap beats a slightly better accidental match).
7. **Anchor.** A match counts only if it has an anchor: the counterpart shares at least one `function` name or
   `new`/`datablock` object name with the Botzin file, or it is the same-basename file. For `.mis` files only a same
   basename counts, because mission files share generic object names (`MissionGroup`, `Sky`).

### Thresholds

- **stock**: anchor and `R >= 0.97`. The remaining 3% is decompiler noise.
- **modified-stock**: anchor and one of `R >= 0.30`, `C >= 0.50`, or at least 4 reused function names that are at least 25%
  of the file's functions.
- **game-specific**: everything else. "No stock counterpart" means no anchored match; the table still names the closest
  content match with its `R` so a reader can see how weak it is.

Thresholds were fixed from the data (look at the gaps: 10 files at `R >= 0.99`, then a continuum down to the 0.3 band where
the files are small or boilerplate-dominated) and then checked by hand on borderline files, not tuned per file.

### Caveats

- **Datablock boilerplate inflates `R`.** Weapon and effect files reach `R` 0.5 to 0.66 against `chimneyfire.cs` or
  `fireworks.cs` purely from the repeated `field = value;` shapes of `ParticleData`/`ExplosionData`. They share no object
  or function names with any stock file, so the anchor rule keeps them game-specific. The weapons do follow the stock
  weapon pattern (`AudioProfile`, `ProjectileData`, `ItemData` ammo and gun, `ShapeBaseImageData`) of
  `TGE14:demo/server/scripts/crossbow.cs`; their `equipPlayer` function is Botzin's own (no vendor file has one, T-034
  independent check), but every name is new (`DualCannonImage`, ...): stock structure,
  original content.
- **The `.gui` counterpart is a template, not a copy.** Menu GUIs keep stock widget classes and field names, but
  positions, bitmaps and text are Botzin's. The four `MessageBox*Dlg.gui` have same-name stock files and `R` 0.54 to
  0.67, so they are modified-stock; GUIs with no stock file of that name (for example `kickPlayerDlg.gui`,
  `MessageBoxBuddyDlg.gui`) stay game-specific even when `R` is 0.5.
- **`base/main.cs`, `server/game.cs`, `client/playGui.cs` reuse stock callback names** (`onStart`, `onExit`, `onServerCreated`,
  `onMissionLoaded`, `GameConnection::onClientEnterGame`, `PlayGui::onWake`) but are mostly Botzin code (`C` 0.07 to 0.21); they are
  game-specific by the rule. The reused names are in the Notes column (`fn a/b`). Anything a port loads through those
  Torque callbacks still needs the stock hook contract.
- **Third-party code is not detectable here.** `server/sgLights.cs` is, by its name, from the Synapse Gaming Lighting Pack
  (`HYPOTHESIS`; the pack is not in `vendor/`, see [`engine-version.md`](engine-version.md)), so "game-specific" means
  "not in the two vendored Torque trees", not "written by Green Land Studios".
- **Marble Blast and TGE 1.4 are different bases.** The best match is often TGE 1.4 (`common/` and `demo/`) rather
  than MBG, for example `chatHud.cs`, `audio.cs`, `help.cs`. This does not date Botzin's base (`HYPOTHESIS`: those files barely differ between the trees); where both trees match, the table lists the better one.
- **Byte-exact stock is not claimed.** Decompiled output is an interpretation of the bytecode; "stock" means the token
  streams agree after normalisation, not that source text matches.
- Class is per file. A modified-stock file may be mostly stock with one Botzin function; use `R`, `C` and `fn a/b` to find how much.

### Hand check (10 random rows)

Rows drawn with `random.Random(34).sample(range(160), 10)`: seed **34**, rows 7, 16, 58, 78, 91, 93, 99, 108, 135, 149
(`#` in the table). Each was re-checked by reading the Botzin file and the named stock file (or, for game-specific rows,
searching both trees for the file and for its function and object names). This was done by the worker that wrote the
classifier, not an independent reviewer.

| #   | File                         | Class          | Hand check                                                                                                                                                                                          |
| --- | ---------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7   | `client/buddy.cs`            | game-specific  | Agrees. `BUDDYTCP*`, `TCPBuddyClient::*` functions; `grep -ril buddy` over both trees finds no script.                                                                                              |
| 16  | `client/game.cs`             | game-specific  | Agrees. `clientCmdStartTurn`, `SetTurnClock`, `SetWind`, `SetMaxTrajectory` exist in no stock file.                                                                                                 |
| 58  | `ui/kickPlayerDlg.gui`       | game-specific  | Agrees. `find` of both trees shows only `kickban.cs`; widgets are `KickPlayerDlg`, `KickList`, texts "Expulsar", "Fechar".                                                                          |
| 78  | `player/bot02/player.cs`     | modified-stock | Agrees. Same `TSShapeConstructor` + numbered `sequenceN = "./x.dsq name"` shape as `starter.fps/.../player.cs`; Botzin renames it (`Player01Dts`) and adds many sequences.                          |
| 91  | `server/centerPrint.cs`      | stock          | Agrees. Token diff against `MBG:marble/server/scripts/centerprint.cs` is empty.                                                                                                                     |
| 93  | `server/clientConnection.cs` | modified-stock | Agrees. Eight of 13 function names equal `TGE14:common/server/clientConnection.cs`; Botzin adds `%guid`, a version check, `onMASEAvatarInfo`, `calculateAttribs`, dedicated-server reset functions. |
| 99  | `server/game.cs`             | game-specific  | Agrees. Six stock callback names, but `nextTurn`, `startTurn`, `activateRepairDrones`, `updateCataclism`... are not in `marble/server/scripts/game.cs` (43 functions there, `R` 0.07).              |
| 108 | `server/radiusDamage.cs`     | modified-stock | Agrees. Same function as `MBG:marble/.../radiusdamage.cs`, but different logic (`%minradius = 1.0` instead of `%halfradius = %radius / 2.0`, and a changed typemask).                               |
| 135 | `weapons/dualcannon.cs`      | game-specific  | Agrees. Stock-style datablocks, none named in `crossbow.cs` or any stock file.                                                                                                                      |
| 149 | `weapons/lightvulcangun.cs`  | game-specific  | Agrees. Same as 135; closest content (`powerups.cs`, `R` 0.16) is incidental.                                                                                                                       |

Agreement: **10 of 10**. Because the same worker wrote the classifier, treat this as a self-check; the orchestrator should
have another agent repeat it with a different seed.

### Table

`R`, `C`, `fn` and `obj` are defined in Method. `fn a/b`: `a` of the `b` functions in the Botzin file also exist (by name)
in the counterpart; `obj a/b` is the same for `new`/`datablock` objects. Tokens are after normalisation. Paths: `MBG:`
is `vendor/Torque-Marble-Blast-Gold/example/`, `TGE14:` is `vendor/tge14/$HWNDPARENT/example/`; the `example/` prefix is dropped.
`none (closest content: ...)` means no anchored counterpart.

| #   | Script (`work/scripts/decompiled/`)          | Class          | Best stock counterpart                                                       | R    | C    | Tokens dec / stock / matched | Notes                                                                            |
| --- | -------------------------------------------- | -------------- | ---------------------------------------------------------------------------- | ---- | ---- | ---------------------------- | -------------------------------------------------------------------------------- |
| 0   | `main.cs`                                    | modified-stock | `TGE14:main.cs`                                                              | 0.51 | 0.51 | 1060 / 642 / 540             | fn 9/9                                                                           |
| 1   | `base/main.cs`                               | game-specific  | `TGE14:common/main.cs`                                                       | 0.08 | 0.08 | 3371 / 704 / 262             | fn 4/22; obj 0/3; same-name stock file exists, R<0.30                            |
| 2   | `base/mase.cs`                               | game-specific  | none (closest content: `MBG:marble/client/scripts/optionsdlg.cs`)            | 0.07 | 0.07 | 3154 / 2249 / 217            | fn 0/24; obj 0/2                                                                 |
| 3   | `base/missionList.cs`                        | game-specific  | none (closest content: `MBG:marble/data/missions/advanced/construction.mis`) | 0.25 | 0.38 | 380 / 568 / 143              | obj 0/1                                                                          |
| 4   | `base/client/actionMap.cs`                   | stock          | `MBG:common/client/actionmap.cs`                                             | 1.00 | 1.00 | 147 / 147 / 147              | fn 2/2                                                                           |
| 5   | `base/client/audio.cs`                       | modified-stock | `TGE14:common/client/audio.cs`                                               | 0.95 | 0.95 | 99 / 94 / 94                 | fn 2/2                                                                           |
| 6   | `base/client/audioProfiles.cs`               | modified-stock | `TGE14:starter.racing/client/scripts/audioProfiles.cs`                       | 0.55 | 0.55 | 159 / 110 / 87               | fn 0/2; obj 2/5                                                                  |
| 7   | `base/client/buddy.cs`                       | game-specific  | none (closest content: `MBG:marble/client/scripts/optionsdlg.cs`)            | 0.09 | 0.09 | 2713 / 2249 / 249            | fn 0/20; obj 0/1                                                                 |
| 8   | `base/client/canvas.cs`                      | modified-stock | `MBG:common/client/canvas.cs`                                                | 0.45 | 0.87 | 53 / 102 / 46                | fn 2/2                                                                           |
| 9   | `base/client/centerPrint.cs`                 | modified-stock | `MBG:marble/client/scripts/centerprint.cs`                                   | 0.89 | 0.89 | 275 / 252 / 245              | fn 6/6                                                                           |
| 10  | `base/client/chatHud.cs`                     | modified-stock | `TGE14:demo/client/scripts/chatHud.cs`                                       | 0.93 | 0.99 | 756 / 808 / 748              | fn 12/12; obj 1/1                                                                |
| 11  | `base/client/clientList.cs`                  | game-specific  | none (closest content: `MBG:marble/server/scripts/centerprint.cs`)           | 0.14 | 0.14 | 489 / 314 / 69               | fn 0/5; obj 0/1                                                                  |
| 12  | `base/client/cursor.cs`                      | stock          | `MBG:common/client/cursor.cs`                                                | 1.00 | 1.00 | 168 / 168 / 168              | fn 7/7                                                                           |
| 13  | `base/client/default.bind.cs`                | modified-stock | `TGE14:starter.fps/client/scripts/default.bind.cs`                           | 0.19 | 0.19 | 2196 / 822 / 418             | fn 24/59; obj 1/1                                                                |
| 14  | `base/client/defaults.cs`                    | modified-stock | `MBG:marble/client/defaults.cs`                                              | 0.68 | 0.68 | 239 / 236 / 163              |                                                                                  |
| 15  | `base/client/dynamicTexts.cs`                | game-specific  | none (closest content: `MBG:common/client/message.cs`)                       | 0.02 | 0.02 | 1937 / 254 / 43              | fn 0/2                                                                           |
| 16  | `base/client/game.cs`                        | game-specific  | none (closest content: `TGE14:demo/client/scripts/loadingGui.cs`)            | 0.16 | 0.16 | 219 / 105 / 35               | fn 0/9; same-name stock file exists, R<0.30                                      |
| 17  | `base/client/gamelobby.cs`                   | game-specific  | none (closest content: `MBG:common/server/message.cs`)                       | 0.09 | 0.09 | 1410 / 943 / 129             | fn 0/39                                                                          |
| 18  | `base/client/hb.cs`                          | game-specific  | none (closest content: `MBG:common/editor_/editor.cs`)                       | 0.16 | 0.16 | 271 / 181 / 44               | fn 0/10; obj 0/1                                                                 |
| 19  | `base/client/help.cs`                        | stock          | `TGE14:common/client/help.cs`                                                | 1.00 | 1.00 | 265 / 265 / 265              | fn 6/6                                                                           |
| 20  | `base/client/inventory.cs`                   | game-specific  | none (closest content: `MBG:marble/client/scripts/client.cs`)                | 0.26 | 0.26 | 212 / 140 / 55               | fn 0/6; obj 0/1; same-name stock file exists, R<0.30                             |
| 21  | `base/client/message.cs`                     | modified-stock | `MBG:common/client/message.cs`                                               | 0.19 | 0.69 | 68 / 254 / 47                | fn 2/2                                                                           |
| 22  | `base/client/messageBox.cs`                  | modified-stock | `MBG:common/client/messagebox.cs`                                            | 0.67 | 0.67 | 437 / 311 / 292              | fn 10/14                                                                         |
| 23  | `base/client/messageHud.cs`                  | modified-stock | `TGE14:demo/client/scripts/messageHud.cs`                                    | 0.86 | 0.86 | 289 / 287 / 249              | fn 7/9                                                                           |
| 24  | `base/client/metrics.cs`                     | modified-stock | `MBG:common/client/metrics.cs`                                               | 0.58 | 0.58 | 687 / 509 / 399              | fn 11/12                                                                         |
| 25  | `base/client/mission.cs`                     | modified-stock | `MBG:common/client/mission.cs`                                               | 0.44 | 0.44 | 36 / 18 / 16                 | fn 2/2                                                                           |
| 26  | `base/client/missionDownload.cs`             | modified-stock | `TGE14:common/client/missionDownload.cs`                                     | 0.39 | 0.39 | 431 / 183 / 169              | fn 8/24                                                                          |
| 27  | `base/client/optionsMenuGui.cs`              | modified-stock | `TGE14:demo/client/scripts/optionsDlg.cs`                                    | 0.58 | 0.58 | 2517 / 2121 / 1453           | fn 12/27; obj 9/9                                                                |
| 28  | `base/client/playGui.cs`                     | game-specific  | `TGE14:starter.racing/client/scripts/playGui.cs`                             | 0.21 | 0.21 | 291 / 127 / 61               | fn 2/6; same-name stock file exists, R<0.30                                      |
| 29  | `base/client/recordings.cs`                  | modified-stock | `TGE14:common/client/recordings.cs`                                          | 0.31 | 0.31 | 934 / 313 / 285              | fn 4/14; obj 1/1                                                                 |
| 30  | `base/client/scramble.cs`                    | game-specific  | none (closest content: `TGE14:demo/server/scripts/car.cs`)                   | 0.09 | 0.12 | 318 / 434 / 39               | fn 0/5                                                                           |
| 31  | `base/client/screenshot.cs`                  | modified-stock | `TGE14:common/client/screenshot.cs`                                          | 0.63 | 0.63 | 366 / 239 / 231              | fn 6/8                                                                           |
| 32  | `base/client/serverConnection.cs`            | modified-stock | `TGE14:demo/client/scripts/serverConnection.cs`                              | 0.65 | 0.65 | 308 / 303 / 199              | fn 10/10                                                                         |
| 33  | `base/client/ui/FrameOverlayGui.gui`         | stock          | `MBG:common/ui/FrameOverlayGui.gui`                                          | 1.00 | 1.00 | 100 / 100 / 100              | obj 2/2                                                                          |
| 34  | `base/client/ui/InfoGui.gui`                 | game-specific  | none (closest content: `TGE14:demo/client/ui/overlayDlg.gui`)                | 0.50 | 0.50 | 1219 / 1075 / 605            | fn 0/3; obj 0/16; stock-like widget skeleton only                                |
| 35  | `base/client/ui/LoadFileDlg.gui`             | stock          | `MBG:common/ui/LoadFileDlg.gui`                                              | 1.00 | 1.00 | 437 / 435 / 435              | fn 2/2; obj 2/2                                                                  |
| 36  | `base/client/ui/MessageBoxBuddyDlg.gui`      | game-specific  | none (closest content: `MBG:common/ui_/HelpDlg.gui`)                         | 0.67 | 0.67 | 411 / 398 / 277              | obj 0/4; stock-like widget skeleton only                                         |
| 37  | `base/client/ui/MessageBoxInputDlg.gui`      | game-specific  | none (closest content: `TGE14:demo/client/ui/theora/theora_main.gui`)        | 0.54 | 0.56 | 407 / 418 / 226              | obj 0/4; stock-like widget skeleton only                                         |
| 38  | `base/client/ui/MessageBoxOKCancelDlg.gui`   | modified-stock | `MBG:common/ui/MessageBoxOKCancelDlg.gui`                                    | 0.54 | 0.54 | 389 / 264 / 212              | obj 3/3                                                                          |
| 39  | `base/client/ui/MessageBoxOkDlg.gui`         | modified-stock | `MBG:common/ui_/MessageBoxOkDlg.gui`                                         | 0.67 | 0.67 | 316 / 281 / 213              | obj 3/3                                                                          |
| 40  | `base/client/ui/MessageBoxYesNoDlg.gui`      | modified-stock | `MBG:common/ui_/MessageBoxYesNoDlg.gui`                                      | 0.60 | 0.60 | 389 / 264 / 233              | obj 3/3                                                                          |
| 41  | `base/client/ui/MessagePopupDlg.gui`         | stock          | `MBG:common/ui/MessagePopupDlg.gui`                                          | 1.00 | 1.00 | 158 / 158 / 158              | obj 3/3                                                                          |
| 42  | `base/client/ui/SaveFileDlg.gui`             | stock          | `MBG:common/ui/SaveFileDlg.gui`                                              | 0.99 | 0.99 | 757 / 753 / 753              | fn 4/4; obj 4/4                                                                  |
| 43  | `base/client/ui/ServerListMenuGui.gui`       | modified-stock | `TGE14:starter.fps/client/ui/joinServerGui.gui`                              | 0.37 | 0.37 | 1666 / 1434 / 622            | fn 1/15; obj 0/5                                                                 |
| 44  | `base/client/ui/avatarMenuGui.gui`           | game-specific  | none (closest content: `TGE14:creator/editor/ParticleEditor.gui`)            | 0.24 | 0.24 | 5171 / 4167 / 1265           | fn 0/13; obj 0/40; stock-like widget skeleton only                               |
| 45  | `base/client/ui/buddyListDlg.gui`            | game-specific  | none (closest content: `TGE14:demo/client/ui/TheoraGui.gui`)                 | 0.18 | 0.18 | 1487 / 590 / 275             | fn 0/21; obj 0/3; stock-like widget skeleton only                                |
| 46  | `base/client/ui/chatHud.gui`                 | modified-stock | `TGE14:starter.fps/client/ui/chatHud.gui`                                    | 0.74 | 0.84 | 480 / 547 / 403              | obj 8/8                                                                          |
| 47  | `base/client/ui/creategameDlg.gui`           | game-specific  | none (closest content: `TGE14:demo/client/ui/TheoraGui.gui`)                 | 0.45 | 0.45 | 610 / 590 / 275              | fn 0/3; obj 0/4; stock-like widget skeleton only                                 |
| 48  | `base/client/ui/creditsMenuGui.gui`          | game-specific  | none (closest content: `MBG:common/ui/cache/clipboard.gui`)                  | 0.36 | 0.36 | 492 / 246 / 175              | fn 0/4; obj 0/2; stock-like widget skeleton only                                 |
| 49  | `base/client/ui/customProfiles.cs`           | game-specific  | `TGE14:demo/client/ui/defaultGameProfiles.cs`                                | 0.16 | 0.16 | 1932 / 369 / 308             | obj 2/63; same-name stock file exists, R<0.30                                    |
| 50  | `base/client/ui/defaultProfiles.cs`          | modified-stock | `MBG:common/ui/defaultprofiles.cs`                                           | 0.96 | 0.96 | 1582 / 1543 / 1524           | obj 34/35                                                                        |
| 51  | `base/client/ui/dynamicObjectsGui.gui`       | game-specific  | none (closest content: `MBG:common/editor/WorldEditorSettingsDlg.gui`)       | 0.22 | 0.22 | 2432 / 2362 / 527            | fn 0/1; obj 0/12; stock-like widget skeleton only                                |
| 52  | `base/client/ui/endGameDlg.gui`              | game-specific  | none (closest content: `TGE14:demo/client/ui/features/features_gui.gui`)     | 0.49 | 0.49 | 271 / 156 / 134              | obj 0/2; stock-like widget skeleton only                                         |
| 53  | `base/client/ui/findContactsDlg.gui`         | game-specific  | none (closest content: `TGE14:demo/client/ui/joinServerGui.gui`)             | 0.48 | 0.48 | 783 / 674 / 377              | fn 0/3; obj 0/6; stock-like widget skeleton only                                 |
| 54  | `base/client/ui/gameLobbyGui.gui`            | game-specific  | none (closest content: `TGE14:demo/client/ui/overlayDlg.gui`)                | 0.34 | 0.34 | 1914 / 1075 / 645            | obj 0/29; stock-like widget skeleton only                                        |
| 55  | `base/client/ui/helpList.gui`                | game-specific  | none (closest content: `TGE14:starter.fps/client/ui/playerList.gui`)         | 0.53 | 0.55 | 479 / 498 / 264              | fn 0/3; obj 0/2; stock-like widget skeleton only                                 |
| 56  | `base/client/ui/helpMenuGui.gui`             | game-specific  | none (closest content: `MBG:common/ui/cache/clipboard.gui`)                  | 0.65 | 0.65 | 282 / 246 / 184              | fn 0/1; obj 0/2; stock-like widget skeleton only                                 |
| 57  | `base/client/ui/ingameDlg.gui`               | game-specific  | none (closest content: `TGE14:demo/client/ui/TheoraGui.gui`)                 | 0.49 | 0.58 | 498 / 590 / 289              | fn 0/1; obj 0/1; stock-like widget skeleton only                                 |
| 58  | `base/client/ui/kickPlayerDlg.gui`           | game-specific  | none (closest content: `TGE14:demo/client/ui/TheoraGui.gui`)                 | 0.46 | 0.48 | 557 / 590 / 269              | fn 0/4; obj 0/2; stock-like widget skeleton only                                 |
| 59  | `base/client/ui/loadingGui.gui`              | modified-stock | `TGE14:starter.fps/client/ui/loadingGui.gui`                                 | 0.41 | 0.41 | 358 / 350 / 146              | fn 0/3; obj 3/4                                                                  |
| 60  | `base/client/ui/loginGui.gui`                | game-specific  | none (closest content: `TGE14:demo/client/ui/mainMenuDlg.gui`)               | 0.30 | 0.30 | 1040 / 716 / 312             | fn 0/3; obj 0/9; stock-like widget skeleton only                                 |
| 61  | `base/client/ui/mainMenuGui.gui`             | modified-stock | `MBG:marble/client/ui/mainMenuGui.gui`                                       | 0.49 | 0.52 | 549 / 586 / 286              | fn 1/3; obj 1/3                                                                  |
| 62  | `base/client/ui/optionsMenuGui.gui`          | game-specific  | none (closest content: `TGE14:creator/editor/ParticleEditor.gui`)            | 0.32 | 0.41 | 3242 / 4167 / 1317           | obj 0/30; stock-like widget skeleton only                                        |
| 63  | `base/client/ui/playGui.gui`                 | modified-stock | `MBG:marble/client/ui/playGui.gui`                                           | 0.32 | 0.32 | 1517 / 1490 / 479            | obj 6/23                                                                         |
| 64  | `base/client/ui/playerList.gui`              | modified-stock | `TGE14:demo/client/ui/playerList.gui`                                        | 0.60 | 0.60 | 537 / 498 / 324              | fn 5/7; obj 2/3                                                                  |
| 65  | `base/client/ui/popUpDlg.gui`                | game-specific  | none (closest content: `MBG:common/ui/cache/clipboard.gui`)                  | 0.55 | 0.65 | 209 / 246 / 136              | obj 0/1; stock-like widget skeleton only                                         |
| 66  | `base/client/ui/remapDlg.gui`                | modified-stock | `MBG:marble/client/ui/remapDlg.gui`                                          | 0.68 | 0.85 | 163 / 204 / 139              | obj 3/3                                                                          |
| 67  | `base/data/missions/Islands.mis`             | game-specific  | none (closest content: `TGE14:demo/data/missions/fps.mis`)                   | 0.16 | 0.16 | 3521 / 2830 / 551            | obj 6/29; mission data                                                           |
| 68  | `base/data/missions/deadcolony.mis`          | game-specific  | none (closest content: `TGE14:demo/data/missions/racing.mis`)                | 0.35 | 0.35 | 2171 / 1964 / 758            | obj 8/17; mission data                                                           |
| 69  | `base/data/missions/iceland.mis`             | game-specific  | none (closest content: `TGE14:demo/data/missions/fps.mis`)                   | 0.27 | 0.27 | 2868 / 2830 / 786            | obj 6/40; mission data                                                           |
| 70  | `base/data/missions/metalworld_2.mis`        | game-specific  | none (closest content: `TGE14:starter.fps/data/missions/stronghold.mis`)     | 0.26 | 0.32 | 2306 / 2870 / 741            | obj 6/34; mission data                                                           |
| 71  | `base/data/missions/swamp.mis`               | game-specific  | none (closest content: `TGE14:demo/data/missions/racing.mis`)                | 0.12 | 0.12 | 5390 / 1964 / 641            | obj 6/39; mission data                                                           |
| 72  | `base/data/missions/world_1.mis`             | game-specific  | none (closest content: `TGE14:demo/data/missions/fps.mis`)                   | 0.18 | 0.18 | 4391 / 2830 / 769            | obj 6/59; mission data                                                           |
| 73  | `base/data/missions/world_2.mis`             | game-specific  | none (closest content: `TGE14:demo/data/missions/fps.mis`)                   | 0.25 | 0.25 | 3773 / 2830 / 946            | obj 5/66; mission data                                                           |
| 74  | `base/data/missions/world_3.mis`             | game-specific  | none (closest content: `TGE14:demo/data/missions/racing.mis`)                | 0.24 | 0.24 | 3805 / 1964 / 902            | obj 6/42; mission data                                                           |
| 75  | `base/data/missions/world_4.mis`             | game-specific  | none (closest content: `TGE14:demo/data/missions/fps.mis`)                   | 0.28 | 0.28 | 3164 / 2830 / 883            | obj 6/45; mission data                                                           |
| 76  | `base/data/missions/world_5.mis`             | game-specific  | none (closest content: `TGE14:starter.fps/data/missions/stronghold.mis`)     | 0.22 | 0.22 | 3247 / 2870 / 700            | obj 6/52; mission data                                                           |
| 77  | `base/data/shapes/player/bot01/player.cs`    | modified-stock | `TGE14:starter.fps/data/shapes/player/player.cs`                             | 0.72 | 0.80 | 118 / 130 / 94               | obj 0/1; TSShapeConstructor template                                             |
| 78  | `base/data/shapes/player/bot02/player.cs`    | modified-stock | `TGE14:starter.fps/data/shapes/player/player.cs`                             | 0.72 | 0.80 | 118 / 130 / 94               | obj 0/1; TSShapeConstructor template                                             |
| 79  | `base/data/shapes/player/bot04/player.cs`    | modified-stock | `TGE14:starter.fps/data/shapes/player/player.cs`                             | 0.72 | 0.80 | 118 / 130 / 94               | obj 0/1; TSShapeConstructor template                                             |
| 80  | `base/data/shapes/player/bot05/player.cs`    | modified-stock | `TGE14:starter.fps/data/shapes/player/player.cs`                             | 0.72 | 0.80 | 118 / 130 / 94               | obj 0/1; TSShapeConstructor template                                             |
| 81  | `base/data/shapes/player/bot06/player.cs`    | modified-stock | `TGE14:starter.fps/data/shapes/player/player.cs`                             | 0.72 | 0.80 | 118 / 130 / 94               | obj 0/1; TSShapeConstructor template                                             |
| 82  | `base/data/shapes/player/bot07/player.cs`    | modified-stock | `TGE14:starter.fps/data/shapes/player/player.cs`                             | 0.72 | 0.80 | 118 / 130 / 94               | obj 0/1; TSShapeConstructor template                                             |
| 83  | `base/data/shapes/player/bot10/player.cs`    | modified-stock | `TGE14:starter.fps/data/shapes/player/player.cs`                             | 0.72 | 0.80 | 118 / 130 / 94               | obj 0/1; TSShapeConstructor template                                             |
| 84  | `base/data/shapes/player/bot11/player.cs`    | modified-stock | `TGE14:starter.fps/data/shapes/player/player.cs`                             | 0.72 | 0.80 | 118 / 130 / 94               | obj 0/1; TSShapeConstructor template                                             |
| 85  | `base/data/shapes/player/bot12/player.cs`    | modified-stock | `TGE14:starter.fps/data/shapes/player/player.cs`                             | 0.72 | 0.80 | 118 / 130 / 94               | obj 0/1; TSShapeConstructor template                                             |
| 86  | `base/data/shapes/player/botg2_01/player.cs` | modified-stock | `TGE14:starter.fps/data/shapes/player/player.cs`                             | 0.68 | 0.80 | 110 / 130 / 88               | obj 0/1; TSShapeConstructor template                                             |
| 87  | `base/data/shapes/player/botg2_02/player.cs` | modified-stock | `TGE14:starter.fps/data/shapes/player/player.cs`                             | 0.68 | 0.80 | 110 / 130 / 88               | obj 0/1; TSShapeConstructor template                                             |
| 88  | `base/server/audio.cs`                       | stock          | `MBG:common/server/audio.cs`                                                 | 1.00 | 1.00 | 56 / 56 / 56                 | fn 2/2                                                                           |
| 89  | `base/server/audioProfiles.cs`               | modified-stock | `MBG:marble/server/scripts/audioprofiles.cs`                                 | 0.65 | 0.65 | 526 / 516 / 341              | obj 8/23                                                                         |
| 90  | `base/server/camera.cs`                      | stock          | `TGE14:tutorial.base/server/camera.cs`                                       | 1.00 | 1.00 | 14 / 14 / 14                 | obj 1/1                                                                          |
| 91  | `base/server/centerPrint.cs`                 | stock          | `MBG:marble/server/scripts/centerprint.cs`                                   | 1.00 | 1.00 | 314 / 314 / 314              | fn 8/8                                                                           |
| 92  | `base/server/chimneyfire.cs`                 | game-specific  | none (closest content: `MBG:marble/server/scripts/fireworks.cs`)             | 0.38 | 0.38 | 1388 / 1410 / 532            | obj 0/28; same-name stock file exists, R<0.30                                    |
| 93  | `base/server/clientConnection.cs`            | modified-stock | `TGE14:common/server/clientConnection.cs`                                    | 0.32 | 0.32 | 1146 / 553 / 362             | fn 8/13                                                                          |
| 94  | `base/server/commands.cs`                    | game-specific  | none (closest content: `MBG:common/server/message.cs`)                       | 0.34 | 0.65 | 495 / 943 / 320              | fn 0/7; same-name stock file exists, R<0.30                                      |
| 95  | `base/server/defaults.cs`                    | modified-stock | `TGE14:tutorial.base/server/defaults.cs`                                     | 0.84 | 0.91 | 47 / 51 / 43                 |                                                                                  |
| 96  | `base/server/editor.cs`                      | modified-stock | `TGE14:tutorial.base/server/editor.cs`                                       | 0.83 | 0.88 | 238 / 252 / 209              | fn 5/5; obj 2/2                                                                  |
| 97  | `base/server/environment.cs`                 | modified-stock | `MBG:marble/server/scripts/environment.cs`                                   | 0.74 | 0.75 | 157 / 159 / 118              | obj 6/7                                                                          |
| 98  | `base/server/fxdata.cs`                      | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.21 | 0.21 | 9407 / 3129 / 1956           | fn 0/12; obj 0/119                                                               |
| 99  | `base/server/game.cs`                        | game-specific  | `MBG:marble/server/scripts/game.cs`                                          | 0.07 | 0.07 | 5396 / 1662 / 382            | fn 6/52; obj 0/3; same-name stock file exists, R<0.30                            |
| 100 | `base/server/gamelobby.cs`                   | game-specific  | none (closest content: `MBG:common/server/message.cs`)                       | 0.11 | 0.11 | 1406 / 943 / 154             | fn 0/22                                                                          |
| 101 | `base/server/inventory.cs`                   | modified-stock | `MBG:marble/server/scripts/inventory.cs`                                     | 0.74 | 0.74 | 694 / 520 / 514              | fn 16/20                                                                         |
| 102 | `base/server/item.cs`                        | modified-stock | `TGE14:demo/server/scripts/item.cs`                                          | 0.29 | 0.29 | 808 / 277 / 237              | fn 5/13; obj 0/5                                                                 |
| 103 | `base/server/kickban.cs`                     | game-specific  | `MBG:common/server/kickban.cs`                                               | 0.23 | 0.42 | 38 / 70 / 16                 | fn 0/1                                                                           |
| 104 | `base/server/message.cs`                     | modified-stock | `MBG:common/server/message.cs`                                               | 0.49 | 0.61 | 760 / 943 / 460              | fn 6/11                                                                          |
| 105 | `base/server/missionDownload.cs`             | modified-stock | `MBG:common/server/missiondownload.cs`                                       | 0.61 | 0.61 | 337 / 224 / 206              | fn 8/11                                                                          |
| 106 | `base/server/missionLoad.cs`                 | modified-stock | `TGE14:common/server/missionLoad.cs`                                         | 0.83 | 0.95 | 243 / 281 / 232              | fn 4/4; obj 2/2                                                                  |
| 107 | `base/server/player.cs`                      | modified-stock | `TGE14:demo/server/scripts/player.cs`                                        | 0.42 | 0.42 | 5090 / 2988 / 2147           | fn 11/23; obj 32/76                                                              |
| 108 | `base/server/radiusDamage.cs`                | modified-stock | `MBG:marble/server/scripts/radiusdamage.cs`                                  | 0.94 | 0.94 | 126 / 126 / 118              | fn 1/1                                                                           |
| 109 | `base/server/server.cs`                      | modified-stock | `TGE14:common/server/server.cs`                                              | 0.68 | 0.68 | 352 / 291 / 238              | fn 7/9; obj 1/1                                                                  |
| 110 | `base/server/sgLights.cs`                    | game-specific  | none (closest content: `MBG:marble/server/scripts/marble.cs`)                | 0.40 | 0.54 | 892 / 1230 / 486             | fn 0/5; obj 0/13; Synapse Lighting Pack script (HYPOTHESIS, `engine-version.md`) |
| 111 | `base/server/shapeBase.cs`                   | modified-stock | `MBG:marble/server/scripts/shapebase.cs`                                     | 0.82 | 0.82 | 131 / 117 / 107              | fn 4/6                                                                           |
| 112 | `base/server/weapon.cs`                      | modified-stock | `TGE14:demo/server/scripts/weapon.cs`                                        | 0.31 | 0.31 | 794 / 293 / 250              | fn 6/12; obj 3/3                                                                 |
| 113 | `base/server/fx/bulletImpact_building.cs`    | game-specific  | none (closest content: `MBG:marble/server/scripts/fireworks.cs`)             | 0.27 | 0.81 | 469 / 1410 / 381             | obj 0/7; particle/explosion datablocks, all names new                            |
| 114 | `base/server/fx/bulletImpact_dirt.cs`        | game-specific  | none (closest content: `TGE14:demo/server/scripts/chimneyfire.cs`)           | 0.50 | 0.50 | 476 / 411 / 239              | obj 0/7; particle/explosion datablocks, all names new                            |
| 115 | `base/server/fx/bulletImpact_metal.cs`       | game-specific  | none (closest content: `TGE14:demo/server/scripts/chimneyfire.cs`)           | 0.39 | 0.39 | 574 / 411 / 226              | obj 0/9; particle/explosion datablocks, all names new                            |
| 116 | `base/server/fx/bulletImpact_rock.cs`        | game-specific  | none (closest content: `TGE14:demo/server/scripts/chimneyfire.cs`)           | 0.51 | 0.51 | 469 / 411 / 240              | obj 0/7; particle/explosion datablocks, all names new                            |
| 117 | `base/server/fx/bulletImpact_water.cs`       | game-specific  | none (closest content: `TGE14:demo/server/scripts/chimneyfire.cs`)           | 0.49 | 0.49 | 472 / 411 / 229              | obj 0/7; particle/explosion datablocks, all names new                            |
| 118 | `base/server/fx/debris_target.cs`            | game-specific  | none (closest content: `TGE14:demo/server/scripts/chimneyfire.cs`)           | 0.59 | 0.77 | 314 / 411 / 243              | obj 0/4; particle/explosion datablocks, all names new                            |
| 119 | `base/server/fx/explosion_flak.cs`           | game-specific  | none (closest content: `TGE14:demo/server/scripts/chimneyfire.cs`)           | 0.66 | 0.66 | 494 / 411 / 327              | obj 0/7; particle/explosion datablocks, all names new                            |
| 120 | `base/server/fx/explosion_frag.cs`           | game-specific  | none (closest content: `MBG:marble/server/scripts/fireworks.cs`)             | 0.44 | 0.54 | 1155 / 1410 / 625            | obj 0/16; particle/explosion datablocks, all names new                           |
| 121 | `base/server/fx/explosion_genericLarge.cs`   | game-specific  | none (closest content: `MBG:marble/server/scripts/hazards.cs`)               | 0.30 | 0.46 | 888 / 1347 / 409             | obj 0/13; particle/explosion datablocks, all names new                           |
| 122 | `base/server/fx/explosion_genericMedium.cs`  | game-specific  | none (closest content: `MBG:marble/server/scripts/hazards.cs`)               | 0.32 | 0.49 | 881 / 1347 / 433             | obj 0/13; particle/explosion datablocks, all names new                           |
| 123 | `base/server/fx/explosion_genericSmall.cs`   | game-specific  | none (closest content: `MBG:marble/server/scripts/fireworks.cs`)             | 0.29 | 0.46 | 881 / 1410 / 402             | obj 0/13; particle/explosion datablocks, all names new                           |
| 124 | `base/server/fx/explosion_groundmajor.cs`    | game-specific  | none (closest content: `MBG:marble/server/scripts/fireworks.cs`)             | 0.41 | 0.41 | 1422 / 1410 / 582            | obj 0/20; particle/explosion datablocks, all names new                           |
| 125 | `base/server/fx/explosion_groundminor.cs`    | game-specific  | none (closest content: `MBG:marble/server/scripts/fireworks.cs`)             | 0.46 | 0.46 | 1399 / 1410 / 644            | obj 0/20; particle/explosion datablocks, all names new                           |
| 126 | `base/server/fx/explosion_molotov.cs`        | game-specific  | none (closest content: `MBG:marble/server/scripts/fireworks.cs`)             | 0.51 | 0.58 | 1231 / 1410 / 719            | obj 0/18; particle/explosion datablocks, all names new                           |
| 127 | `base/server/fx/explosion_targetmajor.cs`    | game-specific  | none (closest content: `MBG:marble/server/scripts/fireworks.cs`)             | 0.45 | 0.46 | 1389 / 1410 / 632            | obj 0/20; particle/explosion datablocks, all names new                           |
| 128 | `base/server/fx/explosion_targetminor.cs`    | game-specific  | none (closest content: `MBG:marble/server/scripts/fireworks.cs`)             | 0.46 | 0.52 | 1229 / 1410 / 644            | obj 0/17; particle/explosion datablocks, all names new                           |
| 129 | `base/server/fx/explosion_watermajor.cs`     | game-specific  | none (closest content: `MBG:marble/server/scripts/marble.cs`)                | 0.44 | 0.65 | 834 / 1230 / 540             | obj 0/11; particle/explosion datablocks, all names new                           |
| 130 | `base/server/fx/explosion_waterminor.cs`     | game-specific  | none (closest content: `MBG:marble/server/scripts/marble.cs`)                | 0.44 | 0.64 | 834 / 1230 / 537             | obj 0/11; particle/explosion datablocks, all names new                           |
| 131 | `base/server/weapons/assaultpistol.cs`       | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.17 | 0.61 | 873 / 3129 / 532             | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 132 | `base/server/weapons/assaultrifle.cs`        | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.22 | 0.66 | 1031 / 3129 / 680            | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 133 | `base/server/weapons/cyclonepistol.cs`       | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.22 | 0.65 | 1036 / 3129 / 678            | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 134 | `base/server/weapons/decoyproducer.cs`       | game-specific  | none (closest content: `MBG:marble/server/scripts/powerups.cs`)              | 0.19 | 0.23 | 785 / 972 / 183              | fn 0/2; obj 0/4; stock weapon datablock pattern, all names new                   |
| 135 | `base/server/weapons/dualcannon.cs`          | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.22 | 0.64 | 1056 / 3129 / 674            | fn 0/2; obj 0/9; stock weapon datablock pattern, all names new                   |
| 136 | `base/server/weapons/dualcannong2.cs`        | game-specific  | none (closest content: `MBG:marble/server/scripts/powerups.cs`)              | 0.18 | 0.19 | 901 / 972 / 174              | fn 0/2; obj 0/9; stock weapon datablock pattern, all names new                   |
| 137 | `base/server/weapons/flakcannon.cs`          | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.21 | 0.65 | 1020 / 3129 / 659            | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 138 | `base/server/weapons/gluepistol.cs`          | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.21 | 0.69 | 969 / 3129 / 664             | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 139 | `base/server/weapons/grenadelauncher.cs`     | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.22 | 0.66 | 1037 / 3129 / 681            | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 140 | `base/server/weapons/guidedmissile.cs`       | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.21 | 0.67 | 991 / 3129 / 660             | fn 0/1; obj 0/10; stock weapon datablock pattern, all names new                  |
| 141 | `base/server/weapons/guidedteleport.cs`      | game-specific  | none (closest content: `MBG:marble/server/scripts/powerups.cs`)              | 0.14 | 0.15 | 865 / 972 / 134              | fn 0/3; obj 0/7; stock weapon datablock pattern, all names new                   |
| 142 | `base/server/weapons/lightdualcannon.cs`     | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.21 | 0.64 | 1056 / 3129 / 671            | fn 0/2; obj 0/9; stock weapon datablock pattern, all names new                   |
| 143 | `base/server/weapons/lightdualcannong2.cs`   | game-specific  | none (closest content: `MBG:marble/server/scripts/powerups.cs`)              | 0.17 | 0.18 | 901 / 972 / 166              | fn 0/2; obj 0/9; stock weapon datablock pattern, all names new                   |
| 144 | `base/server/weapons/lightflakcannon.cs`     | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.21 | 0.64 | 1020 / 3129 / 655            | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 145 | `base/server/weapons/lightrocketlauncher.cs` | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.21 | 0.65 | 991 / 3129 / 642             | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 146 | `base/server/weapons/lightrollinggrenade.cs` | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.22 | 0.65 | 1037 / 3129 / 678            | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 147 | `base/server/weapons/lightsniperrifle.cs`    | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.18 | 0.64 | 888 / 3129 / 566             | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 148 | `base/server/weapons/lightsubflakcannon.cs`  | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.17 | 0.47 | 1156 / 3129 / 544            | fn 0/2; obj 0/12; stock weapon datablock pattern, all names new                  |
| 149 | `base/server/weapons/lightvulcangun.cs`      | game-specific  | none (closest content: `MBG:marble/server/scripts/powerups.cs`)              | 0.16 | 0.19 | 814 / 972 / 157              | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 150 | `base/server/weapons/machinegun.cs`          | game-specific  | none (closest content: `MBG:marble/server/scripts/powerups.cs`)              | 0.18 | 0.20 | 861 / 972 / 173              | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 151 | `base/server/weapons/novagun.cs`             | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.19 | 0.63 | 964 / 3129 / 608             | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 152 | `base/server/weapons/rocketlauncher.cs`      | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.21 | 0.65 | 991 / 3129 / 642             | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 153 | `base/server/weapons/rollinggrenade.cs`      | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.22 | 0.66 | 1037 / 3129 / 682            | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 154 | `base/server/weapons/singlecannon.cs`        | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.22 | 0.65 | 1040 / 3129 / 680            | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 155 | `base/server/weapons/sniperrifle.cs`         | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.20 | 0.65 | 938 / 3129 / 613             | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 156 | `base/server/weapons/subflakcannon.cs`       | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.17 | 0.47 | 1156 / 3129 / 546            | fn 0/2; obj 0/12; stock weapon datablock pattern, all names new                  |
| 157 | `base/server/weapons/teleportgun.cs`         | game-specific  | none (closest content: `MBG:marble/server/scripts/powerups.cs`)              | 0.19 | 0.19 | 997 / 972 / 187              | fn 0/3; obj 0/7; stock weapon datablock pattern, all names new                   |
| 158 | `base/server/weapons/vulcangun.cs`           | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.16 | 0.62 | 818 / 3129 / 508             | fn 0/1; obj 0/9; stock weapon datablock pattern, all names new                   |
| 159 | `base/server/weapons/wallpistol.cs`          | game-specific  | none (closest content: `TGE14:demo/server/scripts/crossbow.cs`)              | 0.18 | 0.57 | 994 / 3129 / 570             | fn 0/3; obj 0/10; stock weapon datablock pattern, all names new                  |

## Running a script in the original, and its screenshots (T-417)

Found while capturing the HUD states T-409 lacked (T-417, 2026-11-19; every step and change in
`work/t-417/frames/provenance.md`); copied here by T-413.

- **`-prefs <file>` and `exec` run no top-level calls.** `exec(file, noCalls = 1, journal)` loads the file's functions
  but skips its top-level statements, so a script passed as prefs or executed that way defines functions nobody calls
  (`work/t-417/run/first`: no `T417` line in the console log).
- **A loose script under `base/` is not read.** `loadDir` skips plain `.cs` files because `isSecureBuild()` returns 1
  (as T-020 found for the compile harness, [Compile harness](#compile-harness-t-020-2026-10-30)); only the scripts the
  game compiled into its packs run.
- **What works: `Con::evaluate` from a debugger at the first match tick.** Under winedbg's gdbserver, one temporary
  breakpoint at `ShapeBase::processTick` (`bin:0x4cd830`) after the console's `All players ready` marker, then inferior
  calls to `Con::getReturnBuffer` (`bin:0x40f817`, to place the script's bytes) and `Con::evaluate` (`bin:0x4020e0`),
  then `continue` (T-229's route, `work/t-229/run.py`). A script injected at the menu waits forever: `processTick` never
  fires outside a match. The script may call only the game's own functions (`clientCmdSetGameScore`,
  `clientCmdSetTurnClock`, `onChatMessage`, `mouseTrigger`, `MessageHud.open`, …); mouse fire charges only with an
  equipped weapon (T-169's equip step: `SingleCannon.equipPlayer`, then `equipItem`).
- **The in-game `screenShot()` stamps its frame.** It writes a date and version line at the bottom right
  (`19/11/2026 17:29:37 (...) - v 1.17`, x 575 to 800, y 588 to 600 of an 800x600 frame), so its output is never a
  reference. Reference frames are grabs of the game's window from X (`import -window <id>`, 8-bit RGB, no resize or
  colour conversion), checked for the stamp's near-white pixels in that box.
