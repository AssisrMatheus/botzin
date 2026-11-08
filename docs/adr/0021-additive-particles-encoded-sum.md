# 0021. Additive particles add their encoded colour to the linear scene target

- **Status:** Superseded by [0022](0022-exact-additive-particle-accumulation.md) (T-154 attempt 10, 2026-11-08); was Accepted (re-architect, T-154 attempt 4, 2026-11-08)
- **Date:** 2026-11-08

## Context

The original draws every additive particle with `glBlendFunc(GL_SRC_ALPHA, GL_ONE)` (stock
`game/fx/particleEngine.cc:972`) into an 8-bit framebuffer that holds sRGB-encoded values: the original never
linearises a colour, so a pass adds encoded values and clamps at 1 (`docs/research/sky-water.md`, "Framebuffer
space"). A dense trail (`WeaponBoltEmitter5`: a particle every 4 ms, colour 0.2 grey, sizes 0.5 to 6, 5 s,
`script:base/server/fxdata.cs:366-398`) therefore saturates to white over the sky (`work/t-154/run/p-*.png`,
`work/t-154/sheet3.png`).

The port renders into a linear half-float scene target and encodes once at the output (ADR 0015 D2/D4). Adding the
linear value of each particle there gives `E(L(d) + sum L(s_i))`, where `d` is the encoded background, `s_i` the
encoded particle colours, `L` the sRGB decode and `E` the encode. The original gives `min(1, d + sum s_i)`.

T-154 attempt 3 added a per-material switch in `apps/game/src/effects/particle-layer.ts`: an additive layer outputs its
modulated colour **without** the decode (`mix(linear, modulated, encodedAdditive)`), so the target sums
`L(d) + sum s_i` and the output shows `E(L(d) + sum s_i)`. Inverse-alpha layers keep the decode.

Values (encoded, `d` background, `S` the particles' sum; the first column is the original):

| d    | S   | original `d + S` | encoded source (chosen) | linear source (three.js default) |
| ---- | --- | ---------------- | ----------------------- | -------------------------------- |
| 0    | 0.2 | 0.20             | 0.49                    | 0.20                             |
| 0.25 | 0.2 | 0.45             | 0.54                    | 0.32                             |
| 0.5  | 0.2 | 0.70             | 0.68                    | 0.53                             |
| 0.5  | 0.4 | 0.90             | 0.81                    | 0.62                             |
| 0.8  | 0.2 | 1.00             | 0.91                    | 0.82                             |
| 0.8  | 0.4 | 1.00             | 1.00                    | 0.87                             |

## Decision

Keep the encoded source sum for additive particle layers, on by default, behind the `effects.encodedAdditive` lever
(flag off restores the linear sum). It is an approximation, chosen because every SingleCannon effect and most of a
Botzin match is seen over the bright sky and sand (encoded background 0.4 to 0.9), where it is within about 0.1 of
the original and the linear sum is 0.15 to 0.3 too dark and never saturates.

## Why

- **A. Linear source sum (three.js default).** Exact over black (`d = 0`), but dims and desaturates every additive
  effect over the bright backgrounds the game is played on; the trail stays blue-violet where the original is white
  (`work/t-154/port-linear-sheet.png`). Rejected as the default; kept as the lever's off state.
- **B. Encoded source sum (chosen).** One `mix` per fragment, no new pass. Overshoots over dark backgrounds (+0.29 at
  `d = 0, S = 0.2`), which in Botzin means shadowed terrain and water.
- **C. Exact sum in a separate accumulation target.** Draw the additive layers into their own half-float target
  (encoded sources, depth-tested against the scene depth), then composite `L(min(1, E(scene) + S))`. Exact for any
  number of overlapping particles. Needs a new stage at the ADR 0015 seams (`pipeline.ts`, `match-engine.ts`) and a
  rule for inverse-alpha layers that sit between additive ones; out of scope for a projectile-material task. The
  upgrade path if a look comparison over a dark background fails.
- **D. Whole pipeline in the encoded domain** (decode nothing, encode nothing). Matches the original's blending
  everywhere, but would supersede ADR 0015's linear HDR target and change every lit material and the fog and water
  work already matched in that space. Rejected.
- **E. Background-aware source** (sample the opaque scene through a viewport texture, output
  `L(b + s) - L(b)` per particle). Exact for one particle, too dark for stacked ones, and costs a framebuffer copy.
  Rejected.

## Consequences

- Additive particles look right over bright backgrounds and too bright over dark ones; a look check over a dark
  background must expect it or move to option C.
- The lever stays until option C lands or is ruled out; its cite names this ADR.
- Classic row 1's `shot` frame is re-blessed with this blend on (T-154).
