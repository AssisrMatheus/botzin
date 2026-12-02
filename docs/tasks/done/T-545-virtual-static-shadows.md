# T-545: Virtual shadow pages for static casters

- **Goal:** G1
- **Agent:** Codex implementation agent
- **Oracle:** Sample lit and shadowed receivers, evict their pages and verify fallback and zero page fills in a settled view.
- **Attempts:** 1/3

## Objective

Keep a bounded cache of directional depth pages in Modern lighting. [Contract](../../modern-rendering/lighting-shadows.md).

## Attempt log

### 2026-12-02

RTX readback returned 0, 1 and 1 for the resident receivers and the expected fallback after eviction. The cache settled after 16 fills.

Independent Codex validation passed. [Integration evidence](../../handoff/2026-12-02-skate-techniques.md).
