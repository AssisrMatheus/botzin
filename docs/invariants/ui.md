# Invariants: UI

> **Status:** Built

These rules cover the web/shell UI (DOM). HUD drawn in the three.js canvas follows the platform and renderer rules.

## INV-UI-001: The UI is data-driven, deterministic and pure; animation interpolates, never extrapolates

> **Status:** Active · **Decided:** 2026-11-19, owner rule (T-403)

- The UI is data-driven, deterministic and pure: the same data and events give the same UI.
- Animations are tweened or interpolated between known states. They are never extrapolated.
- Leaf UI elements may use their own non-deterministic time, state and counters, because nothing reads them back.
