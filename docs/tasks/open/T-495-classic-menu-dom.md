# T-495: Original GUI controls and DOM shell

- **Goal:** G2–G4
- **Agent:** re-analyst
- **Oracle:** The original GUI coordinates and stacking drive pure, localized DOM controls, verified in both locales at 800×600.
- **Attempts:** 0/3
- **Depends on:** T-493 and T-494 for final verification

## Objective

Original GUI controls and DOM shell for the original-menu milestone.

## Done when

- [ ] The original GUI coordinates and stacking drive pure, localized DOM controls, verified in both locales at 800×600.

## Attempt log

Opened 2026-11-24.

### Attempt 1 (main loop, 2026-11-24)

The Rust asset-pack importer produced all 32 declared GUI trees. The source parser now preserves each control's parent for nested coordinates and clipping. Wiring the UI layer and runtime actions continues.

The original shop, avatar inventory and room inventory now use separate measured controls and translated names for all 41 catalog items. Seven bilingual DOM checks passed with 157 assertions. The single-host room measured 87.34% across the frame, below the 95% threshold. The roster now matches the reference team for this comparison. The original live model and browser inventory portrait, type and control chrome still differ. [Frame comparison](../../../work/classic-host-compare.log).

The room and avatar controls now mount a WebGPU preview of the selected bot, using the `root` clip from
`player_view.dsq`. The portrait remains visible until the canvas draws successfully. Preview resources are released
on bot change or unmount. The asset resolver reads just the pinned bundle's preview role in a release build.
[Menu binding](../../../apps/game/src/shell/classic-menu/RoomVisuals.tsx) ·
[Preview renderer](../../../apps/game/src/scenes/menu-preview/renderer.ts).

The three focused preview tests, all 39 game DOM tests, targeted ESLint and game typecheck passed. The paired browser
run and frame comparison remain open. The preview fits the animated model to the control and uses provisional lighting.

Paired Chromium validation now requires the live WebGPU canvas to be visible before taking the room frame. The fresh English room measured 88.08% within tolerance with nine of 192 cells outside the cell bound. The announcement, preview pose and lighting, fonts and scrollbars still differ. [Room comparison](../../../work/current-room-pair.jpg) · [Pixel comparison](../../../work/classic-host-compare.log) · [Cell report](../../../work/classic-room-cells.log).
