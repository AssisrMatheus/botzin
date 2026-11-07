# Levers: tweakable parameters for developers and agents

> **Status:** Proposed (three.js Inspector panels first; gaps decided in ADR 0019, T-124)

Rules: [INV-LEVERS-001 and INV-LEVERS-002](../invariants/levers.md). Owner concept, 2026-11-07.

A **lever** lets a human or an agent change a design parameter without an edit-save-reload cycle, see the result at
once, and copy the chosen value back into source. Two families, both dev and debug only:

- **Parameter panels** for continuous values (fog density, bloom strength, camera distance, HUD scale, spring
  timing, colour).
- **Variant switchers** for discrete alternatives (graphics preset Classic/Modern/Custom, an effect on or off, a
  transport), also settable as `?variant=` style URL parameters.

## The lever contract

1. **Schema in source, defaults = current design.** For example `fogDensity: [0.004, 0, 0.02, 0.0005]`. The panel is
   a view of the code, not a second store.
2. **Grouped, 4-8 controls per group.** One group per module (a renderer stage, a preset, the HUD, the camera, audio,
   performance). More controls in one group is noise.
3. **Ranges with meaning.** The slider's range encodes the rule (for example a fade of 100-300 ms), so a value outside
   it needs a code change and a reason.
4. **Copy-to-source path.** Panel → copy JSON → the values become the schema defaults. Panel state is never persisted
   as the source of truth.
5. **Debug-build gate.** Loaded only in a development or debug build (`DEBUG_BUILD` in
   `apps/game/src/shell/debug-build.ts`: `import.meta.env.DEV` or `MODE === 'debug'`, built by `build:debug`), code-split so production bundles carry none of it. A URL flag such as `?debug` may open the panels inside a
   debug build, but never enables anything in a production build (INV-LEVERS-002).
6. **Agent-readable state.** Every lever's value can be read (for example `window.botzin.levers.toJSON()` behind
   `?debug`, or the URL), so an agent sees what a human chose.
7. **Drivable by the agent through console commands, never clicks.** `set('fog.density', 0.006)` / `setMany` called
   directly through `agent-browser eval`, then a screenshot or an Inspector dump: a panel becomes a parameter sweep.
   Agents never click or drag panel controls (INV-LEVERS-002).

## Boundaries

- Presentation levers act at once. Simulation content levers (weapon or physics values) exist only in a local debug
  match and never in a networked one (INV-LEVERS-001); they are for exploring, while ported values stay as the
  original's evidence gives them.
- Levers that cost GPU memory or create resources follow the MEMORY rules: the owner of the lever's resources disposes
  them when the group closes or the value changes.
- Performance levers sit beside the three.js Inspector (T-095) so a value change and its cost are read together.

## Tool: the three.js Inspector first (owner rule, 2026-11-07)

Levers use the three.js r186 Inspector's own parameter and settings panels (already in dev, T-095) by default, for
every group, rendering or not. A third-party panel (Leva, dialkit, tweakit, Tweakpane, lil-gui) is used only for a
need the Inspector cannot meet, named in ADR 0019 (T-124) with the evidence. This rule outranks the pmndrs preference
for levers.
