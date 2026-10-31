# T-020: Wine DSO compile harness

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** a probe `.cs` run through the harness compiles to a version-33 `.cs.dso` written by Botzin's own engine in Wine, and two runs produce byte-identical output; if `exec` writes no file, the harness reports `NO-DSO` and the task records it (that is a valid result, and T-003 switches to its fallback T-021)
- **Attempts:** 1/3
- **Depends on:** T-001

## Objective

A repeatable tool under `tooling/` that compiles a given `.cs` with the original engine's compiler, to serve as T-003's oracle (built by a worker other than T-003's).

## Notes / evidence

From the T-002/T-003 oracle review (`docs/mail/T-003.md`): the compiler is in the binary (`FUN_0043bb40`, `compiler.cc` asserts); stock `compile()` was removed, so the route is `exec`. Copy the patched install into `work/` (INV-ORIGINALS-001); run only inside the Wine prefix (INV-ORIGINALS-004), headless if possible (e.g. a virtual X server). No loose `.dso` exists in the prefix yet.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Claude Sonnet)

- **Tried:** static read of the engine's `exec` (objdump on `work/unpacked/botzin.patch.exe`, REA Ghidra for strings and
  xrefs), then a TypeScript harness `tooling/dso-compile` (`@botzin/dso-compile`) that copies the patched install to
  `work/t-020/game`, runs it under Wine + Xvfb (direct on Windows, INV-ORIGINALS-004), kills Wine after each run, and
  collects `.dso` files. Many hooks were tried by hand first: `-prefs` (journal, `noCalls`: declarations skipped), a loose
  `base/client/canvas.cs` with an mtime of 2099 (the embedded `.dso` still won), `$Server::Dedicated=1` through `-prefs` plus
  a loose `player.cs` (that file is embedded too). Detail: `docs/research/scripts.md`, "Compile harness".
- **Oracle:** `pnpm --filter @botzin/dso-compile start compile work/t-020/probe.cs` -> **NO-DSO** (a valid result).
- **First output line:** `NO-DSO: the engine ran work/t-020/probe.cs 2 times and wrote no .dso; its exec has no compile branch (static evidence below)`
- **Learned:** Botzin's `exec` (VA `0x441c60..0x442093`) has no compile branch: no `"Compiling %s..."` string anywhere in the image,
  no `compileDir`/`compile` console function, no `compareFileTimes` call (an existing v33 `.dso` always wins), and
  `FUN_0043bb40` has no caller except its own link thunk, which nothing calls. `isSecureBuild()` is `mov al,1; ret` at `0x495d60`, so
  `-compileall`, `-mod`, `-game`, `-console` are disabled in `main.cs`. T-003's oracle moves to its fallback T-021.
  Not shown at runtime: a non-journal `exec` of a loose `.cs` (no hook was found because every `exec` site that runs script
  with calls has an embedded `.dso`); that part rests on the disassembly.
- **Next:** T-003 / T-021 (own compiler from a frozen opcode table). Reopen only if a runtime hook for a plain `exec` turns up.

### Review: 2026-10-30, orchestrator

- **Oracle:** NO-DSO (a valid result per the Oracle line), re-run: `NO-DSO: the engine ran work/t-020/probe.cs 2 times
and wrote no .dso; its exec has no compile branch (static evidence below)`. No Wine or Xvfb process left behind.
  Oracle line unchanged. T-003 switches to its fallback; T-021 is now runnable.
