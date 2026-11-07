# T-124: ADR 0019, lever panels and variant switchers

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** PASS when `docs/adr/0019-levers.md` exists, is listed in `docs/adr/index.md`, answers every point below
  with citations (package metadata from `npm view`/GitHub, three.js r186 source paths, repo paths), a throwaway spike
  under `work/t-124/` shows the chosen tool read and set by `agent-browser eval` on the dev app, and the orchestrator's
  review against this list finds no gap; `pnpm lint && pnpm format` exit 0.
- **Attempts:** 0/3
- **Depends on:** T-095 (Inspector), T-120 (presets: the first variant switcher)

## Objective

Choose how levers (INV-LEVERS-001/002, `docs/architecture/levers.md`) are built in the app.

The ADR must answer:

1. Candidates compared (licence, last release, adoption, React 19 / Astro fit, WebGPU-renderer fit, bundle size,
   grouping, colour/spring/curve editors, JSON export): Leva (pmndrs, first candidate per the pmndrs rule in
   AGENTS.md), the three.js r186 Inspector's parameter panels (check `examples/jsm/inspector/`), dialkit, tweakit,
   Tweakpane, lil-gui. Name the pick and why the others lose.
2. The lever schema: where a module declares its group (`[default, min, max, step]` or equivalent), so defaults stay
   in source and the panel is a view of it.
3. Agent access: the `window.botzin.levers` (or equivalent) read/set/setMany/toJSON API behind `?debug`, URL
   parameters for variant switchers, and the copy-to-source path.
4. Gates: dev and `?debug` only, code-split out of production bundles (how it is verified, for example a bundle
   check in `pnpm build`).
5. Boundaries: presentation levers vs simulation-content levers (local debug match only, never networked;
   INV-LEVERS-001), and how a lever that changes GPU resources follows the MEMORY rules.
6. Coexistence with the three.js Inspector (T-095) and the graphics presets (ADR 0018): the preset is the first
   variant switcher; Custom may reuse the lever schema for user settings later (say how, without shipping levers).
7. Follow-up tasks with oracles: at least the lever package/seam and the first groups (renderer fog/sky/lighting
   for Classic, camera, HUD). Proposals in the ADR; the orchestrator creates the task files.

## Done when

- [ ] ADR 0019 answers 1-7 with citations; spike shown; index updated

## Notes / evidence

The owner's concept notes (2026-11-07) recommended dialkit for React motion tuning and tweakit when an agent drives
the panel, and Leva only where it already exists; the pmndrs rule (same day) makes Leva the first candidate. The ADR
weighs both with evidence; flag a tie to the owner under Questions.

## Questions

## Attempt log
