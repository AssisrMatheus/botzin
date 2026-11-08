# T-157: Wind arrow as the original's GuiWindHud draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `GuiWindHud` (`bz-rtti.txt:139`) is decompiled with REA. Its render and update code is cited in `docs/research/play-gui.md`: how `windarrow.dts` is posed (wind vector, camera or control-object yaw, `cameraRot "0.76 0 0"`, `cameraZRot`, `client/ui/playGui.gui:312-326`), where the wind direction comes from on the client (HYPOTHESIS today: `Sky.windVelocity` ghosted under `WindMask`), and when it updates. This answers whether the arrow is world-fixed or turns with the camera.
  2. The Classic HUD draws the converted `windarrow.dts` (dev-only asset, INV-ORIGINALS-002) at 707,389, 81x81, with the original's tilted view and the recovered rotation formula, replacing T-141's SVG stand-in. GPU resources are owned and disposed, nothing is allocated per frame, and the values are levers.
  3. A Bun test checks the arrow's rotation for several wind and camera headings against the recovered formula. The speed text keeps `mCeil(ST*3.6*2)` KM/H (`client/game.cs:44-52`).
  4. Frames at two camera headings are saved as PNG under `work/t-157/` for orchestrator inspection. `test:e2e`, `test:classic` 10/10 (re-bless only with a stated reason) and the completion line all pass.
- **Attempts:** 0/3
- **Depends on:** T-141, T-151

## Objective

The owner reports (2026-11-07) that the wind arrow does not follow the camera, and asks how the original did it. The port's arrow is a screen-space SVG stand-in fed only the world wind vector (`PureClassicHud.tsx:63-64`, `:170-180`). The original renders a 3D arrow model whose rotation code has not been recovered.

## Done when

- [ ] Oracle items 1-4

## Notes / evidence

The orchestrator's lookup, 2026-11-07: no script feeds camera or player yaw to the arrow, which points to a world-fixed arrow. The binary decides.

## Questions

## Attempt log
