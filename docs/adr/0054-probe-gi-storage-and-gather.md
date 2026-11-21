# 0054. Probe GI: SH9 irradiance on every level, an octahedral visibility tile on Ultra, a per-fragment gather from storage buffers

- **Status:** Proposed (re-architect, T-464, 2026-11-20); needs the independent review
- **Date:** 2026-11-20

## Context

[`global-illumination.md`](../modern-rendering/global-illumination.md) section 3 specifies probe GI baked against the
static BVH (ADR 0027) on GI quality `high` and `ultra`, rebaked through the lighting scheduler (ADR 0028, entry 13). Its
storage line is a proposal: "second-order spherical harmonics of irradiance (nine RGB coefficients in seven RGBA16F
texels) on `high`; an 8x8 octahedral irradiance tile (RGBA16F) plus the load-time 16x16 hit-distance tile on `ultra`",
with three copies of the irradiance (display, target, previous; [`lighting-rebakes.md`](../modern-rendering/lighting-rebakes.md),
"Memory"). The shading side was left open between r186's `LightProbeGrid` node and the port's own node.

Facts that bear on it (T-464):

- **Memory.** The `ultra` grid holds 49,152 probes (4 m over a 512 m square, 3 layers). An 8x8 RGBA16F irradiance tile is
  512 bytes per probe, 25 MB a copy, 75 MB for three, plus 50 MB of 16x16 RG16F distance tiles
  (`lighting-rebakes.md`, "Memory"). SH9 in seven `vec4` of f32 is 112 bytes a probe: 5.5 MB a copy.
- **Bindings.** WebGPU's default `maxStorageBuffersPerShaderStage` is 8, and the port asks for no raised limits (r187
  `WebGPUBackend.js:97`, `requiredLimits` `{}`). A lit material's fragment stage already binds five storage buffers
  with GI quality `medium` (sky visibility and its ground, the static sun shadow and its ground, `skySH`); a bounce pass
  binds the BVH's four (nodes, index, attributes, transforms). Every buffer the probes add counts against the 8.
- **Diffuse irradiance is low frequency.** SH9 holds the irradiance of any distant lighting to within a few percent
  (Ramamoorthi and Hanrahan 2001; the port already evaluates the sky ambient that way, `sky-ambient-sh.ts`). An 8x8
  octahedral irradiance tile carries more directional detail than diffuse irradiance needs; what DDGI's tiles add that
  SH cannot is the **visibility** term (`majercik-2019-ddgi`): a Chebyshev test on the mean and mean square of the hit
  distance, which stops light leaking through thin walls between a probe and a fragment.
- **`LightProbeGrid`** (r187 `examples/jsm/lighting/LightProbeGrid.js`) is a world-aligned box of SH in 3D textures with
  no visibility, and its bake renders six cube faces per probe. A terrain-following layout cannot be expressed as one box
  without spending most texels on solid ground or empty sky (global-illumination.md, "Why not reuse r186's
  `LightProbeGrid`").

## Decision

1. **Irradiance is SH9 on both levels**, folded with the clamped cosine's constants in the basis and order of the sky
   ambient (`FOLD`, `sky-ambient-sh.ts`), packed as seven `vec4` (f32) per probe in storage buffers: display, target and
   previous, plus up to two scratch copies for the bounce chain.
2. **Ultra adds an 8x8 octahedral visibility tile per probe** (mean and mean square of the first-hit distance, four rays
   per texel), geometry-only, baked once at load into the display buffer's tail (two texels per `vec4`). The material
   gather applies DDGI's Chebyshev weight from it; the bounce passes do not (back-face weighting only). The level file's
   `gi.storage` value `octahedral` names this ("SH9 + octahedral visibility"); renaming it waits for the settings test's
   enum order (outside T-464's write paths).
3. **The gather is the port's own node**, one WGSL function per irradiance buffer (a `wgslTagFn`), used per fragment by
   every lit opaque material through the `lighting` seam's `getGI` and by each bounce pass at its hits: the eight probes
   around the point in (x, z, height above the ground), trilinear, DDGI's smooth back-face term, switched-off probes
   skipped, a fade to the sky ambient outside the grid and above the top layer.
4. **Buffers are packed to the binding budget:** the probe positions and the column grounds share one buffer, the probe
   sky's nine coefficients ride in the ray scratch buffer's tail, the visibility tiles in the display buffer's tail. A
   material binds two more storage buffers (seven in all at `ultra`), a bounce pass at most eight.

## Why

| Option                                                                    | Verdict                       | Why                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SH9 everywhere, octahedral visibility on Ultra, own gather (this ADR)     | **Chosen**                    | One irradiance format and one evaluation for sky and probes; Ultra keeps the leak test that matters; 54 MB at Ultra (T-464 measured: irradiance copies 16.5, scratch 11.0, visibility 25.2) instead of about 125 MB; fits the 8-binding default |
| 8x8 octahedral irradiance + 16x16 distance on Ultra (the spec's proposal) | Rejected for now              | About 125 MB at Ultra; a bilinear tile read per probe (four loads) is no cheaper than seven SH loads; the extra directional detail is invisible in diffuse light. Revisit if a look comparison shows SH9 ringing                                |
| r187 `LightProbeGrid` shading node, fed from compute                      | Rejected                      | World-aligned box (wastes probes on a terrain-following layout), no visibility, 3D textures written from compute would need a format and binding path of their own                                                                              |
| Hardware-filtered 3D textures for the SH (seven trilinear reads)          | Rejected                      | Trilinear filtering cannot carry the per-probe back-face and visibility weights, which are the leak handling                                                                                                                                    |
| A half-resolution screen-space gather pass (the reference's structure)    | Kept as the measured fallback | Per-fragment evaluation needs no pass, history or upsample; T-464 measures its cost per level, and the screen pass is the step if it is over budget                                                                                             |
| Raising `maxStorageBuffersPerShaderStage` at device request               | Not needed                    | The packing fits the default; a raised limit would be a renderer-wide change for one feature                                                                                                                                                    |

## Consequences

- One SH evaluation code path serves the sky ambient and the probes; the bake's sky misses read the ambient's own
  anchored coefficients, so a probe in the open sees exactly the sky ambient.
- The per-fragment cost is eight probes of seven loads each (plus four tile loads each on Ultra), measured per level in
  T-464 and recorded in the level file's cites.
- A future feature that adds a storage buffer to every lit material (a light buffer, T-463) must count bindings: at
  Ultra a lit material holds seven of the eight.
- The level file keeps `gi.storage` `octahedral` for Ultra with the meaning above until the settings test's enum order is
  changed with it.
