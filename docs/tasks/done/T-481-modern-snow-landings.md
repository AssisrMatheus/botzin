# T-481: Powder at modern snow landings

- **Goal:** G1
- **Agent:** re-analyst
- **Depends on:** T-480
- **Attempts:** 2/3
- **Oracle:** In a modern Iceland match, observe flakes reaching exposed ground and a localized powder effect dispersing and fading at those contacts. Compare the same scene with the effect disabled. Check sloped ground, occlusion, surface selection, preset changes and teardown. Verify Classic snowfall, simulation-driven wind and liquid precipitation with focused regressions.

## Objective

Give modern snow a readable, short-lived ground impact suited to Iceland's cartoon art. A few wind-carried powder grains should show where a flake landed.

## Done when

- [x] A match sequence demonstrates the effect and its short lifetime.
- [x] Contact follows the receiving surface and the GPU work is bounded.
- [x] Rendering regressions and independent validation pass.

## Attempt log

### Attempt 1, 2026-11-21 (re-analyst)

- Added dry contact to the moving flake's existing GPU dispatch. Its rendered centre includes the same sway
  and turbulence used in the crossing test. Initial placement, cuts, long gaps and wrapping cannot seed a contact.
- The map's heightfield, empty squares and water regions define the receiver. Each event stores its position
  and remaining lifetime in one vec4. Three soft, depth-tested grains disperse for 360 ms and follow the slope.
  Iceland uses one extra draw, 24,000 bytes for events and 524,288 bytes for the height and hole texture.
- Real-match evidence and commands are in `work/t-481/`. The on/off pairs use the opacity lever at the same
  manual-clock time. Quality cycling checks renderer memory counters. Independent validation remains open.
- **Oracle.** `8bb911eb-ccab31e2211f9279/t481-match.result` passed on the RTX 3070. In 13 paired frames,
  145 distinct natural landings agreed with independent TER triangle interpolation within 0.000058 m.
  Slot 1486 separated into grains on the near slope and expired between samples at 327 and 367 ms.
  Matched on/off crops changed 817, 1,507, 1,798 and 0 pixels by over 12/255 at 47, 127, 207 and
  367 ms. A ridge occluded slot 39 by 3.27 m and the corresponding 24 × 24 px region had zero channel
  difference. See `work/t-481/evidence/landing-sequence.png`, `landing.webp` and `modern-high.png`.
- **Controls.** `t481-receiver` wrote five known test segments into the live GPU pool. Dry terrain produced
  one event. Submerged terrain, open air, a horizontal wrap and a vertical respawn produced none.
  This probe is separate from the unmodified natural match captures. The repeated High and Classic
  selections returned every renderer memory counter to its previous value. No GPU frame timing was taken.
- **Regressions.** RTX wind reversal and Classic/Low/High/Ultra/Classic routing passed. All 105 focused
  tests, whole-tree tests, 56 typecheck tasks and doc links passed. Whole-tree lint reproduced four
  pre-existing sorting errors and format checking reported 86 files. The implementation files passed
  focused lint. Run records and the exact commands are in `work/t-481/*-final.log` and `probe.log`.
- **Next.** READY FOR VALIDATION.

### Validation (2026-11-21, Codex/gpt-6.2-astra re-architect) - FAIL

- **Restart.** The High Iceland GPU pool held 64 active landings at tick 56. Five rendered frames after the
  normal HUD restart, the match was at tick 0 and all 64 remained active. The reset clears match effects
  through the tick fan-out, but never clears the precipitation contact records. Clear them on restart and
  check zero active records at tick 0 with High held throughout. The independent RTX 3070 record is
  `work/runs/8bb911eb-b98e571288f4ea56/t481-validator-restart.result` (FAIL, exit 1).
- **Levers.** The particle group exposes opacity. The authored lifetime, spread, lift, grain size and wind
  response are shader literals in `snow-powder.ts`. Expose those look parameters through the same grouped
  dev/debug levers under INV-LEVERS-001, with the chosen defaults on the production path.
- **Oracle and frames.** The match and receiver keys recomputed exactly as recorded. Reviewed all 13
  matched on/off landing crops (43–55), the sequence sheet and the all-High context frame. The near impact
  separates into soft grains, fades, and disappears by 367 ms. The 145 anchors agree with TER heights to
  0.000058 m. The ridge comparison shows zero channel difference. The receiver controls pass for dry,
  submerged, airborne, wrapped and respawned drops. Water evidence covers the sampled Iceland water block.
  The on/off sequence isolates High particle quality. The all-High frame is a single context image.
