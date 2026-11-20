# Real-GPU screenshots as raw sRGB (T-311)

Corrects the cause in [`webgpu-canvas-colour-p3.md`](webgpu-canvas-colour-p3.md): the screenshot's P3 encoding comes from
Chrome on Wayland learning the display colour space, and is avoided at launch, not undone afterwards.

## Evidence (`work/t-311/`, `probe.ts`; records `work/runs/707daf5-*/t311-*`)

- A canvas configured like the renderer's (`rgba16float`, `alphaMode: premultiplied`, `toneMapping: extended`; three.js
  r186 `WebGPUUtils.getPreferredCanvasFormat` returns `rgba16float` when `outputBufferType` is HalfFloat, and the port sets
  HalfFloat, `engine/webgpu.ts:35`) clearing (0.2, 0.6, 0.6): the screenshot reads (82, 151, 152) with an embedded
  "Display P3 Gamut with sRGB Transfer" profile, **and so does a plain DOM `rgb(51, 153, 153)` swatch on the same page**
  (`out/real-hdr.png`): the whole screenshot is P3-encoded, not only the canvas.
- The same probe with the default canvas (`bgra8unorm`, opaque or premultiplied, standard tone mapping) reads exactly
  (51, 153, 153) with no profile (`out/real-base.png`, `real-pm.png`): the extended-range canvas triggers it. This is why
  T-310's trivial probes and `--force-color-profile=srgb` looked inconsistent.
- `--force-color-profile=srgb` **does reach Chrome** (`ps` of the session shows it) and changes nothing (`out/real-hdr-flag.png`,
  `real-hdr-flag2.png`: (82, 151, 152), profile kept, `matchMedia('(color-gamut: p3)')` still true).
- `--disable-features=WaylandWpColorManagerV1` (the display colour space comes from the compositor's wp_color_manager): gamut
  false, screenshot (51, 153, 153), no profile, canvas and DOM alike (`out/real-hdr-nowp.png`, `real-hdr-nowp-flag.png`). The
  owner's own Chromium app already runs with that feature disabled (its `ps` line), a hint of the same display path.
- **2026-11-20 (T-415):** with that switch Chrome on this host later began to report `(color-gamut: p3)` and
  `(dynamic-range: high)` true partway through a session (KWin, one output, HDR off), and captures were converted again
  (DOM `rgb(43 139 225)` read as (73, 137, 218); `work/t-415-compare/for-t415.md`). One switch,
  `--disable-features=WaylandWpColorManagerV1,WaylandColorManagement,HDR` (Chrome keeps only the last
  `--disable-features`), with `--force-color-profile=srgb`, keeps the queries false and the bytes exact: the T-311 probe
  reads (51, 153, 153) in canvas and DOM with `DYNAMIC-RANGE high=false` (`work/t-415/srgb-probe.log`). Which of the
  three features matters was not isolated. The harnesses now log `DYNAMIC-RANGE` and stop on `high=true`.
- SwiftShader (Xvfb): (51, 153, 153), no profile (`out/swift-hdr.png`).

## Why not convert by the profile

Converting (82, 151, 152) by the embedded matrix/TRC profile gives (51.54, 153.09, 153.07): the 8-bit P3 value is already
rounded, and the sRGB red is not recoverable exactly, so a conversion cannot meet an exact-colour oracle (prototype read
(52, 153, 153); the validator's PIL value (51, 153, 153) is lcms rounding, not the inverse). The conversion is also
per-pixel work on every frame and an ICC parser in the harness. The launch switch gives the renderer's own bytes.

## agent-browser detail

The CLI's `--args` **replaces** `AGENT_BROWSER_ARGS` (checked with `ps`: a session with env `--mute-audio` and CLI
`--args --disable-features=FooTest` had no `--mute-audio`). So `browser.ts` `launchArgs` cannot add one switch; phase 1
passes the whole real-GPU list through `--args` (`srgb-capture.ts` `srgbLaunchArgs`, a copy of `REAL_GPU_ARGS`), and phase 2
moves the two switches into `browser.ts` and drops the copy.

## Readback alternative

`window.botzin.match.capture(seconds)` (`match-engine.ts` `readFrame`) renders to an 8-bit `NoColorSpace` target and reads it
before presentation: raw by construction, but without the DOM HUD and with `capture` being changed by T-274. Not needed
while the launch switch is exact; kept as the fallback.
