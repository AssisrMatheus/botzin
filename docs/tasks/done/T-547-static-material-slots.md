# T-547: Slot-table materials for merged scenery

- **Goal:** G1
- **Agent:** Codex implementation agent
- **Oracle:** Compare the transformed and tinted bridge on RTX 3070 against its original draws.
- **Attempts:** 1/3

## Objective

Merge compatible opaque primitives within one static detail while retaining source material lookups. [Contract](../../specs/game/engine/render-kit.md).

## Attempt log

### 2026-12-02

Two draws became one across 16,015 covered pixels. No channel differed by more than 1/255. Incompatible and Classic materials retain their separate draws.

Independent Codex validation passed. [Integration evidence](../../handoff/2026-12-02-skate-techniques.md).
