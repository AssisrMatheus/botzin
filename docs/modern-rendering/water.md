# Water surface

> **Status:** Built (T-461) at every Liquid quality level, `classic` to `ultra`, with acid and lava; validator pending.
> What the code does, and where it departs from the plan below, is in "Liquids as built (T-461)".

The Modern water surface: waves, normals and roughness, foam, interaction ripples, refraction, absorption and
in-water scattering, and the view of the surface from below. What the water **reflects** is the separate
Reflections setting ([`reflections.md`](reflections.md)). The owner wants the Modern water to look like the reference
shots (2026-11-10). The research behind this page, with its sources, is
[`research/water-surface.md`](research/water-surface.md); the reference's water is analysed in
[`research/capture-water-post-aa.md`](research/capture-water-post-aa.md), sections 1 and 2.

## Reasoning

**What the reference does** (`cap-*`, the canal and harbour frames):

- **Waves from an FFT ocean**: a 256x256 spectrum in 7 to 8 cascades of different tile lengths, advanced in time
  with the deep-water dispersion relation and inverse-transformed in compute every frame, one 256-texel row per
  workgroup in shared memory; about 0.15 ms. The same cascades displace the mesh and give the normals.
- **Displacement fades in shallow water** by `tanh( 2 x depth x 2 pi / wavelength )`, and the whole water result
  fades over the first half unit of depth, so the waterline has no hard edge.
- **Roughness from slope variance**, taken from the mips of a texture that stores the slopes and their squares, so
  distant water turns broadly glossy instead of sparkling.
- **Foam** from four sources: whitecaps from a persistent term where the surface folds (the Jacobian), shallow
  water from the terrain depth, the shoreline from the scene-depth difference, and fast flow.
- **Interaction ripples**: a two-buffer wave equation on 1024x1024 around the camera, damped by 0.97 per step;
  0.04 ms.
- **Refraction** of a scene-colour copy, offset by the slope and the water's thickness, with the offset dropped when
  the sample would be in front of the water; per-channel absorption and an in-water scatter term lit by the sun
  with a forward-scattering phase; Schlick Fresnel at 0.02; fog removed from the refracted colour and re-applied at
  the surface.
- The water is shaded **deferred**: a small water G-buffer, then one full-screen pass. About 1.2 ms in all with
  water over most of the screen, reflection included.

**What three.js r186 gives** ([`research/water-surface.md`](research/water-surface.md), section 1): no FFT ocean (its
`webgpu_ocean` example is a flat plane with a scrolled normal map and a planar mirror), but every building block of
one (compute with shared-memory arrays and barriers, storage textures with automatic mips), and templates for the
cheaper parts: two-phase flowing normal maps (`Water2Mesh`), refraction with depth rejection
(`webgpu_backdrop_water`), and the ripple equation in compute (`webgpu_compute_water`).

**Decisions:**

