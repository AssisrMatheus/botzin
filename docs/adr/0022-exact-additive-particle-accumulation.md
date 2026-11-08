# 0022. Additive particles accumulate in their own target and composite as the original's 8-bit add

- **Status:** Accepted (re-architect, T-154 attempt 10, 2026-11-08); supersedes [0021](0021-additive-particles-encoded-sum.md)
- **Date:** 2026-11-08

## Context

The original draws additive particles with `glBlendFunc(GL_SRC_ALPHA, GL_ONE)` and depth writes off
(`bin:0x509bad`, `bin:0x509bbb`; stock `particleEngine.cc:972`) into an 8-bit framebuffer of sRGB-encoded values, so a
pixel ends at `min(1, d + S)`: the encoded background `d` plus the encoded colours `S` of every particle over it.
The port renders into a linear half-float scene target (ADR 0015 D2). ADR 0021 kept an approximation: each additive
particle adds its encoded colour into the linear target, giving `E(L(d) + S)`.

T-154 measured what that costs once every other rule matched the original. The trail particles read from the
original's memory agree with the port's in count, spread, size, colour and age (attempts 8 and 9,
`work/t-154/a8/`). Over the bright sky, the encoded sum leaves the trail's halo short of white: the port drew about
10% less white area than the original at 2.0 and 3.2 s of flight. Re-applying the original's add to the port's own
particles (`work/t-154/a9/predict.py`) brings those moments within 5%.

## Decision

Draw the additive particle layers into their own half-float target and composite them as the original's framebuffer
adds them:

- `apps/game/src/effects/additive-pass.ts`: a second `pass()` over the match scene restricted to one camera layer
  (`ADDITIVE_LAYER`, 7). It uses the scene pass's MSAA sample count and shares its depth texture without clearing
  it, so the particles are depth-tested against the world. It clears its colour to 0; the scene's background colour
  is lifted for that render only. The target then holds `S`, because each layer still outputs its encoded colour
  (`particle-layer.ts`, `encodedAdditive` forced to 1) under source-alpha/one blending. The layers stay in the scene
  (the Classic material audit still finds them); the scene pass, which sees layer 0, skips them.
- `apps/game/src/renderer/pipeline.ts`: the scene stage's colour becomes `L(min(1, E(scene) + S))` while the
  accumulation is on. The stage list stays `scene, output` (ADR 0015 seams, Classic audit unchanged); the pass is
  owned by the pipeline and disposed with it.
- `singlecannon-effects.ts` moves its additive layers to that camera layer and turns the composite on. Lever
  `effects.exactAdditive` (default on) switches back to ADR 0021's encoded sum. Inverse-alpha layers stay in the scene
  pass.

## Why

- **A. Encoded sum in the linear target (ADR 0021).** No extra target. Wrong where it matters for SingleCannon:
  over sky (`d` 0.6 to 0.9) with partial cover (`S` 0.1 to 0.4) it is 0.05 to 0.1 dark. That is the halo, and it
  cost the late trail 10% of its white area. Kept as the lever's off state.
- **B. Exact accumulation (chosen).** Exact for any number of overlapping particles: the target holds the sum, and the
  composite applies the original's add and clamp once. Cost: one MSAA half-float target at drawing-buffer size and one
  extra pass over the additive layers only (measured in T-154's task file).
- **C. The whole pipeline in the encoded domain.** Matches every blend the original makes, but supersedes ADR 0015's
  linear target and changes every lit material, the fog and the water. Rejected for this need.
- **D. A background-aware source** (sample the opaque scene and output `L(b + s) - L(b)` per particle). Exact for one
  particle and too dark for stacks. Rejected.

## Consequences

- Additive particles always draw over inverse-alpha particles and other translucent objects, because the composite
  follows the scene pass. The original sorts all particles of one emitter by depth and blends in that order.
  SingleCannon's emitters never mix the two blends, so its look is unaffected; a weapon whose additive and
  inverse-alpha effects overlap would need a per-layer order. Other additive effects (world smoke, shapes such as the
  projectile's `lenz`) still use the linear target until they move to the accumulation layer.
- One more render target: its size follows the drawing buffer and its memory counts in the restart-memory row.
- The lever and `describe()` keep the old path testable; the Classic audit still sees only the `scene` and `output`
  stages.
