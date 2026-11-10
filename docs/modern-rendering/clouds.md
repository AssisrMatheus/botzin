# Sky and clouds

> **Status:** Planned

The Modern sky and its clouds at every level of the Clouds setting, and how the clouds feed the reflection cube, the
probe GI's sky, the fog at the horizon and the shadows on the terrain. The owner asked for realistic clouds at every
level, with a lighter technique at Low (2026-11-10). The research behind this page, with its sources, is
[`research/clouds-sky.md`](research/clouds-sky.md).

## Reasoning

**What the maps have.** A Torque `Sky` with a five-face painted skybox (`sky_01` to `sky_05`), cloud-layer heights and
speeds, and a wind vector. `sky_day.dml` has seven entries, so the original draws **no cloud layer**: its cloud fields
are inert (`research/sky-water.md`, "Sky"). Classic keeps that skybox, exactly. The Modern clouds are therefore new
map content: one cloud description per map, seeded from the mission's wind and sky colours.

**What the reference does.** A vertex-coloured sky dome with a sun glow and **one textured cloud layer** lit with a
silver-lining term, the same drawn into a small fogged sky cube for reflections and probe rays (`cap-*`;
[`research/capture-fog-volumetrics-underwater.md`](research/capture-fog-volumetrics-underwater.md), section 4). Its
haze over the sky is the far end of the fog volume. So "realistic" at Low means beating a lit texture layer cheaply.

**What makes this cheaper than it looks: the sun does not move during a match.** Light through a cloud toward the sun,
cloud self-shadowing and the cloud shadow on the ground depend on the sun and the cloud's shape, not on the camera.
They can be **baked once per match**, leaving only wind motion per frame. Unity's HDRP Cloud Layer bakes its
self-shadow into a texture, Frostbite bakes cloud shadows into a 2D transmittance texture, and Ghost of Tsushima
raymarches its clouds into a sky map refreshed over 60 frames while two others scroll and blend
([`research/clouds-sky.md`](research/clouds-sky.md), sections 1 and 4).

**What three.js r186 gives.** `SkyMesh` has a procedural cloud layer with Beer-powder shading, a forward-scattering
rim and a haze composite, but no parallax, no shadows and no link to fog; an open pull request for r188 adds thickness
and self-shadow, measured at 0.74 ms at 1080p with the sky filling the frame on an Apple M5. No WebGPU volumetric cloud
library exists today: takram's is WebGL only. `@pmndrs/sky` (MIT, WebGPU, three r186) bakes a physically based sky
only when it changes and puts volumetric clouds out of scope; it is the pmndrs first candidate for the **sky under the
clouds**, compared in the ADR with `SkyMesh` and a painted dome ([`roadmap.md`](roadmap.md)).

## The ladder

**Shared by every level:** one cloud description per map (a coverage and type map, the layer's base height and
thickness, the wind), one **cloud shadow map** in sun space baked from it, one **sky cube** path, and the fog model
([`fog.md`](fog.md)) applied to the clouds at their depth so the horizon matches the ground.

