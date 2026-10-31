# T-021: Recover the DSO v33 opcode table

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** with the table, every one of the 160 DSOs in `work/scripts/embedded/` decodes to EOF with every operand in range; each opcode cites its handler address in the `CodeBlock::exec` switch and its operand count from the `ip` advance. The table is frozen once it passes
- **Attempts:** 2/3
- **Depends on:** T-020 (only if T-020 reports `NO-DSO`)

## Objective

T-003's fallback oracle: a frozen, cited opcode table for an own recompiler.

## Questions

## Attempt log

### Attempt 1 (2026-10-30): incomplete

- Found the interpreter at `0x435f70`, not the console `exec` function at `0x441c60`. Ghidra identifies the former
  as `FUN_00435f70`; the distinctive object declaration error string at `0x71cf4c` is referenced at `0x43634d`
  (REA `ev_762a72453a185b3e03bcd42fe15dd1d3d443d249c477f60e2cc0ac5801c4cf30`,
  `ev_9e7b6cdf3a7e89b391dc509a266c0ab320442141cd8b6f446d38727fce89a6eb`,
  `ev_4c49b83d035d9a2998e472b3c4d2d88a77e3cfb1b2108a45242d8926e2155935`).
- Dispatch checks `0x52` at `0x436210` and indexes 83 handler addresses at `0x437790`; provisional raw addresses are
  in `work/t-021/handlers.provisional.json` (REA `ev_3dea1af6059cc2e8d4871a0a7b10b88b70d7f40e2f15fbe52ca6e4d076cb64ca`,
  `ev_061bf51b291dac8d2ee559de19d0e2d89384f3ae6adf77f9a1a61ab7189716e3`). These are not a frozen opcode table.
- Compared the first declaration handler with both stock `compiledEval.cc` and the corresponding compiler layouts.
  The declaration's argument list is variable length, so a decoder must parse that header and function body rather
  than treat the runtime jump as a fixed instruction length. Operand counts, bounds and remaining stock comparison
  remain unverified. No decoder or oracle exists yet; **FAIL (oracle not run)**. Next: derive each handler's IP
  advance from `ev_3dea1af6059cc2e8d4871a0a7b10b88b70d7f40e2f15fbe52ca6e4d076cb64ca`, including variable headers,
  and verify table/branch/string bounds against the reader before freezing.
- Completion command: lint and format passed; typecheck failed in the concurrent `tooling/rust-gate` workspace
  (`TS18003`, no `src` inputs), so the chained test did not run. pnpm also reported ignored `msgpackr-extract` build scripts.

### Attempt 2 (2026-10-30): PASS

- Derived each handler's `ip` advance from `objdump -M intel` of `0x435f70..0x437800` (static, `work/unpacked/botzin.patch.exe`)
  and checked it against REA's Ghidra assembly of the same function (`ev_52e55c6b7e935fc0ab94bf198565f19f3e885698fd0e593180951a19f8e6c1ab`,
  e.g. `0x4361a2 LEA ESI,[EDX+EDI+6]`). `work/t-021/derive.py` walks every path of all 83 handlers, so each advance is mechanical
  rather than read by eye; `work/t-021/gen_table.py` writes the frozen `tooling/dso-disasm/src/opcode-table.json`
  (sha256 `2a7c1c1f212c4d68f33b4a1f3ec08d9db7918ad95fe3a4495f46c43c387a17fe`).
- Result: the 83 handlers are the stock 83 opcodes in stock order (compare `compiler.h:8`). Operand-bearing: 0 `FUNC_DECL`
  (6 + argc), 1 (3), 4 and 5 (1), 6 to 12 (1, jump), 36, 37, 48, 65 to 69 (1), 70 and 71 (3), 74 (1). Everything else advances 0.
  Details, handler addresses and the table layout (`CodeBlock::read` at `0x4385a0`): `docs/research/scripts.md` "Opcode table".
- Tool: `tooling/dso-disasm` (`@botzin/dso-disasm`): reader, disassembler and `check`/`dump`/`table`. Own code from the stock
  layout only; the Age of Time decompiler was not used.
- First run passed except one strictness mistake of mine, not a table fault: ident offsets at or past the global string
  table size are loaded as `""` (`0x438879`), so they are legal. Fixed in the checker before freezing; the table did not change.
- Oracle (run by me, `work/t-021/oracle.txt`): `PASS 160/160 DSOs decode to EOF with every operand in range; 269876 instructions, 73/83 opcodes seen; table: 0 problems`.
  Ten opcodes never occur in the corpus (see research note); their 0-operand layout rests on their handlers.
- Completion command: see the mail note for the result; the task stays in `open/` for the orchestrator to move.

### Review: 2026-10-30, orchestrator (attempt 2)

- **Oracle:** PASS, re-run: `PASS 160/160 DSOs decode to EOF with every operand in range; 269876 instructions, 73/83
opcodes seen; table: 0 problems` (`pnpm --filter @botzin/dso-disasm start check work/scripts/embedded`). Oracle
  line unchanged. Table frozen: `tooling/dso-disasm/src/opcode-table.json` (sha256 recorded by the worker); a change
  to it is its own task. 10 opcodes never occur in the corpus; their 0-operand layout rests on the handlers only.
