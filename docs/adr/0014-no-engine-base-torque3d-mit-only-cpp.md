# 0014. No engine base: Botzin's binary is the reference, and Torque 3D (MIT) is the only Torque C++ we may compile in

- **Status:** Accepted (2026-10-30, T-022 second independent review; see
  [Second review](#second-review-2026-10-30-t-022-pass)). Earlier: Proposed 2026-10-30; first review required
  changes; revised the same day.
- **Date:** 2026-10-30

## Context

Q2 asked which engine base the port builds on: Botzin's own TGE base, stock TGE 1.4, or Torque 3D (MIT). Since Q2 was
written, four things have changed.

- **ADR 0011 (Accepted) removed Torque from the MVP tick.** Decision 1: "No Torque C++ and no TorqueScript run in the
  MVP tick". Its revisit trigger lets one piece (collision or player movement) move behind `WorldQuery` onto Torque C++
  in the same module (ADR 0007), and it leaves "Torque's role outside the MVP tick (T-008, T-022)" undecided. This ADR
  decides that role.
- **INV-PLATFORM-002, owner clarification (T-044):** engine behaviour may be re-implemented in Rust compiled to
  WebAssembly; "Torque's own C++ is compiled in only where a piece cannot be reproduced".
- **The owner has no TGE SDK.** Owner, 2026-10-30 (`research/open-questions.md`, Q1): "no licensed SDK; use the
  closest available open-source version".
- **Q1 is settled as far as the evidence goes** (`research/engine-version.md`). Botzin's engine predates TGE 1.4. GarageGames'
  own 1.4 feature list (TDN "Torque 1.4 What's New": Unicode, `GuiTheoraCtrl`) names features Botzin lacks. Botzin
  matches the TGE 1.2 tree in 138 of its 146 assert paths, and 65 string literals found only in that tree, against 7
  generic names found only in 1.4. Whether it is 1.2 or 1.3 stays a `HYPOTHESIS`: no 1.3 source or change list is
  public.

The licensing facts that limit the choice (`research/engine-version.md`, "Open-source Torque"):

| Source                                                                                               | Licence                                                                                   | Relation to Botzin's engine                                                                                                       |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| TGE 1.2/1.3 (Botzin's base)                                                                          | Commercial GarageGames SDK; never open-sourced                                            | Its own base, but no source exists that we may use                                                                                |
| `vendor/Torque-Marble-Blast-Gold` (1.2), `vendor/tge14` (1.4)                                        | None stated; commercial SDK code                                                          | Closest trees; read-only references, copy nothing (`architecture/vendor.md`)                                                      |
| [Torque 3D](https://github.com/TorqueGameEngines/Torque3D) (v4.0.3, 2023; `development` active 2026) | MIT (`LICENSE.md`, "Copyright (c) 2012-2016 GarageGames, LLC"); MIT since 1.2, 2012-09-20 | Descends from TGE through TGEA (Torque Shader Engine); GFX layer, new collision and asset code. The closest _open-source_ version |
| [Torque 2D](https://github.com/TorqueGameEngines/Torque2D)                                           | MIT since 2.0, 2013-02-05                                                                 | 2D descendant (TGB/iTorque2D); shares the console and TorqueScript lineage, no 3D engine                                          |

## Decision

1. **The port has no engine base.** Every engine behaviour the game needs is rebuilt in Rust from Botzin's own
   binary, scripts and data (ADR 0001, ADR 0011), and each piece is proven by its trace oracle against the original
   running in Wine. Botzin's engine is labelled **"TGE, pre-1.4 (1.2/1.3 era)"**. Its 1.3 sub-label stays a
   `HYPOTHESIS` that no decision depends on.
2. **The two reference trees stay references.** `vendor/Torque-Marble-Blast-Gold` and `vendor/tge14` answer "is this
   stock Torque, and what did Botzin change?". They are never compiled in, copied or translated.
3. **Torque 3D (MIT) is the only Torque C++ that may be compiled into the module, and only unmodified.** This
   ADR sets the rules; it names no piece. Rules:
   - **Trigger, the same for every piece, MVP or not (ADR 0011's revisit test).** A parity task for that piece is
     blocked after 3 attempts, a `re-architect` confirms that a Rust rewrite cannot pass, and **a new ADR names the
     piece**. Without that ADR, nothing from Torque 3D is compiled in.
   - **Unmodified files only.** Each compiled file is byte-identical to the pinned tag. Torque 3D is not presumed to
     match Botzin: two product lines and about twenty years separate TGE 1.2/1.3 (about 2003–2004) from `v4.0.3`
     (2023). Every Botzin delta is code we write, so it is Rust on our side of the seam (ADR 0011, Alternatives,
     row "INV-DATA-001, INV-STRUCTURE-005"): it adjusts the piece's inputs and outputs. If the piece cannot pass its
     trace oracle unmodified with Rust around it, or cannot compile for WebAssembly unmodified, it stays in Rust.
   - **Build glue lives under `packages/`, never `vendor/`** (INV-STRUCTURE-003; `architecture/vendor.md`: nothing
     under `vendor/` is edited). Glue means the file list, compiler flags and defines, written in Rust (`build.rs`)
     where it is code. Platform functions that the piece calls are Rust `extern "C"` exports in that workspace.
   - **Per-file licence check.** The MIT licence covers GarageGames' engine code, not the whole tree. GitHub reports
     the repository licence as `NOASSERTION`, and `Engine/lib/` bundles third-party code under its own licences
     (`openal-soft` is LGPL; also `curl`, `sdl`, `bullet`, `assimp`, `opcode`, `recast` and others). The piece's task
     lists every file it compiles, including transitive `Engine/lib/` dependencies, each with its licence. Only MIT
     or equally permissive files (BSD, zlib, Apache-2.0, Boost) are compiled in. Copyleft and unknown-licence files
     are excluded, and if the piece needs one, it stays in Rust. Every licence notice ships with the build.
   - One piece at a time, behind a Rust seam (`WorldQuery` or equivalent), linked into the one module of ADR 0007
     Decision 3, called as a step function. No Torque main loop, no TorqueScript interpreter in the tick.
   - Pinned to a tagged Torque 3D release, cloned under `vendor/` with a row in `architecture/vendor.md` (source URL,
     tag, licence per the check above). The piece has to pass the same trace oracle a Rust rewrite would.
   - Torque 2D (MIT) may be read as a reference for its Emscripten platform layer. Its code is not compiled in unless
     a later ADR names the piece, under the same rules.
4. **The C++ toolchain is chosen by the first piece's spike (T-008, rescoped).** The spike weighs Emscripten
   against `wasm32-wasip1` with wasi-sdk and `wasm-ld`, with ADR 0007's one-module rule as the constraint. No
   existing WebAssembly port of TGE or Torque 3D was found (Q3), so the spike starts from Torque 3D's source.

## Why

| Alternative                                                  | Why it lost                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Port Botzin's own TGE 1.2/1.3 source as the base             | No such source is available to us: the owner has none, and none is public (GitHub search; TDN and GarageGames docs mirrors; Wayback holds only a 2002 changelist snapshot). Recreating it from the binary _is_ the Rust rewrite of Decision 1                                                                                                                            |
| Build on `vendor/tge14` or `vendor/Torque-Marble-Blast-Gold` | No licence; commercial SDK code. `vendor.md` says "copy nothing". Shipping it would need GarageGames' successor's licence, which nobody holds                                                                                                                                                                                                                            |
| Torque 3D as the whole engine base (renderer, sim, script)   | Contradicts ADR 0011 Decision 1 (no Torque C++ or TorqueScript in the MVP tick) and ADR 0002/INV-PLATFORM-003 (three.js WebGPU renders; WebAssembly never renders). Its GFX layer, the original attraction in Q2, has no use in a port where WASM never renders. Its file formats and behaviour differ from TGE 1.2/1.3, so fidelity would still come from Botzin's code |
| Torque 2D as a base                                          | 2D only; no DTS, interiors, terrain or `Player`. Its Emscripten port shows a Torque console runs in a browser, but that is not the piece we lack                                                                                                                                                                                                                         |
| Re-decide after T-002 pins 1.2 vs 1.3                        | The label changes no outcome. Neither 1.2 nor 1.3 source is usable, and each ported function is compared with both reference trees anyway                                                                                                                                                                                                                                |
| Defer Q2 again (T-022 triage)                                | The owner's Q1 answer removes the open input (a licensed SDK). The remaining question, which C++ is legal, can be answered now                                                                                                                                                                                                                                           |

## Consequences

- Q2 closes when this ADR is Accepted. T-022's work becomes that independent review. T-022 no longer depends on
  T-008 or T-002, because no base has to run for this decision.
- T-008 stays deferred behind ADR 0011's revisit trigger. When it resumes, its spike is "one named Torque 3D piece
  behind a Rust seam in one module", not `echo("hello")` from a headless engine.
- T-002 is off every decision path. It stays open only as a dating exercise, if a 1.3 change list turns up.
- Easier: no unlicensed code can enter a build; one source of legal C++ to vet.
- Harder: wherever Torque 3D drifted from Botzin's version, the delta has to be expressible in Rust around an
  unmodified piece, or the piece stays in Rust. That drift is unmeasured, so budget for it in the piece's task. The
  per-file licence list is extra work for each piece.
- Must stay true: the reference trees are never compiled; every Torque 3D file in a build is byte-identical to the
  pinned tag and is MIT or equally permissive; build glue lives under `packages/`; each piece has its own ADR;
  every licence notice ships with the build.

## Invariants

Checked: INV-PLATFORM-002 (Rust in WebAssembly meets it; Torque C++ only where a piece cannot be reproduced, which is
Decision 3), INV-PLATFORM-003 (no Torque rendering), INV-PLATFORM-005 (the toolchain spike must run on Windows,
Linux and macOS), INV-STRUCTURE-005 (its own words: "Engine code kept from Torque stays in its own language and is
compiled to WebAssembly", read with INV-PLATFORM-002's clarification that Torque C++ is compiled in only where a
piece cannot be reproduced. That reading covers only **unmodified** Torque 3D files. Every Botzin delta and all glue
are code we write, so they are Rust, as ADR 0011 reads the same invariant), INV-STRUCTURE-003 (glue in `packages/`), INV-ORIGINALS-001/-002 (nothing from the
original or the reference trees is copied or shipped). No invariant is changed.

## Review (2026-10-30, T-022): changes required

Independent `re-architect` review; the reviewer did not write this ADR. Decisions 1, 2 and 4 and the rejected
alternatives are sound. The verdict is not Accepted until items 1 to 4 below are fixed; item 1 may need the owner.

Web claims checked 2026-10-30 (`gh api repos/TorqueGameEngines/Torque3D`, Wikipedia "Torque (game engine)"):
`LICENSE.md` is the MIT text, "Copyright (c) 2012-2016 GarageGames, LLC"; Torque 3D 1.2 went MIT on 2012-09-20;
the latest tag and release is `v4.0.3` (2023-02-07); `development` was last committed 2026-09-26; Torque 2D's
`LICENSE.md` is MIT, open-sourced 2013-02-05; the lineage TGE → TGEA (formerly Torque Shader Engine) → Torque 3D is
correct. All correct.

Required changes:

1. **C++ behaviour patches conflict with ADR 0011's reading of INV-STRUCTURE-005.** Decision 3 says a failing Torque
   3D piece "is patched to Botzin's behaviour from Botzin's decompiled code". ADR 0011 (Accepted), Alternatives
   table, row "INV-DATA-001, INV-STRUCTURE-005": "reconstructed engine deltas are 'code we write', so Rust anyway".
   A Botzin delta written into Torque 3D C++ is code we write, in C++. Either (a) drop the C++ patch path: Botzin
   deltas live in Rust on our side of the seam, or the piece stays in Rust; or (b) ask the owner whether edits to
   vendored Torque 3D C++ count as "engine code kept from Torque" (INV-STRUCTURE-005, bullet 3) or as new code, and
   cite the answer. Build-only portability edits (to compile for WebAssembly) need the same answer. Do not resolve
   this by assumption (`invariants/index.md`).
2. **Where patches live.** "Every Torque 3D file in a build is from the pinned tag or a cited patch of it" must say
   that any permitted patch lives in our own workspace under `packages/` (INV-STRUCTURE-003), never under `vendor/`
   (`architecture/vendor.md`: "Nothing under `vendor/` is edited. … Patches we need live in our own workspaces").
3. **The second trigger is not checkable.** "When a post-MVP goal needs a piece that a Rust rewrite cannot
   reproduce" has no PASS/FAIL test. Use ADR 0011's test for every piece, MVP or not: a parity task for that piece
   is blocked after 3 attempts, a `re-architect` confirms a Rust rewrite cannot pass, and **a new ADR names the
   piece** (this ADR sets the rules only; say so, as Decision 3 already does for Torque 2D).
4. **MIT covers the engine, not the whole tree.** `v4.0.3` bundles third-party libraries under `Engine/lib/`
   (`openal-soft`, `curl`, `sdl`, `bullet`, `assimp`, `opcode`, `recast`, …) with their own licences; `openal-soft`
   is LGPL. GitHub reports the repository licence as `NOASSERTION`. Add to Decision 3: the piece's task lists every
   file it compiles, including transitive `Engine/lib/` dependencies, with each file's licence; only MIT or
   equally permissive files are compiled in, and every notice ships with the build.

Minor (fix while editing):

- Invariants section: base the INV-STRUCTURE-005 reading on the invariant's own words, "Engine code kept from Torque
  stays in its own language and is compiled to WebAssembly", together with INV-PLATFORM-002's clarification, not on
  "not new app code". That reading is acceptable for **unmodified** Torque 3D files; modified ones fall under item 1.
- "Ten years and two forks away": TGE 1.2/1.3 (about 2003–2004) to `v4.0.3` (2023) is nearly twenty years. Say "two
  product lines and about twenty years".

### Revision (2026-10-30, ADR author): items 1–4 and minor applied; awaiting a fresh reviewer

1. Option (a) taken: the C++ patch path is dropped. Only unmodified files are compiled. Botzin deltas are Rust around
   the seam, or the piece stays in Rust. No owner question is needed.
2. Build glue lives under `packages/`, never `vendor/`. Platform functions are Rust `extern "C"` exports.
3. The post-MVP trigger is replaced by ADR 0011's test for every piece. A new ADR names each piece.
4. Each piece's task gets a per-file licence list including `Engine/lib/`; only permissive files are compiled in.
   Copyleft (for example LGPL `openal-soft`) and unknown-licence files are excluded.

Minor: the Invariants section now cites INV-STRUCTURE-005's own words for unmodified files; "about twenty years"
replaces "ten years".

## Second review (2026-10-30, T-022): PASS

Independent `re-architect`; wrote neither this ADR nor the first review. Read: this ADR, T-022, ADR 0011,
`invariants/index.md`, INV-PLATFORM-002, INV-STRUCTURE-003/-005, `architecture/vendor.md`.

- **Item 1, met.** Decision 3 compiles only byte-identical files from the pinned tag; every Botzin delta is Rust
  around the seam, or the piece stays in Rust. This matches ADR 0011, Alternatives, row "INV-DATA-001,
  INV-STRUCTURE-005" ("reconstructed engine deltas are 'code we write', so Rust anyway"). INV-STRUCTURE-005 bullet 3
  ("Engine code kept from Torque stays in its own language") covers unmodified files only, so no owner question is
  needed.
- **Item 2, met.** Glue (file list, flags, defines, `build.rs`, `extern "C"` platform exports) lives under
  `packages/` (INV-STRUCTURE-003); nothing under `vendor/` is edited (`architecture/vendor.md`, Rules).
- **Item 3, met.** The trigger is ADR 0011's revisit test, worded the same (blocked after 3 attempts,
  `re-architect` confirms, new ADR), applied to every piece, and this ADR names no piece. It does not widen ADR
  0011: 0011 left "Torque's role outside the MVP tick" undecided, and inside the MVP tick its own trigger still
  governs.
- **Item 4, met.** Per-file licence list including transitive `Engine/lib/` files; only MIT or equally permissive
  files; copyleft and unknown excluded; notices ship.
- **Minor items, met.** The Invariants section cites INV-STRUCTURE-005's own words; "about twenty years" is used.
- **Invariants.** No conflict with INV-PLATFORM-002/-003/-005, INV-STRUCTURE-003/-005 or INV-ORIGINALS-001/-002;
  none is changed.

Follow-ups (not blocking): Q2 in `research/open-questions.md` can now be closed with a pointer here; T-008's task
file should carry the rescope in Consequences. When a piece ADR is written, it says how the build obtains the pinned
Torque 3D tag outside the git-ignored `vendor/` clone (for example a pinned fetch in `build.rs`), so a clean checkout
builds on all three OSes (INV-PLATFORM-005).
