# DLSS and FSR for a WebGPU page: research notes

> **Status:** Built (research notes, 2026-11-17)

Date: 2026-11-17. Scope: whether a vendor upscaler (NVIDIA DLSS, AMD FSR 3 or FSR 4) can bring the image from the
dynamic-resolution render size back to output size in a three.js WebGPU page, and what could be done in its place.
The owner asked for this to be documented and **left for last, after the whole Modern preset**
([`../roadmap.md`](../roadmap.md), "After the Modern preset"). Frame generation is out of scope (owner, 2026-11-17).

Today's plan is unchanged: the resolve of [`../temporal-aa.md`](../temporal-aa.md) (`taau` when the render scale is
below 1, `fsr1` on the multisample path) is what upscales the dynamic-resolution image
([`../dynamic-resolution.md`](../dynamic-resolution.md)).

"Proposal" marks this note's own recommendation. `search-only` rows were seen in search results and not opened.

## 0. Sources register

| Key                  | Authors / org            | Title                                                                              | Venue / year                 | URL                                                                                                                                                                                                    | Kind          | Verified                                                                                 | Used for                                                                                      |
| -------------------- | ------------------------ | ---------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `amd-fsr-sdk`        | AMD (GPUOpen)            | AMD FSR SDK 2.4.0 "Redstone" (the FidelityFX SDK repository)                       | GitHub, 2026                 | https://github.com/GPUOpen-LibrariesAndSDKs/FidelityFX-SDK                                                                                                                                             | source code   | opened (README only)                                                                     | Component versions, target APIs, sample licence                                               |
| `amd-fsr3-upscaler`  | AMD (GPUOpen)            | FidelityFX Super Resolution 3.1.4 (FSR3) Upscaler manual                           | GPUOpen manuals              | https://gpuopen.com/manuals/fidelityfx_sdk/techniques/super-resolution-upscaler/                                                                                                                       | documentation | opened (partial: the middle of the page in summary)                                      | Inputs, quality ratios, jitter length, mip bias, GPU requirements                             |
| `heise-fsr41`        | M. Mantel (heise online) | After a long wait: AMD brings FSR 4.1 to older graphics cards                      | news, 2026-05-15             | https://heise.de/-11295174                                                                                                                                                                             | news          | opened                                                                                   | FSR 4's number formats and which GPUs run it                                                  |
| `opendlss-nr`        | maanHimself              | OpenDLSS-NR: a Vulkan reimplementation of NVIDIA's DLSS 5 Neural Rendering network | GitHub, 2026                 | https://github.com/maanHimself/OpenDLSS-NR                                                                                                                                                             | source code   | opened (README)                                                                          | What the browser "DLSS 5" demo is, its timings, its weights                                   |
| `wgpu-ffx`           | C. Fitzgerald            | wgpu-ffx: Port of FidelityFX Shaders to wgpu                                       | GitHub                       | https://github.com/cwfitzgerald/wgpu-ffx                                                                                                                                                               | source code   | opened (README)                                                                          | Proof that the FSR 3 upscaler's shaders run outside AMD's backends                            |
| `three-taau-docs`    | three.js                 | `TAAUNode` documentation page                                                      | threejs.org, current release | https://threejs.org/docs/pages/TAAUNode.html                                                                                                                                                           | documentation | opened                                                                                   | The shipped temporal upscaler's filter and defaults (the installed r186 file is `three-taau`) |
| `toms-dlss5-browser` | Tom's Hardware           | Modder gets Nvidia's DLSS 5 working in a web browser using WebGPU                  | news, 2026                   | https://www.tomshardware.com/pc-components/gpus/modder-gets-nvidias-dlss-5-working-in-a-web-browser-using-webgpu-147mb-browser-port-runs-on-non-nvidia-gpus-and-macos-but-takes-two-seconds-per-render | news          | search-only (the body did not load; the headline says 147 MB and two seconds per render) | Pointer: press coverage of the demo                                                           |
| `babylon-fsr1-wgsl`  | Babylon.js               | Pull request 16994: FSR 1 ported to WGSL                                           | GitHub                       | https://github.com/BabylonJS/Babylon.js/pull/16994                                                                                                                                                     | pull request  | search-only                                                                              | Pointer: another engine also ships only FSR 1, because later versions are a C library         |
| `fsr2-wgpu`          | jms55                    | fsr2_wgpu: FSR 2 bindings for wgpu                                                 | GitHub                       | https://github.com/jms55/fsr2_wgpu                                                                                                                                                                     | source code   | search-only                                                                              | Pointer: a native binding to AMD's static libraries, not a port                               |
| `websr`              | sb2702                   | WebSR: neural super-resolution networks as WebGPU compute shaders                  | GitHub                       | https://github.com/sb2702/websr                                                                                                                                                                        | source code   | search-only                                                                              | Pointer: a small network run per frame in a browser, for video                                |

