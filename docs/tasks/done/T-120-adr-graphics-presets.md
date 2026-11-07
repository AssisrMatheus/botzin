# T-120: ADR 0018, graphics presets (Classic, Modern, Custom)

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** PASS when `docs/adr/0018-graphics-presets.md` exists, is listed in `docs/adr/index.md`, answers every
  point below with citations (repo paths, ADR 0015/0016 sections, three.js r186 source paths), and the orchestrator's
  review against this list finds no gap; `pnpm lint && pnpm format` exit 0.
- **Attempts:** 1/3
- **Depends on:** T-091 (ADR 0015 seams), T-118 (ADR 0017, GPU compute and timing)

## Objective

Design the owner's graphics presets (`docs/requirements.md` G1, "Graphics presets", 2026-11-07) so Classic ships in
the MVP and Modern and Custom plug in later without changing game code or Classic.

The ADR must answer:

1. The preset model: one settings schema (stateless JSON content, INV-DATA-001) of per-feature switches and values;
   Classic, Modern and Custom are values of it. Where it lives (which workspace), how the app selects it (URL/config
   now, a settings UI later) and how a switch at run time is applied or deferred.
2. Mapping onto the ADR 0015 seams: which stages each preset fills (Classic: baked lightmaps, original fog, original
   blending; Modern: real-time lights, HDR, bloom, emissive MRT, AA, AO, GI, volumetrics, god rays, raymarching,
   particles). Each feature is its own module behind a seam interface, as pluggable as the transport.
3. Classic fidelity contract: the 1-to-1 checks Classic must keep passing (existing parity oracles: T-028 poses,
   T-107, T-109, fog, sky, water, terrain), at the canvas's own resolution (devicePixelRatio, no fixed 640x480 or
   800x600 upscale), with shared modern code paths (batching, GPU compute) that do not change the image.
4. UI: Classic keeps the original 4:3 in-game HUD (how it is laid out and scaled inside a wider canvas: pillarbox,
   centred 4:3 HUD box, CSS zoom), Modern gets a non-4:3 improved HUD built from the same React components and store.
   Check `docs/specs` for the HUD/scaling approach already in use and the odinlite-game approach named in the brief.
5. Resource lifecycle when switching presets: what is created and disposed (render targets, MRT, materials), the
   owner of each, and the MEMORY rule's check that `renderer.info` memory returns to the Classic baseline after
   Classic → Modern → Classic.
6. Performance: each Modern feature is profiled when added (Inspector, `test:perf`), with the TypeGPU-derived
   GPU compute and timing practices (`docs/best-practices/threejs.md`, "GPU compute and timing").
7. The first follow-up tasks with oracles: at least (a) the preset schema with Classic as the only value wired in the
   app, (b) the Classic 4:3 HUD frame. Write them as proposals in the ADR; the orchestrator creates the task files.

## Done when

- [x] ADR 0018 answers 1-7 with citations; index updated (pending the orchestrator's review against the list)

## Notes / evidence

Owner wording is in `docs/requirements.md` G1. No invariant names presets; flag any conflict found (for example with
`docs/invariants/` rules on assets or data) under Questions instead of resolving it.

## Questions

No invariant conflict found. Checked: INV-DATA-001 (the preset is stateless JSON), INV-STRUCTURE-005 (preset code
only configures the renderer and DOM UI, so it is shell), INV-LEVERS-001/002 (the switcher is debug-build only; a later
player settings screen is a product setting with no lever code), INV-ORIGINALS-002 (the `.gui` rects are imported as
content under the same rule as other converted data). Owner questions that do not block the MVP are in ADR 0018,
"Questions for the owner": (1) the 1.75 render DPR cap against "the canvas's own resolution"; (2) GUI pixel = device
pixel or CSS pixel on high-DPI displays; (3) 3D view, not bars, in the Classic HUD side margins.

## Attempt log

### Attempt 1 (2026-11-07, re-architect)

- **Did:** wrote `docs/adr/0018-graphics-presets.md` (Proposed) answering points 1-7, and added its row to
  `docs/adr/index.md`. The 0015 row notes the D3 slot amendment.
- **Decision:** one JSON `GraphicsPreset` schema in a new `packages/graphics-presets`. Classic, Modern and Custom
  (a base plus overrides) are values of it. Each feature is a module behind one ADR 0015 seam, with a shared contract
  test, as the transport has. A switch applies `live` (uniforms) or `rebuild` (at a frame boundary). No preset field
  may need a new renderer. Classic HUD: the largest centred 4:3 box, controls placed by a port of Torque's sizing
  rules in device pixels, unscaled fonts, no CSS `zoom`. Modern HUD: today's `hud-scale.ts` zoom, from the same
  components. Added a `lighting` slot (AO, GI, SSR) to ADR 0015 D3.
- **Found:** the match camera is a vertical 55 degrees (`match-engine.ts:454`), not the original's 90 degrees
  horizontal (`bin:0x56d73a`), so it is a Classic gap (proposal (d)). `resources()` lacks `renderTargets`,
  `programs`, the byte sizes and storage, so it gets the full `renderer.info.memory` set (proposal (e)). In r186,
  MSAA can change only through `pass(..., { samples })`, because `renderer.samples` has only a getter.
- **Proposed tasks:** (a) preset schema with Classic wired, (b) Classic 4:3 HUD frame, (c) Classic fidelity suite
  `test:classic`, (d) Classic camera 90 degrees horizontal, (e) preset switching lifecycle with bloom as the first
  Modern feature, including the Classic → Modern → Classic memory baseline. Oracles are in ADR 0018 Decision 7.
- **Oracle status:** the ADR exists and is indexed. The orchestrator's review against points 1-7 is pending.
  `pnpm lint && pnpm format` exit 0.

### 2026-11-07 orchestrator: closed

PASS. ADR 0018 answers points 1-7 with citations; index updated; eslint and prettier clean; no invariant conflict.
Follow-ups created: T-128 (a), T-129 (b), T-130 (c), T-131 (d), T-132 (e); T-122 now depends on T-129. The three
owner questions were put to the owner the same day.
