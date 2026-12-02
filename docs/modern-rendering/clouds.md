# Sky and clouds

> **Status:** every level built (T-460, 2026-11-20), with the `@pmndrs/sky` sky under them, the cloud shadow, the
> `skyCube` and `skySH` frame inputs and the sky-to-fog hook: see [Sky and clouds as built](#sky-and-clouds-as-built).
> The rest of the page is the T-201 specification (2026-11-10); its TSL sketches are reference sketches, and the as-built
> section says where the code departs from them.

The Modern sky and its clouds at every level of the Clouds setting, and how the clouds feed the reflection cube, the
probe GI's sky, the fog at the horizon and the shadows on the terrain. The owner asked for realistic clouds at every
level, with a lighter technique at Low (2026-11-10). The research behind this page, with its sources, is
[`research/clouds-sky.md`](research/clouds-sky.md); source keys in backticks (`hillaire-2016`) are rows of its register.

This page is written so that a later task can implement each level directly: each part gives the algorithm in prose,
the pure TypeScript a test would use (lever schema, CPU references), a TSL sketch against the installed three.js r186
(`apps/game/node_modules/three/`), and the oracle.

## Reasoning

**What the maps have.** A Torque `Sky` with a five-face painted skybox (`sky_01` to `sky_05`), cloud-layer heights and
speeds, and a wind vector. `sky_day.dml` has seven entries, so the original draws **no cloud layer**: its cloud fields
are inert (`research/sky-water.md`, "Sky"). Classic keeps that skybox, exactly. The Modern clouds are therefore new
map content: one cloud description per map, seeded from the mission's sky colours and drifting with the gameplay wind.

| Mission field                      | world_1 (`world_1.mis`)  | iceland (`iceland.mis`)    | Used for                                                                                 |
| ---------------------------------- | ------------------------ | -------------------------- | ---------------------------------------------------------------------------------------- |
| `Sky.windVelocity` (Torque m/s)    | `6.10326 3.42787 0` (47) | `0.478338 -2.96162 0` (47) | Not used: the clouds follow the gameplay wind, which the server sets over it (section 5) |
| `Sun.azimuth`, `Sun.elevation`     | 240, 25 (57-58)          | 20, 15 (57-58)             | The bake's sun direction when the simulation's sky state is absent, the default          |
| `Sky.fogColor`                     | 0.82 grey (37)           | 0.82 grey (37)             | Horizon blend and the ambient tint                                                       |
| `Sky.visibleDistance`              | 500 (35)                 | 500 (35)                   | Why the clouds take no distance fog (see "Fog")                                          |
| `Sky.cloudHeightPer`, `cloudSpeed` | 0.35/0.25/0.20, 1e-4..   | same                       | Not used: inert in the original (no cloud texture)                                       |

(`work/scripts/embedded/base/data/missions/<map>.mis`, line numbers in brackets.) The clouds do not need
`windVelocity`: the server overwrites it with the gameplay wind, which the renderer already reads each frame for the
wind arrow (`snapshot.hud.windDirection` and `windSpeed`, `match-engine.ts:685`).

For reference only, stock Torque scrolls a cloud layer's texture offset by `windDir * cloudSpeed * (dt_ms / 32)` per
frame and wraps it to `[0, 1)`, with `windDir` the normalised XY of `windVelocity`
(`vendor/tge14/$HWNDPARENT/engine/terrain/sky.cc:156-161`, `:1326-1337`, `:1412-1419`). That code is stock and Botzin
never reaches it with a texture; the Modern drift is in metres per second instead, so a cloud's speed on screen
follows its height.

**What the reference does.** A vertex-coloured sky dome with a sun glow and **one textured cloud layer** lit with a
silver-lining term, the same drawn into a small fogged sky cube for reflections and probe rays (`cap-*`;
[`research/capture-fog-volumetrics-underwater.md`](research/capture-fog-volumetrics-underwater.md), section 4). Its
haze over the sky is the far end of the fog volume. So "realistic" at Low means beating a lit texture layer cheaply.

**What makes this cheaper than it looks: the sun never moves on a clock.** It changes only through discrete events
(owner, 2026-11-14; [`lighting-rebakes.md`](lighting-rebakes.md)) and comes
from the simulation's sky state (`MatchState.sky`, absent by default: the mission's own sun) ([`time-of-day-weather.md`](time-of-day-weather.md), "1.1 The sky state: in the simulation, the original's look by default").
Light through a cloud toward the sun, cloud self-shadowing and the cloud shadow on the ground depend on the sun and
the cloud's shape, not on the camera. They can be **baked**, at load and again only on a lighting change event
(a developer's `SetSky` lever, or later a gameplay event), leaving only wind motion per frame. Unity's HDRP Cloud Layer bakes its
self-shadow into a texture, Frostbite bakes cloud shadows into a 2D transmittance texture, and Ghost of Tsushima
raymarches its clouds into a sky map refreshed over 60 frames while two others scroll and blend
([`research/clouds-sky.md`](research/clouds-sky.md), sections 1 and 4).

**What three.js r186 gives.** `SkyMesh` has a procedural cloud layer with Beer-powder shading, a forward-scattering
rim and a haze composite, but no parallax, no shadows and no link to fog. The open pull request for r188
(`three-pr-35438`, head `c7348a4`, read 2026-11-10) adds thickness and self-shadow and bakes its noise once into a
512² mipmapped texture with `rtt()`; it measured 0.742 ms at 1080p with the sky filling the frame on an Apple M5
(0.987 ms before). Three of its ideas are taken here: a **sinless lattice hash wrapped to the tile period** so the
baked texture tiles and every GPU produces the same clouds, an **explicit mip level from the pixel footprint** for
every noise read, and a **curved shell** for the layer near the horizon. No WebGPU volumetric cloud library exists
today: takram's is WebGL only. `@pmndrs/sky` (MIT, WebGPU, three r186) bakes a physically based sky only when it
changes and puts volumetric clouds out of scope; it is the **sky under the clouds**, chosen over `SkyMesh` and a
custom TSL sky by [ADR 0025](../adr/0025-modern-sky.md) (accepted with conditions R1 to R9).

**The fog does not reach the clouds.** Both maps fog everything at `visibleDistance` 500 m. The cloud layer is at 1.5
km and more, so fogging a cloud at its true distance (as `hillaire-2016` Eq. 21 does at planetary scale) would erase it
on every ray. The original's own answer for the sky is the **fog bans**: fog-coloured bands over the lower part of the
skybox whose heights follow the camera's depth in the fog volume (`sky-state.ts` `skyBans`, after `sky.cc:682-740`).
The clouds use the same band profile as their horizon blend, so the clouds dissolve exactly where the painted sky does
(see "Fog and the horizon").

## The ladder

**Shared by every level:** one cloud description per map (a coverage map, the layer's base height and thickness, the
wind), one **cloud map** baked at load (density, thickness, sun optical depth, ambient), one **sky cube** path, one
cloud shadow lookup, and the horizon blend through the fog bans.

| Level  | Main view                                                                                                                                                                                                                                                                                                                                              | Sky cube (water reflection, GI probe misses)                                      | Cloud shadows on the terrain                                                      | Cost (proposal)                                    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------- |
| Off    | The map's painted skybox, as Classic                                                                                                                                                                                                                                                                                                                   | Skybox                                                                            | none                                                                              | 0                                                  |
| Low    | **A baked 2.5D layer in world space**: each sky pixel intersects its ray with the cloud layer (a plane, or a thin shell for the horizon's curve) and reads 2 to 3 taps of a baked 1024x1024 cloud map; lit by Beer-Lambert on a **baked optical depth toward the sun**, a powder term and a two-lobe phase function; drifting by two-phase wind scroll | The same shader into a 64 to 128 cube, one face per frame, no per-frame filtering | The cloud map, one tap in the sun term (after M-02)                               | a few taps per sky pixel; target 0.3 ms on a phone |
| Medium | Low plus a short march (8 to 16 steps) through the layer's thickness for self-parallax and live self-shadow; a second high, thin layer; detail noise baked once                                                                                                                                                                                        | As Low                                                                            | As Low, softened                                                                  | 2 to 4 times Low per sky pixel                     |
| High   | **A volumetric slab** (128³ and 32³ noise, the Horizon/Frostbite density model) raymarched into a 512 hemi-octahedral sky map, **one slice per frame over 32 frames**, three maps in rotation (two scrolled and blended, one being rendered), with a mean-depth channel for parallax                                                                   | Sampled from the same map                                                         | Baked by marching toward the sun through the same density; scrolled with the wind | about 0.1 ms for the slice, plus the composite     |
| Ultra  | Per-pixel march at quarter resolution, one pixel in 16 updated per frame with reprojection, 64 to 128 view steps by distance, 6 light steps, 2 scattering octaves, interleaved-gradient jitter                                                                                                                                                         | Still the High map: per-pixel output never feeds the cube (it would flicker)      | As High, higher resolution                                                        | 1.5 to 2.5 ms at 1080p on a desktop GPU            |

The costs are extrapolated from other hardware ([`research/clouds-sky.md`](research/clouds-sky.md), sections 3 to 5)
and are measured by the first task of each level before the levels are fixed. If the High map holds up from the
artillery camera, Ultra may become a higher-resolution High rather than a per-pixel march; that task compares them on
frames.

### Why a world-space layer at Low, not a sky texture

A panorama refreshed over many frames loses parallax when the camera moves: a cloud 1,500 m up shifts by 11.3 degrees
overhead when the camera moves 300 m (`parallaxAngle`, below; run under Bun). The artillery camera moves that much
between bots. A world-space layer has exact parallax for free (one ray-shell intersection per pixel) and needs no time
slicing, so it is the better cheap level. The panorama is used at High, where the volumetric march is too expensive
per pixel, with a mean-depth channel to re-project and a re-centre when the camera moves far.

## Conventions

| Item             | Rule                                                                                                                                                                                                                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Axes             | Scene axes, y up. A Torque vector `(x, y, z)` is `(x, z, -y)` in the scene (`match-engine.ts` `toScene`). The wind's scene XZ is `(windDirection.x, -windDirection.y)`                                                                                                                                      |
| Sun              | The **toward-sun** unit vector is `normalize( -d.x, -d.z, d.y )` of the Torque travel direction `d` (`scene-lighting.ts:162-167`; `d` from `sunDirectionFromAngles`, `world-environment.ts:53`)                                                                                                             |
| Units            | Metres and seconds. Heights are above scene `y = 0`                                                                                                                                                                                                                                                         |
| Cloud map space  | Tile coordinates `( u, v ) = hit.xz / tileMetres + windOffset`, wrapped. One tile is `tileMetres` (8,192 m by default: 8 m per texel at 1024²); the map repeats                                                                                                                                             |
| Storage          | Every compute output is `rgba16float` (or `rgba8unorm`) **write-only**; the next step samples it as an ordinary texture; never read-write storage ([`compute-and-threads.md`](compute-and-threads.md))                                                                                                      |
| Dispatch         | 2D jobs use `[8, 8]` workgroups and `compute( [ ceil( W / 8 ), ceil( H / 8 ) ], [ 8, 8 ] )`, with the guard at the top of the shader (array dispatch has no generated bounds check); 3D jobs use `[4, 4, 4]`                                                                                                |
| Texture reads    | Inside `If`, `Loop` or compute, every sample takes an explicit level: `texture( map, uv ).level( lod )`. WGSL's implicit `textureSample` is fragment-only and needs uniform control flow (`WGSLNodeBuilder.js:377-400` emits it only for `shaderStage === 'fragment'`)                                      |
| Names            | Every compute node and pass is named with `setName( 'clouds: ...' )`, so the Inspector's timestamp rows read as the feature                                                                                                                                                                                 |
| Allocation       | Storage, nodes and meshes are created once per match (or once per level change) and disposed by the feature; nothing per frame. Per-frame values go through `uniform( ... ).onFrameUpdate( ... )` or CPU writes to existing uniforms                                                                        |
| Debug and preset | The whole module loads by `await import()` behind `DEBUG_BUILD` until the settings screen ships it; it builds nothing unless the preset is Modern **and** `clouds.enabled` is on. Classic never builds any of it, and its skybox, bans and draw order are untouched (the tone and grade pattern, `78f8de1`) |

### Files a code task creates

| File                                               | Holds                                                                                         |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `apps/game/src/renderer/features/clouds-params.ts` | The `clouds` lever group and `cloudsParams` (pure data; allowed in production)                |
| `apps/game/src/renderer/features/clouds-math.ts`   | The pure functions below (hash, noise, bake reference, intersections, phase, wind)            |
| `apps/game/src/renderer/features/clouds-nodes.ts`  | TSL helpers mirroring `clouds-math.ts` (hash, noise, phase, shell)                            |
| `apps/game/src/renderer/features/clouds-bake.ts`   | The cloud map bake (compute) and its storage                                                  |
| `apps/game/src/renderer/features/clouds-layer.ts`  | The dome mesh and the Low and Medium materials; `createClouds( ... )` with `sync` / `dispose` |
| `apps/game/src/renderer/features/clouds-*.test.ts` | Bun tests beside each                                                                         |
| Shared, small insertions                           | `match-engine.ts` (import, `sync` before `pipeline.render()`, `dispose`), `debug/levers.ts`   |

## Shared parts

### 1. The cloud description

One record per map, built at match start from the mission, the simulation's sky state, the sky and the levers. The
levers carry the look values; the mission carries the facts (wind, fog colour, `Sun.color`, `Sun.ambient`); the sky
state gives the sun (absent by default: the mission's own). The light's colours are **anchored to the mission**: the
sky model supplies only ratios, so at the mission's sun the clouds take the mission's `Sun.color` and `Sun.ambient`
([`time-of-day-weather.md`](time-of-day-weather.md), sections 2.1 and 2.3). The map's coverage is a look value of the description:
overcast on deadcolony, the default 0.5 elsewhere (iceland and swamp since T-517 Part I: their painted skies are patchy,
"One coverage at every level"), and overridable by
the `weather.coverage` lever ([`time-of-day-weather.md`](time-of-day-weather.md), "4.1 Which maps have what" and section 3.3).

```ts
/** Everything the bake and the draw read; rebuilt when a shape lever changes. */
export type CloudDescription = {
  /**
   * The drift at match start, tile coordinates per second, scene XZ: the gameplay wind times `clouds.windScale` over
   * `tileMetres`. Later re-rolls are eased in per frame (section 5); the description is not rebuilt for them.
   */
  readonly wind: readonly [number, number];
  /**
   * Unit vector toward the sun, scene axes, from the simulation's sky state (absent: the mission's own sun). `y` is
   * below 0 for a sun that has set on the ground but still lights the clouds (time-of-day-weather.md 2.2).
   */
  readonly toSun: readonly [number, number, number];
  /** `fogColor` of the mission's `Sky`, linear working space (`fogColor()` of `sky.ts`). */
  readonly fogColour: readonly [number, number, number];
  /**
   * The sun's colour at the cloud base and the cloud top, linear, anchored to the mission:
   * `missionSunColour x T( h, mu ) / T( 0, mu0 )`, `mu0` the mission's sun, set at load (time-of-day-weather.md 1.3,
   * 2.1). Interpolated by the height fraction in the cloud.
   */
  readonly sunColourBase: readonly [number, number, number];
  readonly sunColourTop: readonly [number, number, number];
  /**
   * The ambient by direction, linear, set at load (time-of-day-weather.md 2.3): `up` (normal +y), `side` (the mean of
   * four horizontal normals) and `down` (the ground bounce). Their shape comes from the sky SH, scaled per channel so
   * their mean is the mission's `Sun.ambient` at the mission's sun. Interpolated by height in the cloud.
   */
  readonly ambientUp: readonly [number, number, number];
  readonly ambientSide: readonly [number, number, number];
  readonly ambientDown: readonly [number, number, number];
  /** The map's coverage, 0 to 1: overcast on rain and storm maps; `weather.coverage` overrides it. */
  readonly coverage: number;
  /** Metres per map tile. */
  readonly tileMetres: number;
};

/**
 * The wind in tile units per second, scene XZ, from the gameplay wind: the game bus's `windDirection` (Torque axes)
 * and `windSpeed` (an integer 1 to 7, 0 with wind off; `game-bus.ts:122`, `research/game-rules.md` "Wind").
 */
export const windInTiles = (
  windDirection: readonly [number, number, number],
  windSpeed: number,
  windScale: number,
  tileMetres: number
) =>
  [
    (windDirection[0] * windSpeed * windScale) / tileMetres,
    (-windDirection[1] * windSpeed * windScale) / tileMetres
  ] as const;
```

### 2. The lever group

Pure data like `tone-params.ts`; bound in `apps/game/src/debug/levers.ts` with one `cell( cloudsParams, key )` per
lever, and listed in `docs/architecture/levers.md` when the code lands. `clouds.level` lists all four levels so the
URL and the panel are stable; a level not yet built is refused by `sync` with a warning and the previous level stays.

```ts
// apps/game/src/renderer/features/clouds-params.ts (reference; the values are look values, not the original's)
import { defineLevers } from '@botzin/levers/schema';

/** The levels of the Clouds setting, in ladder order. */
export const CLOUD_LEVELS = ['low', 'medium', 'high', 'ultra'] as const;

/** The levels the code has built; `sync` refuses the others. Grows as each level's task lands. */
export const BUILT_CLOUD_LEVELS: ReadonlySet<(typeof CLOUD_LEVELS)[number]> =
  new Set(['low']);

/** The clouds group: Modern only, off by default; shape levers re-bake the map, the rest are live uniforms. */
export const cloudsLevers = defineLevers(
  'clouds',
  {
    ambientGain: {
      cite: 'sky light on the cloud, times the anchored ambient by height (time-of-day-weather.md 2.3); look value',
      number: [0.7, 0, 2, 0.01]
    },
    base: {
      cite: 'layer base height, metres above y = 0; cumulus bases 0.5 to 2 km; look value',
      number: [1500, 300, 4000, 10]
    },
    coverage: {
      cite: 'Schneider 2015 remap threshold of the density field (0.45 covers about 27% of texels); re-bakes',
      number: [0.45, 0, 1, 0.01]
    },
    density: {
      cite: 'extinction = density x 0.01 per metre; cumulus is 5 to 12 (hillaire-2016), 1 reads softer',
      number: [1, 0.1, 12, 0.05]
    },
    enabled: {
      cite: 'off by default; Modern preset only, Classic never builds the module',
      flag: false
    },
    evolvePeriod: {
      cite: 'seconds of one two-phase evolution cycle (vlachos-2010 two-phase blend)',
      number: [120, 10, 600, 1]
    },
    level: {
      cite: 'docs/modern-rendering/clouds.md ladder; unbuilt levels are refused',
      options: CLOUD_LEVELS,
      value: 'low'
    },
    phaseG0: {
      cite: 'forward Henyey-Greenstein lobe (takram default 0.7)',
      number: [0.7, 0, 0.95, 0.01]
    },
    phaseG1: {
      cite: 'backward lobe (takram default -0.2)',
      number: [-0.2, -0.9, 0, 0.01]
    },
    phaseMix: {
      cite: 'weight of the backward lobe (takram default 0.5)',
      number: [0.5, 0, 1, 0.01]
    },
    shadowStrength: {
      cite: 'how much of the sun term a cloud removes on the ground (after M-02)',
      number: [0.6, 0, 1, 0.01]
    },
    skyAffect: {
      cite: 'fog-band blend over the clouds at the horizon (fog.md, godot-env fog_sky_affect)',
      number: [1, 0, 1, 0.01]
    },
    steps: {
      cite: 'Medium: view steps through the slab (clouds.md, 8 to 16)',
      number: [12, 8, 16, 1]
    },
    sunGain: {
      cite: 'sun light on the cloud, times the anchored sun colour at base and top (time-of-day-weather.md 2.1); look value',
      number: [1.6, 0, 4, 0.01]
    },
    thickness: {
      cite: 'layer thickness at full column, metres; re-bakes',
      number: [600, 50, 2000, 10]
    },
    windEase: {
      cite: 'seconds for the drift to settle on a re-rolled gameplay wind (owner 2026-11-10: clouds follow the gameplay wind)',
      number: [12, 0.5, 60, 0.5]
    },
    windScale: {
      cite: 'cloud drift in m/s per unit of gameplay wind speed (1 to 7, research/game-rules.md "Wind"); look value',
      number: [1, 0, 20, 0.1]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/renderer/features/clouds-params.ts'
  }
);

/** The live values the clouds read each frame; the lever group writes into it (debug builds). */
export const cloudsParams: {
  -readonly [
    K in keyof typeof cloudsLevers.defaults
  ]: (typeof cloudsLevers.defaults)[K];
} = { ...cloudsLevers.defaults };

/** The levers whose change re-bakes the cloud map (one compute dispatch, not a graph rebuild). */
export const SHAPE_LEVERS = ['coverage', 'thickness', 'density'] as const;
```

### 3. The cloud map

**What it holds.** One 1024² `rgba16float` texture, repeat-wrapped, linear-filtered with mips:

| Channel | Meaning                                                                                                  | Range         |
| ------- | -------------------------------------------------------------------------------------------------------- | ------------- |
| R       | Density of the column (0 empty, 1 full)                                                                  | 0 to 1        |
| G       | Column thickness as a fraction of `clouds.thickness` (`sqrt( R )`: denser columns are taller)            | 0 to 1        |
| B       | **Optical depth toward the sun** from the middle of the column (marched once, below)                     | 0 to about 30 |
| A       | **Ambient term**: transmittance up through the column above the middle (sky light reaching the interior) | 0 to 1        |

**The density field.** A tiling fractal sum of 2D gradient noise: 5 octaves from 4 cells per tile, each octave twice
the cells and half the amplitude, so every octave has an integer period and the sum tiles exactly (no octave
rotation, which `three-pr-35438` uses and which breaks tiling). A second, 2-cell field varies the coverage across the
tile so the sky has banks and gaps (the "weather" of `schneider-2015`, `three-pr-35438`). Coverage is applied with the
Schneider remap `remap( field, 1 - coverage, 1, 0, 1 )` (`schneider-2015`).

The lattice hash is **pcg3d** (`jarzynski-2020`, p. 32): integer multiply-add rounds on three 32-bit lanes, on the
Pareto frontier of quality and speed for multi-dimensional input. It is exact on both sides: WGSL `u32` arithmetic
wraps like `Math.imul( ... ) >>> 0`, and the top 24 bits convert to `f32` without rounding. The test can therefore hold
the GPU's R and G to the CPU within half-float rounding, not just "looks alike". The `three-pr-35438` float hash
(`fract( dot( ... ) )`) is the fallback if a device miscompiles integer multiplies (none known).

**The sun optical depth (B).** For each texel, start in the middle of the column (`height = G x thickness / 2` above
the base) and march toward the sun until the ray leaves the layer through whichever face it reaches: upward until it
rises above the thickest possible column, or, for a sun below the horizontal (a dawn or dusk sun set by a sky-state change), downward until
it falls below the base. The shader then scales B by the height fraction `f` in the cloud (0 base, 1 top):
`d( f ) = B x 2 ( 1 - f )` with the sun above, `B x 2 f` with the sun below, so bases are lit and tops self-shadowed
when the sun is below the horizontal ([`time-of-day-weather.md`](time-of-day-weather.md), "2.2 The sun below the cloud's horizon"). Each step reads the column
under the ray and counts `sigma x R x ds` while the ray is below that column's top. A hard in/out test converged slowly
(0.47 at 8 steps, 0.38 at 128 on the same texel); a soft edge one twentieth of the layer deep converges within 2%
from 8 steps (0.353, 0.358, 0.351, 0.352 at 8, 16, 32, 128 steps; `work/t-201/reference/check.ts`). The bake uses 32
steps. At world_1's sun (elevation 25°) and a 600 m layer, the march covers about 640 m horizontally; at iceland's 15°
about 1,100 m: 80 to 140 texels, so each step reads a different texel and the bilinear sampler is the right reader.

**The ambient term (A).** `exp( -sigma x R x ( G x thickness - height ) )`: the sky light reaching the middle of the
column from above. It darkens thick bases, the cue `hillaire-2016` gets from its height gradient and `three-pr-35438`
from its "overhead depth".

**When it runs.** Once at match start (compiled with `renderer.compileComputeAsync` during loading, not on the first
frame), and again when a `SHAPE_LEVERS` lever or the level changes. The sun pass also re-runs, once, on a sky-state
change: both passes are entries of the `LIGHTING_DEPENDENTS` ([`lighting-rebakes.md`](lighting-rebakes.md)) registry and write into the same maps
([`time-of-day-weather.md`](time-of-day-weather.md), "3.3 Changing the sun or the weather in a running match (developer levers)"). Two dispatches, because one step may not read what
it writes: `clouds: bake shape` writes R and G into a scratch map; `clouds: bake sun` samples the scratch map and
writes R, G, B and A into the cloud map. The scratch map is kept for re-bakes (sizes never change, ADR 0017 item 8).

#### CPU reference (run under Bun; the test copies these into `clouds-math.ts`)

```ts
/** pcg3d, Jarzynski and Olano, JCGT 9(3) 2020, p. 32: u32 wrap-around arithmetic, as WGSL `u32` does. */
export const pcg3d = (x: number, y: number, z: number) => {
  let a = (Math.imul(x >>> 0, 1_664_525) + 1_013_904_223) >>> 0;
  let b = (Math.imul(y >>> 0, 1_664_525) + 1_013_904_223) >>> 0;
  let c = (Math.imul(z >>> 0, 1_664_525) + 1_013_904_223) >>> 0;

  a = (a + Math.imul(b, c)) >>> 0;
  b = (b + Math.imul(c, a)) >>> 0;
  c = (c + Math.imul(a, b)) >>> 0;
  a = (a ^ (a >>> 16)) >>> 0;
  b = (b ^ (b >>> 16)) >>> 0;
  c = (c ^ (c >>> 16)) >>> 0;
  a = (a + Math.imul(b, c)) >>> 0;
  b = (b + Math.imul(c, a)) >>> 0;
  c = (c + Math.imul(a, b)) >>> 0;

  return [a, b, c] as const;
};

/** A u32 to [-1, 1) using its top 24 bits, exact in f32 on both sides. */
const signedUnit = (h: number) => (h >>> 8) / 8_388_608 - 1;

/** Euclidean modulo (WGSL `%` truncates toward zero; the shader uses the same two-step form). */
const wrap = (value: number, period: number) =>
  ((value % period) + period) % period;

/** The lattice gradient at integer cell (i, j) of a grid that repeats every `period` cells. */
export const gradient = (
  i: number,
  j: number,
  period: number,
  seed: number
) => {
  const [hx, hy] = pcg3d(wrap(i, period), wrap(j, period), seed);

  return [signedUnit(hx), signedUnit(hy)] as const;
};

/** Quintic fade, 6t^5 - 15t^4 + 10t^3. */
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** 2D gradient noise with period `period` cells, about [-1, 1]. */
export const tilingNoise = (
  x: number,
  y: number,
  period: number,
  seed: number
) => {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  /** One corner's contribution. */
  const corner = (di: number, dj: number) => {
    const [gx, gy] = gradient(i + di, j + dj, period, seed);

    return gx * (fx - di) + gy * (fy - dj);
  };
  const u = fade(fx);
  const v = fade(fy);
  const bottom = corner(0, 0) + (corner(1, 0) - corner(0, 0)) * u;
  const top = corner(0, 1) + (corner(1, 1) - corner(0, 1)) * u;

  return bottom + (top - bottom) * v;
};

/** The bake's shape constants; `coverage` is the lever, the rest are fixed per build. */
export type CloudShape = {
  readonly coverage: number;
  /** Noise cells across one tile at the first octave (4). */
  readonly cells: number;
  /** Octaves (5); frequency doubles, amplitude halves. */
  readonly octaves: number;
  /** Cells across the tile of the coverage field (2). */
  readonly weatherCells: number;
  readonly seed: number;
};

/** Schneider 2015's remap: [a, b] to [c, d], unclamped. */
const remap = (x: number, a: number, b: number, c: number, d: number) =>
  c + ((x - a) / (b - a)) * (d - c);

/** Clamps to [0, 1]. */
const saturate = (x: number) => Math.min(1, Math.max(0, x));

/** Density (R) and thickness fraction (G) at tile coordinates (u, v). */
export const cloudColumn = (u: number, v: number, shape: CloudShape) => {
  let sum = 0;
  let amplitude = 0.5;
  let norm = 0;

  for (let octave = 0; octave < shape.octaves; octave += 1) {
    const cells = shape.cells * 2 ** octave;

    sum +=
      amplitude * tilingNoise(u * cells, v * cells, cells, shape.seed + octave);
    norm += amplitude;
    amplitude *= 0.5;
  }

  const field = 0.5 + 0.5 * (sum / norm) * 1.6;
  const weather =
    0.5 +
    0.5 *
      tilingNoise(
        u * shape.weatherCells,
        v * shape.weatherCells,
        shape.weatherCells,
        shape.seed + 97
      );
  const local = saturate(shape.coverage + (weather - 0.5) * 0.5);
  const density = saturate(remap(field, 1 - local, 1, 0, 1));

  return { density, thickness: Math.sqrt(density) };
};

/** A square RGBA float map, row-major, tiling. */
export type CloudMap = { readonly size: number; readonly data: Float32Array };

/** Bilinear, wrapped read of one channel at (u, v); texel centres at (i + 0.5) / size, as the GPU sampler. */
export const sampleChannel = (
  map: CloudMap,
  u: number,
  v: number,
  channel: number
) => {
  const x = u * map.size - 0.5;
  const y = v * map.size - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  /** One wrapped texel. */
  const at = (i: number, j: number) =>
    map.data[
      (wrap(j, map.size) * map.size + wrap(i, map.size)) * 4 + channel
    ] ?? 0;
  const bottom = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
  const top = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;

  return bottom + (top - bottom) * ty;
};

/** What the sun bake needs. */
export type SunBake = {
  readonly tileMetres: number;
  /** `clouds.thickness`, metres. */
  readonly thicknessMetres: number;
  /** Extinction per metre at density 1: `clouds.density` x 0.01. */
  readonly sigma: number;
  /** Unit vector toward the sun, scene axes; y below 0 for a sun below the horizontal (time-of-day-weather.md 2.2). */
  readonly toSun: readonly [number, number, number];
  /** 32 in the bake. */
  readonly steps: number;
};

/** B and A of one texel: the optical depth toward the sun and the ambient transmittance. */
export const sunOpticalDepth = (
  map: CloudMap,
  u: number,
  v: number,
  bake: SunBake
) => {
  const [lx, ly, lz] = bake.toSun;
  const horizontal = Math.hypot(lx, lz);
  const dirU = horizontal > 0 ? lx / horizontal : 0;
  const dirV = horizontal > 0 ? lz / horizontal : 0;
  const start = sampleChannel(map, u, v, 1) * bake.thicknessMetres * 0.5;
  // The ray leaves the layer when it rises above the thickest column or, for a sun below the horizontal, falls below
  // the base (time-of-day-weather.md 2.2; that branch is not run under Bun).
  const pathLength = (ly >= 0 ? bake.thicknessMetres - start : -start) / ly;
  const ds = pathLength / bake.steps;
  let depth = 0;

  for (let step = 0; step < bake.steps; step += 1) {
    const s = (step + 0.5) * ds;
    const height = start + s * ly;
    const metres = s * horizontal;
    const su = u + (dirU * metres) / bake.tileMetres;
    const sv = v + (dirV * metres) / bake.tileMetres;
    const top = sampleChannel(map, su, sv, 1) * bake.thicknessMetres;
    // A soft edge one twentieth of the layer deep: a hard in/out test converges slowly with the step count.
    const inside = saturate((top - height) / (0.05 * bake.thicknessMetres));

    depth += bake.sigma * sampleChannel(map, su, sv, 0) * inside * ds;
  }

  const above = Math.max(
    0,
    sampleChannel(map, u, v, 1) * bake.thicknessMetres - start
  );
  const ambient = Math.exp(-bake.sigma * sampleChannel(map, u, v, 0) * above);

  return { ambient, depth };
};
```

Numbers from `work/t-201/reference/check.ts` (Bun, 2026-11-10): the noise and the column tile to 1.7e-15 across a
period; a 64² CPU bake takes about 9 ms; on a uniform slab (R = G = 1, 600 m, sigma 0.01, elevation 25°) B is 6.766
against the closed form with the soft edge, `sigma x ( T / 2 - 0.025 T ) / sin( e )` = 6.744 (0.3%), and A equals
`exp( -3 )` exactly.

#### Compute sketch (reference sketch, not run)

```ts
// clouds-nodes.ts and clouds-bake.ts, against three r186 (`three/tsl`, `three/webgpu`).
import {
  float,
  Fn,
  globalId,
  If,
  int,
  ivec2,
  Loop,
  Return,
  select,
  sqrt,
  texture,
  textureStore,
  uint,
  uniform,
  uvec3,
  vec2,
  vec4
} from 'three/tsl';
import {
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  StorageTexture,
  type WebGPURenderer
} from 'three/webgpu';

const SIZE = 1024;
const GROUP = 8;

/** pcg3d on three u32 lanes (jarzynski-2020); scalar lanes, as MaterialXNoise.js writes its u32 hash. */
export const pcg3dNode = Fn(([x, y, z]) => {
  const a = uint(x).mul(uint(1_664_525)).add(uint(1_013_904_223)).toVar();
  const b = uint(y).mul(uint(1_664_525)).add(uint(1_013_904_223)).toVar();
  const c = uint(z).mul(uint(1_664_525)).add(uint(1_013_904_223)).toVar();

  a.addAssign(b.mul(c));
  b.addAssign(c.mul(a));
  c.addAssign(a.mul(b));
  a.bitXorAssign(a.shiftRight(uint(16)));
  b.bitXorAssign(b.shiftRight(uint(16)));
  c.bitXorAssign(c.shiftRight(uint(16)));
  a.addAssign(b.mul(c));
  b.addAssign(c.mul(a));
  c.addAssign(a.mul(b));

  return uvec3(a, b, c);
}).setLayout({
  inputs: [
    { name: 'x', type: 'uint' },
    { name: 'y', type: 'uint' },
    { name: 'z', type: 'uint' }
  ],
  name: 'cloudsPcg3d',
  type: 'uvec3'
});

/** Top 24 bits to [-1, 1), as `signedUnit`. */
const signedUnit = (h) =>
  float(h.shiftRight(uint(8)))
    .div(8_388_608)
    .sub(1);

/** Euclidean modulo on i32, as `wrap`. */
const wrapInt = (i, period: number) =>
  i.mod(int(period)).add(int(period)).mod(int(period));

/** One octave of tiling gradient noise; `period` and `seed` are build-time numbers (one WGSL function each). */
export const tilingNoiseNode = (p, period: number, seed: number) => {
  const i = int(p.x.floor()).toVar();
  const j = int(p.y.floor()).toVar();
  const f = p.fract().toVar();
  const u = f
    .mul(f)
    .mul(f)
    .mul(f.mul(f.mul(6).sub(15)).add(10));
  /** One corner. */
  const corner = (di: number, dj: number) => {
    const h = pcg3dNode(
      uint(wrapInt(i.add(di), period)),
      uint(wrapInt(j.add(dj), period)),
      uint(seed)
    );

    return vec2(signedUnit(h.x), signedUnit(h.y)).dot(f.sub(vec2(di, dj)));
  };
  const bottom = corner(0, 0).mix(corner(1, 0), u.x);
  const top = corner(0, 1).mix(corner(1, 1), u.x);

  return bottom.mix(top, u.y);
};

/** The two maps, created once per match; mips so far taps and the shadow lookup can blur by level. */
const createMap = () => {
  const map = new StorageTexture(SIZE, SIZE);

  map.type = HalfFloatType; // rgba16float: write-only storage and filtered sampling are core
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  // `mipmapsAutoUpdate` (default true) regenerates the chain when a stored texture is next sampled
  // (Bindings.js:453-466); the mipmapped filter is what asks for the chain (Textures.needsMipmaps).
  map.minFilter = LinearMipmapLinearFilter;

  return map;
};

export const createCloudBake = (shape: {
  readonly cells: number;
  readonly octaves: number;
  readonly seed: number;
  readonly weatherCells: number;
}) => {
  const scratch = createMap();
  const cloudMap = createMap();
  const coverage = uniform(0.45);
  const thickness = uniform(600);
  const sigma = uniform(0.01);
  const toSun = uniform(new Vector3(0, 1, 0));
  const tileMetres = uniform(8192);

  const shapePass = Fn(() => {
    const cell = ivec2(globalId.xy);

    // An array dispatch has no generated bounds check (compute-and-threads.md).
    If(cell.x.greaterThanEqual(SIZE).or(cell.y.greaterThanEqual(SIZE)), () => {
      Return();
    });

    const uv = vec2(cell).add(0.5).div(SIZE);
    let sum = float(0);
    let norm = 0;

    // Octaves unrolled in JavaScript: each has its own period, a build-time constant.
    for (let octave = 0; octave < shape.octaves; octave += 1) {
      const cells = shape.cells * 2 ** octave;
      const amplitude = 0.5 ** (octave + 1);

      sum = sum.add(
        tilingNoiseNode(uv.mul(cells), cells, shape.seed + octave).mul(
          amplitude
        )
      );
      norm += amplitude;
    }

    const field = sum.div(norm).mul(0.8).add(0.5);
    const weather = tilingNoiseNode(
      uv.mul(shape.weatherCells),
      shape.weatherCells,
      shape.seed + 97
    )
      .mul(0.5)
      .add(0.5);
    const local = coverage.add(weather.sub(0.5).mul(0.5)).saturate();
    const density = field
      .sub(float(1).sub(local))
      .div(local.max(1e-4))
      .saturate();

    textureStore(
      scratch,
      cell,
      vec4(density, sqrt(density), 0, 0)
    ).toWriteOnly();
  })()
    .compute([SIZE / GROUP, SIZE / GROUP], [GROUP, GROUP])
    .setName('clouds: bake shape');

  const sunPass = Fn(() => {
    const cell = ivec2(globalId.xy);

    If(cell.x.greaterThanEqual(SIZE).or(cell.y.greaterThanEqual(SIZE)), () => {
      Return();
    });

    const uv = vec2(cell).add(0.5).div(SIZE);
    // Explicit level 0: compute has no implicit derivatives.
    const here = texture(scratch, uv).level(0);
    const horizontal = toSun.xz.length();
    const along = toSun.xz.div(horizontal.max(1e-6)).div(tileMetres);
    const start = here.g.mul(thickness).mul(0.5);
    // Up to the thickest column, or down to the base for a sun below the horizontal (time-of-day-weather.md 2.2).
    const ds = select(
      toSun.y.greaterThanEqual(0),
      thickness.sub(start),
      start.negate()
    )
      .div(toSun.y)
      .div(32);
    const depth = float(0).toVar();

    Loop(32, ({ i }) => {
      const s = float(i).add(0.5).mul(ds);
      const column = texture(
        scratch,
        uv.add(along.mul(s.mul(horizontal)))
      ).level(0);
      const inside = column.g
        .mul(thickness)
        .sub(start.add(s.mul(toSun.y)))
        .div(thickness.mul(0.05))
        .saturate();

      depth.addAssign(sigma.mul(column.r).mul(inside).mul(ds));
    });

    const above = here.g.mul(thickness).sub(start).max(0);
    const ambient = sigma.mul(here.r).mul(above).negate().exp();

    textureStore(
      cloudMap,
      cell,
      vec4(here.r, here.g, depth, ambient)
    ).toWriteOnly();
  })()
    .compute([SIZE / GROUP, SIZE / GROUP], [GROUP, GROUP])
    .setName('clouds: bake sun');

  return {
    cloudMap,
    dispose: () => {
      shapePass.dispose();
      sunPass.dispose();
      scratch.dispose();
      cloudMap.dispose();
    },
    /** Re-bakes with the current levers: two dispatches in one compute pass. */
    run: (
      renderer: WebGPURenderer,
      values: { coverage: number; density: number; thickness: number }
    ) => {
      coverage.value = values.coverage;
      sigma.value = values.density * 0.01;
      thickness.value = values.thickness;
      renderer.compute([shapePass, sunPass]);
    },
    tileMetres,
    toSun
  };
};
```

What the sketch leaves to the task: the `Vector3` import, TSL typings (`Fn` parameters are untyped in the sketch),
and checking that a `Loop` with a constant count and `texture( ... ).level( 0 )` inside compiles to
`textureSampleLevel` in compute (`WGSLNodeBuilder.js:1070-1092` is the level path).

### 4. Lighting

Symbols as `research/clouds-sky.md` section 6: `sigma` extinction per metre, `d` optical depth, `cos theta = v . l`
with `v` the view direction and `l` toward the sun. `heckel-clouds-2023` builds the same terms one at a time in a
browser (Beer's law, a short march toward the light, one Henyey-Greenstein lobe) and is the readable introduction
to this table; its constants are a small demo's, not the port's.

| Term                               | Formula                                                                                                                                                                                                                                                                              | Source                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Extinction                         | `T = exp( -d )`, `d` the optical depth; cumulus extinction 0.05 to 0.12 per metre                                                                                                                                                                                                    | `hillaire-2016`                                                 |
| Step integration                   | `L += T x S x ( 1 - exp( -sigma Ds ) ) / sigma`, then `T *= exp( -sigma Ds )`, as the fog volume                                                                                                                                                                                     | `hillaire-2016` Eq. 17                                          |
| Phase                              | Two Henyey-Greenstein lobes, `mix( p( g0 ), p( g1 ), w )` with `g0` 0.7, `g1` -0.2, `w` 0.5                                                                                                                                                                                          | `hillaire-2016` Eq. 18, `takram-clouds-src`                     |
| Multiple scattering                | `sum over i of b^i x L x p( c^i g ) x exp( -a^i d )`, `a = b = c = 1/2`, 2 octaves for games                                                                                                                                                                                         | `wrenninge-2013`, `ue-volcloud-docs`                            |
| Powder (dark edges toward the sun) | `mix( 1 - 0.36 exp( -1.3 d_view ), 1, max( 0, cos theta ) )`: dark only when looking away from the sun                                                                                                                                                                               | `three-pr-35438` (`SkyMesh.js` PR head)                         |
| Ambient                            | `mix( 0.5 x ( ambientSide + ambientDown ), ambientUp, smoothstep( 0, 1, f ) ) x ambientGain x A`, A the baked transmittance up through the column, `f` the height fraction                                                                                                           | `hillaire-2016`, `three-pr-35438`, `time-of-day-weather.md` 2.3 |
| Fog on clouds                      | The fog bans' profile at the ray's height on the sky box, times `skyAffect` (see "Fog and the horizon")                                                                                                                                                                              | `sky.cc:682-740`, `fog.md` "Sky"                                |
| Sun colour by height               | `mix( sunColourBase, sunColourTop, f )`; Medium, High and Ultra know `f` per sample; Low uses the stand-in `f_low = ( 1 - G ) x ( 1 - abs( v.y ) )^2`                                                                                                                                | `time-of-day-weather.md` 2.1                                    |
| Sun depth by height (Low, Medium)  | `d( f ) = B x 2 ( 1 - f )` with the sun above the horizontal, `B x 2 f` below it                                                                                                                                                                                                     | `time-of-day-weather.md` 2.2                                    |
| Low's sun term                     | `mix( sunColourBase, sunColourTop, f_low ) x sunGain x sum over octaves ( b^i p( c^i g ) exp( -a^i d( f_low ) ) ) x powder`                                                                                                                                                          | Built from `unity-cloudlayer-12`                                |
| Lightning flash (storm maps)       | `flashColour x F x flashGain x alpha x phase` for the strikes and the in-cloud flashes between them, added per frame after the level's cloud term: Low an analytic glow for at most 2 flashes, Medium up the flash map `F`; never into the High map's slices or Ultra's reprojection | `time-of-day-weather.md` 4.4                                    |

The phase is normalised so an isotropic medium gives 1 (the textbook `1 / 4 pi` is dropped): the sky's colours are
the painted skybox's display values, not radiance, so the cloud's brightness is a look value set by `sunGain`. With
the defaults, the phase is 9.72 toward the sun, 0.59 at 90 degrees and 0.99 away from it; two octaves lift a 90-degree
view through `d = 3` from 0.030 to 0.125 (`check.ts`), which is why Low keeps two.

```ts
/** Henyey-Greenstein, normalised so an isotropic medium gives 1. */
export const henyeyGreenstein = (cosTheta: number, g: number) =>
  (1 - g * g) / (1 + g * g - 2 * g * cosTheta) ** 1.5;

/** Two lobes (hillaire-2016 Eq. 18). */
export const dualLobe = (cosTheta: number, g0: number, g1: number, w: number) =>
  henyeyGreenstein(cosTheta, g0) * (1 - w) + henyeyGreenstein(cosTheta, g1) * w;

/** Sun light through optical depth `depth` with `octaves` octaves, a = b = c = 1/2 (wrenninge-2013). */
export const sunScatter = (
  depth: number,
  cosTheta: number,
  phase: { readonly g0: number; readonly g1: number; readonly w: number },
  octaves: number
) => {
  let sum = 0;

  for (let i = 0; i < octaves; i += 1) {
    const k = 0.5 ** i;

    sum +=
      k *
      dualLobe(cosTheta, phase.g0 * k, phase.g1 * k, phase.w) *
      Math.exp(-k * depth);
  }

  return sum;
};

/** Energy-conserving step (hillaire-2016 Eq. 17); 8 and 64 steps agree to 5 digits on a constant medium. */
export const integrateStep = (
  state: { light: number; transmittance: number },
  source: number,
  sigma: number,
  ds: number
) => {
  const s = Math.max(sigma, 1e-6);
  const stepT = Math.exp(-s * ds);

  state.light += state.transmittance * ((source - source * stepT) / s);
  state.transmittance *= stepT;
};
```

The TSL mirror (`clouds-nodes.ts`) is the same arithmetic on nodes; the half-precision rule of `three-pr-34058`
applies: clamp `1 + g² - 2 g cos theta` to at least `1e-4` before the power, and clamp optical depths to 64 before
`exp`.

### 5. Wind and evolution

**Which wind (owner, 2026-11-10): the gameplay wind.** The clouds drift with the wind the HUD arrow shows and the
projectiles feel, so the sky is a readable cue. The server rolls it at match start and again every 2 to 5 minutes (a
direction in the ground plane and an integer speed 1 to 7; zero with wind off; `research/game-rules.md`, "Wind"), and
the renderer reads it from the game bus (`windDirection`, `windSpeed`). It is read only; nothing here feeds the
simulation.

A re-roll must not make the sky jump or swing. Two rules:

1. **The offset is integrated, never recomputed from the wind.** Each frame adds `velocity x dt` to the wrapped
   offset, so a change of velocity changes the slope of the motion, not the position.
2. **The velocity eases to the new wind** over `clouds.windEase` seconds (12 by default), **angle and speed eased
   separately**, so a reversal turns the drift around through the shortest arc at a steady pace instead of slowing to
   a stop and starting again, as a straight vector blend would.

```ts
/** Eases the drift toward the gameplay wind. Angle and speed separately; `ease` in seconds. */
export const easeWind = (
  current: { readonly angle: number; readonly speed: number },
  target: { readonly angle: number; readonly speed: number },
  ease: number,
  seconds: number
) => {
  const k = 1 - Math.exp(-seconds / ease);
  // Shortest signed arc, -pi to pi.
  const turn = Math.atan2(
    Math.sin(target.angle - current.angle),
    Math.cos(target.angle - current.angle)
  );
  // With wind off the target speed is 0; keep the old angle so the clouds slow down instead of turning.
  const angle = target.speed === 0 ? current.angle : current.angle + turn * k;

  return { angle, speed: current.speed + (target.speed - current.speed) * k };
};
```

Run under Bun (`bun run work/t-201/reference/ease-wind.ts`, 2026-11-10): a 180-degree re-roll at speed 4 keeps the
speed at 4 throughout and turns 178.8 degrees in 60 s, the same at 60 and 144 frames per second; 350 to 10 degrees
turns 20 degrees through north, not 340 back; wind off slows the drift to 0.03 in 60 s without turning.

The same eased velocity scrolls the cloud shadows (section 8) and decides when a sky cube face is re-rendered
(section 9). With wind off the clouds stop drifting but keep changing shape through the two-phase blend below.

The layer drifts with the wind: the tile offset grows by `wind x dt` and is **wrapped to `[0, 1)` on the CPU** each
frame, so a long match never feeds a large number to a half-precision shader (`three-pr-34058`; `SkyMesh` feeds
`time x cloudSpeed` unbounded). A wrapped offset is exact because the map tiles.

Scrolling alone looks "pasted" (`hillaire-2016`). The shapes change over time with a **two-phase blend** (after the
two-phase flow of `vlachos-2010`): two reads of the map, each with an extra jump offset that changes only while its
weight is zero, cross-faded by triangle weights that always sum to 1. With `evolvePeriod` 120 s, each read's shapes
live for 120 s and the blend never shows a jump. Blending two densities lowers contrast in the middle of the cycle;
the shader re-sharpens the blended density with `smoothstep( 0.05, 0.6, R )`, a look choice to check on frames.

```ts
/** The wind offset after `seconds`, wrapped per axis. */
export const windOffset = (
  previous: readonly [number, number],
  windTilesPerSecond: readonly [number, number],
  seconds: number
) =>
  [
    wrap(previous[0] + windTilesPerSecond[0] * seconds, 1),
    wrap(previous[1] + windTilesPerSecond[1] * seconds, 1)
  ] as const;

/** Two-phase weights at `seconds`; a read's jump offset is a hash of its cycle number. */
export const twoPhase = (seconds: number, period: number) => {
  const phaseA = wrap(seconds / period, 1);
  const weightA = 1 - Math.abs(2 * phaseA - 1);

  return {
    cycleA: Math.floor(seconds / period),
    cycleB: Math.floor(seconds / period + 0.5),
    weightA,
    weightB: 1 - weightA
  };
};

/** A cycle's jump offset in tile units, from the same hash as the bake. */
export const jumpOffset = (cycle: number, lane: number) => {
  const [hx, hy] = pcg3d(cycle >>> 0, lane, 0x51_ed);

  return [(hx >>> 8) / 16_777_216, (hy >>> 8) / 16_777_216] as const;
};
```

The time is the match's render clock (`clockSeconds` in `match-engine.ts`), so a capture with the manual clock is
deterministic. Read A's weight is 0 at whole cycles, when its jump changes; read B's at half cycles.

### 6. Fog and the horizon

The bans of `sky-state.ts` (`skyBans( params, cameraZ )`, after `sky.cc:682-740`) give, each frame, two heights on
the sky box (`lower`, `upper`, above the camera) and two alphas: the fog covers the box fully below `lower`, fades to
`alphaLower` at `upper`, and to `alphaUpper` at the box's top (`sphereHeight`), as `skyBanMesh` builds it. A view
direction `d` meets the box's side at height `h = d.y x half / max( |d.x|, |d.z| )` (`half` from `skyBox`). The
clouds' fog is that profile at `h`:

```ts
/** The fog bans' alpha at height `h` on the sky box (sky-state.ts skyBanMesh profile). */
export const banFog = (
  h: number,
  bans: {
    readonly lower: number;
    readonly upper: number;
    readonly alphaLower: number;
    readonly alphaUpper: number;
  },
  sphereHeight: number
) => {
  if (h <= bans.lower) return 1;
  if (h <= bans.upper) {
    const t = (h - bans.lower) / Math.max(bans.upper - bans.lower, 1e-6);

    return 1 + (bans.alphaLower - 1) * t;
  }

  const t = Math.min(
    1,
    (h - bans.upper) / Math.max(sphereHeight - bans.upper, 1e-6)
  );

  return bans.alphaLower + (bans.alphaUpper - bans.alphaLower) * t;
};
```

The cloud's colour is then `mix( cloud, fogColour, banFog( h ) x skyAffect )` and its alpha is kept, so a cloud
behind the bans dissolves into the same colour the bans paint. The clouds `sync` calls `skyBans` with the camera's
Torque height each frame (a pure function; no sky file changes) and writes four uniforms. When the Modern fog of M-05
lands, its sky term replaces `banFog` with the fog model's sky evaluation (`fog.md`, "Sky"); `skyAffect` keeps its
meaning.

**T-517 Part I.** The dome now draws the fog's horizon layer in place of its own `banFog` mix: the same profile, in the
mission's colour as Classic displays it, and the cloud's alpha falls by the layer's weight too, as the original clips its
cloud layers below the lower ban ([`fog.md`](fog.md#the-horizon-layer-t-517-part-i)). `clouds.skyAffect` still scales it.

A second fade keeps the layer from aliasing at grazing angles: `alpha x smoothstep( 0, 0.03, d.y )`, the
`horizonFade` of `SkyMesh` (`three-skymesh-src`).

### 7. The draw: the cloud dome

| Property | Value                                                                                                                                                                                                                                                     |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mesh     | One `SphereGeometry( 5000, 32, 16 )`, upper half used, positioned at the camera each frame (`mesh.position.copy( camera.position )`; one copy, no allocation). Radius under the camera's far plane (6,000, `match-engine.ts:595`) and beyond the 2 km map |
| Material | `MeshBasicNodeMaterial`, `side: BackSide`, `fog: false`, `depthWrite: false`, `depthTest: true`, `transparent: true`, straight alpha blending; `outputNode` = `vec4( colour, alpha )`                                                                     |
| Order    | Transparent list, `renderOrder` -900: after every opaque draw (so terrain and statics cover it by depth and **only sky pixels pay**), before the water and particles                                                                                      |
| Scene    | Added to the match scene by `sync` when the preset is Modern and `clouds.enabled` is on; removed otherwise. The skybox, the bans and their `renderOrder` -1000 and -990 do not change                                                                     |
| Ray      | `d = normalize( positionWorld - cameraPosition )` per fragment                                                                                                                                                                                            |

Drawing after the opaque pass rather than with the skybox is the cost decision of this page: a dome drawn first with
the depth test off (as the skybox is) runs the cloud shader on every pixel, terrain included; drawn after, the depth
test rejects every pixel the terrain or a shape already covers. The bans then sit under the clouds, which is why the
clouds carry the ban profile themselves (section 6).

### 8. Cloud shadows

**Low and Medium read the cloud map directly; no second map.** The ground point `p` sees the sun through the layer at
`p + l x ( base + G x thickness / 2 - p.y ) / l.y`; the transmittance there is `exp( -sigma x R x G x thickness / l.y )`.
The lookup reads the map at that point's tile coordinates (with the same wind offset and two-phase weights as the
sky), at a mip level that gives about 32 m of blur, and the shadow term is
`mix( 1, transmittance, shadowStrength )`. The offset from the point under the cloud is `height / tan( elevation )`
along the sun's azimuth: 3,217 m at 1,500 m and 25° (world_1), 5,598 m at 15° (iceland) (`shadowOffset`, `check.ts`).
That is longer than the map, which is fine because the field tiles: the shadow belongs to a cloud the player may not
see, as in reality. For a low sun the offset grows to kilometres (17 km at 5 degrees), so the term fades to the
overcast mean below 5 degrees of sun elevation (proposal) and to none below the ground's horizon:
`mix( 1, shadow, sunDiscVisible( e ) )` ([`time-of-day-weather.md`](time-of-day-weather.md), sections 2.2 and 5).

**High and Ultra bake a 512² sun-space transmittance map** over the play area (`hillaire-2016`'s 2D transmittance
texture): one compute pass marching the 3D density toward the sun from each texel's ground point, baked at load for
the match's sun, re-baked only when the shape changes or on a sky-state change (a `LIGHTING_DEPENDENTS` ([`lighting-rebakes.md`](lighting-rebakes.md)) entry),
and scrolled with the wind otherwise.

**The hook, and why it waits for M-02.**

| Lighting path                    | Where the sun term is                                                                                                                                                                                        | Hook                                                                                                                                                                                                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Terrain, baked (Classic, Modern) | Inside the baked lightmap: sun and ambient are one lumel value (`scene-lighting.ts:231-337`)                                                                                                                 | **None clean.** The sun share cannot be separated from a baked lumel                                                                                                                                                                                                                       |
| DTS shapes                       | `sunColorNode`, a `uniform( Vector3 )` inside the port's own shape shading (`scene-lighting.ts:168-179`, `:216-222`)                                                                                         | A seam in `scene-lighting.ts`: multiply `sunColorNode` by a cloud-shadow node of `positionWorld`. Possible, but it would shadow shapes and not the ground under them                                                                                                                       |
| Real-time sun (M-02, Modern)     | three.js `DirectionalLight` (`scene-lighting.ts:146`) through `AnalyticLightNode`, which takes `light.colorNode` when set (`AnalyticLightNode.js:54`) and keys the lights' cache on it (`LightsNode.js:161`) | `sun.colorNode = uniform( colour ).mul( cloudShadow( positionWorld ) )`, set before the light node is built. That `positionWorld` there is evaluated per fragment is `HYPOTHESIS` (the light colour feeds the lighting model in the fragment stage, `DirectionalLightNode.js:30`; not run) |

So the cloud shadow lands with M-02, through the `colorNode` hook, and its first check is the hypothesis above.
**Decided (owner, 2026-11-10):** no earlier shapes-only seam. The owner asked for the best look at the best cost and
accepts real-time lighting (chunked or voxel-based where it helps), which also opens sunrise and sunset, and
weather. The sun stays fixed during a match and comes from the simulation's sky state: the Low and Medium lookup above reads the
match's sun, and the High and Ultra sun-space map is baked for it at load
([`time-of-day-weather.md`](time-of-day-weather.md), "5. Cloud shadows"). A
stop-gap that darkens the baked terrain by `mix( 1, ambientShare, 1 - T )` was considered and rejected: it changes a
Classic-owned material and approximates a term the lightmap does not separate.

#### Ground cloud shadows

T-467 (owner, 2026-11-21: "Clouds should never put the whole map in shadow, even on ultra. If so, we must fake floor
cloud shapes that follow the sky clouds' shapes, speed and direction"). It was happening: a Beer transmittance through
the layer went to 0 under any cloud at the maps' low suns (iceland 15, swamp 10 degrees), and at their coverages (0.75,
0.8) the whole playfield sat in cloud shadow, so the bot's own sun shadow vanished (the shadow guard's shadowed / lit
0.93 on iceland, 0.36 to 0.41 with the clouds off).

**How shipped engines do it.** The ground's cloud shadow is a light function or light cookie: a cloud mask projected
along the sun and scrolled with the clouds, multiplied into the directional light, with an explicit strength. Unreal's
light functions "project the shadows of moving clouds across a level"
([light functions](https://dev.epicgames.com/documentation/en-us/unreal-engine/using-light-functions-in-unreal-engine)),
and its directional light carries `cloud_shadow_on_surface_strength` and `cloud_shadow_strength` over the volumetric
clouds' shadow map ([directional lights](https://dev.epicgames.com/documentation/en-us/unreal-engine/directional-lights-in-unreal-engine),
[volumetric clouds](https://dev.epicgames.com/documentation/en-us/unreal-engine/volumetric-cloud-component-in-unreal-engine));
users who saw "the landscape black" with cloud shadows on lower that strength to about 0.5
([forum](https://forums.unrealengine.com/t/enabling-cloud-shadows-volumetric-clouds-makes-the-landscape-look-black/477857)).
HDRP's cloud layer builds its shadow texture and assigns it as the main light's cookie, with a `shadowMultiplier`
opacity ([cloud layer](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@16.0/manual/cloud-layer-volume-override-reference.html)).
Stylised top-down games pan a mask texture in world space and set coverage by offsetting its threshold
([Unreal forum](https://forums.unrealengine.com/t/fake-shadows-from-clouds-on-top-down-terrain-on-mobile-how/68693),
[Godot forum](https://forum.godotengine.org/t/how-to-make-texture-stretch-in-direction-of-light/138203)).

**What the port does** (`clouds-dome.ts` `cloudShadowNode`, `clouds-params.ts` `groundShadowBand`): the same light
function at every Clouds level. The mask is the sky's own cloud map read at the sun-projected point through the sky's
two-phase scroll, so the patches have the visible clouds' shapes and drift with their wind direction and speed. Its
threshold is decoupled from the sky's coverage by an authored curve: the shaded share of the ground is
`min( shadowShareMax, shadowShareSlope x coverage )` (coverage 0 shades nothing, 0.5 shades 0.3, full cover shades
0.5). T-450 final validator fix: the density band that leaves that share is read from the bake's own density spread
(a 64² table of `cloudColumn`, the shape pass's twin, built once per coverage): shade starts at the density that share
of the map's columns exceeds and is full at the one `share x (1 - shadowSoftness)` exceeds. The old threshold,
`1 - share / coverage`, took the density as spread evenly from 0 to 1 inside the clouds; the bake's densities at the
default coverage 0.5 stop near 0.6 (90 % under 0.23), so Clouds low and medium shaded 0.9 % of the map (shadowed share
0.000 on `feature:sky`). Each phase of the two-phase scroll is thresholded and the two masks are blended (blending the
densities first narrowed the spread mid-cycle). A patch takes at most `shadowStrength` 0.55 of the sun, so shaded
ground still shows the objects' own sun shadows. An overcast map reads as
a dimmer, more diffuse sun through its look row (`modern-look.ts`: swamp's `sunGain` 1.1 and `cloudLight` 0.45), not
a black-out. The fog volume's cells keep the slab's shadow at Ultra.

| Lever                     | Default | Meaning                                                             |
| ------------------------- | ------- | ------------------------------------------------------------------- |
| `clouds.shadowShareMax`   | 0.5     | the most of the ground a cloud shadow covers, whatever the coverage |
| `clouds.shadowShareSlope` | 0.6     | the ground's shaded share per unit of coverage, below the cap       |
| `clouds.shadowSoftness`   | 0.5     | the share of a patch's area in its soft rim (0: a hard edge)        |
| `clouds.shadowStrength`   | 0.55    | the most of the sun a patch removes (was 0.75)                      |

Checks: `clouds-params.test.ts` (every coverage 0 to 1 and every map's keeps at least 40 % of the ground sunlit; the
band leaves the authored share of the bake's own columns in shade at every coverage, measured on a grid apart from the
band's table; a shadow never takes the whole sun); `modern-sky-check.ts` (over nine ground patches: shaded share 2 % to
55 %, the darkest 5 % at least 0.45 of the clear ground); `modern-match.ts --mode drift` (T-450 final validator: on
`feature:sky`'s `groundWide` pose at each level low to ultra, the on/off ground ratio of two frames 3 s apart shifts by
the clouds' integrated scroll within 25 % or 2 blocks, the scroll runs along the `weather` wind at wind x
`clouds.speed`, and before any wind, at one scroll offset and coverage 1, every level's mask correlates with low's at 0.9 or
more).

**The scroll's sign (T-450 final validator fix).** Every map read is `xz / tile + wind`, so a feature at map point `c`
stands at `(c - wind) x tile`; the integrated offset runs along the wind, so the uniform takes its negative
(`clouds.ts`). With `+offset` the clouds and their ground shadows moved upwind, measured by the drift check (upwind miss
0.3 blocks of 48).

### 9. The sky cube feed

The sky cube is a shared resource of the reflections and GI pages, created by M-08 (64 to 128 per face, half float,
with mips; [`reflections.md`](reflections.md), "The sky cube"); nothing on Modern exposes one today. When it exists:

1. The clouds keep a small `Scene` holding a second dome mesh with the same material (shared nodes, a second
   `Mesh`, no new shader) and, under it, the ADR 0025 sky (its live mesh or its cube; Classic's skybox group meshes
   only while the Modern sky is not built) ([`time-of-day-weather.md`](time-of-day-weather.md), "1.4 The sky (ADR 0025, with its review's
   conditions)").
2. Each frame, `sync` renders **one face**: `renderer.setRenderTarget( cube, face )` then
   `renderer.render( cloudScene, cubeCamera.children[ face ] )`, the per-face form of `CubeCamera.update`
   (`CubeCamera.js:178-240`), with `face = frame % 6`.
3. A face is skipped when the wind offset has moved less than one cube texel since its last render (at 128 per face a
   texel is about 0.7 degrees; at 7 m/s and 1.5 km a cloud crosses that in about 2.6 s), so a still sky costs nothing.
4. No PMREM per frame (`pmndrs-sky` measured about 95% of a re-bake in PMREM); the mips are a box-filtered chain, as
   `mipmapsAutoUpdate` gives.

The cube draws Low's shader at every level (High and Ultra use the High map), never Ultra's per-pixel output.

## Low

**Algorithm, per sky pixel.**

1. `d` = view direction. Discard when `d.y <= 0`.
2. `t` = distance to the layer's base on the shell (below); `hit = cameraPosition + d x t`.
3. Tile coordinates `uvA = hit.xz / tileMetres + wind + jumpA`, `uvB` likewise with `jumpB`.
4. Mip level from the pixel's footprint on the layer: `lod = log2( t x pixelAngle / max( d.y, 0.05 ) / texelMetres )`,
   `pixelAngle = 2 tan( fov / 2 ) / height` (the footprint rule of `three-pr-35438`).
5. Two taps: `c = smoothstep-sharpened( wA x map( uvA, lod ) + wB x map( uvB, lod ) )` (RGBA: density, thickness,
   sun depth, ambient). An optional third tap at four times the frequency and half the weight erodes the
   edges (the "2 to 3 taps" of the ladder; a later lever if frames ask for it).
6. View optical depth through the column, clamped: `dv = min( sigma x c.r x c.g x thickness / max( d.y, 0.08 ), 64 )`;
   `alpha = ( 1 - exp( -dv ) ) x smoothstep( 0, 0.03, d.y )`.
7. Light, with `f_low = ( 1 - c.g ) x ( 1 - d.y )^2` standing in for the height fraction (section 4):
   `sun = mix( sunColourBase, sunColourTop, f_low ) x sunGain x sunScatter( d( f_low ), d . l, phase, 2 ) x powder( dv, d . l )`,
   `amb = mix( 0.5 x ( ambientSide + ambientDown ), ambientUp, smoothstep( 0, 1, f_low ) ) x ambientGain x c.a`.
8. Fog: `colour = mix( sun + amb, fogColour, banFog( h( d ) ) x skyAffect )`.
9. Output `vec4( colour, alpha )`, blended over the sky.

**The shell.** A flat plane sends the layer to infinity at the horizon; a sphere around a planet centre below the map
brings it down to the horizon. With the Earth's radius the two agree overhead (1,450.0 m both, eye at 50 m, base at
1,500 m) and part at the horizon: 14,500 against 14,340 m at `d.y = 0.1`, 72,500 against 58,881 m at 0.02, and the
plane's 290,000 m against the shell's 107,690 m at 0.005 (`check.ts`). The shell is used everywhere; the plane is the
test's analytic case.

```ts
/** Distance along a unit ray from height `eyeY` to the flat layer at `layerY`. */
export const rayPlane = (eyeY: number, dirY: number, layerY: number) =>
  dirY > 0 && layerY > eyeY ? (layerY - eyeY) / dirY : Number.POSITIVE_INFINITY;

/** The same layer as a sphere of radius `radius + layerY` around a centre `radius` below y = 0. */
export const rayShell = (
  eyeY: number,
  dirY: number,
  layerY: number,
  radius: number
) => {
  const r0 = radius + eyeY;
  const r1 = radius + layerY;
  const b = r0 * dirY;
  const disc = b * b - (r0 * r0 - r1 * r1);

  return disc < 0 ? Number.POSITIVE_INFINITY : -b + Math.sqrt(disc);
};

/** Screen angle a feature moves when the camera moves from `a` to `b` (radians). */
export const parallaxAngle = (
  feature: readonly [number, number, number],
  a: readonly [number, number, number],
  b: readonly [number, number, number]
) => {
  const da = feature.map((value, i) => value - (a[i] ?? 0));
  const db = feature.map((value, i) => value - (b[i] ?? 0));
  const dot = da.reduce((sum, value, i) => sum + value * (db[i] ?? 0), 0);

  return Math.acos(Math.min(1, dot / (Math.hypot(...da) * Math.hypot(...db))));
};

/** A cloud shadow's ground offset from the point under the cloud, along the sun's azimuth. */
export const shadowOffset = (height: number, elevationRadians: number) =>
  height / Math.tan(elevationRadians);
```

At large radii `r0 x r0 - r1 x r1` loses precision in `f32` (both terms near 4e13). The shader uses the factored form
`( r0 - r1 ) x ( r0 + r1 )`, which keeps the difference exact.

**Material sketch (reference sketch, not run).**

```ts
import {
  BackSide,
  Mesh,
  MeshBasicNodeMaterial,
  SphereGeometry
} from 'three/webgpu';
import {
  cameraPosition,
  float,
  Fn,
  If,
  log2,
  max,
  mix,
  positionWorld,
  select,
  smoothstep,
  sqrt,
  texture,
  uniform,
  vec3,
  vec4
} from 'three/tsl';

const EARTH = 6_360_000;

/** The Low layer's material over a baked cloud map; every uniform is written by `sync`, none per draw. */
export const createLowLayer = (cloudMap, u) => {
  // `u` holds the uniforms: base, thickness, sigma, tileMetres, wind (vec2), jumpA, jumpB (vec2), weightA,
  // toSun (vec3), sunColourBase, sunColourTop, ambientUp, ambientSide, ambientDown, fogColour (vec3), sunGain,
  // ambientGain, g0, g1, w, skyAffect,
  // banLower, banUpper, alphaLower, alphaUpper, boxHalf, sphereHeight, pixelAngle, texelMetres.
  const colour = Fn(() => {
    const d = positionWorld.sub(cameraPosition).normalize().toVar();
    const out = vec4(0).toVar();

    If(d.y.greaterThan(0), () => {
      // Shell intersection, factored to keep f32 precision.
      const r0 = cameraPosition.y.add(EARTH);
      const r1 = u.base.add(EARTH);
      const b = r0.mul(d.y);
      const t = b.negate().add(
        sqrt(
          b
            .mul(b)
            .sub(r0.sub(r1).mul(r0.add(r1)))
            .max(0)
        )
      );
      const hit = cameraPosition.xz.add(d.xz.mul(t));
      const lod = log2(
        t.mul(u.pixelAngle).div(max(d.y, 0.05)).div(u.texelMetres).max(1e-4)
      );
      const base = hit.div(u.tileMetres).add(u.wind);
      // Explicit level: the sample sits inside a per-pixel branch.
      const tap = texture(cloudMap, base.add(u.jumpA))
        .level(lod)
        .mul(u.weightA)
        .add(
          texture(cloudMap, base.add(u.jumpB))
            .level(lod)
            .mul(float(1).sub(u.weightA))
        );
      const density = smoothstep(0.05, 0.6, tap.r);
      const dv = u.sigma
        .mul(density)
        .mul(tap.g)
        .mul(u.thickness)
        .div(max(d.y, 0.08))
        .min(64);
      const alpha = float(1)
        .sub(dv.negate().exp())
        .mul(smoothstep(0, 0.03, d.y));
      const mu = d.dot(u.toSun);
      // f_low stands in for the height fraction (time-of-day-weather.md 2.1); B is scaled by it (2.2).
      const f = float(1).sub(tap.g).mul(float(1).sub(d.y).pow(2));
      const sunDepth = tap.b
        .mul(select(u.toSun.y.greaterThanEqual(0), float(1).sub(f), f))
        .mul(2)
        .min(64);
      // Two octaves of the dual-lobe phase, a = b = c = 1/2 (wrenninge-2013); hg() is the clamped TSL mirror.
      const scatter = dualLobeNode(mu, u.g0, u.g1, u.w)
        .mul(sunDepth.negate().exp())
        .add(
          dualLobeNode(mu, u.g0.mul(0.5), u.g1.mul(0.5), u.w)
            .mul(sunDepth.mul(-0.5).exp())
            .mul(0.5)
        );
      const powder = mix(
        float(1).sub(dv.mul(-1.3).exp().mul(0.36)),
        1,
        mu.max(0)
      );
      const ambient = mix(
        u.ambientSide.add(u.ambientDown).mul(0.5),
        u.ambientUp,
        smoothstep(0, 1, f)
      );
      const lit = mix(u.sunColourBase, u.sunColourTop, f)
        .mul(u.sunGain)
        .mul(scatter)
        .mul(powder)
        .add(ambient.mul(u.ambientGain).mul(tap.a));
      const h = d.y.mul(u.boxHalf).div(max(d.x.abs(), d.z.abs()).max(1e-4));
      const fog = banFogNode(h, u).mul(u.skyAffect);

      out.assign(vec4(mix(lit, u.fogColour, fog), alpha));
    });

    return out;
  })();

  const material = new MeshBasicNodeMaterial({
    depthTest: true,
    depthWrite: false,
    fog: false,
    side: BackSide,
    transparent: true
  });

  material.outputNode = colour;
  material.name = 'clouds: low layer';

  const mesh = new Mesh(
    new SphereGeometry(5000, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2),
    material
  );

  mesh.renderOrder = -900;
  mesh.frustumCulled = false;

  return mesh;
};
```

Notes for the task: `dualLobeNode` and `banFogNode` are the TSL mirrors of `dualLobe` and `banFog` in
`clouds-nodes.ts` (same arithmetic, clamped as section 4 says). The alpha sits in a `vec4` output with blending; check that `outputNode` keeps the material's
blending (else use `colorNode` and `opacityNode`). The `If` keeps every sample at an explicit level; three's
`texture().level()` emits `textureSampleLevel` (`WGSLNodeBuilder.js:423-446`). Use weights, not nested `select`
chains, for any per-level switch: a nested vec3 `select` drew black in r186 (`tone-grade.ts:168-169`).

**Cost.** Two (or three) filtered taps and about 40 ALU per sky pixel, below `SkyMesh`'s r186 procedural layer
(`three-pr-35438`: 0.987 ms at 1080p with the sky filling an M5's frame; the PR's own baked form, 0.742 ms). The bake
is two 1024² dispatches once per match: the shape pass about 30 hash calls per texel, the sun pass 33 taps per texel.
The task records `clouds: bake shape`, `clouds: bake sun` and the scene pass with the layer on and off from the
renderer's timestamps, as SwiftShader numbers unless measured on the real GPU (Claude in Chrome recipe).

**Oracle (Low).**

1. Bun: the noise and the column tile (error under `1e-9` across one period); the shape pass's R and G read back from
   a 64² compute bake equal `cloudColumn` within half-float rounding (`2^-10` relative); B and A from the compute sun
   pass equal `sunOpticalDepth` on the same CPU-baked R and G within 1% (bilinear weights differ in the last bits on
   GPUs); the uniform slab gives the closed form within 1%; `rayPlane` is exact for the analytic cases
   (`d.y = 1`: `base - eye`; `d.y = 0.5`: twice that); `rayShell` equals `rayPlane` within 0.1% for `d.y >= 0.5`; the
   lever defaults validate (`defineLevers` throws on a bad default) and `enabled` is false.
2. Parallax (`clouds.md` oracle addition 1): at Low, moving the camera 100 m sideways moves a cloud feature on screen
   by `parallaxAngle` (1.909° for a feature at 30° elevation, 1,500 m up) within 0.2°, measured by cross-correlating
   two captures with the wind at zero.
3. agent-browser, Modern, `?match&debug&preset=modern`: with `clouds.enabled` on, the sky region's luminance variance
   rises by a stated margin; off again gives the first frame within 1 LSB; Classic gives the Classic frame (readback
   `compare` against a baseline taken before the code change).
4. Sun side (oracle addition 2): looking toward the sun, cloud edges are brighter than their centres; looking away,
   bases are darker than tops.

## Medium

**What it adds.** Low's single read becomes a short march through the slab, so a cloud has a visible side and its
top is lit differently from its base; the sun term is marched live near the sample (the baked B is kept for the far
part); a second high, thin layer adds cirrus; a 512² detail noise, baked once, erodes edges.

**Algorithm, per sky pixel.**

1. `t0` = shell distance to the base, `t1` = to the top (`base + thickness`). Clip to 20 km.
2. `N = clouds.steps` (8 to 16) steps from `t0` to `t1` (more on a grazing ray, no step over `MEDIUM_MAX_STEP`).
   As built (T-450 final validator), no start jitter: each sample sits at the middle of its step. Interleaved gradient
   noise, with no temporal resolve at Medium to average it, drew as fine horizontal hatching on thin cloud through the
   frame's upscale (world_4, all-medium, `work/t-450/fix-b/w4-jitter-ab.png`); at the middle of the steps the sample
   positions vary smoothly across the screen and the short steps leave no contour.
3. At each step: tile coordinates of the sample; one two-phase tap of the map (two taps); the sample's height fraction
   `hf = ( y - base ) / thickness`; density `rho = R x profile( hf, G )` with
   `profile = smoothstep( 0, 0.08, hf ) x ( 1 - smoothstep( 0.75 G, G, hf ) )` (rounded bases and tops, after the
   height gradients of `schneider-2015`), times `1 - 0.35 x detail` from the 512² detail map.
4. Live sun depth: three taps toward the sun at 25, 75 and 175 m (geometrically growing, `hillaire-2016` uses four),
   each counting the column's density if the sun ray at that point is below the column's top; plus the baked B times
   `( 1 - hf )` for what lies beyond.
5. Integrate with the energy-conserving step (section 4), accumulating light, transmittance and the
   transmittance-weighted mean depth (`hillaire-2016` Eq. 21, for the High composite and the cube). Stop when the
   transmittance falls below 0.02.
6. Cirrus: one tap of the map's R at 3 times the frequency on a second shell at `base + 3,000 m`, `alpha = 0.25 R`,
   lit by the phase only, drawn before (behind) the slab. As built (T-517 Part K): the tap reads two mips over its own
   footprint (`CIRRUS_LOD_BIAS`) and its alpha is thinned as the slab is (`cirrusAlpha`, below).
7. Fog and output as Low.

```ts
/** Medium's height profile: rounded bases and tops, zero outside the column. */
export const heightProfile = (hf: number, columnTop: number) => {
  const smooth = (e0: number, e1: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));

    return t * t * (3 - 2 * t);
  };

  return (
    smooth(0, 0.08, hf) *
    (1 - smooth(0.75 * columnTop, Math.max(columnTop, 1e-4), hf))
  );
};
```

**March sketch (reference sketch, not run).** The same material as Low with the body replaced; `Loop` and `Break`
come from `three/tsl`, and `twoPhaseTap`, `profileNode`, `detailErosion`, `liveSunDepth`, `sunTerm` and `ambientTerm`
are `clouds-nodes.ts` helpers mirroring the CPU functions:

```ts
const light = vec3(0).toVar();
const transmittance = float(1).toVar();
const depthSum = float(0).toVar();
const weightSum = float(0).toVar();
const ds = t1.sub(t0).div(u.steps);
const start = t0.add(ds.mul(jitter));

// `u.steps` is a uniform: the step count changes live, never by a rebuild (raymarching.md, pitfalls).
Loop({ end: int(u.steps), start: int(0), type: 'int' }, ({ i }) => {
  const t = start.add(ds.mul(float(i)));
  const p = cameraPosition.add(d.mul(t));
  const tap = twoPhaseTap(p.xz, lod); // two `.level( lod )` reads, as Low
  const hf = p.y.sub(u.base).div(u.thickness);
  const rho = tap.r.mul(profileNode(hf, tap.g)).mul(detailErosion(p.xz, lod));
  const sigmaS = u.sigma.mul(rho).max(1e-6);
  const sunDepth = liveSunDepth(p, hf).add(tap.b.mul(float(1).sub(hf)));
  const source = sunTerm(sunDepth, mu).add(ambientTerm(tap.a, hf));
  const stepT = sigmaS.mul(ds).negate().exp();

  light.addAssign(transmittance.mul(source.sub(source.mul(stepT)).div(sigmaS)));
  depthSum.addAssign(transmittance.mul(t).mul(float(1).sub(stepT)));
  weightSum.addAssign(transmittance.mul(float(1).sub(stepT)));
  transmittance.mulAssign(stepT);

  If(transmittance.lessThan(0.02), () => {
    Break();
  });
});
```

**Cost.** `N x ( 2 + 3 )` taps per sky pixel, 40 to 80, against Low's 2 or 3: the "2 to 4 times Low" of the ladder
holds only because most sky pixels leave the slab early or see no density; measure the scene pass with the level on
and off before fixing `steps`.

**Oracle (Medium).**

1. Bun: `heightProfile` is 0 at `hf <= 0` and at `hf >= G`, 1 between `0.08` and `0.75 G`; the energy-conserving
   step gives the same light and transmittance with 8 and 64 steps on a constant medium (5 digits; `check.ts`:
   49.08422 and 0.01832 both); the CPU reference of the march (written beside the TSL, like `sunOpticalDepth`)
   matches a 32x32 compute dispatch of the same function within 1%.
2. Self-parallax: with the camera 100 m lower, the visible side of a chosen cloud grows (more pixels between its
   base and top) on two captures; Low shows no change of shape.
3. As Low: on/off/Classic frames, the sun-side check.

## High

**What it adds.** A real volume: a slab of 3D noise marched per texel of a hemispherical sky map, re-rendered over
32 frames, composited with parallax from a mean-depth channel. The ladder's cost row is a slice of a march, not a
march per pixel.

**The density model** (`schneider-2015`; the 128³ and 32³ textures of Horizon and takram):

1. **Shape noise**, 128³ `rgba8unorm` 3D storage texture (8 MB): R = Perlin-Worley (Perlin fbm remapped by inverted
   Worley), G, B, A = Worley fbm at three increasing frequencies; all tiling. Baked once at load by a 3D compute pass
   (`[4, 4, 4]` workgroups, 32³ groups). `rgba8unorm` because `r8unorm` storage needs `texture-formats-tier1`.
2. **Detail noise**, 32³ `rgba8unorm`: Worley fbm at three frequencies.
3. **Weather**: the cloud map's R (coverage) and G (type: taller columns), so the levels share one description.
4. `base = remap( R_shape, -( 1 - fbm( G, B, A ) ), 1, 0, 1 )`;
   `rho = remap( base x heightGradient( hf, type ), 1 - coverage, 1, 0, 1 ) x coverage`; then erode by the detail
   noise near edges: `rho = remap( rho, detail x 0.3, 1, 0, 1 )`.
5. Lighting: 6 sun samples in a cone at growing distances (`schneider-2015`), 2 octaves, dual-lobe phase, ambient by
   height fraction; energy-conserving steps.

The 3D storage texture is the `HYPOTHESIS` of [`compute-and-threads.md`](compute-and-threads.md) (`Storage3DTexture`
exercised in r186 by the voxel GI module and one example, 8-bit): the High task checks it first.

**The sky map.** 512² `rgba16float`, hemi-octahedral around the bake origin (the octahedral mapping of
`cigolle-2014`, upper hemisphere only, folded so the square holds one hemisphere: `( x, z ) / ( |x| + |y| + |z| )`
rotated 45 degrees). Channels: R = sun scattering factor (monochrome; the sun's colour multiplies at the composite, as
`patry-2021` relights its map), G = ambient scattering factor, B = transmittance, A = transmittance-weighted mean
depth over `10 km` (Eq. 21; `bentley-2025` stores mean depth for parallax).

```ts
/** Upper-hemisphere direction to hemi-octahedral [0, 1]^2 (cigolle-2014 octahedral map, folded). */
export const hemiOctEncode = (x: number, y: number, z: number) => {
  const n = Math.abs(x) + Math.abs(y) + Math.abs(z);
  const px = x / n;
  const pz = z / n;

  // Rotate 45 degrees so the |px| + |pz| <= 1 diamond fills the square.
  return [(px + pz + 1) / 2, (pz - px + 1) / 2] as const;
};

/** The inverse, for the bake: texel centre to direction (y >= 0). */
export const hemiOctDecode = (u: number, v: number) => {
  const a = u * 2 - 1;
  const b = v * 2 - 1;
  const px = (a - b) / 2;
  const pz = (a + b) / 2;
  const py = 1 - Math.abs(px) - Math.abs(pz);
  const n = Math.hypot(px, py, pz);

  return [px / n, py / n, pz / n] as const;
};
```

**Time slicing.** Three maps: `shown[0]`, `shown[1]` and `rendering`. Each frame one dispatch renders a slice of 16
rows of `rendering` (`compute( [ 64, 2 ], [ 8, 8 ] )` over 512 x 16 texels, the slice index a uniform), so a full map
takes 32 frames. When it completes, the maps rotate: `shown[0]` is dropped and reused for rendering, `shown[1]`
becomes `shown[0]`, the finished map becomes `shown[1]`. The composite blends `shown[0]` toward `shown[1]` by the
current slice's progress, so the blend finishes as the next map does (`patry-2021`'s two scrolled maps and one being
rendered). A map is rendered for the wind offset at the time it will be fully shown (32 frames ahead), and every map
records its bake origin and wind offset.

**The composite.** The dome samples the two shown maps with reprojection: for the view ray `d` from the camera `c`,
take the depth `z` from the map at `d`, form the point `P = c + d x z`, move it by the wind since that map's bake
(`- wind x ( now - bakeTime )`), and read the map at the direction from the bake origin to `P`. One fixed-point
iteration (read depth at the corrected direction, recompute) is enough when the camera moves less than the re-centre
distance. **Re-centre** when the camera is more than 250 m from the bake origin: the next map to render uses the new
origin. The sky cube samples the same map without reprojection.

```ts
/** The direction to read in a map baked at `origin`, for a view ray `d` from `camera` (one reprojection step). */
export const reproject = (
  camera: readonly [number, number, number],
  d: readonly [number, number, number],
  depth: number,
  origin: readonly [number, number, number],
  drift: readonly [number, number]
) => {
  const px = camera[0] + d[0] * depth - drift[0] - origin[0];
  const py = camera[1] + d[1] * depth - origin[1];
  const pz = camera[2] + d[2] * depth - drift[1] - origin[2];
  const n = Math.hypot(px, py, pz);

  return [px / n, py / n, pz / n] as const;
};
```

**Slice sketch (reference sketch, not run).**

```ts
const MAP = 512;
const ROWS = 16;
const slice = uniform(0); // 0..31, advanced by `sync` once per frame

const renderSlice = (target: StorageTexture) =>
  Fn(() => {
    const cell = ivec2(globalId.x, globalId.y.add(slice.mul(ROWS)));

    If(
      cell.x.greaterThanEqual(MAP).or(int(globalId.y).greaterThanEqual(ROWS)),
      () => {
        Return();
      }
    );

    const d = hemiOctDecodeNode(vec2(cell).add(0.5).div(MAP));
    const result = marchVolume(bakeOrigin, d); // vec4( sun, ambient, transmittance, meanDepth / 10 km )

    textureStore(target, cell, result).toWriteOnly();
  })()
    .compute([MAP / 8, ROWS / 8], [8, 8])
    .setName('clouds: sky map slice');

// One node per target (three maps, built once); `sync` dispatches the one being rendered.
const slicePasses = maps.map((map) => renderSlice(map));
```

**Cost.** The ladder's "about 0.1 ms per slice" is the derivation of `research/clouds-sky.md` section 4 (8,192
texels a frame at 64 steps); the task measures `clouds: sky map slice` and the composite. Memory: three maps of 2 MB
each, 8 MB and 128 KB of noise.

**Oracle (High).**

1. Bun: `hemiOctDecode( hemiOctEncode( d ) )` returns `d` within `1e-6` over a grid of upper-hemisphere directions
   (the reference above gives 5.7e-16 on a 65x65 grid, and every 512² texel centre decodes to `y >= 0.0019`;
   `work/t-201/reference/extra.ts`);
   `reproject` returns `d` exactly when the camera is at the origin and the drift is zero; the CPU density model and
   one compute-baked texel of each noise texture agree within `rgba8unorm` rounding.
2. Slice completeness: after 32 frames every texel of `rendering` was written exactly once (a debug readback of a
   written-count channel on a 64² map).
3. Seam check: with the wind on, the composite shows no row seam at slice boundaries (frame difference between
   consecutive frames has no line structure along map rows).
4. As Low: on/off/Classic, sun side; plus parallax with the reprojection within 0.5° at 100 m of camera motion.

## Ultra

**What it adds.** The volume of High marched per pixel, so parallax, motion and detail hold without re-centring.

**Algorithm.**

1. A quarter-resolution `rgba16float` storage target (`W / 4 x H / 4`) plus a history twin and an `r32float`-free
   depth: mean depth goes in A, as High.
2. Each frame, a compute pass over the quarter-resolution grid: the pixel whose 4x4 Bayer index equals
   `frame % 16` marches (`schneider-2015`: one pixel in 16 per frame); the others reproject from history with the
   camera's previous view-projection and the stored mean depth, and fall back to the High map when the reprojected
   point is off-screen or its depth disagrees by more than 10%.
3. The march: 64 steps at the zenith to 128 at the horizon (`schneider-2015`), distance-scaled step
   `3 + 60 x distance / 16384` m (`schneider-2022`); 6 sun samples in a cone; 2 octaves; start jittered by
   interleaved gradient noise with a golden-ratio frame offset (only Ultra keeps history, so only Ultra animates the
   jitter; [`raymarching.md`](raymarching.md), rule 2).
4. The dome reads the quarter-resolution result with a 4-tap bilinear upsample; terrain covers its pixels by depth, so
   the depth-aware upsamples of `raymarching.md` rule 3 are not needed for the sky.

```ts
/** The 4x4 Bayer index of a pixel: Ultra marches the pixels whose index equals `frame % 16`. */
export const bayer4 = (x: number, y: number) => {
  const table = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

  return table[(y & 3) * 4 + (x & 3)] ?? 0;
};
```

**Sketch (reference sketch, not run).** The compute pass is High's slice pass with the grid swapped for the
quarter-resolution target and two branches:

```ts
If(bayerNode(cell).equal(frameIndex.mod(16)), () => {
  textureStore(
    current,
    cell,
    marchVolume(cameraPosition, rayOf(cell))
  ).toWriteOnly();
}).Else(() => {
  textureStore(current, cell, reprojectHistory(previous, cell)).toWriteOnly();
});
// `current` and `previous` swap every frame: two nodes, built once (ping-pong, compute-and-threads.md).
```

**Cost.** The ladder's 1.5 to 2.5 ms at 1080p is anchored on Frostbite (1.60 ms at 1080p on Xbox One) and Muth (2.25
ms worst on an RTX 5070 Ti); with one pixel in 16 the march itself is a sixteenth of that, the reprojection the rest.
Measured before the level is fixed; if High with reprojection looks the same from the artillery camera, Ultra becomes
a 768² High (`research/clouds-sky.md`, open items).

**Oracle (Ultra).**

1. Bun: `bayer4` covers 0 to 15 once per 4x4 block; the reprojection reference returns the same pixel for a static
   camera.
2. Convergence: with a static camera and the wind at zero, 16 frames after enabling, consecutive frames differ by at
   most 1 LSB in the sky region.
3. Ghosting bound: a camera pan of 30 degrees over 1 s leaves no cloud trail longer than 16 frames (frame differences
   decay to 1 LSB within 16 frames of the pan stopping).
4. The sky cube's pixels do not change between frames with the wind at zero (oracle addition 4): it is fed from High,
   never from Ultra.

## Wiring into the match

The shape of `tone-grade.ts` (`78f8de1`): a dynamic import behind `DEBUG_BUILD`, a `sync` per frame before
`pipeline.render()`, a `dispose` in the engine's `dispose`, and a closed match drops a module that arrives late.

```ts
// match-engine.ts, beside the tone and grade import (reference sketch, not run).
let clouds: Awaited<ReturnType<typeof createClouds>> | undefined;
let cloudsClosed = false;
if (DEBUG_BUILD) {
  void import('./features/clouds-layer.ts').then((module) => {
    const created = module.createClouds({
      camera,
      environment: mapEnvironment, // sky (fog colour, bans), sun
      renderer,
      scene
    });
    if (created instanceof Error) {
      log.warn('clouds unavailable', { message: created.message });
    } else if (cloudsClosed) {
      created.dispose();
    } else {
      clouds = created;
    }
  });
}

// In `draw`, after `environment.follow( ... )` and before `pipeline.render()`:
// The gameplay wind, as the wind arrow reads it (`snapshot.hud`, `match-engine.ts:685`); read only.
clouds?.sync(
  activePreset.id === 'modern',
  clockSeconds,
  snapshot.hud.windDirection,
  snapshot.hud.windSpeed
);

// In `dispose`:
cloudsClosed = true;
clouds?.dispose();
clouds = undefined;
```

`sync( modern, seconds, windDirection, windSpeed )`:

1. `want = modern && cloudsParams.enabled`. When `want` changes, add or remove the dome from the scene; the first
   `want` builds the bake and the material (compiled with `compileComputeAsync` and `compileAsync` off the frame).
2. A refused level (not in `BUILT_CLOUD_LEVELS`) logs once and keeps the previous level.
3. When a `SHAPE_LEVERS` value differs from the last bake's, run the bake (two dispatches).
4. Ease the drift toward the gameplay wind (`easeWind`, section 5), then write the per-frame uniforms: wind offset
   (integrated from the eased velocity, wrapped), two-phase weights and jumps, the ban profile from `skyBans`,
   the camera-centred dome position, the pixel angle; the live levers via `onFrameUpdate`.
5. Nothing is allocated: the dome's position is a `copy`, the offsets live in two preallocated tuples.

`dispose` removes the dome, disposes the geometry, the material, the compute nodes and both maps. The memory check of
`e2e/presets.ts` (preset cycle) must return to baseline with the clouds enabled.

## Pitfalls

- **Banding and aliasing** at low step counts without jitter; flicker if the reflection cube is fed from Ultra's
  per-pixel output. The cube always comes from the stable baked map.
- **Ghosting** in Ultra's reprojection through sparse clouds; Low to High keep no per-pixel history.
- **Time-slice seams** at High: render into the hidden third map and swap whole maps.
- **Horizon:** texels grow toward the horizon; the shell, the explicit footprint mip and the ban blend hide it.
- **Distance fog erases the layer:** the maps fog at 500 m; never apply `scene.fogNode` to the clouds (`fog: false`)
  and never fog them at their true distance. Use the ban profile.
- **Implicit derivatives in branches:** a `texture()` without `.level()` inside `If` or `Loop` is a WGSL uniformity
  error in the fragment stage and does not compile in compute.
- **Float `mod` in WGSL truncates toward zero:** `( -0.25 ) % 1` is `-0.25`; wrap with the two-step form or `fract`.
- **Half precision on phones:** `SkyMesh`'s sun term once overflowed 16-bit floats on Android; clamp before
  exponentials and powers, and wrap wind offsets on the CPU.
- **"Pasted" layers:** scrolling alone does not change shape or light; the baked sun term, the two-phase evolution
  and the two-lobe phase are what make Low read as a volume.
- **Octave rotation breaks tiling:** the `three-pr-35438` noise rotates each octave (3-4-5); a baked tile that must
  repeat uses unrotated integer-period octaves.

## Oracle additions

Beyond the shared oracles in [`frame.md`](frame.md) and each level's list above:

1. **Parallax at Low.** Moving the camera 100 m sideways moves a cloud feature on screen by the angle the ray-shell
   geometry predicts, within a stated tolerance.
2. **Sun side.** In a fixed frame looking toward the sun, cloud edges facing it are brighter than their centres (the
   phase rim), and looking away, cloud bases are darker than tops.
3. **Shadow alignment.** A cloud's shadow on flat terrain is offset from the point under it by `height / tan(
elevation )` along the sun's azimuth, within one shadow texel.
4. **Cube stability.** With the wind at zero, the sky cube's pixels do not change between frames.
5. **Classic.** The Classic skybox readback is unchanged with the clouds module loaded.
6. **Dawn clouds.** In a fixed dawn frame (the sun set by `SetSky` to the mission's azimuth at elevation 2 degrees, manual clock, wind
   0, each Clouds level),
   the mean R/B of cloud bases (`f` below 0.2) is at least 1.5 times that of cloud tops (`f` above 0.8), and the tops'
   R/B is lower than the same tops' at noon (60 degrees); on Low the same holds on `f_low`'s bins, and the
   base R/B at dawn is at least 2 times its noon value ([`time-of-day-weather.md`](time-of-day-weather.md), "2.6 Oracle for the
   time-of-day clouds").

## Sky and clouds as built

T-460 (2026-11-20) built the sky under the clouds, Low and Medium, the cloud shadow and the sky cube, on three.js r187.
Code under `apps/game/src/render-kit/stack/features/clouds/` (not the `renderer/features/` paths of "Files a code task
creates"; the Modern features live beside the other stack features).

| Piece                          | As built                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Departs from the specification                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sky (ADR 0025)                 | `@pmndrs/sky` 0.6.0, pinned exactly; every three import it uses exists in r187 and it draws on the real GPU (`modern-sky.ts`). Background mode (R4): the **live mesh** (`baker.createSkyMesh`), not the library cube as `scene.background`: the mesh keeps the sun disc sharp at 2560x1440 and the port renders its own cube with the clouds. Library cube 16 per face (R2), `enableAerialPerspective: false` (R3), never attached (R5: no library light, star or environment slot), fog off on its material (the maps fog at 500 m). Baked with a stand-in camera at the map's ground height (R6) at creation and when the sun the `sky` levers move or `sky.turbidity` changes; `update` gets one shared options object. Horizon anchored: at the mission's sun the band 2 degrees up, averaged over four bearings, is read back once (a 32x4 float target) and `setSkyLuminanceFactor` scales it to the mission's `Sky.fogColor` | Night (stars, moon, night fill) deferred: time-of-day-weather.md 1.2 puts it in scope for a sun the levers move below -6 degrees, but its moonlight moves the port's one `DirectionalLight` and its night fill raises the ambient, both owned by the lighting and ambient phases (T-453, the ambient phase), and stars alone over a sun-lit ground would contradict them; the sweep is noon to dusk. The fallback (custom TSL Hillaire) was not needed |
| Sun colour, ambient            | `sky-time-math.ts`: the port's copy of the library's `transmittanceToSun` (R1), parity with `time-of-day-weather.md` 1.3's table within 0.0015; cloud base and top colours anchored to `Sun.color`; ambient up, side, down averaging to `Sun.ambient` at the mission's sun                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | The ambient's shape is a fixed blue-above, warm-below split scaled by the sky's level (`HYPOTHESIS`), not the sky SH, until the ambient phase (T-458) reads a sky SH                                                                                                                                                                                                                                                                                   |
| Cloud map (section 3)          | `clouds-bake.ts`: 1024² `rgba16float`, `clouds: bake shape` and `clouds: bake sun`, 1D dispatches of 1,048,576 invocations (the depth pyramid's form); the hash and the noise are `wgslFn` WGSL (pcg3d on `vec3<u32>`), the octaves a WGSL loop. Mips regenerate on the next sampled read after a store (r187 `Bindings.js:555-566`, `mipmapsAutoUpdate`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | The sun march clamps `abs(l.y)` to at least 0.02 (`MIN_SUN_SINE`): the specification divides by `l.y`, infinite for a horizontal sun                                                                                                                                                                                                                                                                                                                   |
| Low, Medium (sections 4, 6, 7) | `clouds-dome.ts`: one upper hemisphere at the camera, `renderOrder` -900, `colorNode` and `opacityNode` (the material keeps its blending), scaled to 0.9 of the camera's far plane each frame. Medium marches `clouds.steps` steps with interleaved-gradient jitter, the rounded profile and the three-tap live sun march (midpoint weights 50, 50, 150 m)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | The dome radius follows the far plane (the maps' far is the 500 m visible distance, so a fixed 5,000 m dome was clipped). Medium's cirrus is built (one tap at three times the frequency on a shell 3 km above the base, alpha 0.25 R, behind the slab); no detail-noise erosion at Medium                                                                                                                                                             |
| Wind (section 5)               | `clouds.ts` reads `pipeline.skyFrame` (render clock, gameplay wind), eases angle and speed (`easeWindInto`, no allocation), integrates and wraps the offset, two-phase jumps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `clouds.speed` (m/s per unit of wind, default 3) replaces `windScale`                                                                                                                                                                                                                                                                                                                                                                                  |
| Cloud shadow (section 8)       | The `lighting` contribution `cloud-shadows` (slot `shadow`) gives `getSunTerm`; `RealtimeLambertModel.direct` multiplies the sun's colour by it (r187 `LightsNode.js:299-307` hands `direct` the light node). It reads the map at the mid-layer point the sun ray crosses, at mip 2, faded below 5 degrees of sun                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | The `colorNode` route of the table above is not used: r187 builds a light's `AnalyticLightNode` once and reads `light.colorNode` only in its constructor (`AnalyticLightNode.js:54`, cached in `LightsNode`), and `getShadow` runs only for a light that casts (`AnalyticLightNode.js:233`, inside `setupShadow`). So the cloud shadow needs the real-time lighting model (Shadow quality at `low` or above); baked Classic materials take none        |
| Sky cube (section 9)           | A `CubeRenderTarget` (64 at `low`, 128 at `medium`, half float, mips) of a second sky mesh and a second dome over the same material, one face a frame, skipped while the drift moved less than a cube texel; published as the frame input `skyCube` (`cubeTexture` node)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | The cube draws Low's layer at every level (not High's map). The SH (`sky-sh.ts`, `sky: sh`): one invocation projects 256 Fibonacci directions of the cube at mip 3 on bands 0 to 2 into nine `vec4` once the six faces are current after a bake; published as `skySH`                                                                                                                                                                                  |
| Levers, settings               | The `clouds` group (`clouds-params.ts`), bound with `graphics`; `sky.turbidity`; `pipeline.setClouds` from the settings step (`cloudsParamsOf`); `BUILT_CLOUD_KINDS` = `layer`, `layer-march`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Every level built (`BUILT_CLOUD_KINDS` = all four); Ultra's history follows the anti-aliasing setting (`aa.kind` `taau` or `traa`)                                                                                                                                                                                                                                                                                                                     |
| High (`slab-map`)              | `clouds-volume.ts`: a 64³ `rgba8unorm` noise volume baked once (`clouds: bake noise`, WGSL Perlin-Worley and Worley fbm, tiling); the density model over the shared cloud map (coverage, column type), rounded height profile, detail erosion; a 48-step jittered march with a four-sample sun march (50, 150, 350, 750 m) and the anchored light of the lower levels; three 512² hemi-octahedral maps, 16 rows a frame (`clouds: sky map slice`), the newest blended in as the next renders, each re-centred on the camera when it starts                                                                                                                                                                                                                                                                                                                                                                                          | 64³ instead of 128³ noise; no mean-depth channel or reprojection: a map is re-centred every 32 frames instead (half a second), so parallax lags by at most that                                                                                                                                                                                                                                                                                        |
| Ultra (`slab-march`)           | The same march per pixel at a quarter of the frame per axis every frame (`clouds: pixel march`, `SLAB_MARCH_STEPS` view steps), interleaved-gradient jitter with a golden-ratio frame offset, and under a temporal anti-aliasing a history twin blended at 0.85, reprojected by direction with the previous view-projection; the dome reads it bilinearly at its screen position                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Every quarter-resolution pixel marches every frame (no one-in-16 Bayer interleave); the history is direction-only (the clouds are kilometres away)                                                                                                                                                                                                                                                                                                     |
| Cloud shadow, High and Ultra   | `slabShadowNode`: four density samples where the sun ray crosses the slab (no detail), `exp( -sigma sum ds / l.y )`, faded as the lower levels'                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Marched per ground fragment, not a 512² sun-space map baked at load                                                                                                                                                                                                                                                                                                                                                                                    |
| Sky-to-fog hook                | After a lever moves the sun and the sky has re-baked, the horizon is read back once more; the Modern fog's base colour is multiplied by the new horizon over the mission's (`horizonTint`, `tintFogLook`, `ModernFog.setSkyTint`), exactly 1 at the mission's own sun, reset when the clouds go                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | The tint follows the whole horizon band, not per-layer heights                                                                                                                                                                                                                                                                                                                                                                                         |
| Storm hook                     | `clouds.flash` adds a flash term in the cloud light (T-465 drives it)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | No flash map or strike positions                                                                                                                                                                                                                                                                                                                                                                                                                       |

**Fixes after the wave-B validator (2026-11-20, `work/t-450/fix-b/`):**

- **Anchor first, then the sun.** The sky stays at the mission's sun until its anchor is measured there
  (`modern-sky.ts`), and is hidden until then (the scene's background shows). Before, the first frame could re-aim it
  at a lever-moved sun, or measure the sky-to-fog tint, ahead of the anchor: the horizon read the library's raw sky
  (about 25 times the mission's fog), the tint clamped to 4 and the Modern fog washed the swamp to white; which won the
  race depended on the order the settings changed in. The mission's sun is matched within 1e-6 per component
  (`sameDirection`: the scene's sun differs from it by an ulp).
- **The library's shader warm-up runs one pass at a time.** Its constructor ran five `renderer.compileAsync` calls at
  once, and r187 keeps one `_precompilationState` per renderer, so a yielding compile left the transmittance table's
  pipeline built against the wrong target (the sky drew black after `levers.reset()`). `withoutLibraryWarmUp` and
  `warmUp` compile the three tables in turn, page-wide. The horizon readback for the tint starts in its own task, never inside a
  render: started from `frame`, which runs within the pipeline's render, its probe draw reset the render target, and a
  frame read into a target (the harness's scene stats) got nothing.
- **A disposed sky does nothing more (T-450 final validator).** The library throws "Sky: instance is disposed" on any
  `baker` read after its `dispose`, and the anchor's four horizon readbacks await between reads, so a Clouds level
  change during them raised a page error (`measureAnchor`): every read after an `await` checks the life record first,
  and `frame` returns once disposed. A dispose while a table's `compileAsync` is in flight frees the library sky only
  once that compile settles: freed at once, the table's texture had no GPU format when r187 built its pipeline
  ("Async render pipeline creation failed (renderPipeline_TransmittanceLUT): ... 'format' ... undefined", iceland at a
  dusk mix). Checked by `modern-match.ts --mode cycle` (Clouds classic to ultra and back twice, settled and fast, plus
  reset-and-rebuild mixes, at noon and dusk): the base tree raised the page error on world_1, the fix none on world_1 or
  iceland.
- **The clouds take the horizon's colour.** The bans' fog colour over the dome (`fogColour`, never written before: grey
  0.6 on every map) is the map's horizon times the sky-to-fog tint, and the side and down ambient take the tint's hue
  (`tintHue`, time-of-day-weather.md 2.3); at a 3-degree sun every cloud pixel's R/B is 1.735 against 0.966 at
  60 degrees (`work/t-450/fix-b/b2-check.log`).
- **Owner look note ("closer to the WoW reference frames", 2026-11-20).** Above the horizon band (4 to 40 degrees) the
  sky eases from the per-channel anchor to the horizon's luminance ratio alone (`zenithGainOf`), so the zenith keeps
  the atmosphere's saturated blue while the horizon still meets the fog; the cloud's sky light falls to half at its
  base (`light`, an occlusion by height), so sun-lit tops in the sun's colour stand over grey undersides instead of
  flat white blobs.
- **Medium's march caps its step at 120 m** (up to 48 steps on a grazing ray, `MEDIUM_MAX_STEP`), and the cirrus reads
  its own footprint: without a temporal resolve the per-pixel jitter over steps hundreds of metres long drew fine
  hatching on cloud edges (world_4).
- **The frame check** pools nine ground patches 1 km apart (`features/sky.ts`; one 500 m patch read all clear or all
  shadow by where the clouds were: shadowed share 0.163 at the map's coverage, 0.970 at 0.75) and scores dusk over
  every cloud pixel again (attempt 1 had moved it to the brightest quarter after a FAIL).

Measured on the `?feature=sky` scene, 2560x1440, RTX 3070 (`work/t-460/`):

| Run (`feature:sky`, `shadowQuality` medium) | Frame checks (`check-low.log`, `check-medium.log`)                                                                                                                                        | One-time GPU rows (ms)                                                                                                     | Scene pass, `overview`, 240 frames (ms, p50 / mean) |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `classic`                                   | (no clouds)                                                                                                                                                                               | none                                                                                                                       | 1.774 / 1.154                                       |
| `low`                                       | cover 0.205 (default coverage) and 0.868 (0.75); shadow p5 0.802, shadowed 0.835; horizon 203.8, 208.0, 210.7 against 209 (max 5.2 LSB); sunlit cloud R/B 1.218 at 3 degrees, 0.992 at 60 | bake shape 0.140, bake sun 0.366, sky tables 0.627 (transmittance, multi-scattering, sky-view); cube face 0.023 when drawn | 0.375 / 0.411                                       |
| `medium`                                    | cover 0.805 (0.75); shadow, horizon and dusk as `low` (the shadow lookup and the sky are shared; the dusk pair is `low`'s)                                                                | as `low`                                                                                                                   | 0.594 / 1.541                                       |

The frame means are vsync-capped at 60 fps with the GPU at idle clocks, so whole-frame and scene-pass on-minus-off
differences are noise-level here (`classic` reads slower than `low`); the bake rows are the reliable cost, and a
real-GPU timing under load (Claude in Chrome) is left to the batch run.

Attempt 2, every setting at `ultra` (a loaded GPU: DoF, TRAA, bloom, shadows), `?feature=sky`, 2560x1440, RTX 3070,
240 frames (`work/t-460/smoke4/perf-*`):

| Clouds quality | Cloud passes (GPU ms a frame, mean; p50 / p95)                            | Whole frame GPU mean (p50) | On minus `classic` |
| -------------- | ------------------------------------------------------------------------- | -------------------------- | ------------------ |
| `classic`      | none                                                                      | 3.471 (3.721)              | 0                  |
| `high`         | `clouds: sky map slice` 0.124; 0.111 / 0.212                              | 3.880 (3.944)              | +0.41 ms           |
| `ultra`        | `clouds: pixel march` 0.615; 0.013 / 2.910, `clouds: pixel history` 0.012 | 4.411 (3.910)              | +0.94 ms           |

At 75 fps (13.3 ms a frame) Ultra's mean share is about 7 % and High's 3 %: kept at 32 and 48 steps. The march's
timestamps are bimodal (most frames read 0.01 ms, one in twenty about 3 ms) while the frame's mean rises by the march's
mean; a Claude in Chrome timing under load (T-466) should settle the per-frame distribution before steps are cut.

**Memory and frame fixes (T-466, 2026-11-21).** The closing phase's memory oracle (`e2e/modern-match.ts --mode
memory`) found a Clouds level change leaving GPU memory behind; all of it is freed now:

- The SH's coefficient buffer (`sky-sh.ts`) is disposed with the clouds (r187 frees a storage buffer only on its
  attribute's own `dispose`).
- The library's PMREM and its three tables (`modern-sky.ts`): three r187 frees a render target's textures on the
  target's `dispose` only for a target it has registered, and the library fills its PMREM by compute and may dispose a
  table before it ever drew it. Each target is registered (`renderer.initRenderTarget`) before `sky.dispose()`.
- The warm-up (`warmUp`) compiles nothing for a sky disposed while it waited, and frees all three tables again when a
  compile finishes after the dispose (the sky-view pass samples the other two).
- r187's `_finishPreCompile` restores the render target that was current when an async compile began: the library's
  table, which its `compileIntoTarget` sets. A compile finishing between frames left the table as the renderer's target,
  so the next frame's output was drawn into it; `warmUp` puts the previous target back after each compile.
- The frame (`clouds.ts`) keeps its clock in a typed-array cell, writes the evolution phases in place
  (`twoPhaseInto`) and stores a uniform only when its value changed.

## Open questions

1. **Wind source:** answered (owner, 2026-11-10): the gameplay wind, eased (section 5).
2. **Cloud shadows before M-02:** answered (owner, 2026-11-10): they come with real-time lighting, no earlier seam
   (section 8).
3. **Sky under the clouds:** answered by [ADR 0025](../adr/0025-modern-sky.md) (accepted with conditions R1 to R9):
   `@pmndrs/sky`, baked once per match. It gives the clouds only ratios: the ambient's directional shape from its sky
   SH and the sun colour's change with height from its transmittance, both anchored to the mission's `Sun.color` and
   `Sun.ambient` ([`time-of-day-weather.md`](time-of-day-weather.md), sections 1.3, 1.4 and 2.3).

### The Classic sky box under the Modern clouds (T-517 Part G)

A map look may keep the mission's painted sky box on screen under the Modern clouds (`MapLook.classicSkyBox`;
world_1's sunset, world_5's night with its moon, iceland's pink haze, metalworld_2's green): the atmosphere then draws
nowhere on screen (`setOnScreen(false)`) but still lights the clouds and fills the sky cube, the box takes no Modern fog
above the horizon band (`SKY_AFFECT_SCALE`, as the Classic sky takes only its bans there), and while a Modern grade is
mounted its colour goes through the same inverse grade and curve as the liquid surfaces (`sky.ts` `syncBoxColour`,
[`water.md`](water.md#surface-colour-through-the-modern-output-t-517-part-g)), so it displays as Classic shows it. The
atmosphere's blue read as another place on those maps (sky hue 71 to 150 degrees from the clean Classic frame,
`work/look-pass/validate/`); with the box, world_1's sky band is within 1.4 degrees (`work/look-pass/g/final-hues.txt`).

The Classic bans hide while the atmosphere is on screen (`HORIZON_SKY.drawn`, `modern-sky.ts` and `sky.ts`): the
atmosphere draws their profile itself. Under the same Modern output the bans take the inverse grade the box takes, so
the box and the bans agree at their edge. The rule and the seam it fixes are in
[`fog.md`](fog.md#the-bans-under-the-modern-sky).

### The clouds take the look's sun (T-517 Part I)

The clouds were lit by the mission's raw `Sun.color` while the ground took the Modern look's (`scene-lighting.ts`
`applySunColour`: `saturatedInto( mission, activeLook.sunSaturation, sunGain )`). Swamp's moon (0.45, 0.4, 1) then lit
its clouds violet over a ground lit by the look's greyed sun (`sunSaturation` 0.4). `clouds.ts` `writeLight` now anchors
the look's saturation of the mission colour (gain 1: the clouds keep `cloudLight`), rewritten when `activeLook.version`
moves.

### One coverage at every level (T-517 Part I)

Low and Medium read the cloud map's cover (`smoothstep( 0.05, 0.6, R )`) as density directly; High and Ultra erode it
with the slab's 3D base noise (`clouds-volume.ts` `slabDensity`: Schneider's remap of `base x profile` from
`1 - cover`, then the detail erosion). The base noise is narrow (5 % to 95 % between 0.71 and 0.84 over the 64^3 bake,
read with a numpy port of `NOISE3`, `work/look-pass/i/tools/slabnoise.py`), so the slab is close to a threshold on the
cover: nothing under 0.33, about half Low's column at full cover. Low read overcast where Ultra showed blue gaps
(iceland, world_4: Part F's "levels disagree"). Low and Medium now scale their density by the slab's expected column
over Low's, `slabShare( cover )` (`clouds-math.ts`; 0, 0.08, 0.18, 0.27, 0.41, 0.53 at covers 0.3 to 1, the same within
0.03 at every column height, `slabshare.py`; Medium over its own profile's 0.8 share, its sun march too). Neither model
is replaced. The map coverages of iceland (0.75) and swamp (0.8) are back to the default 0.5: their missions' painted
skies are patchy (iceland's pink sky and mountains, swamp's night box with its clouds), and overcast hid them (sky hue
from the clean Classic frame 23 to 58 degrees before, within 2 at 0.5, `work/look-pass/i/ice1/`, `sw5/`). Swamp shows
its painted night box (`classicSkyBox`, as world_1, world_5, iceland and metalworld_2).

**Medium squashes its column, not its density (T-517 Part K).** Part I's density scale drew Medium's slab as
translucent flat-topped blocks with horizontal step bands, and behind them a field of small white specks, the cirrus
at three times the map's frequency, unthinned and no longer hidden by a dense slab (world_4, world_5, metalworld_2,
`work/look-pass/merge/sink-world_4/sky.medium.png`). Medium now keeps the same expected column by shortening it:
`rho = cover x profile( hf / h, G )` with `h = mediumColumnHeight( cover ) = min( 1, slabShare( cover ) / 0.8 )`
(`clouds-math.ts` `mediumDensity`; within 0.025 of `slabShare` for column heights 0.45 to 0.9), and the live sun march
reads the same squashed top. A cloud keeps its full density inside; its height falls to zero where the cover meets
0.33, so a thinned sky loses whole small clouds and keeps rounded tops, as the High and Ultra slab's remap does. The
cirrus takes `cirrusAlpha( c ) = 0.25 c slabShare( c ) / 0.53` (nothing under 0.33, 0.25 at full cover) and reads two
mips over its footprint. Low is unchanged: one 2D layer, whose `cover x slabShare` column already draws soft cores; at
grazing angles its clouds read flatter than the slab's (no vertical extent), a limit of the layer, not of the remap.
Frames and numbers: `work/look-pass/k/` (`sheet-k.jpg`).

### Space World sky

Space World (`world_2`) is an orbital arena with no atmospheric sky or cloud layer. When a player selects any
non-Classic Clouds quality level (`low`, `medium`, `high`, or `ultra`), `createClouds` delegates to
`createSpaceSky` (`space-sky.ts`, `space-sky-math.ts`) instead of building `@pmndrs/sky` or the cloud bake and dome.
Classic (`clouds.kind === 'classic'`) keeps the original `sky_cosmo.dml` painted sky box unchanged, and every other
map keeps the atmospheric sky and cloud ladder.

The celestial backdrop (stars, Earth, Moon, and Saturn) is gated by `shouldRenderSpaceSky`: it renders only on
Space World (`world_2`), with non-Classic Clouds active, **and while the native skybox is not rendering**
(`!activeLook.classicSkyBox && !classicSky.layers.box`). Toggling the native skybox on (through `activeLook.classicSkyBox`
or `sky.layers.box`) immediately suppresses the entire celestial dome, and toggling it off restores it.

The Space World sky is a single deterministic procedural TSL sky dome (`depthTest: false`, `depthWrite: false`,
`renderOrder: -1000`, zero per-frame allocation) shared identically by every player and session:

- **Fixed small star dots:** three cube-face star layers with deterministic cell hashing, clamped intra-cell centres
  (no seam clipping), subtle blackbody tints, and pixel-angle anti-aliasing.
- **Earth with illuminated atmosphere:** fixed orbital globe with procedural continents, oceans (specular glint), polar
  ice caps, swirling clouds, and faint night-side city lights, surrounded by a concentric atmospheric shell modelled
  after Maxime Heckel's [On Rendering the Sky, Sunsets, and Planets](https://blog.maximeheckel.com/posts/on-rendering-the-sky-sunsets-and-planets/) (Rayleigh, Mie, and Ozone scattering integrated
  between entry and exit and stopping at the solid globe surface, concentrating a thin blue limb on the sunlit side
  with sunset warming at the terminator).
- **Moon:** fixed smaller bare rocky globe (highlands, maria, craters) with a crisp bare lunar limb and no atmosphere.
- **Saturn:** fixed small distant ringed gas giant with golden latitude bands, a tilted ring plane (C/B/Cassini
  Division/A bands), globe-on-ring and ring-on-globe shadows, and exact front/back ray-plane vs ray-sphere occlusion
  so the back half of the ring is occluded behind Saturn's globe.
- **Shared scene sun and sky cube:** Earth, Moon, and Saturn shade from the scene's live `DirectionalLight` sun
  direction; no cloud shadows are cast on the arena (`getSunTerm` is identity, `shadowAt` returns `1`), and the sky
  cube and `skySH` coefficients are rendered from the Space World dome whenever the sun changes.
- **Quality ladder (`spaceSkyQualityOf`):** scales shader fidelity monotonically with the Clouds quality setting while
  keeping identical fixed body positions and shared sun lighting:
  - **Low (`layer`):** 2 star layers, 4 atmosphere steps, 2-octave procedural terrain/clouds, main Saturn ring and Cassini gap.
  - **Medium (`layer-march`):** 3 star layers, 6 atmosphere steps, 3-octave detail, Earth ocean specular glint, lunar crater relief, Saturn globe shadow on rings.
  - **High (`slab-map`):** 3 star layers, 8 atmosphere steps, 4-octave detail, Earth night-side city lights, fine Saturn ringlets and ring shadow on Saturn's globe.
  - **Ultra (`slab-march`):** 3 star layers, 12 atmosphere steps, 4-octave detail, Earth cloud-on-surface shadows, night city lights, full lunar and Saturn ring shading.

## Covers

- `apps/game/src/render-kit/stack/features/clouds/clouds-math.ts` the cloud map, lighting, wind, horizon and shell rules
- `apps/game/src/render-kit/stack/features/clouds/clouds-params.ts` the levels, the `clouds` levers and the map coverage
- `apps/game/src/render-kit/stack/features/clouds/clouds-bake.ts` the cloud map bake
- `apps/game/src/render-kit/stack/features/clouds/clouds-dome.ts` the Low and Medium draws and the cloud shadow node
- `apps/game/src/render-kit/stack/features/clouds/clouds-volume.ts` the High and Ultra slab: noise volume, march, sky maps, per-pixel march, slab shadow
- `apps/game/src/render-kit/stack/features/clouds/sky-sh.ts` the sky's SH over the cube
- `apps/game/src/render-kit/stack/features/clouds/clouds.ts` the feature: sky, bake, dome, shadow, cube, per-frame state
- `apps/game/src/render-kit/stack/features/clouds/space-sky-math.ts` Space World (`world_2`) deterministic celestial layout, occlusion, and Heckel atmosphere math
- `apps/game/src/render-kit/stack/features/clouds/space-sky.ts` Space World (`world_2`) non-Classic orbital sky dome, sky cube, and SH projection
- `apps/game/src/render-kit/stack/features/clouds/modern-sky.ts` the `@pmndrs/sky` sky under the clouds
- `apps/game/src/render-kit/stack/sky.ts` the Classic box's colour through the Modern output while a map look shows it (T-517 Part G)
- `apps/game/src/render-kit/stack/features/clouds/sky-time-math.ts` the anchored sun colour and ambient
- `apps/game/src/render-kit/stack/realtime-lambert.ts` the `getSunTerm` hook
- `apps/game/e2e/modern-sky-check.ts` the frame checks