- **Cost and regressions.** One additional instanced draw submits 4,500 grain quads on Iceland. Contact
  records use 24,000 bytes and the terrain texture uses 524,288 bytes. The High and Classic counters repeat
  across quality cycles. GPU frame time was unmeasured. Wind reversal, Classic/modern routing and the
  focused liquid regressions passed.
- **Citations.** Checked the weather spec and Covers, Iceland mission terrain/water/precipitation, the
  terrain interpolation and the match reset path. Recorded result: `PASS doc-links check: 6842 citations
in 1375 files, 410 Covers entries, 0 broken`.
- **Verdict.** FAIL pending restart cleanup and grouped powder tuning.

### Attempt 2, 2026-11-21 (re-analyst)

- The local HUD restart marks the GPU contact attribute for upload from its zero-filled backing array.
  The next precipitation step consumes the upload before drawing. Each subsequent step retains its new contacts.
  The six powder parameters use the particle group's production defaults and persistent shader uniforms.
- Held High on Iceland. The original restart probe passed. A separate GPU read queued immediately before
  the first restarted scene draw found 0 live records at tick 0, down from 64 at tick 56. See
  `work/t-481/restart-attempt2.log` and `work/t-481/first-draw-attempt2.log`.
- At a frozen match time each of the six levers changed visible pixels. Restoring each default restored
  every channel to within the 12/255 comparison threshold. With lifetime set to 1.4 s, the restarted
  match produced 223 live contacts and a maximum remaining lifetime of 1.396 s. See `work/t-481/tuning-attempt2.log`.
- The RTX 3070 match reproduced all 145 contact anchors, the four crop counts and the occlusion result from
  attempt 1. High and Classic memory counters repeated across cycles. Receiver controls, wind reversal and
  quality routing passed. GPU frame time was unmeasured.
- All 105 focused tests, whole-tree tests, 56 typecheck tasks and doc links passed. Whole-tree lint still
  reports the four existing sorting errors. Repository formatting still reports drift. Exact commands,
  run keys and suite output are in `work/t-481/*-attempt2.log`.
- READY FOR VALIDATION.

### Validation (2026-11-21, Codex/gpt-6.2-astra re-architect) - PASS

- **Restart.** Traced the HUD reset through the local sim reset callback to the zero-filled contact buffer.
  The first precipitation compute uploads it and suppresses contact on the discontinuity. The first-draw
  probe keeps particle quality High and reads the live GPU buffer. The installed three.js backend submits
  that copy before invoking the wrapped scene draw. The pool went from 64 active records at tick 56 to zero
  at tick 0. Both restart record keys matched, including
  `work/runs/8bb911eb-72b2dff8fae39b24/t481-first-draw.result`.
- **Levers.** Recomputed the tuning key (`8bb911eb-031aee9d6524aee6`). All six controls independently
  changed the frozen render. Every restored frame had zero channels differing from baseline by over 12/255.
  At a 1.4 s lifetime the restarted pool produced 223 new events, with 1.396 s remaining on the newest.
  Checked the schema defaults, particle uniforms, shader reads and the compile-time gate around registry
  installation. A fresh production build contained all six parameters. The repository's bundle scanner
  found zero debug markers across 31 files (`work/runs/8bb911eb-7402d65f104c34c4/t481-validator-prod-gate.result`).
- **Frames and receiver.** Viewed paired crops 43–55 and the all-High Iceland context frame. The near
  contact separates into grains and disappears by 367 ms. The matched RTX records reproduce 145 terrain
  anchors within 0.000058 m, zero channel difference behind the ridge and all five receiver controls.
  High and Classic each returned to their previous memory counters. GPU frame time remains unmeasured.
- **Regressions and citations.** Recomputed the wind, quality routing and unit-suite keys. The wind reversal,
  quality routing, 105 focused tests, full tests and typecheck passed. Whole-tree lint and formatting retain
  their previously reported failures. The weather spec covers the new draw. Recorded citation check:
  `PASS doc-links check: 6847 citations in 1375 files, 410 Covers entries, 0 broken`.
- **Verdict.** PASS. Both previous blockers are resolved.
