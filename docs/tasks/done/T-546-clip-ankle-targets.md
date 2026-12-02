# T-546: Foot targets during Modern clip transitions

- **Goal:** G1
- **Agent:** Main loop
- **Oracle:** Run transition-feet.test.ts and the authored animation parity tests.
- **Attempts:** 1/3

## Objective

Blend ankle targets at the action-thread transition weight and solve the posed leg before ground placement. [Contract](../../specs/game/engine/animation.md).

## Attempt log

### 2026-12-02

The midpoint between rotated leg poses landed on the target chord, retaining the segment length and foot orientation. Classic retains authored clip composition.

Independent Codex validation passed. [Integration evidence](../../handoff/2026-12-02-skate-techniques.md).
