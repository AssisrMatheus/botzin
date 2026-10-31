# T-001: Unpack botzin.gll

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** the dump loads in Ghidra via REA (`inspect-artifact`, `analyze`) with resolved imports, and its entry point matches the recorded OEP. Static only
- **Attempts:** 2/3

## Objective

Get an unpacked, analysable image of `botzin.gll` loaded in Ghidra.

## Done when

- [x] Packer identified: UPX-family stub (NRV2D), sections renamed `GLP0`/`GLP1`; `HYPOTHESIS` for stock UPX version (`research/unpacking.md`)
- [x] Unpacked dump with a rebuilt import table, in `work/unpacked/` (git-ignored): `botzin.patch.exe`, 235 imports in `.SCY`; verified by static re-decompression
- [x] Original entry point (OEP) address recorded: VA `0x6ab18e` (RVA `0x2ab18e`)
- [x] Ghidra analysis via the REA MCP server (ephemeral Ghidra 12.1.2 session; no saved project)

## Notes / evidence

Packed sections have entropy ≈ 7.92. Unpack by running the game under Wine with a debugger (x64dbg can run under Wine) or a memory dump at OEP. Never run the dump natively.

The 2026 community patch ships `vendor/Botzin!!!/Install/patch_install/botzin.patch.exe`, which looks like an unpacked `botzin.gll`: same PE timestamp, readable code and strings. A copy is at `work/bin/botzin.patch.exe`. Check it against this task's oracle before unpacking anything yourself (`research/engine-version.md`).

## Questions

- Answered in attempt 2: the Claude `re-analyst` subagent has the `rea` MCP tools; the independent OEP is the
  packed stub's final `JMP 0x006ab18e`. The Wine-based unpack is not needed.
- Open for the user: the candidate is the community patch's binary. The comparison with the 2007 file covers
  VA `0x401000..0xa0d66c` only and shows one 11-byte CRT patch; the tail `0xa11000..0xa13200` and `.rsrc` were not
  compared. Does that residual matter, or is a fully static rebuild of a clean PE wanted (`static_unpack.py` already
  yields the image)?

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** copied `work/bin/botzin.patch.exe` to `work/unpacked/botzin.patch.exe` (SHA-256
  `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`); requested the REA MCP session before
  static inspection. No target was launched.
- **Oracle:** REA `inspect-artifact` + `analyze` → FAIL to run; the candidate itself is unverified.
- **First output:** `MCP tool call requires approval, but approval policy is never` (from `binary_session`;
  there is no oracle output because inspection could not start).
- **Learned:** the REA MCP tools are registered but blocked by automatic approval; no independent OEP is recorded
  in this task or the engine-version research. CLI help via `npx rea-agents` produced no output and was stopped.
- **Next:** restore authorized REA access and establish an independent OEP, then run both static oracle commands;
  only consider the Wine-based unpack if the candidate actually fails.

### Attempt 2: 2026-10-30, re-analyst (Claude Sonnet, REA MCP)

- **Tried:** REA `binary_session`, then `open_binary` (provider ghidra) on `work/unpacked/botzin.patch.exe` and on a
  copy of the packed file `work/t-001/botzin.gll` (sha256 `f5390dd9dc9b503edc064319f2e292daef37ced5a644ea1b31f3ab427bed8de7`).
  Static only: `inspect_pe_imports`, `inspect_artifact`, `binary_overview`, `procedure_assembly`,
  `procedure_pseudo_code`, `resolve_containing_procedure`, plus `objdump -p/-h/-D` on copies. Then wrote
  `work/t-001/static_unpack.py`, a Python transliteration of the packed file's own decompressor stub (NRV2D + call
  filter), and compared its output with the candidate. Nothing was launched.
- **Oracle:** REA `inspect_artifact` + `analyze` (`binary_overview`, `inspect_pe_imports`) on the copy under
  `work/`, entry point equals the recorded OEP: **PASS**.
- **First output lines:**
  - `inspect_pe_imports`: `format: pe32, machine 332, import_directory rva 6378444 (0x6153cc) size 180`, coverage
    `complete`, `examined_dlls: 8, imports: 235`, imphash `41cb8f8a3e3a5d33308c0de751c0c93b`
    (`ev_db10a16878c6fe23a01ab060190a271f22ab9655aa01464925585813c9c8b03b`).
  - `binary_overview`: `image_base 0x400000`, segments `Headers, GLP0 0x401000, GLP1 0x8a8000, .rsrc 0xa14000,
.SCY 0xa15000`, `procedure_count 13069`, `string_count 23029`
    (`ev_48ed0ff043ad35eccc3164eb7378237266aadee0dd03c2bba5bca873d15ca07c`).
  - `procedure_pseudo_code 0x6ab18e`: `void entry(void) { ___security_init_cookie(); ___tmainCRTStartup(); return; }`
    (`ev_36d167e5…7c6e`); candidate header `AddressOfEntryPoint 002ab18e`.
  - Packed `procedure_assembly 0xa12f10`: begins `PUSHAD; MOV ESI, 0x8a8000`, ends `0xa130c4: JMP 0x006ab18e`
    (`ev_0efc6892…64de`). **OEP VA `0x6ab18e` = candidate entry, from two independent sources.**
- **Learned:** packer is a UPX-family stub (NRV2D, call filter `0x36`, 61,896 conversions, import blob at VA
  `0xa10000`). Static decompression gives `0x610005` bytes; vs the candidate's `0x610000` bytes only 940 differ:
  11 bytes at VA `0x6b3a55` (CRT `_IsNonwritableInCurrentImage`-shaped function forced to return 1) and the IAT
  `0xa0d66c..0xa0dbe7` (zeros vs resolved addresses). The candidate's 235 imports equal the stub blob's list
  slot for slot; the 23 WSOCK32 ordinals were resolved to names. The `.SCY` section suggests a Scylla dump
  (`HYPOTHESIS`). Not compared: candidate VA `0xa11000..0xa13200` and `.rsrc`. Full write-up: `research/unpacking.md`.
- **Next:** none for the oracle; orchestrator to move this task to `done/`, update `progress.md` and the glossary
  (OEP, UPX stub, Scylla/`.SCY`). Follow-ups: T-002 and later tasks may use `work/unpacked/botzin.patch.exe` as the
  analysis image; promote `static_unpack.py` to `tooling/` only if another packed binary needs it.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS. REA (ghidra) loads `work/unpacked/botzin.patch.exe` with 235 resolved imports; entry point VA
  `0x6ab18e` matches the OEP recovered independently from the packed stub's final `JMP` at VA `0xa130c4`. Oracle line
  unchanged. Residual (uncompared VA `0xa11000..0xa13200` and `.rsrc`, 11 patched CRT bytes at `0x6b3a55`) accepted
  as documented in `research/unpacking.md`; a clean rebuild from `static_unpack.py` becomes a task only if analysis
  hits that range.