Already registered and used here: `three-forum-tu` (Usnul's temporal upscaler on the three.js forum, re-read
2026-11-17), `three-taau`, `three-fsr1`, `fsr2-readme`, `fsr1`.

## 1. The answer

| Upscaler                                      | Reachable from a WebGPU page?             | Why                                                                                                                                                                                                                                                                        |
| --------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **DLSS Super Resolution**                     | No                                        | A native NVIDIA library for DirectX and Vulkan applications. A page has no way to load it. The browser demo in the news is a different network and is not usable (section 2)                                                                                               |
| **FSR 4** (machine-learned)                   | No                                        | Part of AMD's SDK for "DirectX 12 or Vulkan applications" (`amd-fsr-sdk`). Its model runs in a number format tied to recent Radeon hardware (FP8 on RX 9000; an INT8 form announced for RX 7000 and RX 6000, `heise-fsr41`). The trained model is AMD's, not an open asset |
| **FSR 3.1 upscaler** (analytic, no network)   | Not as shipped; **portable in principle** | It is a set of compute and pixel passes over colour, depth and motion vectors. `wgpu-ffx` runs AMD's shaders on wgpu, natively and marked experimental. No WGSL or TSL port was found (section 3)                                                                          |
| **FSR 2**                                     | Same as FSR 3.1                           | The FSR 3.1 upscaler is its successor; the only wgpu project found binds AMD's native libraries (`fsr2-wgpu`)                                                                                                                                                              |
| **FSR 1** (spatial)                           | Yes, shipped                              | `fsr1()` in three.js r186 (`three-fsr1`)                                                                                                                                                                                                                                   |
| **`taau`** (temporal, three.js' own)          | Yes, shipped                              | `taau()` in r186 (`three-taau`): a 9-tap Blackman-Harris resolve, current-frame weight 0.025 (`three-taau-docs`)                                                                                                                                                           |
| **A small neural upscaler of the port's own** | Possible, unproven for games              | Convolution networks run as WebGPU compute shaders for video (`websr`); the one game-style experiment found is "slow as sin for now" with ghosting (`three-forum-tu`, 2026-05-09)                                                                                          |

So neither DLSS nor FSR 4 is a future option for a browser game, on any GPU, and no web standard exposes them. What
is open after the Modern preset is a **better temporal upscaler written in TSL**, with the FSR 3.1 upscaler as its
reference design.

## 2. The "DLSS 5 in a browser" demo

A WebGPU demo reported in September 2026 as DLSS 5 running in a browser comes from `opendlss-nr`. From its README:

- It reimplements DLSS 5's **Neural Rendering** network, which re-renders a finished frame. "Input and output are
  the same resolution; it is not an upscaler." DLSS Super Resolution is "a different network" and is not
  implemented.
- The repository ships **no weights**: "You supply the weights". It states that it contains no NVIDIA software or
  weights and that the user is responsible for the licences of the model data. Press reports say the demo's weights
  came from a leaked library (`toms-dlss5-browser`, search-only).
- Its WebGPU port takes "72 ms at 512x512", against 2.7 ms for the native path on an RTX 4070 SUPER; the native
  path takes 12.6 ms at 2560x1440.

It is not usable here on three counts: it does not upscale; its only weights are NVIDIA's, which the port may not
ship or ask players to obtain; and 72 ms for a quarter-megapixel image is more than four whole frames at 60 fps.

## 3. The FSR 3.1 upscaler as a design to port

What AMD's manual states (`amd-fsr3-upscaler`; the items marked with an asterisk were read in summary and are to be
checked at the source before a task relies on them):

