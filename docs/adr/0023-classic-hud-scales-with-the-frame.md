# 0023. The Classic HUD scales with its 4:3 frame, text included

- **Status:** Accepted (T-175 attempt 1, 2026-11-09, on the owner's answer of the same day); amends [0018](0018-graphics-presets.md) Decision 4.2 (the "fonts and fixed-size elements are unscaled" paragraph and the rejection of a scaled 800x600 design)
- **Date:** 2026-11-09
- **See also:** [0035](0035-ui-scale-dpi-zoom-and-the-classic-frame.md) (Proposed): the DOM UI scale model and how this rule composes with it

## Context

ADR 0018 Decision 4 placed every Classic control with Torque's `relative` sizing at the box size and drew fonts at their own pixel size, citing the original's behaviour at a true window size. T-175
found that behaviour is not what the shipped game shows: `script:base/main.cs:16` forces `$pref::Video::resolution` to `800 600`, so the original always lays out and renders 800x600, and its window or display
scales the whole frame, text included, by one factor (1.28 at 1366x768, centred; `docs/research/play-gui.md` "Scaling"). The unscaled-font layout exists only in a patched launch (`-prefs`), which the game never
ships. The owner's answer (2026-11-09): the Classic preset looks like the original, with DPI scaling done properly; text that covers N% of the screen height in the original covers N% in the port.

## Decision

1. The Classic HUD is the authored 800x600 frame, scaled uniformly by `box / 800` (box = the largest centred 4:3 rectangle of the stage, ADR 0018 Decision 4.2), controls, images, bitmap fonts and the two print
   dialogs alike. `PureClassicHud` lays out at `GUI_SIZE` and applies `frameStyle(box)` (CSS `transform: scale`), so the rule needs no per-control scale and has no DPR term: CSS pixels already carry it, and one
   authored pixel covers `box.scale x devicePixelRatio` device pixels (`devicePixelsPerGuiPixel`).
2. The 3D view keeps filling the window (ADR 0018 Decision 4.2 stands; owner, 2026-11-09): only the HUD sits in the centred 4:3 box. The original pillarboxes the 3D with the HUD (`work/t-175/a1920x1080-turn.png`); the port deliberately does not, and no renderer change follows.
3. The image filter is smooth when the scale is not 1 (the original's stretch is bilinear) and nearest at 1.
4. 3D-world overlays the renderer draws (name tags, nameplate bar) follow the same scale; that is a renderer change (follow-up, outside T-175's paths).
5. ADR 0018's rejection of "CSS `zoom` of an 800x600 design" is withdrawn for Classic; the Modern frame is unchanged.

## Consequences

- A DPR 2 display shows full-size text instead of half-size (ADR 0018 owner question 2 is settled the other way for Classic: scale with the frame, not one device pixel per GUI pixel).
- Dialogs cover more of the scene at 1024x768 than before (1.28 times): Classic rows that compare the 1024x768 scene under a dialog may need a re-bless (owner to decide, `docs/mail/T-175.md`).