| Level  | Main view                                                                                                                                                                                                                                                                                                                                              | Sky cube (water reflection, GI probe misses)                                      | Cloud shadows on the terrain                                                      | Cost (proposal)                                    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------- |
| Off    | The map's painted skybox, as Classic                                                                                                                                                                                                                                                                                                                   | Skybox                                                                            | none                                                                              | 0                                                  |
| Low    | **A baked 2.5D layer in world space**: each sky pixel intersects its ray with the cloud layer (a plane, or a thin shell for the horizon's curve) and reads 2 to 3 taps of a baked 1024x1024 cloud map; lit by Beer-Lambert on a **baked optical depth toward the sun**, a powder term and a two-lobe phase function; drifting by two-phase wind scroll | The same shader into a 64 to 128 cube, one face per frame, no per-frame filtering | The cloud map's sun channel, one tap in the terrain's sun light                   | a few taps per sky pixel; target 0.3 ms on a phone |
| Medium | Low plus a short march (8 to 16 steps) through the layer's thickness for self-parallax and live self-shadow; a second high, thin layer; detail noise baked once                                                                                                                                                                                        | As Low                                                                            | As Low, softened                                                                  | 2 to 4 times Low per sky pixel                     |
| High   | **A volumetric slab** (128³ and 32³ noise, the Horizon/Frostbite density model) raymarched into a 512 to 768 hemispherical sky map, **one slice per frame over 30 to 60 frames**, three maps in rotation (two scrolled and blended, one being rendered), with a mean-depth channel for parallax                                                        | Sampled from the same map                                                         | Baked by marching toward the sun through the same density; scrolled with the wind | about 0.1 ms for the slice, plus the composite     |
| Ultra  | Per-pixel march at quarter resolution, one pixel in 16 updated per frame with reprojection, 64 to 128 view steps by distance, 6 light steps, 2 scattering octaves, blue-noise jitter                                                                                                                                                                   | Still the High map: per-pixel output never feeds the cube (it would flicker)      | As High, higher resolution                                                        | 1.5 to 2.5 ms at 1080p on a desktop GPU            |

The costs are extrapolated from other hardware ([`research/clouds-sky.md`](research/clouds-sky.md), sections 3 to 5)
and are measured by the first task before the levels are fixed. If the High map holds up from the artillery camera,
Ultra may become a higher-resolution High rather than a per-pixel march; the task compares them on frames.

### Why a world-space layer at Low, not a sky texture

A panorama refreshed over many frames loses parallax when the camera moves: a cloud 1,500 m up shifts by about 11
degrees overhead when the camera moves 300 m. The artillery camera moves that much between bots. A world-space layer
has exact parallax for free (one ray-plane intersection per pixel) and needs no time slicing, so it is the better
cheap level. The panorama is used at High, where the volumetric march is too expensive per pixel, with a mean-depth
channel to re-project and a re-centre when the camera moves far.

### Lighting formulas

| Term                               | Formula                                                                                                          | Source                                      |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Extinction                         | `T = exp( -d )`, `d` the optical depth; cumulus extinction 0.05 to 0.12 per metre                                | `hillaire-2016`                             |
| Step integration                   | `L += T x S x ( 1 - exp( -sigma Ds ) ) / sigma`, then `T *= exp( -sigma Ds )`, as the fog volume                 | `hillaire-2016` Eq. 17                      |
| Phase                              | Two Henyey-Greenstein lobes, `mix( p( g0 ), p( g1 ), w )` with `g0` 0.7, `g1` -0.2, `w` 0.5                      | `hillaire-2016` Eq. 18, `takram-clouds-src` |
| Multiple scattering                | `sum over i of b^i x L x p( c^i g ) x exp( -a^i d )`, `a = b = c = 1/2`, 2 octaves for games                     | `wrenninge-2013`, `ue-volcloud-docs`        |
| Powder (dark edges toward the sun) | `1 - 0.8 exp( -150 sigma )` or the `SkyMesh` form                                                                | `takram-clouds-src`, `three-skymesh-src`    |
| Ambient                            | Sky irradiance times a gradient from the cloud's base to its top                                                 | `hillaire-2016`                             |
| Fog on clouds                      | Fog applied once at the transmittance-weighted mean depth of the cloud                                           | `hillaire-2016` Eq. 21                      |
| Low's sun term                     | The optical depth toward the sun, baked per texel once per match by marching the density along the sun direction | Built from `unity-cloudlayer-12` (proposal) |

### Cloud shadows

A 512x512 sun-space map over the play area (about 8 m per texel over 4 km; clouds are soft), scrolled with the wind,
multiplied into the sun's light on the terrain and props. The fog volume reads it too, so shafts appear under cloud
gaps. The three.js hook is the sun light's colour node; that a world-position-dependent colour node is evaluated per
fragment there is unverified and is the first thing the task checks.

### Levers

`clouds.coverage`, `clouds.type`, `clouds.base`, `clouds.thickness`, `clouds.density`, `clouds.wind` (from the
mission), `clouds.phaseG0`, `clouds.phaseG1`, `clouds.octaves`, `clouds.shadowStrength`; the level's technique,
resolution and step counts. Coverage, density and colours are look values per map.

## Pitfalls

- **Banding and aliasing** at low step counts without jitter; flicker if the reflection cube is fed from Ultra's
  per-pixel output. The cube always comes from the stable baked map.
- **Ghosting** in Ultra's reprojection through sparse clouds; Low to High keep no per-pixel history.
- **Time-slice seams** at High: render into the hidden third map and swap whole maps.
- **Horizon:** texels grow toward the horizon; a latitude mapping that spends texels near the horizon, and fog over
  the band, hide it.
- **Half precision on phones:** `SkyMesh`'s sun term once overflowed 16-bit floats on Android; clamp before
  exponentials, and wrap wind offsets to the tile period on the CPU.
- **"Pasted" layers:** scrolling alone does not change shape or light; the baked sun term and the two-lobe phase are
  what make Low read as a volume.

## Oracle additions

Beyond the shared oracles in [`frame.md`](frame.md):

1. **Parallax at Low.** Moving the camera 100 m sideways moves a cloud feature on screen by the angle the ray-plane
   geometry predicts, within a stated tolerance.
2. **Sun side.** In a fixed frame looking toward the sun, cloud edges facing it are brighter than their centres (the
   phase rim), and looking away, cloud bases are darker than tops.
3. **Shadow alignment.** A cloud's shadow on flat terrain is offset from the point under it by `height / tan(
elevation )` along the sun's azimuth, within one shadow texel.
4. **Cube stability.** With the wind at zero, the sky cube's pixels do not change between frames.
5. **Classic.** The Classic skybox readback is unchanged with the clouds module loaded.
