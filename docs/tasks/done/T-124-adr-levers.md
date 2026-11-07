# T-124: ADR 0019, lever panels and variant switchers

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** PASS when `docs/adr/0019-levers.md` exists, is listed in `docs/adr/index.md`, answers every point below
  with citations (package metadata from `npm view`/GitHub, three.js r186 source paths, repo paths), a throwaway spike
  under `work/t-124/` shows levers read and set by console commands through `agent-browser eval` (no clicks) on the dev
  app, and the orchestrator's
  review against this list finds no gap; `pnpm lint && pnpm format` exit 0.
- **Attempts:** 1/3
- **Depends on:** T-095 (Inspector), T-120 (presets: the first variant switcher)

## Objective

Choose how levers (INV-LEVERS-001/002, `docs/architecture/levers.md`) are built in the app.

The ADR must answer:

1. **Owner rule (2026-11-07): prefer the three.js Inspector's existing options and settings panels over any third
   party.** Start from the r186 Inspector (`examples/jsm/inspector/`): list what it offers (parameter panels, folders,
   control types, value read/write from code). A third-party tool is chosen only for a need the Inspector cannot meet,
   each with evidence; the pmndrs preference does not override this rule. Then: candidates compared (licence, last release, adoption, React 19 / Astro fit, WebGPU-renderer fit, bundle size,
   grouping, colour/spring/curve editors, JSON export): the Inspector, Leva, dialkit, tweakit, Tweakpane,
   lil-gui, as fallbacks for any gap.
2. The lever schema: where a module declares its group (`[default, min, max, step]` or equivalent), so defaults stay
   in source and the panel is a view of it.
3. Agent access (owner rule 2026-11-07, INV-LEVERS-002): agents use console commands, never clicks. Design the `window.botzin.levers` (or equivalent) read/set/setMany/toJSON API behind `?debug`, URL
   parameters for variant switchers, and the copy-to-source path.
4. Gates: debug mode means a development or debug build, never a URL flag alone. Commands and panels are code-split
   out of production bundles, and the ADR names the check that proves it (for example a `pnpm build` bundle grep).
   Today `apps/game/src/shell/Game.tsx:102` exposes the demo engine's `window.botzin` on `?debug` without a build
   check; the ADR proposes the fix as a follow-up task.
5. Boundaries: presentation levers vs simulation-content levers (local debug match only, never networked;
   INV-LEVERS-001), and how a lever that changes GPU resources follows the MEMORY rules.
6. Coexistence with the three.js Inspector (T-095) and the graphics presets (ADR 0018): the preset is the first
   variant switcher; Custom may reuse the lever schema for user settings later (say how, without shipping levers).
7. Follow-up tasks with oracles: at least the lever package/seam and the first groups (renderer fog/sky/lighting
   for Classic, camera, HUD). Proposals in the ADR; the orchestrator creates the task files.

## Done when

- [x] ADR 0019 answers 1-7 with citations; spike shown; index updated (awaiting the orchestrator's review)

## Notes / evidence

Owner, 2026-11-07: always prefer the existing three.js Inspector options and settings panel over third-party tools.
The earlier concept notes (dialkit, tweakit, Leva) apply only to gaps the Inspector cannot fill.

## Questions

## Attempt log

### Attempt 1 (re-architect, 2026-11-07)

- Wrote `docs/adr/0019-levers.md` (Proposed) answering points 1-7, and listed it in `docs/adr/index.md`.
- Inventoried the r186 Inspector from `apps/game/node_modules/three/examples/jsm/inspector/` (`tabs/Parameters.js`,
  `ui/Values.js`, `Inspector.js`). Fallback metadata from `npm view`, `api.npmjs.org` and `gh api` (table in the ADR).
- Decision: the Inspector alone, with our own registry and console API; Tweakpane plus plugin-essentials is the named
  fallback when the first curve, gradient or bezier lever appears.
- Spike: `work/t-124/levers-spike.js` (injected by `agent-browser eval`, no app code), driver `work/t-124/spike.ts`,
  run with `flock work/.e2e.lock bun work/t-124/spike.ts` -> `work/t-124/result.txt` PASS (9 checks: inject, toJSON,
  set, panel shows console-set value, setMany plus diff, out-of-range refused, setMany all-or-nothing, reset, no page
  errors); screenshot `work/t-124/after-set.png`. Two earlier runs failed on spike bugs (frame-capture condition, a
  missing `--ignore-lock`), fixed in the spike.
- Found the production leak: `apps/game/dist/_astro/Game.D36ze21v.js` holds the ungated `?debug` -> `window.botzin`
  handle; the T-057 preview e2e depends on it. Proposed fix: follow-up L0 in ADR 0019 Decision 7.
- Proposed follow-ups L0-L5 with oracles (ADR 0019 Decision 7); the orchestrator creates the task files.

### 2026-11-07 orchestrator: closed

PASS. ADR 0019 answers points 1-7 with citations (the r186 Inspector inventory, npm and GitHub metadata for the
fallbacks, repo paths); the spike drove levers by `agent-browser eval` only, 9/9 PASS (`work/t-124/result.txt`); index
updated; eslint and prettier clean. Decision: the Inspector alone, with Tweakpane named as the fallback for curve,
gradient and bezier controls when the first one is needed. Questions answered: L0 (T-136) goes first, after T-115
releases `Game.tsx`; simulation-content levers live only in a local match and apply at the next match start, which is
within INV-LEVERS-001. Follow-ups: T-136 (L0), T-137 (L1); L2-L5 stay in the ADR until their dependencies land.
