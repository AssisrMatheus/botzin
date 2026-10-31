# T-053: Harden `trace-capture verify` and the recorder; re-verify golden-1 without a launch

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** (1) `cargo test --manifest-path tooling/trace-capture/Cargo.toml --test review_fixtures -- --include-ignored`
  PASSes (T-052's fixtures: `base/` passes, every defect row fails with its named check); (2) `trace-capture amend
work/traces/t-042-golden-1 work/traces/t-042-golden-1a` derives the missing records from the stored `gdb.log` and
  leaves the source untouched (SHA-256 of every file in `t-042-golden-1/` identical before and after, listed in the
  attempt log); (3) `trace-capture verify work/traces/t-042-golden-1a` (relative path) prints PASS on all checks, and
  every legacy limitation it accepts is a printed `caveat` line; (4) `pnpm --filter @botzin/rust-gate start negative
tooling/trace-capture` PASS. No game launch
- **Attempts:** 1/3
- **Depends on:** T-052 (oracle; may run in parallel, but T-053 is only checked once T-052 is done)
- **Writes:** `tooling/trace-capture/src/**`, `tooling/trace-capture/tests/` except `fixtures/review/**` and
  `review_fixtures.rs` (T-052's, read-only here), `tooling/index.md`, `work/traces/t-042-golden-1a/`, `work/t-053/`,
  this task file. Never `work/traces/t-042-golden-1/`

## Objective

Close T-042: make `verify` check what the oracle claims, and recover the missing records of golden-1 from its own
`gdb.log`, so the trace counts as golden evidence without a second launch.

## Done when

- [x] Static (REA, `--provider ghidra`, the unpacked copy under `work/`): the instruction that writes the projectile's
      `+0x784..+0x79b` fields on the creation path (`HYPOTHESIS` initial position/velocity), cited `bin:0x…`, evidence in
      `work/t-053/static.json`. If none is found, say so; the launch stays a `caveat`
- [x] `amend` (reads `gdb.log`, `run.txt`, `shot-*.txt`): numeric write tick; `effect` records for the injected
      `Con::evaluate` (per server player: `SingleCannon.equipPlayer`, `mountImage(SingleCannonImage, 0)`, `script:`
      citations, reply `$1 = 30687360`); `exe_origin` (T-001 unpacked dump, derivation and retail hash); `object`
      records for every projectile ticked in each shot window with its class (golden-1 companions: `ghost
(stack-frame match, flags unread)` from the ESP of flag-read player ticks in the same log, printed as a caveat);
      `launch` from the `+0x784` words at the cited writer, cross-checked against aim, power, `muzzleVelocity` and
      `velInheritFactor`
- [x] `verify` implements every check in T-052's MANIFEST and `--scenario <file>` (min flight ticks, damage to a
      non-shooter bot, distinct pitches, kill), for T-054
- [x] Recorder, for the next capture: reads `+0x40` of every ticked object; breaks at the creation-path writer for the
      launch; writes a numeric tick for every write and `effect` records for every injected script; reads bots at the
      turn start, not the first player tick after the fire path
- [x] `tooling/index.md` updated; the README in `t-042-golden-1a/` says "unmodified unpacked dump" and lists caveats;
      task-completion line PASS

## Notes / evidence

Gap analysis and per-gap approach: `docs/tasks/blocked/T-042-wine-trace-capture.md` "Re-architect decision". Review:
`work/t-042/verify-review.md`. Shot-1 companion `0x422d880` ticks at ESP `0xd1f9c8`; server `0x422cd10` at `0xd1fa30`;
player tick `0x40b55f` reads `0x2` for `0x485f630` at `0xd1f9c8` and `0x100` for `0x4297c50` at `0xd1fa30`
(`work/traces/t-042-golden-1/gdb.log` around line 102600). Known defect: `verify` only works with an absolute path.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** (1) Static, REA `--provider ghidra` on `work/unpacked/botzin.patch.exe`: `Projectile::onAdd` is `0x4b2fc0` (strings
  `projectile.cc`, `Projectile::onAdd: mSourceObject`); it ends by copying `+0x764..+0x778` into `+0x784..+0x798`
  (`bin:0x4b3389, 0x4b3395, 0x4b339b, 0x4b33a9, 0x4b33b1, 0x4b33b4`), no branch around them, so the writer is found; break at
  `0x4b33b7` (ECX = this + 0x790). `ProjectileData` addField offsets: `velInheritFactor` `+0x34c` (call `0x4b28b3`), `muzzleVelocity`
  `+0x350` (call `0x4b28f7`); `setDamageLevel` reads the disabled flag as a byte (`bin:0x4c29f7 cmp byte [eax+0x308]`). Evidence:
  `work/t-053/static.json` (the T-052 fixtures invent `0x4b4c20+0x784`/`+0x34c`/`+0x350`; the real writer and the swapped offsets
  are above). (2) `verify` rewritten (`verify.rs`, `flight.rs`, `scenario.rs`): write fields and numeric tick, `effect` coverage of
  `Con::evaluate` writes, `exe_origin`, `shooter`, `object`/`ticked` classification and one server object, `launch` citation and
  velocity cross-check, finite floats, `+0x40` and `+0x764` tick citations, flight of at least 2 ticks, `disabled` width, damage
  `before` chain and clamp, `--scenario <golden-2 | file>` as fifth check, `caveat` lines, relative paths via `INIT_CWD`.
  (3) `amend` (`amend.rs`, `gdblog.rs`): replays the 14 736 stops of `gdb.log`, asserts every read's address against the
  decompilation, compares each old record with the transcript, then writes `work/traces/t-042-golden-1a/`. (4) Recorder
  (`recorder.rs`, `capture.rs`, `gdb.rs`, `addr.rs`): `+0x40`/counter of every ticked object with `object`/`ticked` records,
  launch read at `bin:0x4b33b7`, `muzzleVelocity`/`velInheritFactor` read, bots read after the previous shot closed (`bots_read`),
  numeric write tick from a heartbeat sweep clock, `--equip-effect` and `--exe-origin` options. Not exercised against the live game
  (no launch): unit tests on a simulated debuggee only.
- **Oracle:** PASS. `cargo test ... --test review_fixtures -- --include-ignored`: 23 passed (base, `base_satisfies_scenario`, 20
  defect rows, `manifest_matches_diffs`). `trace-capture amend work/traces/t-042-golden-1 work/traces/t-042-golden-1a`: "amended 3 shots
  from 14736 stops". `trace-capture verify work/traces/t-042-golden-1a` (relative path, also through `pnpm --filter @botzin/trace-capture
start verify`) prints `PASS 1 provenance`, `PASS 2 shots`, `PASS 3 trajectory`, `PASS 4 damage`, 12 `caveat` lines, `PASS`
  (the original `work/traces/t-042-golden-1` now FAILs it, as intended). `rust-gate negative tooling/trace-capture`: PASS 9/9.
  Task-completion line: exit 0.
- **SHA-256 of `work/traces/t-042-golden-1/` before and after `amend` (identical; `work/t-053/golden-1.sha256.before`):**
  ```text
  e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  capture.stderr
  6abe75bf8c0477bf2a82f2810cd2de976612da5f1b598b05ff097adcdcf8b18b  capture.stdout
  e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  equip-now
  4747f4ae3c8ed401dea36c3f2dff3cc2550e4f418616f2946fb6a7d144b9fee7  gdb.log
  e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  input.log
  40333408b6ceb9902e2645cd723e62c5ec84b9abd8692ef9e8cb0c75431627d0  input-notes.txt
  298dd16016db960ee4c5f7519901e6f06a7e0c652225898fcde59090290af5da  progress.txt
  fd2850ff6cd2d2f723c5be5ee3bd4d130116f43e64c8b74b6590a8f9cd924dcd  proxy-error.log
  e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  proxy.log
  e52f4b9823ed0650103fa486a622767ee9defcd30bfaea459bd067104fe2c9ed  README.md
  bb230f0d02dc98ef832879add1c3b7f74158dd85773f9f712f35d213d67cb0e7  run.txt
  0f0e4a160e47922ea9298365ed1ba7b0ba2b843b59da4fd24f339aa43c63b579  scripts/input.sh
  43f1e38437d571f27be283a92d83c5c0c55e864bf12ed05c5ada3cc8e2b46c78  scripts/launch.sh
  bf7c42483c80c4361007acd318925b9525c2212787405680c5495e9529e29a46  shot-1.txt
  ba4ae9703bed4c0d5493b123f125c9c8f819681d64f4bf81dda1ab2a4984a1ab  shot-2.txt
  8fe8b20ea89e1ac469b9ae001a5d3167b1bf44ffd83476e1dfaceb4fd4e95c3a  shot-3.txt
  ```
- **Learned:** the amendment is a real replay: it failed on nothing, but it asserts the 7 fire-path reads, the bot, tick, impact and
  damage reads against `addr.rs`, which also confirms those offsets. The retail file `exe_origin` names is the packed `botzin.gll`
  (`f5390dd9…8de7`), the file the dump derives from, not `botzin.exe` (`9f62dda0…a329`, the 489 984-byte launcher T-052 assumed).
  Window rule: a shot ends at the first player tick after its dispatch, so shot 1 lists its companion (1 tick) and shot 2's companion
  (16 ticks, first tick after the window) is not listed; after the dispatch the server object keeps ticking 14 more times in shot 1.
  The `disabled` word was read as 4 bytes; the engine reads a byte. Limits left as printed caveats: ghost by stack frame (first
  counter unread), `velInheritFactor` 0.3 with no shooter velocity, bots read after the fire path, write tick is a sweep count.
- **Next:** orchestrator reviews and closes T-042 (cite T-053) and moves this task; T-054 uses the hardened recorder (`--equip-effect`,
  `--exe-origin`, `--scenario golden-2`). The recorder is untested against the live game: T-054's launch is its first live run.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `review_fixtures -- --include-ignored` 23 passed; `trace-capture verify
work/traces/t-042-golden-1a` → `PASS 1 provenance`, `PASS 2 shots`, `PASS 3 trajectory`, `PASS 4 damage`, `PASS`
  (with caveat lines); originals unchanged (`sha256sum -c work/t-042/golden-1.sha256`: all OK); no T-052 fixture,
  MANIFEST or `review_fixtures.rs` file modified after T-052 closed. No game launch.
