# T-022: ADR — which engine base to port (Q2)

- **Goal:** G3
- **Agent:** re-architect
- **Oracle:** T-008's `echo("hello");` browser test passes on the base the ADR chooses, and the ADR is Accepted after an independent agent review (`adr/index.md`)
- **Attempts:** 1/3
- **Depends on:** T-008, T-002 (Q1 answer), T-023

## Objective

Decide Q2: Botzin's own TGE 1.2/1.3 base, stock 1.4, or Torque 3D (MIT), for the WASM build (ADR 0003), weighing fidelity, licence and the WebGPU split.

## Questions

## Attempt log

### Revision: 2026-10-30, re-architect (ADR author)

- **Changed in ADR 0014:** all 4 required items and the minor items are applied. (1) The C++ patch path is dropped:
  only unmodified Torque 3D files are compiled, and Botzin deltas are Rust around the seam or the piece stays Rust.
  (2) Glue lives under `packages/`, never `vendor/`. (3) ADR 0011's revisit test applies to every piece, and a new
  ADR names each piece. (4) A per-file licence list, including `Engine/lib/`, is required; only permissive files
  are compiled in. Details are in the ADR's "Revision" note.
- **Status:** Proposed. **Next:** a fresh `re-architect` that wrote neither the ADR nor the first review re-runs the
  oracle. Q2 stays open until the ADR is Accepted.

- 1 (2026-10-30): ADR 0014 written (Proposed); independent review FAIL, changes required (see Review below).

## Notes

- 2026-10-30: INV-STRUCTURE-005 (TypeScript is only the shell; new app code is Rust). The engine base must link
  with Rust game code; see T-023.
- 2026-10-30, ADR 0007 review: WebAssembly never renders (INV-PLATFORM-003), so Torque may not need Emscripten. Weigh a
  one-module `wasm32-wasip1` Rust + wasi-sdk C++ build linked with `wasm-ld` beside Emscripten.

## Triage (2026-10-30, re-architect)

**Decision: defer.** Not needed for the MVP. Resume it together with T-008.

- **Why.** ADR 0011 Decision 1 and Consequences: the MVP has no engine base; "Torque's role outside the MVP tick
  (T-008, T-022) is not decided here". The owner's clarification of INV-PLATFORM-002 makes Torque C++ the exception
  ("only where a piece cannot be reproduced"), not the default.
- **Trigger to resume.** The same as T-008: the ADR 0011 revisit trigger fires (T-049 is the nearest candidate), or
  a post-MVP goal needs Torque code.
- **When it resumes, reframe Q2.** The question is no longer "which base runs the game". It becomes "which C++ can
  supply one named piece behind a Rust seam". Legal availability decides it first: the reference trees are
  unlicensed and copy-nothing, the owner has no TGE source, and Torque 3D is MIT. Then fidelity to Botzin's
  modified function, measured by that piece's trace oracle. Keep the 2026-10-30 notes on `wasm32-wasip1` and on
  linking with Rust.
- **Unchanged.** Oracle, Attempts 0/3. Q2 stays open.

## Note (2026-10-30, re-architect): Q2 decided in ADR 0014 (Proposed); rescoped to its review

- **Decision written.** [ADR 0014](../../adr/0014-no-engine-base-torque3d-mit-only-cpp.md): no engine base. Engine
  behaviour is rebuilt in Rust from Botzin's binary; the reference trees stay read-only; Torque 3D (MIT) is the only
  Torque C++ that may be compiled in, one piece at a time behind a Rust seam, and only after that piece's trace oracle
  passes. This follows the owner's Q1 answer ("no licensed SDK; use the closest available open-source version") and
  the reframing in Triage above.
- **Rescope.** The question no longer needs a running base, so the old oracle (T-008's `echo("hello")` on the chosen
  base) no longer applies. Dependencies on T-008 and T-002 are dropped; T-023 (Rust practices) is still relevant to
  the seam. **New oracle:** a fresh `re-architect` that did not write ADR 0014 reviews it, given only the ADR and its
  cited evidence (`research/engine-version.md`, ADR 0007, ADR 0011, INV-PLATFORM-002/-003/-005, INV-STRUCTURE-005).
  It records Accepted, or Rejected with findings, in the ADR's status line (`adr/index.md`). The reviewer should
  check the INV-STRUCTURE-005 reading in the ADR's Invariants section: vendored MIT C++ behind a Rust seam is not
  "new app code".
- **No longer deferred.** It is a review, cheap and off the MVP critical path. Attempts 0/3.

## Review (2026-10-30, independent re-architect): FAIL, changes required

Oracle (rescoped note above): independent review of ADR 0014. **Verdict: not Accepted; ADR stays Proposed.** Full
findings in [ADR 0014, Review](../../adr/0014-no-engine-base-torque3d-mit-only-cpp.md#review-2026-10-30-t-022-changes-required).
Web claims (MIT since 1.2 on 2012-09-20, `LICENSE.md` text, lineage TGE → TGEA → T3D, latest tag `v4.0.3`
2023-02-07, Torque 2D MIT 2013-02-05) are correct. Decisions 1, 2, 4 and the rejected alternatives are sound.

Required before re-review:

1. Decision 3's "patched to Botzin's behaviour" C++ path conflicts with ADR 0011's reading of INV-STRUCTURE-005
   ("reconstructed engine deltas are 'code we write', so Rust anyway"). Drop it (deltas in Rust behind the seam, or
   the piece stays Rust), or ask the owner whether edits to vendored Torque 3D C++ (behaviour or build-only) count
   as "engine code kept from Torque". Do not assume.
2. Any permitted patch lives in a `packages/` workspace, never under `vendor/` (`architecture/vendor.md`,
   INV-STRUCTURE-003).
3. Replace the uncheckable "post-MVP goal needs a piece" trigger with ADR 0011's test (parity task blocked after 3
   attempts, `re-architect` confirms, new ADR names the piece) for every piece.
4. Per-file licence check: `v4.0.3` bundles `Engine/lib/` third-party code (`openal-soft` is LGPL; GitHub reports
   `NOASSERTION`). Only MIT or equally permissive files may be compiled in; the piece's task lists them.

Next attempt: the ADR's author (or any `re-architect`) applies 1 to 4, then a fresh reviewer that wrote neither the
ADR nor this review re-runs the oracle. Q2 in `research/open-questions.md` stays open until Accepted.

## Review (2026-10-30, second independent re-architect): PASS

Oracle (rescoped note above) re-run by a `re-architect` that wrote neither ADR 0014 nor the first review.
**Verdict: Accepted.** All four required changes are made: unmodified Torque 3D files only, with Botzin deltas in
Rust; glue under `packages/`, never `vendor/`; ADR 0011's revisit test for every piece plus a new ADR per piece; a
per-file licence list, MIT or equally permissive only. The ADR is consistent with ADR 0011 and changes no invariant.
Details in [ADR 0014, Second review](../../adr/0014-no-engine-base-torque3d-mit-only-cpp.md#second-review-2026-10-30-t-022-pass).
Q2 in `research/open-questions.md` can be closed with a pointer to ADR 0014 (outside this reviewer's write scope).
