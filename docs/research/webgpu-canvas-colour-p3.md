# Real-GPU screenshots carry a Display P3 profile that the capture drops (T-310)

> **Cause (T-311):** see [`screenshot-colour-srgb.md`](screenshot-colour-srgb.md): the profile appears only for the extended-range `rgba16float` canvas; `--disable-features=WaylandWpColorManagerV1` removes it.
>
> **Correction (validator, 2026-11-14):** the first reading below, that the port's canvas was wrongly converted, is wrong. The real-GPU
> screenshots embed a "Display P3 Gamut with sRGB Transfer" ICC profile; converted by it, the unfixed (82, 151, 152) is exactly sRGB
> (51, 153, 153). Chrome colour-managed correctly. `map-capture.ts` drops the profile and `frame-compare` reads P3 numbers as sRGB,
> which is the whole difference. The `display-p3` canvas tag is **rejected** (it changes what players see) and was removed. The
> capture fix is T-311. The measurements below stand; their interpretation does not.

On the RTX 3070 route (headed Chrome on Wayland, wide-gamut display) a canvas configured with the default `colorSpace:
'srgb'` is converted to the display's gamut before the screenshot reads it. DOM elements and a 2D canvas are not (the same
rgb(51, 153, 153) reads back exactly). SwiftShader on Xvfb has no such display, so it reads back exactly.

## Evidence (`work/t-310/`, records in `work/runs/*/t310-probe*`)

- A constant `display`-slot stage writing (0.2, 0.6, 0.6): real GPU reads (82, 151, 152); (0.2, 0, 0) reads (46, 4, 2);
  grey 0.5 reads (127, 127, 127). The sRGB to Display-P3 matrix (`inv(P3) * sRGB`, sRGB transfer both sides) gives
  (81.7, 150.9, 151.9), (45.9, 3.6, 1.9), (128, 128, 128): an exact match (probe5/probe7 frames `v.c02.png`).
- The same canvas re-configured with `colorSpace: 'display-p3'` (`getConfiguration()` plus `configure`) reads (51, 153, 153).
- The underwater filter itself is exact on both adapters: the fit `after = 0.4 * before + 0.6 * (0.2, 0.6, 0.6)` has error
  0.34 on SwiftShader; on the real GPU the same fit leaves the gamut shift only (`work/t-310/fit.py`).
- `matchMedia('(color-gamut: p3)')` is true in the real-GPU session.
- three.js r186 configures the canvas lazily (`WebGPUBackend.js` `get context`, line 358) and again on the first frame, so a
  one-off `configure` after `renderer.init()` is overwritten; the fix wraps `configure`.

## Why the under-fluid views showed it most

Cyan and red-free colours move the most under the sRGB to P3 matrix (red +0.12 for the water tint), so the whole frame read
red-heavy and grey; neutral and warm frames moved little, which is why only the under-fluid map frames failed.

## Fix (rejected, removed)

`apps/game/src/renderer/webgpu.ts` `tagCanvasColorSpace`: on a display reporting `(color-gamut: p3)` the canvas is tagged
`display-p3`, so written numbers reach the display unchanged, as the original's raw framebuffer does; other displays keep
`srgb` (identity). Result on the real GPU: world_3 `ship-bubbles` 189 to 5 failing cells (SwiftShader 10), `under-lava`
153 to 0.