1. **The reference's techniques, a forward material.** The water stays one transparent material: Classic's water
   material plus Modern hooks, as ADR 0018 requires ("Modern adds only through hooks, never a second copy of a
   material"). A deferred water pass would need a second water material and a split scene pass so particles stay in
   order, and would move about 116 MB of G-buffer per frame at 1080p to save overdraw that one flat water plane does
   not have. Every visual technique of the reference survives the change; only where it is computed differs.
2. **A shared-memory FFT in TSL compute** for the live tiers, one 256-invocation workgroup per row. A 256-point
   complex row with ping-pong is 4 KB of the 16 KB WebGPU allows per workgroup; 512-point rows do not fit. Full 32-bit
   floats in the kernel (r186 has no practical 16-bit path), half-float outputs that every device can filter.
3. **A baked loop for Low.** Bandwidth arithmetic puts eight live 256x256 cascades at about 1.3 ms on a phone. Low
   bakes a looping FFT animation once at load (frequencies quantised so it loops exactly), or falls back to two
   flowing normal maps, which is the reference's own older water look.
4. **Caustics are a required future feature** (owner, 2026-11-14), though the reference draws none, even under water.
   They are not specified yet (see "Future required features" below), so their tier and cost are open.
5. **The spectrum is built on the CPU, the rest on the GPU** (T-202 spec pass, 2026-11-10). The initial amplitudes
   change only when a wave lever changes; building four 256x256 cascades in TypeScript took 76 ms in Bun
   (`work/t-202/check2.ts`), acceptable at load and on a debug lever change, and it makes the GPU input bit-identical
   to the CPU reference the tests use. The wind **direction** never rebuilds it: the spectrum is built along +x and the
   water samples it in a frame rotated by the wind angle.
6. **One storage buffer for the FFT, transformed in place** per row and per column. Each workgroup reads its whole
   line into shared memory and writes it back to the same line, so no two workgroups touch the same data and the
   buffer needs no ping-pong (storage buffers are read-write in core WebGPU; only storage **textures** are limited).
7. **Medium moves the Classic grid's vertices up and down** (owner, 2026-11-10: "best looking with best
   performance"; this replaces the T-202 spec pass's flat Medium). The Classic grid's 4-unit vertex spacing carries
   only waves longer than about 16 units, so Medium takes **height only** (no choppy sideways shift) from the two
   longest cascades (250 m and 59 m), times the `tanh` depth fade of section 6. That is one filtered vertex fetch per
   vertex of a grid of about 16,000 vertices (512 units at 4-unit spacing): close to free, and it gives the swell a
   moving silhouette against the shore and the horizon that normals alone cannot. The shorter cascades stay
   normal-only; choppy displacement and the finer camera-following grid start at High.

## Specification

Every code block on this page is a **reference sketch, not run**, written against the installed three.js r186
(`apps/game/node_modules/three/`) unless it says it was run. The pure TypeScript pieces in
["Reference code for the tests"](#reference-code-for-the-tests) were run (`bun run work/t-202/reference.ts`,
2026-11-10) and their printed results are quoted there.

### Frame order and inputs

| Step | Job                                                                | Where           | Runs                                          | Levels       |
| ---- | ------------------------------------------------------------------ | --------------- | --------------------------------------------- | ------------ |
| 0    | Build `h0` per cascade, upload                                     | CPU             | Load, and when a wave lever changes           | Medium-Ultra |
| 1    | Time evolution into the FFT buffer                                 | Compute, 2D     | Per frame (Medium: one cascade per frame)     | Medium-Ultra |
| 2    | Inverse FFT, rows                                                  | Compute         | After 1                                       | Medium-Ultra |
| 3    | Inverse FFT, columns                                               | Compute         | After 2                                       | Medium-Ultra |
| 4    | Assembly: displacement, slopes, squared slopes, Jacobian foam      | Compute, 2D     | After 3                                       | Medium-Ultra |
| 5    | Slope mips (variance)                                              | Render or comp. | After 4                                       | Medium-Ultra |
| 6    | Ripple steps (stamps folded in)                                    | Compute, 2D     | 0 to n per frame, fixed rate from accumulator | Medium-Ultra |
| 7    | Scene pass: the water draws with its hooks (vertex, then fragment) | Render          | Per frame                                     | All          |
| L    | Baked loop: steps 1-5 for 32 frames into array layers              | Compute         | Once at load (Low); CPU fallback in a worker  | Low          |

All jobs run from the water feature's `update` in this order with explicit `renderer.compute` calls, before
`pipeline.render()` (`compute-and-threads.md`, "Rules for every compute job"). Each `renderer.compute` call is one
timestamp pair, so steps 1 to 4 are separate calls with names `water spectrum`, `water fft rows`,
`water fft columns`, `water assembly`, and the ripple step is `water ripples`.

**Units and constants.** One Torque unit is taken as one metre (`HYPOTHESIS`; nothing in the simulation reads the
waves, so a wrong scale only changes the look, and `water.windSpeed` absorbs it). `g = 9.81`. Scene axes are three's:
`y` up, Torque `(x, y, z)` at scene `(x, z, -y)` (`water.ts:166-169`).

**Inputs the port already has:**

| Input                             | From                                                                                                        | Used by                                 |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Water region and surface height   | `fluidRegion( position, scale )` (`water-depth.ts:28`), `region.surfaceZ`                                   | Grid, depth texture, ripple window      |
| Terrain height under the water    | `terrainHeightAt` (`water-depth.ts:86`)                                                                     | The metric depth texture (below)        |
| The real-time sun                 | `scene-lighting.ts:146-168` (one `DirectionalLight`, `sunColorNode`)                                        | Glint, scatter                          |
| Wind direction                    | `snapshot.hud.windDirection` (the sky already reads it, `match-engine.ts`, `draw`)                          | Rotation of the wave frame              |
| Fog                               | `FogModel.factor( distance )`, `colorLinear` (`world-fog.ts:86-100`)                                        | De-fog and re-fog of the refracted path |
| Bots and projectiles in the water | `render-kit/effects/player-water.ts` (`splashesInto`, `:62`), `render-kit/effects/splash.ts` (splash spawn) | Ripple stamps                           |
| Eye under water                   | `water.isEyeSubmerged()` (`water.ts:358`), `material.side` flip (`water.ts:371`)                            | Underside branch                        |

**The metric depth texture** (Modern only, built once per map at load): the Classic depth maps are alpha ramps that
saturate at `ShoreDepth` (`research/sky-water.md`, lines 70-71), so the depth fade and shallow foam need depth in
units. A 512x512 `RedFormat` half-float `DataTexture` over the same region and texel centres as the Classic maps:
`surfaceZ - terrainHeightAt( heights, x, y )`, with `DataUtils.toHalfFloat`
(`three/src/extras/DataUtils.js:150`). 512 KB; linear filtering; disposed with the feature.

### Levels

| Feature             | Low                                                 | Medium                                                  | High                                       | Ultra                                           |
| ------------------- | --------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------- |
| Wave source         | Baked FFT loop, 128x128 x 32 frames x 2 cascades    | Live FFT, 3 cascades x 128x128, round-robin             | Live FFT, 4 cascades x 256x256             | 7 cascades x 256x256 (the reference)            |
| Displacement        | none                                                | height only, 2 long cascades, Classic grid (Decision 7) | choppy, depth fade, camera-following grid  | same, finer grid (384 quads)                    |
| Normal filtering    | bilinear                                            | bilinear                                                | bilinear                                   | bicubic within 50 m                             |
| Roughness           | from the baked variance                             | from slope variance                                     | same                                       | same                                            |
| Foam                | baked Jacobian term; shallow from the depth texture | Jacobian, 1 layer; + shoreline                          | Jacobian with persistence, 3 layers        | + camera-window foam with blur feedback         |
| Ripples             | —                                                   | 256x256 window                                          | 512x512 window                             | 1024x1024 window                                |
| Refraction          | Classic alpha by depth                              | colour copy, slope offset, depth rejection              | same                                       | same                                            |
| Absorption, scatter | per channel by the depth texture; constant tint     | by view thickness; sun x phase                          | + sky ambient, height colour shift         | same                                            |
| Underside           | Classic filter                                      | Classic filter                                          | Snell's window + total internal reflection | same                                            |
| Caustics            | —                                                   | —                                                       | —                                          | area-ratio gain on the bed (as built, T-461)    |
| Target cost         | about 0.4 ms on a phone                             | 0.5 ms on an integrated GPU                             | 0.8 ms on a mid-range GPU                  | 1.0 ms; with reflection, the reference's 1.2 ms |

**Per-level numbers** (look values, tuned against the reference shots; lengths related by `phi^3 ~ 4.236` so the
tilings do not line up, after `rtryan`'s golden-ratio rule):

| Level  | N   | Cascade tile lengths (m)                          | Update                | Ripple window, texel | Grid quads, reach                    |
| ------ | --- | ------------------------------------------------- | --------------------- | -------------------- | ------------------------------------ |
| Low    | 128 | 250, 59 (baked, loop 32 s)                        | 32 frames at load     | —                    | Classic plane                        |
| Medium | 128 | 250, 59, 13.9                                     | one cascade per frame | 256, 0.125 m         | Classic grid, height from 2 cascades |
| High   | 256 | 250, 59, 13.9, 3.29                               | all every frame       | 512, 0.125 m         | 256, 724 m                           |
| Ultra  | 256 | 250, 59, 13.9, 3.29, 0.776, 0.183, 1060 (a swell) | all every frame       | 1024, 0.125 m        | 384, 724 m                           |

**Bands** (`gasgiant` `WavesGenerator.cs`, cutoffs at six lattice steps): cascade `c` keeps wave numbers
`[ b( c ), b( c + 1 ) )` with `b( 0 ) = 0`, `b( c ) = 6 x 2 pi / L( c )` for `c > 0`, and the last cascade open-ended to
its Nyquist `pi N / L`. Each wave number is then counted once.

### The lever group

`apps/game/src/renderer/features/water-params.ts`, pure data like `tone-params.ts` (`@botzin/levers/schema` is
allowed in production; nothing here builds a node). Off by default; the water feature builds nothing while
`water.enabled` is off or the preset is Classic. The lever kinds are those `packages/levers/src/schema.ts` accepts:
`flag`, `number: [ default, min, max, step ]`, `options` with `value`, and `colour`.

```ts
// Reference sketch, not run.
import { defineLevers } from '@botzin/levers/schema';

/** The water levels in order; `low` and `ultra` are listed but refused until built. */
export const WATER_LEVELS = ['low', 'medium', 'high', 'ultra'] as const;

/** The levels the feature can build today (the rest are refused with an error value). */
export const BUILT_WATER_LEVELS: readonly (typeof WATER_LEVELS)[number][] = [
  'medium',
  'high'
];

export const waterLevers = defineLevers(
  'water',
  {
    absorptionB: {
      cite: 'per metre; blue absorbed least (pope-fry, pure water about 0.015 /m at 440 nm); look value',
      number: [0.06, 0, 2, 0.005]
    },
    absorptionG: { cite: 'per metre; look value', number: [0.09, 0, 2, 0.005] },
    absorptionR: {
      cite: 'per metre; red absorbed first (pope-fry, about 0.35 /m at 650 nm); look value',
      number: [0.45, 0, 2, 0.005]
    },
    choppiness: {
      cite: 'lambda of x + lambda D(x) (tessendorf eq. 44)',
      number: [0.8, 0, 2, 0.01]
    },
    enabled: { cite: 'off by default; Modern only', flag: false },
    fetch: {
      cite: 'JONSWAP fetch in metres (horvath); a river is fetch-limited',
      number: [20000, 100, 500000, 100]
    },
    foamCells: {
      cite: 'Worley cells per tile of the baked pattern, an integer so it tiles (research/foam.md); re-bakes',
      number: [8, 2, 32, 1]
    },
    foamCore: {
      cite: 'field offset above foamEdge where the brighter inner tone starts; cartoon two-tone look (owner 2026-11-10)',
      number: [0.15, 0, 0.5, 0.01]
    },
    foamDecay: {
      cite: 'per second, exp(-decay dt) (godot-ocean fft_unpack)',
      number: [0.6, 0, 10, 0.01]
    },
    foamEdge: {
      cite: 'threshold on the weighted foam field: the cartoon edge (owner 2026-11-10; research/foam.md)',
      number: [0.5, 0.05, 0.95, 0.01]
    },
    foamGrow: {
      cite: 'per second where J < whitecap bias (godot-ocean)',
      number: [2, 0, 20, 0.05]
    },
    foamScale: {
      cite: 'metres per pattern tile at the rest position; look value',
      number: [6, 0.5, 40, 0.1]
    },
    foamShoreSpacing: {
      cite: 'metres of water thickness between shoreline foam bands (fontmarty-foam); look value',
      number: [0.6, 0.1, 5, 0.05]
    },
    foamStrength: {
      cite: 'multiplier after the clamped sum, as the reference (cap-water, ps_376804.txt:804-807)',
      number: [1, 0, 2, 0.01]
    },
    foamWall: {
      cite: 'wall width of the sparse layer in cells; medium is twice this (research/foam.md); re-bakes',
      number: [0.06, 0.01, 0.3, 0.005]
    },
    foamWarp: {
      cite: 'domain warp of the pattern in cells (research/foam.md); re-bakes',
      number: [0.4, 0, 1, 0.01]
    },
    foamWhitecap: {
      cite: 'Jacobian bias below which foam grows (tessendorf eq. 45-47)',
      number: [0.6, -1, 2, 0.01]
    },
    level: {
      cite: 'docs/modern-rendering/water.md, Levels; low and ultra refused until built',
      options: WATER_LEVELS,
      value: 'high'
    },
    phaseG: {
      cite: 'Henyey-Greenstein mean cosine of the in-water scatter (pbr-hg); look value',
      number: [0.5, -0.9, 0.95, 0.01]
    },
    refractionScale: {
      cite: 'screen offset per unit slope per metre of thickness: the reference 0.005 (cap-water)',
      number: [0.005, 0, 0.05, 0.0005]
    },
    rippleDamping: {
      cite: 'per step: the reference 0.97 (cap-water S-RIPPLE)',
      number: [0.97, 0.8, 1, 0.001]
    },
    rippleStepHz: {
      cite: 'fixed step rate, never per frame: speed is about 0.6 texel per step (work/t-202/reference.ts)',
      number: [30, 5, 120, 1]
    },
    roughnessBase: {
      cite: 'base roughness before the variance term (cap-water Normals)',
      number: [0.02, 0, 1, 0.005]
    },
    scatter: {
      cite: 'in-water scatter albedo colour (cap-water); look value',
      colour: '#1d5a52'
    },
    shoreFade: {
      cite: 'thickness in metres over which the water fades in: the reference 0.5 (cap-water)',
      number: [0.5, 0, 4, 0.05]
    },
    spread: {
      cite: 'multiplies the cos-2s spreading exponent (horvath; 1 = his fit)',
      number: [1, 0.1, 4, 0.05]
    },
    swell: {
      cite: 'Horvath swell term 0..1: narrows the directional spread',
      number: [0, 0, 1, 0.01]
    },
    windSpeed: {
      cite: 'JONSWAP U10 in m/s (horvath); the direction comes from the match wind',
      number: [6, 0.5, 30, 0.1]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/renderer/features/water-params.ts'
  }
);

/** The live values the water feature reads each frame; the lever group writes into it (debug builds). */
export const waterParams: {
  -readonly [
    K in keyof typeof waterLevers.defaults
  ]: (typeof waterLevers.defaults)[K];
} = { ...waterLevers.defaults };

/** Lever keys whose change rebuilds `h0` (everything else is a live uniform). */
export const SPECTRUM_KEYS = ['fetch', 'spread', 'swell', 'windSpeed'] as const;
```

Binding in `apps/game/src/debug/levers.ts` follows the tone group:
`registry.bind( waterLevers, { ... } )` with `cell( waterParams, key )`, one cell per key.
`docs/architecture/levers.md` gets a "Modern look development: water" table in the same form as the tone and grade
one.

### 1. Spectrum initialisation (CPU)

**Algorithm** (`tessendorf` sections 4.3-4.6, `horvath`, `gasgiant` `InitialSpectrum.compute`, opened 2026-11-10):

1. Lattice: `N x N` wave vectors `k = ( n - N/2, m - N/2 ) x dk`, `dk = 2 pi / L`.
2. Dispersion with finite depth `D` (the depth lever is the map's `ShoreDepth`, 20 on world_1):
   `w( k ) = sqrt( g k tanh( min( k D, 20 ) ) )`, `dw/dk = g ( tanh( kD ) + kD sech^2( kD ) ) / ( 2 w )`.
3. JONSWAP with the TMA depth factor: `alpha = 0.076 ( U^2 / ( F g ) )^0.22`,
   `w_p = 22 ( g^2 / ( U F ) )^( 1/3 )`, `S( w ) = alpha g^2 / w^5 x exp( -5/4 ( w_p / w )^4 ) x gamma^r x TMA( w )`,
   `r = exp( -( w - w_p )^2 / ( 2 sigma^2 w_p^2 ) )`, `sigma` 0.07 at or below the peak and 0.09 above,
   `gamma = 3.3`; `TMA` is `0.5 w_h^2` for `w_h <= 1`, `1 - 0.5 ( 2 - w_h )^2` below 2, else 1, with
   `w_h = w sqrt( D / g )`.
4. Directional spreading, cos-2s: `D( theta ) = Q( s ) |cos( theta / 2 )|^( 2s )`, `s = 6.97 ( w / w_p )^5` at or below
   the peak and `9.77 ( w / w_p )^-2.5` above (`horvath`, as `gasgiant` `SpreadPower`), plus the swell term
   `16 tanh( w / w_p ) swell^2`; `Q( s ) = 2^( 2s - 1 ) Gamma( s + 1 )^2 / ( pi Gamma( 2s + 1 ) )` evaluated exactly
   (Lanczos log-gamma) rather than `gasgiant`'s polynomial fit, so the CPU reference integrates to 1 (checked:
   1.00000 at the peak).
5. Wave-number density: `S( kx, ky ) = S( w ) D( theta ) ( dw/dk ) / k`.
6. Amplitudes with Gaussian noise from a seeded generator:
   `h0( k ) = ( xi_r + i xi_i ) / sqrt( 2 ) x sqrt( S dk^2 / 2 )`, zero outside the cascade's band. Then
   `E |h0|^2 = S dk^2 / 2`, and the variance of the real height field is `sum S dk^2` over the band (checked below).
7. Upload per cascade `( Re h0( k ), Im h0( k ), Re h0( -k ), -Im h0( -k ) )` and `( kx, kz, 1 / |k|, w )` as two
   `rgba32float` `DataTexture` layers (`DataArrayTexture`, one layer per cascade), read with `textureLoad` (no
   filtering, so `float32-filterable` is not needed). 4 cascades x 256^2 x 32 B = 8 MB.

The CPU code is `initialSpectrum`, `spectrumK`, `jonswapTma`, `spreading` and `dispersion` in
["Reference code for the tests"](#reference-code-for-the-tests). The feature calls it at load and when a key of
`SPECTRUM_KEYS` changes (debug only; at most once per frame, coalesced).

**Wind re-roll (Ultra, optional).** The spectrum is built once along +x and the water samples it in a frame rotated by
the wind angle (section 6). On Ultra, a gameplay wind re-roll may instead re-initialise a second spectrum in the
background and cross-fade the two over the wind's ease time, so the waves change with the wind rather than turn with
it. Off unless measured to be worth its CPU spectrum build ([`time-of-day-weather.md`](time-of-day-weather.md), "6. Gameplay wind").

### 2. Time evolution (compute)

`h~( k, t ) = h0( k ) e^( i w t ) + conj( h0( -k ) ) e^( -i w t )`, then the eight real fields `gasgiant` merges,
packed two per complex value because each field is real (`Re` carries one, `Im` the other):

| Pair | Re                      | Im                       |
| ---- | ----------------------- | ------------------------ |
| 0    | `Dx = i kx / k h~`      | `Dz = i kz / k h~`       |
| 1    | `h = h~` (height)       | `dDx/dz = -kx kz / k h~` |
| 2    | `dh/dx = i kx h~`       | `dh/dz = i kz h~`        |
| 3    | `dDx/dx = -kx^2 / k h~` | `dDz/dz = -kz^2 / k h~`  |

Packing `A + iB` of two real fields' spectra works because the inverse transform is linear and both results are real
(`gasgiant` `TimeDependentSpectrum.compute`). The output index is shifted by `N/2` on both axes so `k = 0` lands at
FFT index 0 (the CPU `evolve` does the same), which replaces `gasgiant`'s separate sign-permute pass.

```ts
// Reference sketch, not run.
import {
  cos,
  Fn,
  globalId,
  instancedArray,
  ivec3,
  sin,
  textureLoad,
  uniform,
  uvec2,
  vec2
} from 'three/tsl';

/** One vec2 per (field pair, cascade, texel): pairs x cascades x N x N; sized once for the largest level. */
const fft = instancedArray(PAIRS * MAX_CASCADES * N * N, 'vec2').setName(
  'water fft buffer'
);
const seconds = uniform(0);

/** Complex product. */
const cmul = (a: Node<'vec2'>, b: Node<'vec2'>) =>
  vec2(a.x.mul(b.x).sub(a.y.mul(b.y)), a.x.mul(b.y).add(a.y.mul(b.x)));

const evolve = Fn(() => {
  // [N/16, N/16, cascades] workgroups of 16 x 16: every invocation is inside the grid, no guard needed when N % 16 = 0.
  const texel = globalId.xy;
  const cascade = globalId.z;
  const h0 = textureLoad(h0Texture, ivec3(texel, cascade)); // ( h0(k), conj h0(-k) )
  const wave = textureLoad(waveTexture, ivec3(texel, cascade)); // ( kx, kz, 1/k, w )
  const phase = wave.w.mul(seconds);
  const e = vec2(cos(phase), sin(phase));
  const h = cmul(h0.xy, e).add(cmul(h0.zw, vec2(e.x, e.y.negate())));
  const ih = vec2(h.y.negate(), h.x); // i h
  const kx = wave.x;
  const kz = wave.y;
  const invK = wave.z;
  // Pack two real fields as A + iB: (a + i b) where a, b are the complex spectra of each.
  const pack = (a: Node<'vec2'>, b: Node<'vec2'>) =>
    vec2(a.x.sub(b.y), a.y.add(b.x));
  const shifted = texel.add(uvec2(N / 2)).bitAnd(uvec2(N - 1));
  const base = cascade
    .mul(N * N)
    .add(shifted.y.mul(N))
    .add(shifted.x);
  const stride = MAX_CASCADES * N * N;
  fft.element(base).assign(pack(ih.mul(kx.mul(invK)), ih.mul(kz.mul(invK))));
  fft
    .element(base.add(stride))
    .assign(pack(h, h.mul(kx.mul(kz).mul(invK)).negate()));
  fft.element(base.add(2 * stride)).assign(pack(ih.mul(kx), ih.mul(kz)));
  fft
    .element(base.add(3 * stride))
    .assign(
      pack(
        h.mul(kx.mul(kx).mul(invK)).negate(),
        h.mul(kz.mul(kz).mul(invK)).negate()
      )
    );
})()
  .compute([N / 16, N / 16, cascades], [16, 16, 1])
  .setName('water spectrum');
```

The `k = 0` texel has `1 / k` set to 0 at upload, so it contributes nothing. **Medium round-robin:** the node takes
the cascade from a uniform instead of `globalId.z` and is dispatched `[ N/16, N/16, 1 ]`; that cascade's own
`seconds` is the frame time when it updates, and its foam step uses the time since its previous update.

### 3. Inverse FFT: Stockham, one 256-invocation workgroup per line

**Algorithm.** Radix-2 Stockham autosort (`govindaraju`; same shape as `godot-ocean` `fft_compute.glsl`): `log2 N`
stages, each reading one half of a `2N` shared array and writing the other, with a `workgroupBarrier()` between
stages; the output comes out in natural order, so there is no bit-reversal pass. Invocation `i` computes output `i`
of each stage: with `span = 2^s`, `r = ( i >> s ) & 1`, `j = ( ( i >> ( s + 1 ) ) << s ) + ( i & ( span - 1 ) )`,
`w = e^( +i pi ( j & ( span - 1 ) ) / span )`, `out[ i ] = in[ j ] + ( 1 - 2r ) w in[ j + N/2 ]`. All `N` invocations
work in every stage (one complex multiply each). Shared memory: `workgroupArray( 'vec2', 2N )`, 4 KB at `N = 256`,
a quarter of the 16 KB core limit (`mdn-limits`).

The rows pass and the columns pass are the same kernel with a different index map; each is one dispatch of
`[ 1, N, PAIRS x cascades ]` workgroups of `[ N ]` invocations (`workgroupId.y` the line, `workgroupId.z` the field
pair and cascade). With an array dispatch there is no generated guard and none is needed: every invocation maps to
one element (`compute-and-threads.md`, "Dispatch shapes"). The same code serves `N = 128` (Medium and Low) with
`[ 128 ]` invocations.

```ts
// Reference sketch, not run.
import {
  cos,
  float,
  Fn,
  localId,
  sin,
  uint,
  vec2,
  workgroupArray,
  workgroupBarrier,
  workgroupId
} from 'three/tsl';

const LOG2N = Math.log2(N);

/** The inverse FFT of every row (`axis = 'rows'`) or every column of every field, in place in `fft`. */
const fftPass = (axis: 'columns' | 'rows') =>
  Fn(() => {
    const i = localId.x; // 0 .. N-1
    const line = workgroupId.y;
    // z runs over pairs x active cascades; map it to the buffer's pair x MAX_CASCADES + cascade layout.
    const field = workgroupId.z
      .div(cascades)
      .mul(MAX_CASCADES)
      .add(workgroupId.z.mod(cascades));
    const base = field.mul(N * N);
    /** Buffer index of element `t` of this workgroup's line. */
    const at = (t: Node<'uint'>) =>
      axis === 'rows'
        ? base.add(line.mul(N)).add(t)
        : base.add(t.mul(N)).add(line);
    const shared = workgroupArray('vec2', 2 * N);

    shared.element(i).assign(fft.element(at(i)));
    workgroupBarrier();

    // Stages unrolled in JavaScript: s, span and the halves are constants in the generated WGSL.
    for (let s = 0; s < LOG2N; s += 1) {
      const span = 1 << s;
      const from = (s % 2) * N;
      const to = ((s + 1) % 2) * N;
      const r = i.shiftRight(s).bitAnd(1);
      const j = i
        .shiftRight(s + 1)
        .shiftLeft(s)
        .add(i.bitAnd(span - 1));
      const angle = float(j.bitAnd(span - 1)).mul(Math.PI / span); // + : inverse
      const w = vec2(cos(angle), sin(angle));
      const a = shared.element(j.add(from));
      const b = shared.element(j.add(N / 2 + from));
      const t = vec2(
        b.x.mul(w.x).sub(b.y.mul(w.y)),
        b.x.mul(w.y).add(b.y.mul(w.x))
      );
      const sign = float(1).sub(float(r).mul(2));

      shared.element(i.add(to)).assign(a.add(t.mul(sign)));
      workgroupBarrier();
    }

    fft.element(at(i)).assign(shared.element(i.add((LOG2N % 2) * N)));
  })()
    .compute([1, N, PAIRS * cascades], [N, 1, 1])
    .setName(`water fft ${axis}`);
```

The CPU mirror of exactly this index arithmetic is `inverseStockhamRow`; against the O(N^2) DFT it differs by at most
3.1e-12 on a random 64x64 grid (run 2026-11-10), so a GPU result within 1e-4 of the DFT checks the kernel, not the
algorithm. Twiddles may move to a `uniformArray` of `N - 1` vec2 if `cos`/`sin` per stage measure slow; the
reference computes them.

### 4. Assembly: displacement, slopes, Jacobian foam

Per cascade texel, from the eight real fields (`gasgiant` `WavesTexturesMerger.compute`, `godot-ocean`
`fft_unpack.glsl`):

- displacement `( lambda Dx, h, lambda Dz )`;
- slopes `sx = ( dh/dx ) / ( 1 + lambda dDx/dx )`, `sz = ( dh/dz ) / ( 1 + lambda dDz/dz )` (the choppy surface's
  slope), stored with their squares `( sx, sz, sx^2, sz^2 )` so the mips hold the moments;
- the Jacobian `J = ( 1 + lambda dDx/dx )( 1 + lambda dDz/dz ) - ( lambda dDx/dz )^2` (`tessendorf` eq. 45-47);
- foam `f = clamp( f_prev exp( -decay dt ) + max( 0, bias - J ) grow dt, 0, 1 )` (`godot-ocean`, with `dt` so it does
  not follow the frame rate).

Outputs, one layer per cascade, `rgba16float` (write-only storage is core, filtering is core;
`compute-and-threads.md`, storage formats):

| Texture                      | Channels                        | Mips | Notes                                             |
| ---------------------------- | ------------------------------- | ---- | ------------------------------------------------- |
| `displacement[ 0 ]`, `[ 1 ]` | `lambda Dx, h, lambda Dz, foam` | no   | Ping-pong: the pass reads foam from the other one |
| `slopes`                     | `sx, sz, sx^2, sz^2`            | yes  | Feeds normals and roughness                       |

Two storage textures written per dispatch, inside the core limit of four (`mdn-limits`). The previous foam is read
from the other displacement texture as an ordinary texture (`textureLoad`), never read and written in one step.

```ts
// Reference sketch, not run.
import {
  clamp,
  exp,
  Fn,
  globalId,
  ivec2,
  max,
  textureLoad,
  textureStore,
  uniform,
  vec4
} from 'three/tsl';
import { HalfFloatType, StorageArrayTexture } from 'three/webgpu';

const makeLayers = (mips: boolean) => {
  const t = new StorageArrayTexture(N, N, MAX_CASCADES);
  t.type = HalfFloatType;
  if (mips) {
    t.generateMipmaps = true; // mip levels are allocated (`Textures.js:295-296`, `:538-541`)
    t.minFilter = LinearMipmapLinearFilter; // the default LinearFilter would never read them
    (t as unknown as { mipmapsAutoUpdate: boolean }).mipmapsAutoUpdate = true; // see "Variance mips"
  } else {
    t.generateMipmaps = false;
  }
  return t;
};
const displacement = [makeLayers(false), makeLayers(false)] as const;
const slopes = makeLayers(true);
const lambda = uniform(0.8);
const dt = uniform(0);
const grow = uniform(2);
const decay = uniform(0.6);
const bias = uniform(0.6);

/** `from` holds last frame's foam; `to` receives this frame's. */
const assemble = (from: StorageArrayTexture, to: StorageArrayTexture) =>
  Fn(() => {
    const texel = globalId.xy;
    const cascade = globalId.z;
    const index = cascade
      .mul(N * N)
      .add(texel.y.mul(N))
      .add(texel.x);
    const stride = MAX_CASCADES * N * N;
    const p0 = fft.element(index); // Dx, Dz
    const p1 = fft.element(index.add(stride)); // h, dDx/dz
    const p2 = fft.element(index.add(2 * stride)); // dh/dx, dh/dz
    const p3 = fft.element(index.add(3 * stride)); // dDx/dx, dDz/dz
    const jxx = p3.x.mul(lambda).add(1);
    const jzz = p3.y.mul(lambda).add(1);
    const jxz = p1.y.mul(lambda);
    const jacobian = jxx.mul(jzz).sub(jxz.mul(jxz));
    const sx = p2.x.div(jxx);
    const sz = p2.y.div(jzz);
    const previous = textureLoad(from, ivec2(texel)).depth(cascade).w;
    const foam = clamp(
      previous
        .mul(exp(decay.mul(dt).negate()))
        .add(max(bias.sub(jacobian), 0).mul(grow).mul(dt)),
      0,
      1
    );

    textureStore(
      to,
      texel,
      vec4(p0.x.mul(lambda), p1.x, p0.y.mul(lambda), foam)
    )
      .depth(cascade)
      .toWriteOnly();
    textureStore(slopes, texel, vec4(sx, sz, sx.mul(sx), sz.mul(sz)))
      .depth(cascade)
      .toWriteOnly();
  })()
    .compute([N / 16, N / 16, cascades], [16, 16, 1])
    .setName('water assembly');

const assembly = [
  assemble(displacement[0], displacement[1]),
  assemble(displacement[1], displacement[0])
];
```

The layer of a store is the store node's depth node (`StorageTextureNode.js:259-267` builds it as the WGSL
`textureStore( t, uv, layer, value )` argument, `WGSLNodeBuilder.js:821-835`); whether `.depth()` on the node
returned by `textureStore` reaches that property in r186 is `HYPOTHESIS` until the first run (the alternative is
`storageTexture( slopes ).store( uv, value )` on a node whose `depthNode` is set first).

### 5. Variance mips

**Finding (2026-11-10, read in r186):** a `StorageTexture` regenerates its mips after a compute write because
`Bindings.js:453` checks `texture.mipmapsAutoUpdate === true`, which `StorageTexture.js:62` sets. A
`StorageArrayTexture` never sets that field (`StorageArrayTexture.js:22-60`), so **its mips are not regenerated by
default**. The mip generator itself loops over every array layer (`WebGPUTexturePassUtils.js:348-351`), so setting
`mipmapsAutoUpdate = true` on the array texture by hand is the first thing to try (`HYPOTHESIS` until run; the
assembly sketch does it). Mip levels exist only when `generateMipmaps` is true (`Textures.js:295-296, 538-541`), and
are sampled only with a mipmap `minFilter`.

**Fallback**, if the hand-set flag does not work: a compute downsample per level, a 2x2 box average of the four
moments from level `m` (sampled) into level `m + 1` (a write-only `StorageTexture` view per level), 8 dispatches at
`N = 256`; the reference does it in two (`cap-water` S-FFT), which a later optimisation may copy with shared memory.

**Reading the variance** in the fragment: `m = texture( slopes, uv ).depth( c )` with automatic level selection;
`variance_c = ( m.z - m.x^2 ) + ( m.w - m.y^2 )`, clamped at 0 (half-float rounding can make it slightly negative).
Cascades are independent, so their variances add.

### 6. Displacement: height on the Classic grid (Medium), a camera-following grid (High, Ultra)

**Grid.** At High the water mesh's geometry is swapped (not its material) for a `Q x Q`-quad grid (`Q` 256 on High,
384 on Ultra) built once: vertex `( u, v )` in `[ -1, 1 ]^2` maps to a world offset `R x warp( u ), R x warp( v )`
from the grid centre with `warp( u ) = u ( a + ( 1 - a ) u^2 )`, `R = 724` m (the 512-unit block's diagonal, so the
grid covers the block from anywhere in it) and `a = 0.044`, giving 0.25 m spacing at the centre and about 16 m at
the rim. The centre is the camera's `xz` snapped to the centre spacing, so vertices near the camera never swim;
vertices are clamped to the water region in the vertex stage (outside vertices collapse onto the border, degenerate
triangles draw nothing). The Classic geometry is put back when the level drops or the feature turns off.

**Per-cascade fade by grid density**, so a cascade is not displaced where the grid cannot carry it: weight
`w_c = smoothstep( L_c / 8, L_c / 16, spacing )` with `spacing = R x Δu x ( a + 3 ( 1 - a ) u^2 )` (the warp's
derivative times the grid step `Δu = 2 / Q`), evaluated per vertex from `max( |u|, |v| )`.

**Depth fade** (the reference's, `cap-water`): each cascade's displacement times
`tanh( 2 x depth x 2 pi / lambda_c )`, `lambda_c` the cascade's longest band wavelength (`L_c / 6`, the band edge),
`depth` from the metric depth texture. The vertex shader caps the argument at 10, where the result already rounds to 1 in f32. This keeps the deep-water displacement finite on Metal. Zero depth gives zero displacement (oracle 5). The reference adds a floor
`800 / lambda^2` whose purpose was not determined; it is left out until a capture shows the shoreline needs it.

**The wave frame.** World `xz` is rotated by the wind angle `theta_w` into the spectrum's frame (spectra are built
along +x): `p = R( -theta_w ) xz`, sampled at `p / L_c`; the displacement's `( Dx, Dz )` is rotated back by
`R( theta_w )`.

```ts
// Reference sketch, not run. A WaterHooks.position (see "Material hooks").
const position: WaterHooks['position'] = ({ classic }) => {
  const xz = classic.xz; // world xz of the snapped, warped, clamped vertex
  const p = rotate(xz, windAngle.negate());
  const depth = textureLevel(depthTexture, fluidUv(xz), 0).r; // vertex stage: explicit level
  const offset = vec3(0).toVar();
  for (let c = 0; c < cascades; c += 1) {
    const d = textureLevel(displacementNow, p.div(lengths[c]), 0).depth(c).xyz;
    const fade = tanh(
      min(depth.mul((2 * 2 * Math.PI) / bandWavelength[c]), 10)
    );
    offset.addAssign(d.mul(fade).mul(gridWeight(c)));
  }
  const horizontal = rotate(offset.xz, windAngle);
  return vec3(
    xz.x.add(horizontal.x),
    classic.y.add(offset.y),
    xz.y.add(horizontal.y)
  );
};
```

`classic.y` is the Classic height with its waves and eye warp (`water.ts:293-320`), so the eye warp still applies.
Storage textures in the vertex stage need full WebGPU, not compatibility mode (`compute-and-threads.md`,
"Pitfalls"); High is not offered on a compatibility device.

**Medium (Decision 7)** uses the same hook on the **Classic geometry**, no grid swap: `cascades` is 2 (the 250 m and
59 m tiles), only `offset.y` is used (`horizontal` is dropped, so vertices stay on the Classic grid), and
`gridWeight` is 1 because the Classic 4-unit spacing carries both tiles (shortest band about 10 m, over two vertex
spacings). Medium updates one cascade per frame, so a cascade's height steps every third frame; for these long waves
the step is about a centimetre (a 0.5 m swell with a 12 s period, arithmetic), which nobody sees. The displacement is
read as a sampled texture, not a storage binding, so Medium should also run on a compatibility-mode device;
`HYPOTHESIS` until checked that r186 binds it that way in the vertex stage. If it does not, Medium on such a device
keeps the flat plane.

### 7. Material hooks on the Classic water material

ADR 0018 Decision 2.2: Modern adds through hooks on `water.ts`, never a second material. The hooks are optional
functions that receive the Classic nodes and return replacements; **with no hooks set, `createWater` builds exactly
the nodes it builds today**, so Classic's graph, cache key and pixels do not change (the Classic readback oracle).

```ts
// Reference sketch, not run: the additions to apps/game/src/render-kit/world/water.ts.

/** What the Classic water hands a Modern hook. */
export type WaterClassicNodes = {
  /** The Classic composed colour, linear, premultiplied by `coverage` (`water.ts:267-271`). */
  readonly premultiplied: Node<'vec3'>;
  readonly coverage: Node<'float'>;
  /** Depth-map coordinates of the fragment (`local`, `water.ts:171`). */
  readonly local: Node<'vec2'>;
  /** The Classic block haze, 0..1 (`water.ts:257`). */
  readonly haze: Node<'float'>;
  /** The Classic vertex position (waves and eye warp applied, `water.ts:316-320`). */
  readonly position: Node<'vec3'>;
};

/** Modern's hooks: each optional; unset means the Classic node is used unchanged. */
export type WaterHooks = {
  readonly colour?: (classic: WaterClassicNodes) => Node<'vec4'>;
  readonly position?: (classic: WaterClassicNodes) => Node<'vec3'>;
  /** A replacement geometry (the High grid); the Classic plane comes back when unset. */
  readonly geometry?: BufferGeometry;
};

// Inside createWater, after the Classic nodes are built (names as in water.ts today):
const classicColour = vec4(premultiplied, coverage);
const classicPosition = vec3(/* the existing positionNode expression */);
const classicNodes: WaterClassicNodes = {
  coverage,
  haze,
  local,
  position: classicPosition,
  premultiplied
};

material.colorNode = classicColour;
material.positionNode = classicPosition;

/** Sets or clears the Modern hooks; clearing restores the very same Classic node objects. */
const setHooks = (hooks: WaterHooks | undefined) => {
  material.colorNode = hooks?.colour?.(classicNodes) ?? classicColour;
  material.positionNode = hooks?.position?.(classicNodes) ?? classicPosition;
  mesh.geometry = hooks?.geometry ?? geometry;
  material.needsUpdate = true;
};
// ...and `setHooks` is returned beside `update`, `setEye`, `dispose`.
```

`environment.ts` passes `setHooks` through next to `eyeSubmerged` (one line), so `match-engine.ts` can hand it to
the water feature. The blend state stays Classic's (`ONE, ONE_MINUS_SRC_ALPHA`): the Modern colour hook returns
`( colour, 1 )` because it composes the scene behind itself through the refraction, and `( 0, 0 )` never occurs
where water is drawn. Reflection stays whatever the material has (none today); its hook belongs to
[`reflections.md`](reflections.md) (roadmap M-08).

### 8. Normals, roughness, Fresnel and glint (fragment)

1. **Slopes and normal.** Rotate the fragment's world `xz` into the wave frame (section 6), sum the slopes of every
   cascade (`texture( slopes, p / L_c ).depth( c ).xy`, rotated back) plus the ripple slope (section 11):
   `N = normalize( -sx, 1, -sz )` in scene axes.
2. **Roughness.** `r = base + ( 0.5 x sum_c variance_c )^( 1/4 )`, then `r = mix( r, 0.8, foam )` (`cap-water`
   "Normals", `ps_376189.txt:442-466`); clamped to `[ 0.02, 1 ]`. It drives the glint's width here and the
   reflection's blur when a reflection hook exists.
3. **Fresnel.** Schlick, `F = 0.02 + 0.98 ( 1 - max( N.V, 0 ) )^5`.
4. **Glint.** The real-time sun as a GGX lobe: `alpha = r^2`, `H = normalize( L + V )`,
   `D = alpha^2 / ( pi ( ( N.H )^2 ( alpha^2 - 1 ) + 1 )^2 )`, Smith-Schlick visibility, times `F( V.H )`, the sun's
   colour and intensity and `N.L`. It is added after the refracted, absorbed and scattered colour, so bloom can halo
   it. `L` comes from the lighting's sun uniform, not Classic's mission constant (`water.ts:223-228`). The colour is
   the anchored sun colour at the ground: the mission's `Sun.color` at the mission's sun, times
   `T( 0, mu ) / T( 0, mu0 )` for a moved sun; set at load and again on a sky-state change as a `LIGHTING_DEPENDENTS` ([`lighting-rebakes.md`](lighting-rebakes.md))
   entry ([`time-of-day-weather.md`](time-of-day-weather.md), "1.3 Sun colour per altitude, anchored to the mission's sun" and section 3.3,
   entry 9).

```ts
// Reference sketch, not run.
const normalAndRoughness = Fn(([xz]: [Node<'vec2'>]) => {
  const p = rotate(xz, windAngle.negate());
  const slope = vec2(0).toVar();
  const variance = float(0).toVar();
  const foam = float(0).toVar();
  for (let c = 0; c < cascades; c += 1) {
    const m = texture(slopes, p.div(lengths[c])).depth(c);
    slope.addAssign(m.xy);
    variance.addAssign(
      max(m.z.sub(m.x.mul(m.x)).add(m.w.sub(m.y.mul(m.y))), 0)
    );
    foam.addAssign(
      texture(displacementNow, p.div(lengths[c])).depth(c).w.mul(foamWeight[c])
    );
  }
  const s = rotate(slope, windAngle).add(rippleSlope(xz));
  const normal = normalize(vec3(s.x.negate(), 1, s.y.negate()));
  const roughness = mix(
    roughnessBase.add(pow(variance.mul(0.5), 0.25)),
    float(0.8),
    foam.clamp(0, 1)
  ).clamp(0.02, 1);
  return vec4(normal, roughness);
});
```

### 9. Refraction, absorption, scatter, fog and shore fade (fragment)

In this order (`cap-water` section 2, the reference's water composite; `three-ex-backdrop` for the forward form;
`heckel-refraction-2023` walks through the same idea step by step in WebGL: a copy of the scene without the
refracting surface, read at the screen position plus a refracted offset. Its per-channel dispersion loop, which its
author found costly, is not part of this water):

1. **Thickness** `t`: the view-ray length between the surface and the scene behind it.
   `zw = linearDepth()` (this fragment), `zs = linearDepth( viewportDepthTexture( screenUV ) )`;
   `t = max( zs - zw, 0 ) x length( positionView ) / -positionView.z` (view-z difference turned into ray length).
2. **Refracted UV** `uvr = screenUV + N.xz x refractionScale x min( 50, t )`. **Depth rejection** (`three-ex-backdrop`
   lines 173-178): if `linearDepth( viewportDepthTexture( uvr ) ) < zw` the sample is in front of the water, so
   `uvr = screenUV`; the thickness is re-read at `uvr`.
3. **Scene behind**, `C = viewportSharedTexture( uvr ).rgb` (a copy made once before the water draws,
   `three-viewport-tex`).
4. **De-fog**: the scene behind was already fogged at its own distance `d_b = length( positionView ) + t`; unfog it,
   `C' = ( C - fogLinear x f( d_b ) ) / max( 1 - f( d_b ), 1e-3 )`, with `f` the one fog model's `factor`
   (`world-fog.ts:95`). On world_1 the fog starts at 300 units, so this only matters for far water.
5. **Absorption**: `T = exp( -t x absorption.rgb )`, `C'' = C' x T`.
6. **Scatter**: `S = ( 1 - T ) x scatter x ( sun x shadow x Ft x HG( mu, g ) + ambient )`, with
   `Ft = 0.98 - 0.98 ( 1 - cos )^5` the transmission Fresnel, `mu = dot( V, L )`,
   `HG( mu, g ) = ( 1 - g^2 ) / ( 4 pi ( 1 + g^2 - 2 g mu )^( 3/2 ) )` (`pbr-hg`), and `ambient` the lighting's
   ambient colour (High: plus a shift of the scatter colour with the FFT height `h`, the reference's term,
   `cap-water` `:1223-1233`).
7. **Surface**: `W = ( 1 - F ) x ( C'' + S ) + F x reflection + glint`, `reflection` 0 until the reflection hook
   exists.
8. **Re-fog at the surface**: Classic's own haze and the linear fog colour, `W' = mix( W, fogLinear, haze )`.
9. **Shore fade**: `out = mix( C, W', saturate( t / shoreFade ) )` against the **unmodified** scene `C`, and the
   hook returns `vec4( out, 1 )`.

`viewportDepthTexture` inside the match pipeline's scene pass (with MSAA) is `HYPOTHESIS` until run; the fallback is
the pipeline's depth pre-pass, which Medium and up have ([`frame.md`](frame.md)).

```ts
// Reference sketch, not run. A WaterHooks.colour; `If` inside `Fn` rather than nested `select` over vec3, which drew
// black in r186 (tone-grade.ts, 2026-11-10).
const colour: WaterHooks['colour'] = (classic) =>
  Fn(() => {
    const nr = normalAndRoughness(positionWorld.xz);
    const normal = nr.xyz;
    const toEye = normalize(cameraPosition.sub(positionWorld));
    const zw = linearDepth();
    const ray = length(positionView).div(positionView.z.negate());
    const thicknessAt = (uv: Node<'vec2'>) =>
      max(linearDepth(viewportDepthTexture(uv)).sub(zw), 0)
        .mul(ray)
        .mul(cameraFar.sub(cameraNear));
    const t0 = thicknessAt(screenUV);
    const uvr = screenUV
      .add(normal.xz.mul(refractionScale).mul(min(t0, 50)))
      .toVar();
    If(linearDepth(viewportDepthTexture(uvr)).lessThan(zw), () => {
      uvr.assign(screenUV);
    });
    const t = thicknessAt(uvr);
    const behind = viewportSharedTexture(uvr).rgb;
    const fb = fog.factor(length(positionView).add(t));
    const clear = behind.sub(fogLinear.mul(fb)).div(max(fb.oneMinus(), 1e-3));
    const transmittance = exp(absorption.mul(t).negate());
    const mu = dot(toEye, sunDirection);
    const hg = float(1)
      .sub(phaseG.mul(phaseG))
      .div(
        pow(
          float(1).add(phaseG.mul(phaseG)).sub(phaseG.mul(2).mul(mu)),
          1.5
        ).mul(4 * Math.PI)
      );
    const cosV = max(dot(normal, toEye), 0);
    const fresnel = float(0.02).add(pow(cosV.oneMinus(), 5).mul(0.98));
    const transmissionFresnel = float(0.98).sub(
      pow(cosV.oneMinus(), 5).mul(0.98)
    );
    const scatter = transmittance
      .oneMinus()
      .mul(scatterColour)
      .mul(sunColour.mul(transmissionFresnel).mul(hg).add(ambientColour));
    const surface = clear
      .mul(transmittance)
      .add(scatter)
      .mul(fresnel.oneMinus())
      .add(glint(normal, toEye, nr.w));
    const fogged = mix(surface, fogLinear, classic.haze);
    const fade = t.div(shoreFade).clamp(0, 1);
    return vec4(mix(viewportSharedTexture(screenUV).rgb, fogged, fade), 1);
  })();
```

`linearDepth()` in r186 returns a 0-1 value between the camera planes (`ViewportDepthNode.js:332`); the sketch
scales the difference by `far - near` to metres. Precision of that difference at long range is `HYPOTHESIS`; using
`perspectiveDepthToViewZ` on both depths is the exact alternative.

**Absorption defaults** are look values: red absorbed most, as pure water (`pope-fry`, 0.35 /m near 650 nm, 0.015 /m
near 440 nm), increased for a river's turbidity. First fit, as `water.md` asked before: at the map's `ShoreDepth` (20
on world_1), the deep colour should match Classic's opaque deep water within the 95% look tolerance
(`docs/architecture/validation.md`).

### 10. The underside (High, Ultra)

When `water.isEyeSubmerged()` the Classic material draws back faces (`water.ts:371`). The Modern colour hook then
takes the `frontFacing` false branch: `R = refract( -V, -N, 1.33 )` (from water into air, `wiki-snell`). If
`R = 0` (total internal reflection, outside Snell's window of about 97 degrees), the colour is the underwater fog
colour from [`fog.md`](fog.md) ("Underwater"); inside the window, the scene above at
`screenUV + R.xz x refractionScale x 50`, attenuated by the absorption over the eye's depth. Medium keeps Classic's
flat filter (`underwater-filter.ts`).

### 11. Ripples with stamps

**The equation** (`cap-water` S-RIPPLE): `next = ( sum of the 4 neighbours / 2 - previous ) x damping`, three
`r16float`-sized fields held as `rgba16float` (`r` used) `StorageTexture`s rotated each step (`previous`, `current`,
`next`: the third avoids read-write storage). 12.5 cm texels; window 256, 512 or 1024 texels by level.

**Fixed rate.** The step runs from an accumulator at `rippleStepHz`, never once per frame. The CPU reference measures
a ring of 18.00 texels after one second at 30 steps per second, the same at 30, 60 and 144 frames per second
(`rippleRadiusAfter`, run 2026-11-10); 0.6 texel per step, so 2.25 m/s at 0.125 m texels and 30 Hz. Stepping once
per frame would make the ring 4.8 times larger at 144 fps than at 30.

**Window that follows the camera with wrap-around.** World texel `w = floor( xz / 0.125 )`; texture texel
`t = w mod S`. The window's origin `o` (its minimum world texel) follows the camera in whole texels. A step keeps,
per texel, the world texel it holds, `w = o + ( ( t - o ) mod S )`; a texel whose `w` was outside the previous
window (`o_prev`) is new and is written 0, so moving the window never smears old waves across. Neighbours wrap in
texture space but read 0 across the window's seam. The result is multiplied by a fade that falls to 0 over the
outer 1/16 of the window (the reference's border), which also keeps the edge quiet.

**Stamps** from presentation events the renderer already has; nothing goes back to the simulation:

| Event                         | Source                                                                         | Stamp                                                         |
| ----------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Bot wading or swimming        | `render-kit/effects/player-water.ts` (in-water state, `splashesInto` at `:62`) | Each step while moving: radius 0.6 m, strength ∝ speed x step |
| Projectile entering the water | `render-kit/effects/splash.ts` (a splash spawns)                               | Once: radius 1 m, strength 1                                  |
| Explosion near the water      | the explosion's position, when within its radius of the surface                | Once: a ring, radius from the explosion's datablock           |
| Raindrop hitting the water    | The rain compute on rain maps (iceland), Medium up                             | Once per drop, at most `weather.rippleStampsPerFrame` a frame |

**Rain on rain maps** ([`time-of-day-weather.md`](time-of-day-weather.md), "4.2 Rain (iceland)"). A drop that falls
below the water plane writes a stamp, capped at `weather.rippleStampsPerFrame` per frame (32 on Medium, 64 on High and
Ultra); the rest are dropped. The rain stamps come from a compute pass, so with rain on, the stamp list is a storage
buffer sized once for the 16 event stamps plus the cap, its rain slots claimed by an `atomicAdd` counter. Where the
Water level has no ripple simulation (Low), Lagarde's procedural ripple normal (four layers enabled by the rain
intensity, `lagarde-2013-rain`) is added to the water normal instead.

The stamps live in a fixed `uniformArray` of 16 `vec4( x, z, radius, strength )` plus a count, filled by the shell
before the step and cleared after the first step that consumed them. The step kernel adds each stamp as
`strength x ( cos( pi min( d / radius, 1 ) ) + 1 ) / 2` (`three-ex-cwater`'s mouse stamp), so no second pass writes
the field.

```ts
// Reference sketch, not run.
const STAMPS = 16;
const stamps = uniformArray(
  Array.from({ length: STAMPS }, () => new Vector4()),
  'vec4'
);
const stampCount = uniform(0, 'int');
const origin = uniform(new Vector2(), 'ivec2'); // window minimum, world texels
const previousOrigin = uniform(new Vector2(), 'ivec2');
const damping = uniform(0.97);

const rippleStep = (
  previous: StorageTexture,
  current: StorageTexture,
  next: StorageTexture
) =>
  Fn(() => {
    const t = ivec2(globalId.xy);
    If(t.x.greaterThanEqual(S).or(t.y.greaterThanEqual(S)), () => {
      Return();
    });
    const local = t.sub(origin).mod(S).add(S).mod(S); // 0..S-1, distance from the window's minimum
    const world = origin.add(local);
    const wasOutside = world.x
      .lessThan(previousOrigin.x)
      .or(world.y.lessThan(previousOrigin.y))
      .or(world.x.greaterThanEqual(previousOrigin.x.add(S)))
      .or(world.y.greaterThanEqual(previousOrigin.y.add(S)));
    const height = float(0).toVar();
    If(wasOutside.not(), () => {
      const at = (dx: number, dy: number) => {
        const n = local.add(ivec2(dx, dy));
        const inside = n.x
          .greaterThanEqual(0)
          .and(n.y.greaterThanEqual(0))
          .and(n.x.lessThan(S))
          .and(n.y.lessThan(S));
        return select(
          inside,
          textureLoad(current, t.add(ivec2(dx, dy)).add(S).mod(S)).r,
          float(0)
        );
      };
      height.assign(
        at(1, 0)
          .add(at(-1, 0))
          .add(at(0, 1))
          .add(at(0, -1))
          .mul(0.5)
          .sub(textureLoad(previous, t).r)
          .mul(damping)
      );
      const xz = vec2(world).add(0.5).mul(TEXEL);
      Loop(stampCount, ({ i }) => {
        const s = stamps.element(i);
        const d = length(xz.sub(s.xy)).div(s.z).min(1);
        height.addAssign(
          cos(d.mul(Math.PI))
            .add(1)
            .mul(0.5)
            .mul(s.w)
            .mul(d.lessThan(1).select(1, 0))
        );
      });
      const edge = min(
        min(local.x, local.y),
        min(local.x.negate().add(S - 1), local.y.negate().add(S - 1))
      );
      height.mulAssign(
        float(edge)
          .div(S / 16)
          .clamp(0, 1)
      );
    });
    textureStore(next, t, vec4(height, 0, 0, 1)).toWriteOnly();
  })()
    .compute([Math.ceil(S / 8), Math.ceil(S / 8)], [8, 8])
    .setName('water ripples');
```

The water samples the current field at the fragment's world texel (wrapped) and takes its slope by central
differences, `( h( x + 1 ) - h( x - 1 ) ) / ( 2 x 0.125 )`; High also adds `h` to the vertex height inside the window.

### 12. Low: the baked loop

Frequencies are quantised so the animation loops: `w' = floor( w / w0 ) x w0` with `w0 = 2 pi / T`, `T = 32` s
(`tessendorf` section 4.2). At load, steps 1 to 5 run for `F = 32` times `t_i = i T / F` into `F` layers of two
`StorageArrayTexture`s (`displacement` without `xz`, `slopes` with mips), 128^2 x 32 x 8 B x 2 = 8 MB with mips under
11 MB, 2 cascades. Foam persistence is run over two loop periods and the second is kept, so the term is periodic too.
At run time the material samples layers `floor( t F / T ) mod F` and the next, mixed by the fraction (2 fetches per
cascade). On a device without compute the same bake runs in a worker with the CPU reference code (`inverseStockhamRow`
and the assembly in TypeScript, about 32 x 2 x 4 FFTs of 128^2) and uploads `DataArrayTexture`s; mips then come from
`generateMipmaps` on the upload.

### 13. Ultra extras

- **Bicubic normals within 50 m**: the slopes sampled with a 4-tap B-spline (bilinear taps at offset positions)
  where `length( positionView ) < 50`, bilinear beyond.
- **Camera-window foam with blur feedback** (`ang-sot`): a 256^2 foam field sharing the ripple window's origin and
  wrap rule; each step it takes `max( 0.98 x blur3x3( previous ), stamps + shoreline + ripple crests )`, so foam
  disperses; the water adds it to the foam weight.
- **Caustics**: required, not specified yet (Decision 4, "Future required features").

### Foam

| Source        | How                                                                                                                        | Input                       |
| ------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Whitecaps     | The persistent foam term, three foam texture layers weighted by the term to the powers 0.5, 1.5 and 4.5 (as the reference) | FFT assembly                |
| Shallow water | `smoothstep( foamShallowDepth, 0, depth )^4` from the metric depth texture                                                 | Section "Frame order"       |
| Shoreline     | The same curve on the thickness `t` (section 9): foam around bots and rocks standing in water                              | Scene depth (Medium and up) |
| Ultra extra   | The camera-window foam field with blur feedback                                                                            | Section 13                  |

The sources add into one foam field `s`; a hard, antialiased threshold on `s` draws the foam (the cartoon look
below). Foam also pushes roughness toward 0.8 (section 8).

#### Foam look and pattern

**The owner's choice (2026-11-10): cell-shaded, cartoon-like foam.** Foam is drawn as flat shapes with crisp edges,
in at most two tones, that **grow and shrink** with the foam amount instead of fading in and out. The rest of the
water stays as specified; only the foam is stylised. The research, with every source and its licence, is
[`research/foam.md`](research/foam.md).

**What the reference does (checked).** Three samples of a foam texture array, each at its own world-space scale plus a
shared scroll, weighted by the whitecap term to the powers 0.5, 1.5 and 4.5, **added and clamped**, then scaled by a
per-material strength (`cap-water` S-WPS, `ps_376804.txt:773-807`). With `f` between 0 and 1, `f^0.5` is the only
weight that shows at low foam, so the layer it multiplies must be the sparsest, and the `f^4.5` layer, seen only at
the crest, the densest. The water keeps that weighting and adds a threshold after it.

**How cartoon foam is made elsewhere.** A thresholded Voronoi or noise field, cut with a narrow step: Wind Waker's
circles in a cell (`nekoto-windwaker`), sine bands along the shore (`fontmarty-foam`), a depth mask that lowers a
noise cutoff (`roystan-toon`, `ameye-water`), Voronoi with displacement (`alisavakis-80lv`), and Sea of Thieves'
generated mask blended with painted shapes (`ang-sot`). The common trick is that the foam amount moves the
**threshold**, so shapes expand from their thickest part.

**Decision (proposal): bake fields, threshold at draw time.** The bake stores, per layer, a **foam field** (1 on the
middle of a foam wall, falling to 0 over a set width), not a finished mask. The water then cuts the weighted sum with
one antialiased step whose width comes from `fwidth`, so edges stay one pixel sharp at any distance and zoom, the way
distance-field text does:

    s    = f^0.5 x D_sparse( p ) + f^1.5 x D_medium( p ) + f^4.5 x D_dense( p ) + shallow + shoreline + bands
    edge = foamEdge,   w = 0.7 x fwidth( s )
    F    = smoothstep( edge - w, edge + w, s ) x foamStrength                       // the foam shape
    core = smoothstep( edge + foamCore - w, edge + foamCore + w, s )               // the inner, brighter tone
    foam = mix( foamShade, foamColour, core ) x toonLight
    toonLight = ambient + sun x smoothstep( -w2, w2, dot( N, L ) ),  w2 = fwidth( dot( N, L ) )   // two light bands

| Layer                  | Weight  | Field (cell units `q`, warped by a periodic fbm)                                                    |
| ---------------------- | ------- | --------------------------------------------------------------------------------------------------- |
| R: `D_sparse`, lacy    | `f^0.5` | Distance to the wall of large Worley cells, `1 - smoothstep( 0, w1, F2 - F1 )`, broken by a low fbm |
| G: `D_medium`, streaks | `f^1.5` | The same at twice the frequency with walls about twice as wide, union (max) with R                  |
| B: `D_dense`, blobs    | `f^4.5` | Round blobs: `1 - smoothstep( 0, r0, F1( 3 q ) )` times a coverage fbm, so crests fill in solid     |
| A: spare               | —       | Reserved for flow foam or a second pattern scale                                                    |

- **Shoreline bands** (cartoon only): `bands = aastep( 0.5, sin( 2 pi ( t / foamShoreSpacing - time x 0.15 ) ) ) x
shoreMask`, with `t` the water thickness (section 9) and `shoreMask` the shallow curve, so stripes of foam move in
  toward the shore and break up where the field is thin (`fontmarty-foam`).
- **When:** baked once at load by a TSL compute pass into one 512^2 RGBA8 storage texture with repeat wrap and mips
  (about 1.4 MB). r186 rebuilds a `StorageTexture`'s mips after the compute writes it
  (`renderers/common/StorageTexture.js:62`, `Bindings.js:453`). The noise must tile, so the bake uses its own
  periodic Worley and value noise (the cell index wraps modulo the period; lacunarity 2 keeps each octave periodic).
  The r186 MaterialX noises are not periodic, and TSL `mod` keeps the sign of negative values, so the wrap is
  `c - floor( c / P ) x P`. Cell counts, wall widths and warp are `water.foam*` levers; a change re-bakes. The
  reference sketch is in [`research/foam.md`](research/foam.md), "Option B"; for this look its three
  `smoothstep( w, w + aa, ... )` mask lines become the field lines of the table above (a wider falloff, no `aa`).
- **Sampling:** one fetch per pixel at the **rest position** xz (before displacement), so the pattern rides with the
  horizontal displacement and bunches on compressing crests; on High and Ultra a second fetch at a non-integer scale
  ratio (1 : 0.62), combined by max, hides the tile. Rivers use the two-phase flow sampling of section 3. Mips blur
  the field, which only softens the step at a distance; `fwidth` keeps it from aliasing.
- **Shipping:** once the look is settled, the bake is run once, saved and shipped as a KTX2 through the existing
  `asset-pack` path (`ktx create --format R8G8B8A8_UNORM --assign-tf linear --encode uastc --generate-mipmap
--mipmap-wrap wrap`, `port-asset-pack`): the same pattern on every GPU; the live bake stays a development path. The
  WebGL2 fallback has no storage textures, so it uses the shipped KTX2.
- **Cost:** one or two fetches and about 20 ALU per water pixel on top of the reference's three fetches; cheaper
  than the reference's foam.
- **Not used:** the ambientCG CC0 foam set (`acg-foam002` and the others): it is soft and photographic, the opposite
  of the chosen look. It stays listed in the research. Per-pixel live Worley is not used either (30 to 40 cell
  hashes per pixel, estimated, and no mips).

Reference sketch, not run (the foam term inside the water's `colorNode` hook):

```js
import {
  Fn,
  float,
  fwidth,
  smoothstep,
  mix,
  dot,
  max,
  texture,
  sin,
  time,
  TWO_PI
} from 'three/tsl';

/** Antialiased step: a one-pixel ramp around `edge`, whatever the distance. */
const aastep = Fn(([edge, x]) => {
  const w = fwidth(x).mul(0.7);
  return smoothstep(edge.sub(w), edge.add(w), x);
});

/** `f` whitecap term, `restXZ` rest position (m), `t` thickness (m), `shallow` the shallow-water curve. */
export const toonFoam = Fn(([f, restXZ, t, shallow, N, L, lv]) => {
  const uv = restXZ.div(lv.foamScale);
  const d = max(texture(lv.foamField, uv), texture(lv.foamField, uv.mul(0.62))); // second fetch: High and Ultra
  const bands = aastep(
    float(0.5),
    sin(TWO_PI.mul(t.div(lv.foamShoreSpacing).sub(time.mul(0.15))))
      .mul(0.5)
      .add(0.5)
  ).mul(shallow);
  const s = f
    .pow(0.5)
    .mul(d.r)
    .add(f.pow(1.5).mul(d.g))
    .add(f.pow(4.5).mul(d.b))
    .add(shallow)
    .add(bands);
  const shape = aastep(lv.foamEdge, s).mul(lv.foamStrength);
  const core = aastep(lv.foamEdge.add(lv.foamCore), s);
  const light = lv.ambient.add(lv.sunColour.mul(aastep(float(0), dot(N, L))));
  return { shape, colour: mix(lv.foamShade, lv.foamColour, core).mul(light) };
});
```

Checks for the bake and the look: the texture tiles (the wrap-edge difference equals the interior difference within
10%, as measured on Foam 002 in the research); the mean of R is below G is below B; in a fixed frame the foam's edge
is at most two pixels wide at 10 m and at 200 m (a frame probe across an edge); raising `f` grows the foam area
without changing its edge width; the far water shows no sparkle in a frame viewed by eye.

### Future required features (owner, 2026-11-14)

The owner added these as required Modern water features. They are **recorded, not specified or scheduled**: each gets
its own spec pass, tier placement, levers and tasks when the water work reaches it. Nothing here is a decision yet.

| Feature             | What the owner asked for                                                              | Starting points for the spec pass (not decisions)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Caustics**        | Light patterns on the terrain and statics under the water, and in the underwater view | The surface's own FFT slopes refracted along the sun direction into a caustics texture, or a tiling animated pattern; the `ultra` caustics shafts already sketched in [`volumetrics.md`](volumetrics.md) (`three-volume-caustics`). The area-ratio method (`wallace-caustics`; worked in three.js by `heckel-caustics-2024`, WebGL, with its limits listed in [`research/heckel-articles.md`](research/heckel-articles.md), section 5; its author recommends the pmndrs component `drei-caustics` as the production form, which is not yet checked against WebGPU) fits the first starting point: intensity is the area of a light patch before refraction over its area after, from screen-space derivatives. The pattern follows the sun, so a sun-change event updates it (the event-driven rebake model, ADR 0028, in progress) |
| **Small fish**      | Little fish swimming inside the water, drawn and animated by shaders                  | Instanced, with the swim cycle as TSL vertex animation (no skeletons), and schooling or wander updated by a compute node in a storage buffer ([`../best-practices/threejs.md`](../best-practices/threejs.md), "Prefer the GPU"); kept inside each `WaterBlock`'s volume and above the terrain                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Water particles** | Particles in and on the water: spray, droplets, splashes                              | GPU particles on compute. They add to, never replace, the original's own splash and water emitters, which stay exactly as the Classic port draws them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Bubbles**         | Bubbles rising under the water                                                        | GPU particles on compute, rising to the surface and popping there; the original's `Bubbles` emitter ([`emissives.md`](emissives.md)) stays as ported                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Rules every one of them keeps when specified:

- Presentation only. Nothing the simulation reads, and no effect on determinism. Fish do not react to gameplay unless
  a spec pass decides they do, and then only from the sim frame they read, never back into it.
- On the GPU: instancing and compute, no per-frame CPU loops, and no per-frame allocation. Pools are sized at load and
  return to baseline after a match restart.
- Each feature is a lever group (ADR 0019) and a per-tier setting with a target cost, like the rows of the levels
  table.
- They are not in the reference frames, so they are judged by owner review on the review board, not by frame parity.

### Feature module and wiring

`apps/game/src/renderer/features/water-*.ts`, loaded like the tone module: `await import()` behind `DEBUG_BUILD`
until the Modern preset ships, created once per match, with:

- `sync( modern, deltaSeconds, inputs )` before `pipeline.render()` in `draw`: builds or disposes on
  `water.enabled` and the level, rebuilds `h0` on a spectrum lever change, runs the compute jobs in frame order, and
  sets or clears the water's hooks (`setHooks( undefined )` whenever Classic is active);
- every storage texture, buffer and node created once for the largest allowed level and disposed in `dispose`
  (`compute-and-threads.md` rule 2); pipelines compiled with `renderer.compileComputeAsync` when the feature is built,
  not in the first frame;
- no readback during a match (rule 3), nothing fed to the simulation (INV-LEVERS-001).

### Reference code for the tests

Pure TypeScript, run with `bun run work/t-202/reference.ts` on 2026-11-10; the implementation task moves it to
`apps/game/src/renderer/features/water-reference.ts` with Bun tests beside it. Conventions: the inverse transform has
no `1 / N`, `h( x ) = sum_k h~( k ) e^( +i k.x )`.

```ts
/** Complex rows are interleaved re, im. */
export type ComplexGrid = Float64Array;

/** The O(N^2) inverse DFT of one row (the CPU reference). */
export const inverseDftRow = (input: ComplexGrid, n: number): ComplexGrid => {
  const out = new Float64Array(2 * n);
  for (let x = 0; x < n; x += 1) {
    let re = 0;
    let im = 0;
    for (let k = 0; k < n; k += 1) {
      const a = (2 * Math.PI * k * x) / n;
      const ar = input[2 * k] ?? 0;
      const ai = input[2 * k + 1] ?? 0;
      re += ar * Math.cos(a) - ai * Math.sin(a);
      im += ar * Math.sin(a) + ai * Math.cos(a);
    }
    out[2 * x] = re;
    out[2 * x + 1] = im;
  }
  return out;
};

/** The Stockham inverse FFT of one row with exactly the GPU kernel's index arithmetic (section 3). */
export const inverseStockhamRow = (
  input: ComplexGrid,
  n: number
): ComplexGrid => {
  let src = Float64Array.from(input);
  let dst = new Float64Array(2 * n);
  const half = n / 2;
  for (let span = 1; span < n; span *= 2) {
    for (let i = 0; i < n; i += 1) {
      const r = Math.floor(i / span) % 2;
      const j = Math.floor(i / (2 * span)) * span + (i % span);
      const angle = (Math.PI * (j % span)) / span;
      const wr = Math.cos(angle);
      const wi = Math.sin(angle);
      const br = src[2 * (j + half)] ?? 0;
      const bi = src[2 * (j + half) + 1] ?? 0;
      const tr = br * wr - bi * wi;
      const ti = br * wi + bi * wr;
      const sign = r === 0 ? 1 : -1;
      dst[2 * i] = (src[2 * j] ?? 0) + sign * tr;
      dst[2 * i + 1] = (src[2 * j + 1] ?? 0) + sign * ti;
    }
    [src, dst] = [dst, src];
  }
  return src;
};
```

The rest of the file, quoted by name: `inverse2d` (rows, then columns, with either row transform), `mulberry32`
(the seeded generator), `dispersion`, `jonswapTma`, `peakFrequency`, `spreading` (Horvath exponent, Lanczos-exact
normalisation), `spectrumK`, `initialSpectrum( n, length, band, params, seed )` (returns `h0`, `dk` and the band
integral `sum S dk^2`), `evolve` (the time step with the `N/2` shift), `rippleStep` and
`rippleRadiusAfter( fps, seconds, stepHz )`. What it printed:

| Check                                                                               | Result                                      |
| ----------------------------------------------------------------------------------- | ------------------------------------------- |
| Stockham mirror against the DFT, random 64x64 complex grid, both 2D                 | max error 3.1e-12 (values up to 148)        |
| Spreading integral at the peak frequency                                            | 1.00000                                     |
| Lattice integral `sum S dk^2` against the 1D integral of `S( w )`, 512^2 over 300 m | ratio 0.9956 (1024^2: 0.9988)               |
| Same over 2000 m (the band ends at 1.4 `w_p`)                                       | ratio 0.837: the cut tail, not an error     |
| Height imaginary part after the inverse FFT (Hermitian check)                       | 2.5e-16                                     |
| Height variance against the band integral, 64x64 over 250 m, mean of 64 seeds       | ratio 0.9956                                |
| Same, single seeds 1-16                                                             | 0.916 to 1.078: one seed is not a 5% oracle |
| Ripple ring after 1 s at 30 Hz steps, at 30, 60 and 144 fps                         | 18.00, 18.00, 18.00 texels                  |
| CPU `initialSpectrum`, 4 cascades of 256^2                                          | 76 ms in Bun                                |

## Liquids as built (T-461)

One feature module draws every liquid: `render-kit/stack/features/liquids/liquids.ts`. The pipeline builds it on the
Liquid quality setting (`pipeline.setLiquids`, the graphics settings' `liquids` step after `reflections`), runs its
compute before the scene pass, and every water block of the world (`world/water.ts`, `liquid.setLiquid`) takes one
**liquid hook** from it (`world/liquid-surface.ts`). The hook replaces the Classic material's colour and, from
`medium`, its vertex height; the T-459 reflection hook is composed inside it. At `classic` nothing is built and every
block keeps its Classic nodes: the original's water, acid and lava exactly.

| Level   | Waves (normals)                                          | Vertex height                | Refraction, absorption, scatter | Foam                                   | Ripples       | Caustics |
| ------- | -------------------------------------------------------- | ---------------------------- | ------------------------------- | -------------------------------------- | ------------- | -------- |
| classic | Classic                                                  | Classic                      | Classic                         | —                                      | —             | —        |
| low     | four analytic trains along the wind                      | Classic                      | Classic colour and coverage     | —                                      | —             | —        |
| medium  | live FFT, 3 x 128^2, one cascade per frame (round-robin) | the two longest, depth-faded | yes                             | FFT crest history, shore filaments     | 256^2 window  | —        |
| high    | live FFT, 4 x 256^2, all every frame                     | same                         | yes                             | FFT crest history, layered shore wisps | 512^2 window  | —        |
| ultra   | live FFT, 7 x 256^2, all every frame                     | same                         | yes                             | same                                   | 1024^2 window | yes      |

The pieces, by file:

- `liquid-params.ts`: the setup read from the resolver's parameters (`liquidSetupOf`), what it builds
  (`liquidPlan`), the liquid kind of a block (`liquidKindOf`) and the `liquids` lever group. `water-reference.ts` is
  the CPU reference the tests and the frame check compare with (sections 1 to 4, 11).
- `liquid-compute.ts`: the cascades (spectrum evolution, Stockham rows and columns in workgroup memory, assembly into
  a `StorageArrayTexture` of displacement and Jacobian and one of slopes), the persistent foam buffer, the ripple
  field (three slots of one storage buffer stepped at a fixed rate) and the periodic Worley foam pattern bake.
- `liquid-surface-nodes.ts`: the hook's nodes. The normal sums every cascade's slopes with a **footprint fade**: a
  cascade whose texels are finer than about one pixel (`fwidth` of its uv times `N`) fades out and its slope variance
  becomes roughness, which stands in for the variance mips of section 5 (not built). Refraction offsets the viewport
  copy by the slope times the water's thickness along the ray, rejected where the pre-pass depth is in front of the
  water (or falling back to the bed's metric depth when the frame has no pre-pass). Absorption is per channel along
  the ray; scatter is Henyey-Greenstein; Fresnel is Schlick with the T-459 reflection or a fallback sky colour; the
  sun glint is GGX. Shore foam uses the signed bed depth corrected by the drawn surface elevation.
- `liquids.ts`: builds per level, keeps the bed depth textures of each block, runs the compute in frame order before
  the scene pass, and releases everything on a level change or dispose.

**The pre-pass for the water.** From `medium` up, refraction rejection, absorption thickness and shore foam read the
scene depth, so the resolver derives the pre-pass at scale 0.5 for those Liquid levels
(`packages/graphics-presets/src/rules.ts`, `derive`); a larger consumer's scale wins. Without it the water would see
only the bed it was built over: no foam ring at a pole or a bot.

**Departures from the plan above** (each a smaller scope, not a different look): Low animates its normal with four
analytic trains instead of a baked FFT loop; T-517 Part F wired `water.gridQuads` (128 at `medium`, 256 at `high`
and `ultra`; 384 at `ultra` measured 0.1 to 0.27 ms slower on metalworld_2, `work/look-pass/f/final/perf-mw2*/`) to swap in a shared camera-following warped grid on water and acid meshes (restoring the Classic mesh when
off); no bicubic normals within 50 m; no
variance mips (the footprint fade above); no underside (Snell's window): under the surface the T-455 underwater
medium draws. Ripple stamps come from the feature scene's wading bot, the rain (T-465) and the match's water splashes:
`render-kit/effects/splash.ts` notes each splash into `features/liquids/ripple-events.ts`, which the pipeline drains into
`pipeline.liquids.stamp` before the liquids' compute (T-465).

**Fixes after the wave-B validator (2026-11-20, `work/t-450/fix-b/`):** the cascades and the ripple field are built
only when a block reads them (`surfaceReadsWaves`: water, and acid with the Modern acid and lava), so world_4 (lava
only) runs no water compute; the shore foam is solid only at the waterline and a broken lace of the pattern's walls
beyond it, semi-transparent (0.8 at the waterline and on whitecaps, 0.5 as it thins), with soft cell edges (a ramp of
at least 0.08 of the field), gone by about 0.3 m of depth and by `foamShoreBand` (4 m) of distance from the waterline
(the bed's depth over its slope, so a shallow flat keeps a narrow band). The frame check holds the wading bot still while it compares frozen frames (it kept walking, and its moving
refraction read as foam with the threshold out of reach), and probes caustics on the shallow bed (1.5 m deep) from
10 m (`CAUSTIC_POSE`). Owner look note (2026-11-20, "closer to the WoW reference frames"): deep water keeps a dark,
saturated blue-green: the `liquids` defaults are now absorption 0.45 / 0.14 / 0.08 per metre and scatter `#0e4650`
(were 0.45 / 0.09 / 0.06 and `#1d5a52`, the plan's values in the lever block above).

**Earlier shore foam after the final validator (2026-11-21, `work/t-450/fix-b/liq2/`).** The shore foam had gone (0 % at
medium, high and ultra against the oracle's 2 %) for two reasons. (1) T-467 lit the foam as a Lambert surface over pi,
which fits only the real-time sun (intensity pi); under the baked model (intensity 1) the foam got a third of a white
surface's light and read grey, within a few levels of the sand it covers. Its light is now the sun's irradiance plus
the ambient over the sun's own intensity, times `foamBrightness` (1.6: sea foam scatters more than a matte white),
capped by its largest channel at 0.95 so it never clips; the ambient keeps it visible in shade. (2) The surface fades
in from the plain bed over `shoreFade` of water thickness, and the foam, mixed in before that fade, faded out at the
waterline with it: the foam now goes on after the fade, with its own over a tenth of that thickness. The band's width
is unchanged (`foamShallowDepth`, `foamShoreBand`): a thin soft white line at the waterline (shore foam 2.3, 2.9 and
2.8 % at medium, high and ultra; foam off 0).

**Moving shoreline (T-482; surface foam superseded by T-517, owner 2026-11-29).** From Medium upward, the water mesh supplies a long directional wave on banks
where the mission's two wave trains provide less than the map's minimum excursion. This extra
excursion tapers to zero over the block's `ShoreDepth`. Swamp's `swamp_water` specifies zero wave magnitude
and flow and 2 m shore depth. World_1's River and Islands' Water specify magnitudes 1 and 2, giving 0.5 and
1 m peak excursion. At the default both already supply enough displacement. The mission evidence is the
`WaterBlock` in `base/data/missions/{swamp,world_1,Islands}.mis`. The Modern vertex hook moves the surface
on the liquid clock and leaves the gameplay water plane at its mission elevation. The shore and offshore foam
layers described below were removed from the surface colour in T-517 under the owner's 2026-11-29 rule
("every liquid surface looks the same as the original at every liquid level; Modern adds waves only"; see
"Surface preservation pass (T-517)" below). Only `shoreWaveHeight` (the bank wave excursion) remains read.

The signed bed texture retains the height of dry ground above the still plane. Adding the displaced surface
height relative to that plane gives the depth at the moving contact. Dividing by local bed slope estimates
horizontal distance into the water. The shallowness mask also checks the unrefracted scene depth. The foam
bake stores rounded cell interiors in alpha alongside the shore walls and offshore density noise. The shader projects these cells
along and across the bank, bending and cutting the lip into filaments around pockets of open water. The
secondary wisps move shoreward on High and Ultra. The returning swash dims the foam. Wider authored waves
broaden the breaker zone over the sloped bed. The lit foam retains some of the incident light's hue.

The following gains are Modern art settings. An unlisted map keeps the mission wave excursion, with bank foam at unit strength and offshore foam off. The map selection and defaults live in the existing
[map look](reference-frame.md#look-calibration). Offshore patches form where the simulated waves compress horizontally. The FFT assembly deposits foam
where the Jacobian falls below 0.97 and decays the history exponentially as the crest unfolds. Summing
the resolved cascades gives a continuous coverage field. Three scales of periodic value noise soften and
break up its interior. The accumulated foam controls the outline, and a depth fade keeps the patches beyond
immediate contact. Gains below one scale the resulting coverage, preserving the flecks on a lightly foaming sea.

| Map                   | Shore gain | Minimum excursion (m) | Offshore gain | Direction                                                                                   |
| --------------------- | ---------: | --------------------: | ------------: | ------------------------------------------------------------------------------------------- |
| Islands               |       0.84 |                     1 |           1.2 | Surf on exposed banks with frequent broken crests across the open sea.                      |
| world_3               |          0 |                     0 |          0.78 | The sea covers the playfield and the submerged ruins. Its surface carries crests.           |
| iceland               |        0.7 |                   0.5 |          0.36 | Subdued surf and lightly traced crests beside bright snowbanks.                             |
| world_1               |       0.91 |                   0.5 |             0 | A thin broken bank and clear water down the river channel.                                  |
| swamp                 |       0.48 |                  0.06 |             0 | Six centimetres of added swell move the water over the shallow mud. The middle stays quiet. |
| world_5, metalworld_2 |          0 |                     0 |             0 | The green acid surface carries the hazard cue.                                              |
| world_4               |          0 |                     0 |             0 | Both magma blocks draw the dedicated crust and emissive cracks.                             |

The dev and debug console accepts `window.botzin.levers.set('liquids.foamStrandWidth', 1.55)`.
This live multiplier ranges from 0.25 to 3 and controls the thickness of individual filaments and
the lip. `liquids.foamShoreBand` sets the reach into the water, in metres. The same console setter accepts
`liquids.openWaterFoam`, `liquids.shoreFoam` and `liquids.shoreWaveHeight`: zero disables that
contribution and −1 follows the selected map again. The master `liquids.foamStrength` scales both foam layers.
The feature uses the existing bake, material and frame resources.

The rounded silhouettes and gaps between patches take their direction from the Wind Waker HD recompilation
project's procedural pond editor. The Warcraft harbour capture (frame 79782, p63 EID 9423 RT2 and p65 EID
9571 composite) shows a continuous near-bank intensity gradient in RT2 and a softer contact in the composite.
The broken patches are a Modern art choice. On banks with larger waves a drifting noise field separates the impact sites.
[Procedural pond foam](https://github.com/ZeldaWWHDRecomp/ZeldaWWHDRecomp/blob/1af1d61b3b30ad6efd62c350fb3c85f9fa917f23/runtime/src/editor/water.cpp#L244-L279),
[water capture analysis](research/capture-water-post-aa.md).

The directional phase of the run-up adapts Garrett Gunnell's analytic water. His FFT water increases
roughness on whitecaps, which broadens the sun glint here. [Directional wave](https://github.com/GarrettGunnell/Water/blob/1673a12e796c5745aea6fa26eda53261da8efa80/Assets/Shaders/Water.shader#L63-L155)
and [foam roughness](https://github.com/GarrettGunnell/Water/blob/1673a12e796c5745aea6fa26eda53261da8efa80/Assets/Shaders/FFTWater.shader#L231-L283).

Offshore foam adapts 2Retr0's smooth blend over summed cascade coverage and Garrett Gunnell's foam accumulation.
The cascade assembly supplies the existing time-scaled Jacobian growth and decay.
[Garrett Gunnell's compute assembly](https://github.com/GarrettGunnell/Water/blob/1673a12e796c5745aea6fa26eda53261da8efa80/Assets/Shaders/FFTWater.compute#L304-L334),
[GodotOceanWaves fragment](https://github.com/2Retr0/GodotOceanWaves/blob/a171446f8174348895aaafc426576c26261058b9/assets/shaders/spatial/water.gdshader#L72-L93)
and [history update](https://github.com/2Retr0/GodotOceanWaves/blob/a171446f8174348895aaafc426576c26261058b9/assets/shaders/compute/fft_unpack.glsl#L44-L67).

### Caustics as built (T-461)

Ultra lights the bed seen through the water with the **area-ratio gain** (`wallace-caustics`): for the bed point along
the refracted view ray, the surface point its sunlight crossed (the sun refracted by `WATER_IOR` 1.33) gives the
height Laplacian of the cascades between 0.7 and 15 m, and the gain is `1 / max(|1 + a L|, 1/4)` with
`a = depth (1 - 1/1.33)` (`causticGain` in `water-reference.ts`: 1 on a flat surface, mean 1 over a gentle sine). The
gain fades in over the first 0.4 m of depth and out as `exp(-depth / causticDepth)`, and scales with the sun's height.
The Laplacian takes the same **footprint fade** as the normals: without it, a cascade whose texels are finer than a
pixel focused a different random curvature into each pixel, and the bed showed per-pixel speckle (measured: 4.5 % of a
lake strip against the checker's 1.5 % without caustics; with the fade, 1.5 %). Far bed therefore shows no caustics:
the frame cannot resolve them there.

### Acid and lava as built (T-461)

A block's kind comes from its data: lava by its `liquidType` (`Lava`, `HotLava`, `CrustyLava`); acid by a green or
acid surface texture (the original has no acid type: metalworld_2's acid is water with `~/data/textures/water_green`),
a Modern look choice. From `low` both take the Modern model when `liquids.acidLava` is `modern`:

- **acid**: the water model with its waves slowed and flattened (`acidViscosity`), a murky per-metre extinction
  tinted green (`acidAbsorption`, `acidTint`) and a faint emissive glow of that tint (`acidGlow`, the hook the local
  lights read);
- **lava**: its own surface, no waves. T-450 final validator rewrite (owner: "dark crust plates separated by glowing
  cracks: large irregular plates of several metres, thin bright orange-yellow cracks, slow flow, crust dark red-brown
  and not emissive, cracks emissive and blooming, no fine mesh pattern at any distance"): the plates are a Voronoi
  field `lavaScale` (6) metres a plate with its domain bent a little so the edges wander (`plateField`, Quilez's border
  distance, a WGSL function with mutable variables), drifting `lavaFlow` metres a second; a crack is the band `lavaCrack`
  (0.25) metres wide along the plates' edges, orange at its rim and yellow at its core, the only emissive part
  (`lavaGlow`). It is filtered by its pixel footprint: where a crack is thinner than a pixel it fades to its mean
  coverage (two units of edge per unit area of a unit-density Voronoi field), so a far lava field reads as a dim even
  glow. The crust is a fixed dark red-brown, each plate a little apart. The baked foam pattern it read before drew two
  wall networks, one at twice the other's frequency: the net at every scale. The lava is opaque inside its shore edge
  (six times the Classic coverage, clamped: three let the ground show through in wedges), and the Classic haze blends
  in the encoded domain as the original's pass 6 does. Under Volumetrics `ultra` world_4's fog volume adds its orange
  in-scatter over the crust as over the ground beside it (about +60 on red at the sink's `liquid` pose; the crust alone
  reads (61, 29, 0) there with a black crust colour and the Classic fog only).

**The Nyquist row and column carry no energy** (`initialSpectrum`). The evolution packs two real fields into each
complex transform (`h + i dDx/dz`, `Dx + i Dz`, the slopes, the Jacobian terms), which holds only where the spectrum
is Hermitian. On the centred lattice, index 0 (`k = -N/2 dk`) is its own `-k` partner, and the odd fields
(`i k h`, `-kx kz / k h`) change sign under `k -> -k`, so they are not real there and leak into the field packed with
them. Only the shortest cascade's band reaches Nyquist; before the fix its GPU height variance was 40 to 45 times its
band integral (the CPU reference: 0.96), and its folded Jacobian grew foam with the whitecap bias out of reach.

### Surface preservation pass (T-517)

Owner rule (2026-11-29, supersedes T-482's foam on the surface): every liquid surface looks the same as the original at
every liquid level; the Modern difference is the waves (geometry), not the surface texture.

- **Surface colour (`liquid-surface-nodes.ts`):** at `low`, `medium`, `high` and `ultra`, water, acid and lava start
  from `classic.premultiplied` and `classic.coverage` (the scrolled original `water2`, `water_brown`, `water_green` and
  `lavapool` textures, their original opacity and shore transition; `world_3`'s 0.4-opacity surface shows the sunken
  ruins again). Removed from the surface colour: the refraction replacement (`viewportSharedTexture`, Beer-Lambert
  absorption, Henyey-Greenstein scatter, caustics), Worley shore and open-water foam, Voronoi lava crust plates, the
  opaque sky-reflecting sheet, and sun glint on swamp's brown water (`isMurkySurface`).
- **Wave geometry and subtle micro-lighting:** water and acid keep Modern's FFT vertex displacement, shore depth
  attenuation (`tanh`), bank swash (`shoreWaveHeight`) and interaction ripples (`medium`..`ultra`). From `medium` to
  `ultra` (T-517 Part F), `liquids.ts` builds a shared camera-following warped unit grid (`water.gridQuads`: 128 at
  `medium`, 256 at `high` and `ultra` in `liquidQuality.json`, `null` on `low` and `classic`) and swaps it onto
  water and acid meshes through `LiquidHook.geometry` (restoring the Classic mesh when hooks clear). On maps whose
  mission sets `waveMagnitude > 0` (every water/acid map except calm `swamp`, where `waveMagnitude = 0`), three
  mission-driven Gerstner-like wave trains (`MISSION_WAVE_TRAINS`, scaled by `waveAmplitude` and `distortGridScale`)
  combine with the choppy FFT cascades so wave geometry reads clearly even in a still frame, while matching analytic
  slopes feed the subtle slope shade (`liquids.waveSlopeShade`, default `0.08`, about ±8 %, hue unchanged, 1.0 when
  flat) and tightly capped GGX sun glint (`liquids.waveGlint` `0.14`, `liquids.waveGlintRoughness` `0.22`, off on lava
  and murky swamp water). The surface colour reads the same from `low` to `ultra`; levels change wave and ripple detail.
- **Lava (`world_4`):** keeps `lavapool` (`classic.premultiplied` / `classic.coverage`), adds a slow viscous analytic
  swell (`liquids.lavaWaveScale`, default `0.25`, about a quarter of the water wave height, depth-faded at the shore)
  with subtle slope shading and no sun glint, and derives MRT `emissive` directly from the bright texels of
  `classic.surface` (`smoothstep(0.35, 0.75, luma) * liquids.lavaGlow`, default `1.4`).
- **Presets and feature wiring:** `liquidQuality.json` sets `water.caustics` to `false` at `ultra`; `liquidPlan` sets
  `refraction: false`, `foam: 'none'` and `caustics: false`; `liquids.ts` no longer bakes the Worley foam pattern or
  reads `activeLook.liquids.{openWaterFoam,shoreFoam}` (`shoreWaveHeight` stays for the bank swash wave).

### Surface colour through the Modern output (T-517 Part G)

The colour hooks start from the Classic surface, but the Modern output curve (exposure, saturation, contrast, Khronos
PBR Neutral) and the per-map grade sat on top: swamp's grey-mauve water read amber, metalworld_2's acid 34 to 54 darker,
world_1's river 20 darker (validator, `work/look-pass/validate/`). Measured with the grade off and the curve near
identity, the gaps fell by half (`work/look-pass/g/attrib/`): the output was most of it.

- **Pre-compensation in the colour hooks (`features/liquid-output.ts`).** Water, acid and lava start from
  `classicSurfaceThroughOutput(classic.premultiplied, classic.coverage)`: the unpremultiplied Classic surface is
  encoded as the Classic output shows it, passed through the mounted grade's inverse table (`invertGrade`, one shared
  32^3 table that `createModernGrade` bakes with `bakeInverseGradeInto` on a map or lever change) and the exact inverse
  of the curve (`modernOutputInverse`: Neutral's desaturation, compression and toe, the contrast, saturation and
  exposure), then premultiplied again. The curve and the grade then show a fully covering surface as Classic shows it;
  a translucent surface is blended with what lies behind before the curve, which is linear below its shoulder, so its
  own share comes out as Classic's. `LIQUID_COMPENSATION` is 1 only while a Modern grade is mounted, so with the
  Classic output the colour is the Classic one unchanged. The slope shade and the glint stay on top.
- **Tests.** `liquid-colour.test.ts` walks each hook's colour node (water, acid, lava) and requires the Classic
  premultiplied surface and coverage in it (a constant surface fails); `output-transform.test.ts` requires the inverse
  table to undo the graded display within two 8-bit steps.
- **First try, not kept.** A coverage mark in the scene pass's alpha, read by the scene stage, missed the far surfaces
  (world_1's river, iceland's water) and caught unrelated shapes whose material writes alpha 0
  (`work/look-pass/g/mask/`).
- **What it does not cover.** What lies under a translucent surface is lit and fogged by the Modern model. (The
  surface itself was still fogged by the Modern fog here; Part H, below, gives it the original's haze.)

### The liquid surface keeps the original's haze (T-517 Part H)

The original fogs a water block in its own last pass (pass 6, `SceneState::getHazeAndFog`, blended over the surface in
the encoded domain; section "Material hooks" and `world/water.ts`). Under the Modern fog that haze was held at 0 and the
layer fog fogged the surface instead, so an opaque surface did not look like the original: swamp's water lost its
grey-blue veil (per channel 21 to 26 off), and the lava's Modern fog lifted its red (16 to 22).

- **Rule.** At every Liquid quality level a Modern liquid surface (water, acid, lava) is fogged by the original's
  haze, never by the Modern layer fog. What lies behind a translucent surface keeps the frame's own fog and light.
- **Haze copy (`world-fog.ts` `liquidHazeAndFog`).** The same `getHazeAndFog` node on copies of the ramp and band
  uniforms that `setClassicHaze` never holds at 0 (they follow `setFog` and the camera height like the originals). The
  Classic shaders keep their own nodes, so Classic is unchanged.
- **At the fragment (`world/water.ts` `ownHaze`).** `LiquidClassicNodes.ownHaze(point)` runs `waterBlockHazeNode` at
  the hook's own flat scene point (`positionWorld.xz`; the node's new `position` option) and blends the fog colour over
  the passes before pass 6 exactly as the Classic material does, returning the premultiplied colour, coverage and haze.
  The Classic `haze` node reads `positionGeometry`, which on the camera-following grid (Medium and up) is the unit grid,
  not the block: it gave a haze near 1 there whenever the Classic haze was live (`work/look-pass/h/attrib/`,
  `volclassic`: swamp's water a flat fog-coloured sheet).
- **The layer fog leaves the surface.** While a Modern hook is set the water material is marked `own-haze`
  (`world-fog-layers-node.ts`): the layer fog node returns the colour unchanged (transmittance 1 for the emissive
  attachment). Without a hook the mark is `fog`, as before.
- **Colour hooks.** Water, acid and lava pass `ownHaze`'s colour and coverage through `classicSurfaceThroughOutput`
  (Part G); the glint and lava's emissive fade with its haze.
- **Measured** (`work/look-pass/h/r1/`, `h/diag/`; per-channel region max difference against the clean Classic frame,
  `work/look-pass/g/tools/liquid.py`): swamp low 6.3, medium 15.2 to 16.7, high 7.9 to 8.7, ultra 6.6 (was 21 to 26);
  world_4 lava low 4.5, medium 4.5 to 7.4, high 8.6 to 13.0, ultra 8.1 (was 16.5 to 22.5; the Classic reference moves
  about 5 between runs with the scrolling texture, and `liquids.lavaGlow` 0 or bloom 0 move it by under 2).
- **What is left, and why it is not the surface.** world_3's sea (0.4 opacity, no depth mask: 60 % of each pixel is
  the seabed) is 14 to 37 off; with the Classic fog on the whole frame it is 10.9 and with the map fog's density at 0 it
  is 34.9, so the seabed's Modern fog decides it. iceland's ice water is 41 to 44 off at every level, unmoved by the
  fog, the grade, bloom or the lava glow: the shallow ice bed under it is lit by the Modern model (the snow beside it
  is 18 darker too). swamp at Medium follows the Volumetrics level (Classic fog 8.5, the fog volume at High 7.9, the
  march 15), and not the fog's density: the near shallow bed under the march. These are the frame's fog and terrain
  light seen through the surface; a target measured on the region therefore needs the bed to match too (see T-517 Part
  H's log for the proposed oracle rule).

### Foam behind a lever (T-517 Part H)

Owner (2026-11-29): "Keep it configurable but remove in favor of original effects for now." The T-482 cartoon shore
and open-water foam (section "Foam") is restored from before T-517 behind `liquids.foam`, **off by default**:

- `liquidPlan(setup, foam)` gives `foam: 'none'` unless the lever is on; on, Medium builds one pattern layer
  (`single`), High and Ultra two (`layers`); Low and Classic none.
- With the lever off nothing of the foam is built: no pattern texture, no bake, no foam uniforms written, no whitecap
  history read and no foam node in the colour shader, so the default frame is the Part G/H surface exactly.
- On, `liquids.ts` builds and bakes the pattern (`createFoamPattern`, 8 cells), writes the foam look levers and the map's
  authored `openWaterFoam` and `shoreFoam` (`MAP_LOOKS.liquids`, restored), and the colour hook composites the foam over
  the surface (premultiplied, coverage raised by its shape), fogged by the original's haze. Without the pre-pass depth
  (no refraction since T-517) the water depth is the bed's metric depth alone.
- A lever write rebuilds the level at the next frame boundary (`liquids.ts`, one boolean compare a frame).
- Tests: `water-reference.test.ts` (off by default, the plan per level when on), `liquid-colour.test.ts` (the colour
  node reads the pattern only with the lever on), `modern-look.test.ts` (the map's foam strengths).

### Wave height (T-517 Part H)

Owner (2026-11-29): "Keep it configurable but leave it similar to original for now." The one tunable is
`liquids.heightScale` (default 1): it multiplies the whole Modern vertex displacement, the mission trains and the FFT
cascades. No graphics setting carries a wave height (`liquidQuality.json` sets detail only), so none was added.

- **The original's amplitude.** `Z = surfaceZ + (sin(0.05 X + t) + sin(0.05 Y + t)) x waveMagnitude / 4`
  (`fluidQuadTree.cc:840`, `world/water.ts` `WAVE_FACTOR`): a crest of `waveMagnitude / 2` metres
  (`LiquidSurface.waveAmplitude`). Missions: world_3 `waveMagnitude` 2 (1 m), iceland, world_1, world_5 and metalworld_2
  1 (0.5 m), swamp 0, world_4's lava 1.
- **The Modern default.** The mission trains' shares sum to 0.73 (`MISSION_WAVE_TRAINS` 0.36, 0.24, 0.13), so their
  crest is 0.73 of the original's: 0.73 m on world_3, 0.37 m on the 0.5 m maps, 0 on swamp (its bank swash
  `shoreWaveHeight` 0.06 m stays). The FFT cascades (JONSWAP, `windSpeed` 6 m/s, depth-faded at the shore) add on top;
  their crest height was not measured (`HYPOTHESIS`: the same order). Lava's swell is `lavaWaveScale` 0.25 of its
  trains' 0.64 m sum (0.16 m) against the original's 0.5 m.

### three.js r187 notes (found by T-461)

- A storage buffer's `setName` becomes a WGSL identifier: a name with spaces (`water fft`) fails WGSL parsing of every
  compute pipeline that binds it. Use identifiers (`waterFft`, `waterFoam`, `waterRipples`).
- `toReadOnly()` mutates the storage node it is called on; take a separate node for the read-only view.
- `workgroupArray(...).element(...)`, `uniformArray(...).element(...)` and array dispatch sizes work but are missing
  from the r187 types.

### Measured (T-461)

Feature scene `?feature=liquids`, 2560x1440, RTX 3070 (nvidia/ampere), 240 frames per level, Inspector timestamps,
p50 GPU ms (calls per frame), other settings `classic`; run `work/t-461/run9.log`. The machine was shared with other
harnesses, so frame totals are noisy (means include spikes); the per-pass p50 values are the stable read.

| Level   | GPU frame p50 (mean) | spectrum | FFT rows | FFT columns | assembly | ripples (x per frame) | pre-pass | scene |
| ------- | -------------------- | -------- | -------- | ----------- | -------- | --------------------- | -------- | ----- |
| classic | 0.362 (0.367)        | —        | —        | —           | —        | —                     | —        | 0.299 |
| low     | 0.372 (0.406)        | —        | —        | —           | —        | —                     | —        | 0.309 |
| medium  | 0.239 (0.352)        | 0.009    | 0.007    | 0.009       | 0.007    | 0.008 (0.33)          | 0.071    | 0.066 |
| high    | 0.427 (0.608)        | 0.047    | 0.046    | 0.073       | 0.042    | 0.014 (0.25)          | 0.070    | 0.066 |
| ultra   | 0.636 (1.011)        | 0.079    | 0.078    | 0.143       | 0.079    | 0.042 (0.36)          | 0.074    | 0.067 |

Ultra's water compute is about 0.42 ms a frame (0.38 ms FFT chain plus ripples at 30 Hz), under the 1.0 ms target
of "Levels". The GPU height field of every cascade equals the CPU reference within 1e-4 of its peak, and each
cascade's variance is within 0.78 to 1.05 of its band integral (one seed).

## Cost

| Job (High, 4 x 256^2) | Traffic per frame (arithmetic)                                 | Reference                            |
| --------------------- | -------------------------------------------------------------- | ------------------------------------ |
| Spectrum              | read 8 MB (two `rgba32float` layers), write 8 MB (FFT buffer)  | part of 0.154-0.175 ms (`cap-water`) |
| FFT rows + columns    | 2 x ( 8 MB read + 8 MB write )                                 | same                                 |
| Assembly              | read 8 MB + 2 MB foam, write 4 MB                              | same                                 |
| Mips                  | about 1.3 x the slopes' 2 MB                                   | same                                 |
| Ripples, 512^2, 30 Hz | 3 MB per step, 0.5 steps per frame at 60 fps                   | 0.041-0.044 ms at 1024^2             |
| Fragment              | 4 cascades x 2 fetches + 3 viewport fetches + ripple 4 fetches | part of 1.2 ms                       |

Medium (3 x 128^2, one cascade per frame) moves about a 24th of High's FFT traffic. Measured GPU times per named
node are the implementation task's to record (SwiftShader unless on the real GPU).

## Pitfalls

- **Phone bandwidth.** The FFT is bandwidth-bound; the per-stage ping-pong form moves eight times the data of the
  shared-memory form. Only the shared-memory form is specified.
- **Mips of array textures** are off by default in r186 (section 5); without them the variance is 0 and distant
  water sparkles.
- **Ripple speed** depends on the step rate; never step per rendered frame.
- **Waterline.** Without the depth fade, the shore fade and the shoreline foam, displaced water cuts the terrain with
  a hard edge.
- **Particles under the surface.** The Classic water does not write depth (`water.ts:282`), so particles behind it
  draw over it by sort order; the Modern hook keeps that unless a measured case needs depth writes.
- **Classic untouched.** Every Modern water term is a hook the Classic material does not set; with the hooks cleared
  the material holds the same node objects as before, and the Classic water readback must not move.
- **Nested `select` over vec3 branches** drew black in r186 (`tone-grade.ts:691-692`); use `If` inside `Fn`, or
  weights.
- **Wind direction** never rebuilds the spectrum; only `SPECTRUM_KEYS` do. A rebuild mid-match restarts the waves'
  phases (a visible pop), acceptable only for a debug lever.
- **Half-float squared slopes** lose precision on steep short waves (`water-surface.md` 2.2); clamp the variance at 0.

## Oracles by level

Shared by every level (from the earlier "Oracle additions", kept):

1. **FFT against a CPU reference.** For a 64x64 test spectrum, the compute inverse FFT (read back in a browser
   test only) equals `inverse2d( ..., inverseDftRow )` within 1e-4 per sample, for every cascade layout; the Bun
   test checks `inverseStockhamRow` against the DFT within 1e-9.
2. **Spectrum statistics.** The mean over 64 seeds of the synthesised height variance equals the band integral
   within 5% (measured 0.4%); the 512^2-over-300 m lattice integral equals the 1D integral of `S( w )` within 1%.
3. **Ripple speed.** A single stamp's ring radius after 1 s is the same within 5% at 30, 60 and 144 frames per
   second (CPU reference: identical).
4. **Lever defaults validate** (`defineLevers` accepts them; `enabled` false; every level option listed; `low` and
   `ultra` refused by the feature with an error value until built).
5. **Classic.** The Classic readback (`bun run e2e/readback.ts compare`) is within 1 LSB with the Modern water module
   loaded and its levers on, and `e2e/presets.ts` passes.
6. **Off is off.** On `?match&debug&preset=modern`, `water.enabled` on, then off, reproduces the earlier frame within
   1 LSB.

Per level:

| Level  | Oracle                                                                                                                                                                                                                                                                                                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Low    | **Loop:** the baked frame at `t = T` equals frame 0 within 1/255 everywhere; frames 0 and 16 differ; a compute bake and the CPU worker bake agree within 1/255 (half-float rounding)                                                                                                                                                                                      |
| Medium | The water region's luminance variance (frame probe) rises by a stated margin with `water.enabled`; two frames 0.5 s apart differ there; vertex heights move with the two long cascades and are 0 where the water depth is 0 (a readback of the vertex-stage value), while x and z equal Classic's; each cascade is updated once every 3 frames (a counter readout)        |
| High   | Medium's checks plus **depth fade:** in a fixed frame, displacement at a vertex with zero water depth is 0 (a readback of the vertex-stage value through a debug output); the grid swap restores the Classic geometry object when turned off; ripples: a placed bot in water (`window.botzin.sim.placeBot`) changes the water region within the window and not outside it |
| Ultra  | High's checks plus: bicubic normals only within 50 m (a frame at 49 m and 51 m differs only by the filter), the foam window's sum decays when stamps stop                                                                                                                                                                                                                 |

Each named compute node (`water spectrum`, `water fft rows`, `water fft columns`, `water assembly`,
`water ripples`) has a GPU time recorded in the task's attempt log and a `test:perf` key.

## Covers

- `apps/game/src/render-kit/stack/modern-look.ts` the per-map liquid presentation defaults
- `apps/game/src/render-kit/stack/features/liquids/liquids.ts` the liquids feature: build per level, frame compute, release
- `apps/game/src/render-kit/stack/features/liquids/liquid-params.ts` the setup, the plan, the liquid kind and the `liquids` levers
- `apps/game/src/render-kit/stack/features/liquids/liquid-compute.ts` the FFT cascades, the foam buffer, the ripple field and the foam pattern bake
- `apps/game/src/render-kit/stack/features/liquids/liquid-surface-nodes.ts` the liquid hook's nodes: water, acid, lava, caustics
- `apps/game/src/render-kit/stack/features/liquids/water-reference.ts` the CPU reference of sections 1 to 4 and 11
- `apps/game/src/render-kit/world/liquid-surface.ts` the liquid hook's types
- `apps/game/src/render-kit/stack/features/liquid-output.ts` the liquid surfaces' pass through the inverse grade and curve (T-517 Part G)
- `apps/game/src/render-kit/world/water.ts` the liquid surfaces' own haze pass, `ownHaze`, and the `own-haze` mark (T-517 Part H)
- `apps/game/src/render-kit/stack/world-fog-water.ts` the water block haze node, read at a given point (T-517 Part H)
- `apps/game/src/scenes/match/validation/features/liquids.ts` the liquids feature scene and its frame check
