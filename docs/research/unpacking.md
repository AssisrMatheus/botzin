# Unpacking `botzin.gll` (2026-10-30)

> **Status:** Built. Static evidence only; nothing was run.

## Verdict

`work/unpacked/botzin.patch.exe` (copy of `vendor/Botzin!!!/Install/patch_install/botzin.patch.exe`, sha256
`18a1eb2e…e46b`) **is a usable unpacked image of `botzin.gll`** for static analysis. A second, independent
decompression of the packed file reproduces it byte for byte except for 11 bytes of CRT code and the import
address table (below). The task's oracle passes (`tasks/open/T-001-unpack-botzin-gll.md`, attempt 2).

## Packer

- **UPX-family compressor, sections renamed.** Packed `botzin.gll` (sha256 `f5390dd9…8de7`, copy at
  `work/t-001/botzin.gll`) has one virtual section `GLP0` (VA `0x401000`, VSize `0x4a7000`, no file data) and one
  compressed section `GLP1` (VA `0x8a8000`, file `0x400`, `0x16b200` bytes), which is the classic UPX0/UPX1 layout.
  Entry RVA `0x612f10` (VA `0xa12f10`) is the stub, in the tail of `GLP1`; file offset `0x16b310` starts
  `60 be 00 80 8a 00 8d be 00 90 b5 ff 57 83 cd ff eb 10`, i.e. `pushad; mov esi,0x8a8000; lea edi,[esi-0x4a7000];
push edi; or ebp,-1; jmp …`, the UPX i386 stub prologue (REA `procedure_assembly 0xa12f10`,
  `ev_0efc6892…64de`).
- Packed imports are the UPX set: `KERNEL32` `LoadLibraryA`, `GetProcAddress`, `VirtualProtect`, `ExitProcess`, plus
  one import each from the other 7 DLLs (REA `inspect_pe_imports`, `ev_a8a1981a…9107`).
- The decompressor is the **NRV2D** variant (offset/length bit layout read off the stub disassembly), followed by a
  CALL/JMP (`E8`/`E9`) filter with marker byte `0x36` and a count of `0xf1c8` (61,896) calls, then an import
  rebuild loop over a compact name blob at VA `0xa10000`, then `JMP 0x006ab18e`.
- `HYPOTHESIS`: stock UPX (version not identified; the `UPX!` header is not found by `strings`, so the section
  names and header marker were probably edited). `GLP0`/`GLP1` therefore name a UPX build with renamed sections,
  not a separate commercial packer.

## The original entry point

The stub's last instruction is `JMP 0x006ab18e` at VA `0xa130c4`, after `popad` and the stack-clearing loop
(REA `procedure_assembly 0xa12f10`, same evidence). **OEP = VA `0x6ab18e` (RVA `0x2ab18e`).** The candidate's PE header
has `AddressOfEntryPoint = 0x2ab18e` (`objdump -p`), the same address. REA decompiles it as
`entry() { ___security_init_cookie(); ___tmainCRTStartup(); }` (`procedure_pseudo_code 0x6ab18e`,
`ev_36d167e5…7c6e`), which is MSVC 8 CRT start-up and matches the linker 8.0 stamp. The two values come from
different files (the packed stub's jump operand, and the dump's header), so this is an independent match.

## Byte-level cross-check (static decompression)

`work/t-001/static_unpack.py` re-implements the stub's NRV2D decompressor and filter in Python from the
disassembly. It reads the copy of the packed file and executes nothing. Result:

- Output is `0x610005` bytes for VA `0x401000`; it consumes `0x16af02` of the `0x16b200` source bytes and stops on
  the stub's end marker (`xor eax,-1` giving 0). The filter converts exactly `0xf1c8` calls, matching the stub's counter.
- Compared with the candidate's image (`0x610000` bytes from file offset `0x400`, VA `0x401000..0xa11000`),
  `work/t-001/cmp.py` finds **940 differing bytes in 9 runs and no others**:

