# T-343: Damage counters in world space, GPU-drawn (future feature)

- **Goal:** G1, G2
- **Agent:** re-analyst (research first), then re-analyst (port); re-architect if the research shows a design choice
- **Oracle:** PASS when all of these hold:
  1. A research note (`docs/research/damage-counters.md`) cites, from the original's code and data (decompiled scripts,
     `botzin.gll`, assets), how the counters work: which events spawn one (damage, heal, other effects or icons), the
     font and image assets, the animation timeline (motion, fade, duration), size and scaling (with distance or screen
     size), the spawn position and offset relative to the bot, how many can show at once and how they stack or merge.
     Anything not found in code or data is `HYPOTHESIS`; a capture of the original is a second resort
     (AGENTS.md "Evidence order").
  2. The port draws them GPU-first: anchors and per-counter state in a buffer, layout once per spawn, projection,
     animation and fade in TSL nodes, one batched draw; no per-frame CPU loop or allocation (INV-STRUCTURE-005, the
     owner's allocation rule).
  3. They look and behave like the original: the event-to-counter rules pinned by unit tests against the research
     note's values; the look checked at the 95% rule against frames of the original (reuse frames under `work/*/`
     first); Classic rows pass with no re-bless.
  4. The allocation gate lists no site of the counter code.
- **Attempts:** 1/3
- **Depends on:** —

## Objective

Owner feature request, 2026-11-17, for a future session (not the allocation close-out): world-space counters for
heal, damage, icons and effects that appear when those events happen, as the original shows them.

## Done when

- [ ] Oracle item 1 (research note with citations)
- [ ] Oracle items 2 to 4 (port, tests, frames, gate)

## Notes / evidence

- Owner, 2026-11-17: "GPU based world space counters, heal/damage/icons/effects, that show up when those relative
  events happen. Read from the original: font and assets, animation timeline, size, scaling, distance, position, and
  when and how they get spawned."
- Owner rule (memory `feedback-behaviour-not-implementation`): reproduce the look and behaviour, GPU-first and
  parallel, not Torque's implementation.
- Prior art in the port: GPU-projected nameplates (T-341, `apps/game/src/scenes/match/hud/nameplate.ts`,
  `docs/research/nameplate-hud.md`): anchor projection and pixel offsets in a TSL vertex node, GFT bitmap glyphs, one
  batch; world labels (`world-labels.ts`). The sim already emits `damaged` events (frame-reader event records).
- Start: search the decompiled scripts and `botzin.gll` for the damage/heal display (strings, GUI controls,
  `ShapeBase` damage callbacks, a floating-text or "DamageText" class), then the assets it loads.
- Write paths are set when the task starts.

## Questions

## Attempt log

### Attempt 1 (2026-11-21, main loop)

- **Tried.** Recovered the English scripts and client draw rules in [the research note](../../research/damage-counters.md).
  Implemented the Rust schedule, confirmed frame event and pooled GPU glyph batch.
- **Oracle.** Scoped native schema and sim unit tests passed, including the golden rollback hash. The 67 focused shell
  tests passed. RTX 3070 captures in `work/t-343/` show the trap damage, repair amount and health pickup label.
- **Open.** A camera move refreshes occlusion through the CPU world ray. The matched original frame comparison and
  allocation gate remain open, and the independent review could not run because its provider reached its quota.