| Item             | Value                                                                                                                         |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Inputs           | Colour, depth and motion vectors at render size*; optional reactive mask and transparency mask (R8)_; exposure, or automatic_ |
| Quality modes    | Native AA 1.0x, Quality 1.5x, Balanced 1.7x, Performance 2.0x, Ultra Performance 3.0x per axis*                               |
| Jitter sequence  | 18, 23, 32 and 72 phases for those modes; `ceil( 8 x ratio^2 )` for a custom ratio*                                           |
| Texture mip bias | `log2( render / display ) - 1`: -1.58, -1.76, -2.0, -2.58*                                                                    |
| Accumulation     | At output size, with a Lanczos kernel of which a 4x4 footprint is sampled                                                     |
| Sharpening       | RCAS, "a 5-tap filter configured in a cross pattern" (the same pass FSR 1 ends with)                                          |
| GPU requirements | "typed UAV load and R16G16B16A16_UNORM support"                                                                               |

How it lines up with the port:

- **Inputs.** The Modern frame already produces colour, depth and velocity for `taau`
  ([`../frame.md`](../frame.md), "Buffers"). A reactive mask (pixels whose colour has no motion vector: particles,
  water, effects) is new; `wgpu-ffx` has not implemented the pass that generates one.
- **Ratios.** The controller's steps 0.67, 0.59 and 0.5 are FSR's 1.5x, 1.7x and 2.0x
  ([`../dynamic-resolution.md`](../dynamic-resolution.md), "Scale steps"), so its quality modes are the port's steps.
- **Formats.** "Typed UAV load" is reading from a storage texture. In WebGPU that is read-write storage, which the
  port's compute rules avoid ([`../compute-and-threads.md`](../compute-and-threads.md)); a port would restructure
  those passes as read-one, write-another, and use half-float where AMD uses 16-bit normalised.
- **Licence.** AMD's samples are MIT (`amd-fsr-sdk`). The licence of the upscaler's shader sources was not read
  (the README links a licence page that was not opened); the ADR checks it. A port is the project's own TSL written
  from the documented algorithm either way, as with every other technique on these pages.
- **Cost.** No per-frame timing table was found on the manual page read. `fsr2-readme` gives 1.1 to 2.0 ms for
  FSR 2 on mid-range desktop GPUs ([`../temporal-aa.md`](../temporal-aa.md), "Cost").

## 4. Other routes

- **Tune `taau` first.** A forum implementation got from a 3x3 Gaussian to Catmull-Rom for both reprojection and
  upscale, clips history to the neighbourhood's bounding box, and lengthens the jitter sequence with the ratio; its
  author shows 1.5x and 2x working and a 10x stress test (`three-forum-tu`). These are changes to one node.
- **A learned upscaler of the port's own.** Small super-resolution networks run in browsers as WebGPU compute
  shaders for video (`websr`). For a game it needs motion vectors, a temporal history and a trained model the
  project owns; nothing found does that at frame rate.
- **WebNN.** Not found in a shipping browser for this use in the searches of 2026-11-17 (search-only; not
  registered).

## 5. Proposal: what "last" would be

1. Ship the Modern preset with `taau` and `fsr1` as specified.
2. Measure `taau` at the controller's lowest steps on the host at 2560x1440: image quality on the three hard cases
   (projectile trails, water, particles) and its resolve time.
3. Only if that image is not good enough, open an ADR that compares, in this order: tuning `taau` (section 4); a TSL
   port of the FSR 3.1 upscaler's accumulation with a reactive mask (section 3); the port's own small network. DLSS
   and FSR 4 are not candidates.
4. Whatever is chosen stays a level of the Anti-aliasing setting, keeps the all-on rule
   ([`../frame.md`](../frame.md)), and is a screen-space pass.