| Where                   | Bytes | Static decompression                                  | Candidate                             | Reading                           |
| ----------------------- | ----- | ----------------------------------------------------- | ------------------------------------- | --------------------------------- |
| VA `0x6b3a55..0x6b3a5f` | 11    | `mov eax,[eax+0x24]; shr eax,31; not eax; and eax,1`  | `mov eax,1; nop ×6`                   | patched CRT check (below)         |
| VA `0xa0d66c..0xa0dbe7` | 929   | zeros (IAT slots before the stub's loader fills them) | resolved API addresses (4 bytes each) | IAT as dumped from a live process |

- The 11-byte change is in `FUN_006b39f0` (REA `resolve_containing_procedure`, `ev_6014c222…3ca9`), which has the
  shape of MSVC's `_IsNonwritableInCurrentImage`: `_ValidateImageBase`, `_FindPESection`, then the section
  `Characteristics` high bit (`IMAGE_SCN_MEM_WRITE`) inverted. The dump forces it to return 1, which the new section
  flags would otherwise break. This is CRT, not game code (inferred from the code shape; no CRT source compared).
- Code and data from VA `0x401000` to `0xa0d66c` are therefore identical to what the stub would produce, with
  one CRT patch. The candidate's last `0x2200` bytes (VA `0xa11000..0xa13200`, stub and leftover area) were not compared.

## Imports

- The packed file has no usable import table. The stub's blob at VA `0xa10000` lists 235 imports from 8 DLLs; names
  follow a flag byte, WSOCK32 is imported by **ordinal**.
- The candidate carries a new import directory in section `.SCY` (RVA `0x6153cc`, `0xb4` bytes). REA
  `inspect_pe_imports` resolves **235 imports from 8 DLLs, coverage complete** (`ev_db10a168…b03b`;
  ADVAPI32, AVIFIL32, gdi32, kernel32, msvfw32, user32, winmm, WSOCK32; imphash `41cb8f8a3e3a5d33308c0de751c0c93b`).
- `work/t-001/imports_xcheck.py` decodes the stub's blob statically and compares it with the candidate's directory:
  same 235 IAT slots, same DLLs; 212 names are equal and the other 23 are all WSOCK32 ordinals that the dump resolved
  to names (ordinal 108 `WSACancelAsyncRequest`, 111 `WSAGetLastError`, 52 `gethostbyname`, …). These are the standard
  winsock ordinals, so the rebuild is correct.
- The `.SCY` section name matches the one Scylla adds when it rebuilds imports (`HYPOTHESIS`: the community
  patch maker dumped the game with a Scylla-based dumper). The header is also rewritten: `SizeOfHeaders` `0x400`
  against `0x1000`, `SizeOfImage` `0x617000` against `0x615000`, `.rsrc` kept (REA `inspect_artifact`/`objdump -h`).

## What it is good for, and what it is not

- Good for: Ghidra/REA analysis. Ghidra 12.1.2 loads it at image base `0x400000` with 13,069 procedures and 23,029
  strings against 9 and 22 for the packed file (REA `binary_overview`, `ev_48ed0ff0…a07c` and `ev_0e990fd7…e619`).
- Not a runnable build to rely on (never run outside Wine on a non-Windows host, [analysis safety rules](../architecture/reverse-engineering.md#safety)). Its IAT holds addresses from the dumping
  process. Its section flags differ from the original (the CRT check above compensates).
- It is the community patch's binary. The comparison covers VA `0x401000..0xa0d66c` against the 2007 packed file and
  shows no other change in that range, so the patch did not alter game code or data there beyond the CRT check.
  `HYPOTHESIS`: a server-address patch lives elsewhere (for example in the unchecked tail or in files), which this
  comparison would not see; none exists in the compared range.

## Reproduce

```sh
python3 -I work/t-001/static_unpack.py work/t-001/botzin.gll work/t-001/unpacked_static.bin
python3 -I work/t-001/cmp.py
python3 -I work/t-001/imports_xcheck.py
```

The scripts are scratch (git-ignored `work/`); `static_unpack.py` is worth promoting to `tooling/` if a second
packed binary shows up (`botzin.exe` and `botzin.gau` are Delphi and packed differently).
