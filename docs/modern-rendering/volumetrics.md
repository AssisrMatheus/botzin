# Volumetrics: the fog volume and light shafts

> **Status:** Built (T-462): the screen-march shafts at Volumetrics `medium`, the froxel fog volume at `high` and
> `ultra`, the volumetric shadow map, and the inputs for local fog volumes, placed lamps and lightning. See
> ["Volumetrics as built (T-462)"](#volumetrics-as-built-t-462).

Fog that is lit and shadowed by the sun, so that shafts of light cross the air between trees and the shadowed side
of a hill holds darker haze, and the light shafts themselves. The analytic fog every tier has is on
[`fog.md`](fog.md); the shared raymarching rules are on [`raymarching.md`](raymarching.md). Tier values are in
[`quality-tiers.md`](quality-tiers.md).

## Reasoning

**Two different things look like "volumetrics".** Light **shafts** are thin, crisp beams of sun crossing the view,
seen against shadow: they need the sun's shadow at fine resolution along each view ray. A lit fog **volume** is
soft, coloured, shadowed fog filling the near field, which also fogs transparent objects and particles correctly:
it needs a low-resolution volume, not per-pixel precision. The literature treats them separately, and so does this
spec:

| Technique                                      | Strength                                                                                              | Weakness                                                                                             | Source                              |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Screen-space radial blur around the sun        | Cheapest                                                                                              | Only when the sun is on or near the screen; shafts can appear in front of objects; flickers at edges | `mitchell-2007`                     |
| Shadow-map march per pixel, reduced resolution | Crisp, depth-correct shafts, also from an off-screen sun                                              | Cost is pixels x steps; knows only opaque depth                                                      | `valient-2014`, `three-godraysnode` |
| Froxel volume in compute                       | Cost fixed by the grid, not the screen; correct on transparents; any number of lights and fog volumes | Soft: limited by cell size and temporal filtering                                                    | `wronski-2014`, `hillaire-2015`     |

**What the reference does** (`cap-*`;
[`research/capture-fog-volumetrics-underwater.md`](research/capture-fog-volumetrics-underwater.md), sections 1 to 3):
**one froxel volume carries all of its fog and all of its shafts.**

- Three half-float RGBA 3D textures of 320x144x192 cells (71 MB each), the same grid in all eight frames. Slices are
  spaced as the cube of depth out to 5,000 units, so they are very thin near the camera: slice 48 ends at 78 units,
  slice 96 at 625.
- Four compute dispatches (1.5 to 1.8 ms in all): placed fog volumes (meshes rasterised into per-column entry and exit
  depths plus an id, then injected between them), the global layer list ([`fog.md`](fog.md)) lit by the sun, local
  lights, and a front-to-back integration over each column.
- The sun term of each cell is multiplied by one tap of the cascaded shadow map and one of the cached virtual shadow
  map, and by a phase from a table. That is where the shafts come from: shadow-casters carve dark streaks into the
  in-scatter, visible as canopy shapes in the forest and as rays underwater.
- Each cell's sample is jittered along its slice by blue noise plus a golden-ratio sequence each frame, and the
  integration keeps 95% of the same cell's value from the last frame, with no reprojection.
- Integration uses the exact per-cell form `S x ( 1 - exp( -d ) ) / d` for optical depth `d`; each cell stores the
  accumulated in-scatter and `1 - T`.
- One full-screen pass applies it to opaque pixels as `scene x T + L`; transparents, particles and water look it up
  in their own shaders, with blend-mode-specific forms.
- Local lights are injected only when flagged as volumetric (placed lamps), from the light clusters, with a
  forward-peaked lobe, weighted by the cell's density, unshadowed.
- A depth-based radial blur toward the sun (a 512x512 sky mask, three 8-tap passes) is computed every frame and
  **read by nothing** in any of the eight frames.

**What three.js r186 gives** ([`research/threejs-r186-inventory.md`](research/threejs-r186-inventory.md), sections 5
and 9): `godrays()`, a per-pixel shadow-map march at half resolution with 60 steps by default, plus a separable
bilateral blur and a depth-aware composite; `radialBlur()` for the screen-space variant; `VolumeNodeMaterial`, a
per-fragment march in a mesh that **only adds light** and ignores directional lights; and `Storage3DTexture` written
from compute and read with `texture3D`. There is **no froxel fog node**: the volume is the one large piece the port
builds itself.

So the spec has two features, as the tiers need them:

- **Light shafts by shadow-map march** (`medium`): `godrays()` against a dedicated volumetric shadow map. It is the
  cheap stand-in for the volume on the tier that cannot afford the volume.
- **The fog volume** (`high` and `ultra`): a froxel volume in TSL compute, in the reference's structure, written from
  the published papers. It draws the fog layers and the shafts together, as the reference does; on these tiers the
  separate shaft march is off.

## The volumetric shadow map

Both features need the sun's shadow at points in the air. Sampling the cascades there is expensive and awkward (a
cascade choice per sample, filter kernels sized for surfaces), and `GodraysNode` cannot do it: it reads one map,
`light.shadow.map.depthTexture`, and has no cascade path (`three-godraysnode` `GodraysNode.js:406-425`). Assassin's
Creed 4 hit the same problem and downsampled its cascades into one low-resolution map for its fog, noting that the
lost detail was not visible in participating media (`wronski-2014`).

The port renders **one more sun shadow map**: orthographic, covering the fog volume's range and the play area, at
512 to 1024 texels, casters only from the props and terrain. It is the map the shaft march and the volume read. It
changes only when the camera moves its fit or a caster moves, so it renders at the slow cadence of the far cascade.
The sun is the simulation's sky state's, the mission's `Sun` by default
([`time-of-day-weather.md`](time-of-day-weather.md), "1.1 The sky state: in the simulation, the original's look by default"),
and changes only on a lighting change event; such an event marks the map stale and it re-renders on the next frame,
following the blend's light direction (entry 12 of [`lighting-rebakes.md`](lighting-rebakes.md)). Its casters are
static (the map never changes, T-143), so nothing else re-renders it.
Its light is a second `DirectionalLight` that shares the sun's direction and casts only into this map; it adds no
light to surfaces (zero intensity on the lit layers, or excluded by layer). `HYPOTHESIS`: a zero-intensity
directional light still renders its shadow map in r186; the first task confirms it, or renders the map with a plain
depth pass and hands it to the march through `light.shadow.map`.

## Light shafts by shadow-map march (`medium`)

On `high` and `ultra` the fog volume draws the shafts and this march is off; `ultra` may turn it back on for crisper
near shafts if a measurement shows the volume's are too soft at its cell size.

### Method

`godrays( sceneDepth, camera, volumetricSun )` (`three-godraysnode`):

1. Per pixel, at `shafts.scale` of the render size: the view ray from the camera to the scene depth, clipped to the
   volumetric shadow map's box.
2. March it in `shafts.steps` steps, jittered per pixel by interleaved gradient noise (`GodraysNode.js:557-561`);
   at each step one hardware-compare tap of the shadow map: lit or not.
3. Accumulate the lit fraction into an in-scattering amount `1 - exp( -illumination )`, capped by `maxDensity`.
4. `bilateralBlur()` to remove the dither, then `depthAwareBlend()` onto the full-resolution scene, so shafts stop at
   foreground edges instead of bleeding over them.

The shafts' **colour** is the fog model's in-scatter colour toward the sun ([`fog.md`](fog.md), "Colour"), and their
density follows the fog's density at the camera's height: one model, so shafts appear where the fog is thick and
fade where it is clear. `GodraysNode` returns a scalar; the composite multiplies it by that colour.

### Placement in the frame

After the scene pass. On the spatial-family tiers it is the `godrays` stage. On the temporal tiers it is added
**after** the resolve, because the resolve nodes read the scene pass's own texture and would bypass a stage before
them ([`temporal-aa.md`](temporal-aa.md), "Code sketch"); low-frequency, blurred shafts do not need anti-aliasing.

### Parameters

| Parameter                  | Meaning                                      | Range       | Apply                                   |
| -------------------------- | -------------------------------------------- | ----------- | --------------------------------------- |
| `shafts.kind`              | `off`, `march`                               | enum        | `rebuild`                               |
| `shafts.scale`             | Resolution of the march                      | 0.25 to 0.5 | `rebuild`                               |
| `shafts.steps`             | March steps                                  | 12 to 64    | `live` (a uniform, `GodraysNode.js:83`) |
| `shafts.density`           | Strength (look value)                        | 0 to 2      | `live`                                  |
| `shafts.maxDensity`        | Brightness cap (look value)                  | 0 to 1      | `live`                                  |
| `shafts.blurSigma`         | Bilateral blur size                          | 2 to 6      | `rebuild` (baked)                       |
| `volumetricShadow.mapSize` | Texels per side of the volumetric shadow map | 512, 1024   | `rebuild`                               |

## The fog volume

### Structure

Following `wronski-2014` and `hillaire-2015`, and the reference's own four-dispatch shape:

```text
grid: X x Y cells across the screen (a fixed count per tier), Z slices from the camera to the fog's range R,
      spaced as the cube of depth: z( s ) = R x ( s / Z )^3

1  inject   (3D dispatch, one invocation per cell, workgroup 4x4x4)
     at the cell's centre ray, at the slice depth jittered by blue noise + golden ratio x frame index:
       for each fog layer k (fog.md):
         sigma_k     = layer density at ( distance, height ) x mix( shadowDensity_k, 1, visibility )
         S_k         = sigma_k x ( ambient_k + sunColor_k x sunWeight_k x phase( mu, g_k ) x visibility )
       visibility    = one tap of the volumetric shadow map
       + placed lamps flagged volumetric, unshadowed, weighted by the cell's density
     write ( sum S_k x cellLength, sum sigma_k x cellLength ) to volume A      ( in-scatter, optical depth )

2  integrate (2D dispatch, one invocation per column, workgroup 8x8)
     walk the column front to back over its Z slices, with d = the cell's optical depth from A:
       L += T x S x ( 1 - exp( -d ) ) / d          exact for constant in-scatter in the cell (hillaire-2015)
       T *= exp( -d )
       history: reproject the cell's centre into last frame's volume H; if inside, blend
                ( L, 1 - T ) = mix( H, this frame, 1 - history )                 history 0.9 to 0.95
       write ( L, 1 - T ) to volume I at this slice

3  apply   (in every material's fog, per fragment)
     uvw = ( screenUV, cbrt( viewDepth / R ) )
     ( L, opacity ) = texture3D( I, uvw )          one filtered read
     colour = colour x ( 1 - opacity ) + L          (blend-mode forms in fog.md)
```

I and H swap each frame. Volumes A, I and H are three textures; none is read and written in one step, so only
write-only storage is needed (core WebGPU, [`compute-and-threads.md`](compute-and-threads.md)).

**Depth slices.** Cubic, as the reference: `z( s ) = R x ( s / Z )^3` and its inverse `s = Z x cbrt( z / R )`. The
reference spans 5,000 units with 192 slices; the port spans the map's view range (the fog's `R`) with the tier's
slice count. Cubic spacing gives thinner slices near the camera than the exponential form (`ue-cvar-depth`) at the
same count, which is where shafts are visible.

**History.** The reference blends 95% of the same cell's previous value without reprojection; the port reprojects
(one extra matrix and one filtered read per cell), so a moving camera does not drag the fog. The history is cleared
on a camera cut, which this game makes often (the camera jumps between bots).

**Phase.** Henyey-Greenstein, `p( mu, g ) = ( 1 - g^2 ) / ( 4 pi ( 1 + g^2 - 2 g mu )^1.5 )` per layer, the same
function the per-fragment evaluator uses ([`fog.md`](fog.md)). The reference reads it from a 128x64 table of
(angle, anisotropy); a table baked once at load is the optimisation if the arithmetic shows.

**Lights.** The sun, each layer's ambient, and **placed** lamps only, as the reference injects only lights flagged
volumetric. Explosion and projectile lights are **never** injected: with a 0.9 to 0.95 history they would leave
trails, as every engine with a temporally filtered volume warns (`ue-volfog-docs`: muzzle flashes "leave lighting
trails"; `godot-volfog`; `hillaire-2015`). **Lightning on storm maps** (swamp, deadcolony), both the strikes and the
in-cloud flashes between them, is the one exception, and it stays out of the history: in the integrate pass, two
distance terms per cell from each live flash (at most 4) add its
in-scatter after the history blend, as a per-frame term never written into what the next frame reprojects, so the
frame after a flash matches a no-flash run ([`time-of-day-weather.md`](time-of-day-weather.md), "4.4 Thunder and lightning (swamp,
deadcolony)"). A distant flash lights the haze around it and the fog between the camera and a strike glows. Its
colour fades from the original `LightningStorm`'s `color` (white) toward its `fadeColor` (0.1 0.1 1) over the
envelope (`swamp.mis:1439-1440`; [`time-of-day-weather.md`](time-of-day-weather.md), "4.6 Fog and volumetrics follow the map's weather").

**Weather mood** ([`time-of-day-weather.md`](time-of-day-weather.md), "4.6 Fog and volumetrics follow the map's weather"). Each map's layers are seeded from its mission's
`Sky` (`fog.md`, "Where it lives"); the volume adds the richness on top: swamp's ground-mist layer (10 to 41 m, from
`fogVolume1`) carries the drifting 3D noise, moving with the eased gameplay wind, and the sun's shafts cross it. On
storm maps the layers' density breathes slowly with the storm (`weather.fogBreath`, from the simulation clock and
seed, so every peer agrees); a slow change, so the history follows it without trailing.

**Beyond the range.** The volume covers the whole view range on the maps; pixels farther than `R` (the skybox) take
the per-fragment evaluator from `R` onward, multiplied by the volume's transmittance at `R`, so the two neither
overlap nor leave a gap ([`fog.md`](fog.md), "Beyond the volume").

**Transparents and water.** Every material samples the volume in its own fog: particles, the water surface, the
sky's lower bans. This is the volume's main advantage over a screen-space march, and the reason it is applied in the
material, not as a full-screen pass as the reference does: three.js materials already apply `scene.fogNode`
per fragment (ADR 0015 Decision 6 keeps fog in the materials).

### Grid sizes

The reference uses 320x144x192 cells at 2720x1288 (`cap-*`, frame3532 pass 61). Published sizes:

| Source              | Grid                        | Cost                                                     |
| ------------------- | --------------------------- | -------------------------------------------------------- |
| `wronski-2014`      | 160x90x64 or x128           | About 1.1 ms                                             |
| `hillaire-2015`     | 8x8-pixel tiles x 64 slices | 2.95 ms on PS4 at 900p, with 14 lights and 6 fog volumes |
| `ue-volfog-docs`    | 16-pixel cells x 64 slices  | 1 ms on PS4 at High                                      |
| `hillaire-2020`     | 32x32x32 aerial perspective | 0.04 ms on a desktop GPU                                 |
| Reference (`cap-*`) | 320x144x192                 | 1.5 to 1.8 ms on an RTX 3070, build and clears           |

The port's tiers ([`quality-tiers.md`](quality-tiers.md)): `high` 96x54x64, `ultra` 160x90x128, fixed counts so the
cost does not change with resolution or dynamic scaling. At 160x90x128 one half-float RGBA volume is 1.84 million
cells x 8 bytes = 14.7 MB, three volumes 44 MB (arithmetic); at 96x54x64 three volumes are 8 MB. The reference's
320x144x192 is 212 MB for its three volumes, too much for a browser default.

### Parameters

| Parameter              | Meaning                                                                  | Range       | Apply     |
| ---------------------- | ------------------------------------------------------------------------ | ----------- | --------- |
| `fog.volume`           | Grid `[ X, Y, Z ]`, or off                                               | see tiers   | `rebuild` |
| `fog.volume.range`     | `R`, the far end of the volume, metres (the map's view range by default) | 200 to 5000 | `live`    |
| `fog.volume.history`   | Temporal blend weight of the history                                     | 0 to 0.95   | `live`    |
| `fog.volume.jitter`    | Per-frame jitter of the cell sample along z                              | boolean     | `live`    |
| `fog.volume.lamps`     | Inject placed lamps flagged volumetric                                   | boolean     | `live`    |
| `fog.volume.maxLayers` | Layers injected (a tier cap)                                             | 1 to 6      | `rebuild` |
| `fog.volume.noise`     | Allow layers' drifting 3D noise (about 0.25 ms in the reference)         | boolean     | `rebuild` |

### Code sketch: the inject and integrate dispatches

Written against the installed r186 API; not run. One fog layer, no lamps, no history and no ambient, to keep the
shape readable; each is a few lines in the kernels.

```ts
import {
  exp,
  float,
  Fn,
  globalId,
  If,
  int,
  ivec3,
  Loop,
  max,
  pow,
  Return,
  texture3D,
  textureLoad,
  textureStore,
  uniform,
  vec3,
  vec4
} from 'three/tsl';
import {
  HalfFloatType,
  Storage3DTexture,
  type WebGPURenderer
} from 'three/webgpu';

/** Creates the volumes and the two compute steps of the fog volume, once, at the tier's grid size. */
export const createFogVolume = (
  grid: readonly [number, number, number],
  range: number
) => {
  const [X, Y, Z] = grid;
  const make = () => {
    const volume = new Storage3DTexture(X, Y, Z);
    volume.type = HalfFloatType; // rgba16float: core write-only storage and filtered texture3D sampling
    return volume;
  };
  const scattering = make(); // ( in-scatter x cell length, optical depth ) per cell
  const integrated = make(); // ( accumulated in-scatter, 1 - transmittance ) per cell, front to back

  const far = uniform(range);

  /** View depth of slice coordinate s: cubic spacing, as the reference. */
  const sliceDepth = Fn(([s]) => far.mul(pow(float(s).div(Z), 3)));

  const inject = Fn(() => {
    const cell = ivec3(globalId);
    If(
      cell.x
        .greaterThanEqual(X)
        .or(cell.y.greaterThanEqual(Y))
        .or(cell.z.greaterThanEqual(Z)),
      () => {
        Return();
      }
    );
    // The cell's sample depth, jittered inside its slice each frame (blue noise + golden ratio x frame index).
    const s = float(cell.z).add(sliceJitter(cell));
    const depth = sliceDepth(s);
    const length = sliceDepth(float(cell.z).add(1)).sub(
      sliceDepth(float(cell.z))
    );
    const world = cellToWorld(cell, depth); // camera + view ray through the cell's centre x depth
    const visibility = volumetricShadow(world); // one compare tap
    const sigma = layerSigma(depth, world.y, visibility); // fog.md's layer density, shadow-coupled
    const mu = viewDirectionAt(cell).dot(sunDirection);
    const inscatter = sigma.mul(
      layerAmbient.add(layerSun.mul(phase(mu, layerG)).mul(visibility))
    );
    textureStore(
      scattering,
      cell,
      vec4(inscatter.mul(length), sigma.mul(length))
    ).toWriteOnly();
  });

  const integrate = Fn(() => {
    const column = globalId.xy;
    If(column.x.greaterThanEqual(X).or(column.y.greaterThanEqual(Y)), () => {
      Return();
    });
    const light = vec3(0).toVar();
    const transmittance = float(1).toVar();
    Loop({ end: int(Z), start: int(0), type: 'int' }, ({ i }) => {
      const cell = ivec3(column.x, column.y, i);
      const sample = textureLoad(scattering, cell);
      const d = max(sample.a, 1e-6); // the cell's optical depth
      const cellTransmittance = exp(d.negate());
      // Exact for constant in-scatter across the cell: S x ( 1 - e^-d ) / d (Hillaire 2015).
      light.addAssign(
        transmittance.mul(
          sample.rgb.mul(float(1).sub(cellTransmittance)).div(d)
        )
      );
      transmittance.mulAssign(cellTransmittance);
      textureStore(
        integrated,
        cell,
        vec4(light, float(1).sub(transmittance))
      ).toWriteOnly();
    });
  });

  const injectNode = inject()
    .compute([Math.ceil(X / 4), Math.ceil(Y / 4), Math.ceil(Z / 4)], [4, 4, 4])
    .setName('fog volume inject');
  const integrateNode = integrate()
    .compute([Math.ceil(X / 8), Math.ceil(Y / 8)], [8, 8])
    .setName('fog volume integrate');

  return {
    dispose: () => {
      injectNode.dispose();
      integrateNode.dispose();
      scattering.dispose();
      integrated.dispose();
    },
    /** What every material's fog reads: one filtered lookup at ( screenUV, cbrt( viewDepth / range ) ). */
    lookup: (uvw: Parameters<typeof texture3D>[1]) =>
      texture3D(integrated, uvw),
    /** Two compute passes, two timing rows. */
    run: (renderer: WebGPURenderer) => {
      renderer.compute(injectNode);
      renderer.compute(integrateNode);
    }
  };
};
```

`sliceJitter`, `cellToWorld`, `volumetricShadow`, `layerSigma`, `viewDirectionAt`, `phase` and the `layer*` and
`sunDirection` uniforms are the feature's helpers, described above and in [`fog.md`](fog.md). The history adds one
volume, a reprojected filtered read in `integrate`, and a swap.

## Volumetrics as built (T-462)

Where the build differs from the plan above, this section is the record. Code: `apps/game/src/render-kit/stack/
features/volumetrics/`; wiring in `pipeline.ts` (`setVolumetrics`, `volumetrics`, the scene stage), `graphics-settings.ts`
(step `volumetrics`, after `clouds`, before `fog`) and `render-stack.ts` (`setFog` hands the fog the built volume).

- **What each level builds** (`volumetricsSetupOf`, `quality-tiers.md` "Volumetrics"). `classic` and `low`: nothing.
  `medium`: the volumetric shadow map (512) and the screen-march shafts. `high`/`ultra`: the shadow map (1024) and the
  fog volume (96 x 54 x 64, history 0.9; 160 x 90 x 128, history 0.95, placed lamps and the drifting noise). The
  resolver's `shafts-need-shadows` rule drops the shafts and the shadow map with Shadow quality `classic`; the volume is
  then built without the map, its cells all lit.
- **Top-level draws only.** The shadow map, the noise bake and the volume's two compute passes run in
  `pipeline.render` before `pipeline.render()`, beside the pre-pass, light buffer, reflection march, sky cube and bounce
  draws (T-463's rule: nothing renders from inside the scene pass). The `medium` mask is an `RTTNode` of the output
  graph, drawn after the scene pass and before the stages that read it.
- **The volumetric shadow map** (`volumetric-shadow.ts`) is a plain pass, not a second `DirectionalLight` (any light
  in the scene joins every material's lights node): three's caster filter (`object.castShadow`, as r187
  `ShadowBaseNode.js` `_getShadowRenderObjectFunction`) and an override material that writes each caster's distance
  along the sun axis, plus 10 000 m, into a float red target cleared to 0 ("no caster"). A point is lit when the stored
  distance is below its own plus 0.3 m. An orthographic box of `volumetrics.shadowRange` (150 m) half size, centred on
  the camera snapped to an eighth of it, at 2 000 m along the sun; it re-renders when the snapped centre or the sun
  moves and every `volumetrics.shadowInterval` (4) frames for moving casters. Detail under about two texels (0.3 m at 1024) does not shaft: a 2.5 m slot seen obliquely at 1 m a texel rasterised as dashes (attempt 1).
- **The light** (both features, one rule). A lit cell scatters the per-fragment fog colour (fog.md "Sun", the
  zero-mean lobe) **plus** `volumetrics.sunScatter` (0.5) beams: the layer's sun term `sunWeight x sunTint x sunColour`
  through a forward lobe of `volumetrics.beamAnisotropy` (0.8), so the beams are bright toward the sun and the open fog
  away from it stays the layer fog. A shadowed cell gets no beam, loses `volumetrics.shadowStrength` (1) of its layer
  lobe, and keeps `volumetrics.shadowAmbient` (0.85) of its ambient. Look values, after the reference frames' soft,
  warm sun glow; with `sunScatter` 0 and the map forced lit, the volume draws the per-fragment fog (the fog scene's
  `high`/`ultra` check holds it to `evaluateVolumeLit`, the CPU march of that rule). A layer's hard start inside a
  cell gives that cell the covered share of its density, as the march's segments do.
- **The beam medium** (`high`/`ultra`). The maps' fog layers start far from the camera (Classic's fog starts at the
  mission's fog distance), so inside the shadow map's reach there is often no fog for a shadow to carve. The volume adds
  a thin haze there, `volumetrics.airDensity` (0.0015 per metre) out to `shadowRange`, fading over its last 30 %, which
  scatters `volumetrics.airAmbient` (0.4) of the first layer's colour (shadowed: `shadowAmbient` of it) and, where lit,
  the sun's colour through the beam lobe times `volumetrics.airScatter` (1). It is the medium the readable shafts and the
  sun glow live in; the far fog is the map's. The fog scene's `high`/`ultra` check turns it off (its reference has no
  air).
- **Shafts at `medium`** (`light-shafts.ts`) are their own march, not r187 `GodraysNode` (it reads `light.shadow.map`
  and `lightShadowMatrix( light )`, which only a shadow-casting scene light has). A mask at `shafts.scale` of the frame
  marches each pixel's ray to the scene depth, clipped to `volumetrics.shaftRange` (200 m), in `shafts.steps` steps
  jittered by interleaved gradient noise plus the golden ratio per frame, and stores the lit and the shadowed shares of
  the fog's in-scatter weight (`T x ( 1 - e^-optical )` per step) and its length. The composite blurs them with a 3x3
  tent whose taps are weighted by how close their march length is to the pixel's (a depth-aware blur), then adds the
  lit share times the beam and takes the shadowed share times what a shadowed cell loses, on the first layer: the
  volume's rule on the analytic fog that is lit everywhere. It is applied to the scene pass's colour inside the scene
  stage, **before the additive particles are composited and before any resolve**: shafts never draw over the additive
  particles, and a temporal resolve averages the jitter. Normal-blended transparents drawn in the scene pass are still
  under the shafts (only the volume fogs them by their own depth).
- **The fog volume** (`fog-volume.ts`) follows "Structure" with these differences:
  - Slices are cubic in **distance from the camera** along each cell's centre ray, not view depth: a sky fragment
    (distance `R`) then reads the last slice exactly, and the screen edge needs no extra slices.
  - The **history is in the in-scatter volume**, as Hillaire's and Wronski's: inject blends `( S, sigma )` with last
    frame's value at the cell's centre reprojected into last frame's camera (one filtered read; the centre, not the
    jittered sample, or the read blends the next slice in every frame and the fog creeps toward the camera), weight 0 on a camera
    cut (a move over 20 m or a turn past cos 0.9) and outside last frame's frustum. Two in-scatter volumes swap per
    frame (two pairs of passes, so no texture is rebound); integrate always writes the one integrated volume the
    materials read. Three volumes in all, 8 MB at `high` and 44 MB at `ultra` (half-float RGBA).
  - Each cell stores `S = sigma x colour` and `sigma`; integrate takes `colour = S / sigma`, so `L += T x colour x
( 1 - e^-d )` is Hillaire's exact form and stays finite at `sigma -> 0`. `integrateColumn` (`volumetric-params.ts`)
    is the same sum on the CPU, pinned by oracle 1.
  - Inject evaluates the fog's own layer slots (`world-fog-layers-node.ts` `heightsNode( slot, eyeY )` with the volume's
    camera, never three's `cameraPosition` in compute) at the jittered cell point; the sun's visibility is the shadow
    map times the cloud shadow (T-460 `clouds.shadowAt`).
  - The ambient is each layer's ambient (the mission's anchored fog colour, scaled by the sky state's tint through the
    sky-to-fog hook, T-460), not the sky SH: the volume keeps the per-fragment fog's colour where nothing shadows it.
  - **`fog.volumeNoise`** (`ultra`): every layer's extinction times `mix( 1, 2 n, volumetrics.noiseAmount )` (0.6),
    `n` the red channel of the clouds' tiling 64-cubed Perlin-Worley volume (`clouds-volume.ts` `createNoiseVolume`,
    baked once per level) at the cell point plus the drawn wind's travel (`skyFrame`), repeating every
    `volumetrics.noiseScale` (90 m). Mean 1, so the fog's density is kept on average; it drifts slowly, so the history
    follows it.
  - **Placed lamps** (`ultra`, `fog.volumeLamps`): the pipeline hands the volume T-463's non-sign static emitters each
    frame (`setLamps( localLights.volumeStatics() )`: lava, hot rock, and real lamps; self-lit advertising signs
    `shape-material:*` are excluded by `isSignEmitter`, T-517 Part F, so signs never cast a fog glow wider than
    themselves), at most 16, unshadowed, with the local lights' own falloff (r187 `getDistanceAttenuation` at
    `localLights.decay`) and gain (`localLights.gain`) times `volumetrics.lampScatter` (1.5, T-517 Part F; was 6), a
    Henyey-Greenstein lobe of `g` 0.3, weighted by the cell's extinction. Explosion and projectile lights are
    **not** injected: the tiers table assigns lamps only, and "Lights" above keeps short lights out of the history.
- **Applying it** (`world-fog-layers-node.ts`, evaluator `volume`). The scene fog node reads the integrated volume at
  the fragment's projection in the volume's camera (`lookup`): a cubic B-spline over x and y in four trilinear taps
  (Sigg and Hadwiger), linear in z, so the cell blocks at the frame's far edge are smooth with no noise (a per-pixel
  jitter was tried and dropped: TRAA's neighbourhood clamp kept it as a cross-hatch). Opaque and transparent draws
  (water, particles, the sky's bans) take it alike with their blend forms. A point outside that frustum (another
  camera's render: a cube face, a mirror) takes the closed form instead, a dynamic branch. A pixel beyond `R` reads the
  last slice. With no volume built (a device without compute), the fog feature draws the march and reports it.
- **Underwater.** The underwater switch rewrites the same layer slots (`world-fog-modern.ts`), so the volume injects
  the underwater medium with no code of its own, shadowed by the same map. `HYPOTHESIS` until a frame shows it.
- **The storm and the rain** (T-465 merged). With `weather.flashInFogVolume` (Particle quality; the resolver drops it
  without the volume) the pipeline hands the volume each frame's strikes after the particles' frame
  (`volumetrics.readFlashes( particles.flashes )`): a strike's end point lifted 60 m into its bolt, its envelope (with
  "Reduce flashing" applied) times `volumetrics.flashScatter` (2), the weather's flash colour, half-light radius
  `volumetrics.flashRadius` (300 m), added in integrate after the history. The rain's near-ground fog gain
  (`weather.rainFogGain`) scales the layers' density through the fog model's tuning (`world-fog-modern.ts`
  `setRainGain`), the same slots the volume injects, so rain thickens the haze alike at every Volumetrics level.
- **Inputs other phases drive** (`pipeline.volumetrics`): `setFlashes` takes at most four lightning flashes (position,
  intensity with the envelope applied, colour, half-light radius), added in integrate after the history so the frame
  after a flash equals a no-flash frame (the weather phase drives it). `setLocalVolumes` takes at most four boxes or
  ellipsoids of extra extinction with a soft edge, on their owner's clock (no map defines one yet).
- **Levers** (the `volumetrics` group, `volumetric-params.ts`): `airDensity`, `airAmbient`, `airScatter`, `sunScatter`,
  `beamAnisotropy`, `shadowStrength`,
  `shadowAmbient`, `shaftDensity` (1), `shaftMaxDensity`, `shaftRange`, `shadowRange`, `shadowInterval`, `noiseAmount`,
  `noiseScale`, `lampScatter`, `range` (0: the map's fog range), `jitter`, and the debug `forceLit` (the map reads all
  lit, oracle 3), `lamps` (off: no lamps in the volume) and `view` (1 the shafts' two weights, 2 the visibility at the
  scene depth, 3 the map over the frame, 4 whether a caster covers the scene point's texel).

### Measured (T-462)

Round 2 (merged with T-463), 2560x1440 on the host (RTX 3070, `nvidia/ampere`), Inspector GPU p50 per pass, 0 WebGPU
validation errors in every run (`work/t-462/final4`, `maps4` in the `modern-volumetrics` worktree). The `volumetrics`
feature scene, pose `under`, Shadow quality `medium`, `fog.distanceScale` 0.3, 240 frames:

| Volumetrics | Frame p50 | Scene pass | Inject | Integrate | Shaft mask | Shadow map (per render, cadence) |
| ----------- | --------- | ---------- | ------ | --------- | ---------- | -------------------------------- |
| `low`       | 0.528 ms  | 0.358 ms   | —      | —         | —          | —                                |
| `medium`    | 0.877 ms  | 0.500 ms   | —      | —         | 0.093 ms   | 0.010 ms, 1 frame in 2.3         |
| `high`      | 0.818 ms  | 0.508 ms   | 0.048  | 0.036     | —          | 0.015 ms, 1 in 3.4               |
| `ultra`     | 0.810 ms¹ | 0.378 ms¹  | 0.174  | 0.097     | —          | 0.011 ms, 1 in 3.7               |

¹ From `final3` (same code but the history fix): `final4`'s `ultra` row read 2.09 ms with the scene pass at 1.47 ms on a
loaded desktop. On the sinks, Shadow `high`, TRAA, 120 frames, frame p50 `low` against `ultra`: world_1 0.795 against
1.034 ms, swamp 0.977 against 1.468 ms, world_4 0.971 against 1.467 ms (inject 0.16 to 0.35 ms, integrate 0.08 to
0.09 ms). Inside the plan's shares (1.5 ms on `ultra`).

## Screen-space god rays

T-467 round 4 (owner rule: screen space first). Three attempts with the shadow-map march and the froxel volume gave a
glow and no beams on real maps (`work/t-450/fix-a/w3-sunward9-sheet.png`), so the beams come from a screen-space pass
after Mitchell, "Volumetric Light Scattering as a Post-Process" (GPU Gems 3, ch. 13,
<https://developer.nvidia.com/gpugems/gpugems3/part-ii-light-and-shadows/chapter-13-volumetric-light-scattering-post-process>):
sample an occlusion image radially toward the light's screen position with a decaying weight, then add the result.
Unreal's light shafts build the same mask from scene depth and blur it away from the light
(<https://dev.epicgames.com/documentation/en-us/unreal-engine/using-light-shafts-in-unreal-engine>); Unity's Sun Shafts
trade resolution for softness and cost (<https://docs.unity3d.com/550/Documentation/Manual/script-SunShafts.html>).

As built (`features/volumetrics/god-rays.ts`, Volumetrics `medium` and above, beside the march shafts and the volume):

1. **Mask**, a quarter of the frame: the sky (view depth between 50 % and 70 % of the far plane and beyond: the Modern
   dome draws inside the far plane) times `exp(-godRaySun x d)`, `d` the screen distance from the sun (aspect-corrected).
   Geometry is 0.
2. **March**, a quarter of the frame: `godRaySamples` taps from the pixel toward the sun covering `godRayDensity` of the
   way, each weighted by `godRayDecay^i`, jittered per pixel (interleaved gradient noise) and per frame (golden ratio);
   the temporal resolve averages it. Times the sky's luminance at the sun (clamped to 1): overcast or a storm at the
   sun weakens the beams, the cloud cover's scale.
3. **Composite** in the scene stage, after the march shafts and before the additive particles, the resolve and the
   tone curve: `+ sunColour x ray x (1 - exp(-z x godRayAir)) x godRayIntensity x fade`. The air term keeps the near
   playfield free of veil; `fade` is 1 with the sun on screen and in front, 0 a third of the screen outside or behind.

Debug views: `volumetrics.view` 5 the march, 6 the sky mask. Cost at 2560x1440 (real GPU): about 0.1 ms (world_1's
`RTT` group 0.24 ms with the god rays off, 0.30 ms on; the group holds other features' targets too).

**Measured, round 4.** The mask and the march are right: view 5 on world_1's `sunward` pose at a 12-degree sun shows
beams from the tower and the bones (`work/t-467/r4/gr-views.png`). In the composed frame they read as a halo round the
sun, not as distinct beams (`work/t-467/sheet-r4-godrays.png`): the hazy sky near the sun already reaches the curve's
shoulder, and at 40 degrees few occluders cross the sun. Defaults: intensity 0.4, sun falloff 6, decay 0.97, density
0.85, air 0.01, 12 samples. Not proven: beams between occluders on a real frame.

## Underwater shafts

When the camera is underwater ([`fog.md`](fog.md), "Underwater"), the reference's shafts are the same mechanism: the
dense underwater layer's sun term, shadowed per cell, shows rays where walls and bridges block the sun, with no
caustics and no extra pass (`research/capture-fog-volumetrics-underwater.md`, section 5). The port does the same on
`high` and `ultra`. Botzin's maps have fewer occluders over water than a canal, so the rays would be fainter. A
**caustics pattern** projected from the surface (a tiling animated texture sampled at the cell's position projected up
to the surface along the sun direction, multiplied into `visibility`) is the optional `ultra` addition that makes rays
appear over open water; three.js r186's caustics example does the equivalent with a volume material and a caustics
shadow map at 20 steps and half resolution (`three-volume-caustics`). A third, mesh-driven route is in
`heckel-caustics-2024` (after `wallace-caustics`): refract the light through the surface's normals and brighten by
the ratio of a light patch's area before and after refraction. It is judged by eye against the reference's
underwater frames before it is kept.

## Local fog volumes (`ultra`, later)

Placed boxes or spheres of extra density (smoke after an explosion, mist over water) add to `sigma` in the inject
step. The reference rasterises placed volume meshes at the grid's resolution into per-column entry and exit depths
and an id, and injects only between them (0.1 ms), with up to two layers per volume
(`research/capture-fog-volumetrics-underwater.md`, "Placed fog volumes"). The cheaper start for the port is an
analytic box or ellipsoid test per cell inside the inject kernel, for a handful of volumes. Explosion smoke as a fog
volume must fade on its own clock, not through the history, or it will lag.

## Cost

| Item                            | Value                                                                                                            | Source                                                               |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Reference fog volume build      | 1.47 to 1.79 ms at 320x144x192 (clears 0.2, placed volumes 0.1, layers 0.54 to 0.91, lamps 0.25, integrate 0.38) | `cap-*`, `research/capture-fog-volumetrics-underwater.md`, section 6 |
| Reference fog apply             | 0.10 to 0.14 ms, full screen at 2720x1288                                                                        | same                                                                 |
| Reference radial shaft mask     | 0.04 to 0.07 ms, read by nothing                                                                                 | same, section 3                                                      |
| `GodraysNode` march             | 60 to 70 shadow taps per pixel at the default; no published ms                                                   | `three-godraysnode`                                                  |
| Froxel volumes in shipped games | 1 to 3 ms on PS4-class hardware                                                                                  | `wronski-2014`, `hillaire-2015`, `ue-volfog-docs`                    |

Budget share (proposal, [`frame.md`](frame.md)): the shaft march 0.2 ms on `medium`; the volume, shafts included,
0.7 ms on `high` (a twelfth of the reference's cells) and 1.5 ms on `ultra`, volumetric shadow map included.

## Pitfalls

- **Trails from moving or short-lived lights** in the volume history: keep them out. This holds for every short light;
  a lightning flash (strike or in-cloud) is added per frame outside the history ("Lights" above), never injected.
- **Ghosting under fast camera motion**: reject history outside last frame's frustum, cap the history weight, and
  re-seed on a camera cut (the artillery camera jumps between bots).
- **Banding** between slices: jitter the sample along z each frame (the history averages it) and store in half
  float.
- **Light leaking** through thin walls: the energy-conserving integral prevents the leak the naive sum causes
  (`hillaire-2015`); thin geometry smaller than a cell still leaks a little.
- **Additive-only volumes.** `VolumeNodeMaterial` adds light and never darkens what is behind it
  (`three-pr-30530`): fog extinction must come from the volume or the analytic fog, never from it.
- **Shafts and transparents.** The shaft march only knows opaque depth; shafts can be drawn over a near particle.
  Blurred and faint, this is accepted on `medium`; the volume handles it correctly on `high` and `ultra`.
- **Device limits.** A device in compatibility mode has no storage textures in some stages and lower limits; the
  volume is off there (the resolver's rule in [`quality-tiers.md`](quality-tiers.md)). A community WebGPU froxel
  implementation reported a device loss on one integrated GPU (`usnul-forum-2025`): test integrated GPUs before a
  tier ships the volume.

## Oracle additions

Beyond the shared oracles in [`frame.md`](frame.md):

1. **Integrator.** For a constant medium, the integrated volume's transmittance at slice `i` equals
   `exp( -sigma x z( i ) )` within 0.5%, and its in-scatter equals the analytic integral within 1%, at 16 and at 128
   slices (step-count invariance).
2. **Hand-over.** For a surface just beyond `range`, the fogged colour with the volume on equals the evaluator-only
   fogged colour within 2 of 255 when the sun is fully shadowed and the medium uniform (no shafts to differ).
3. **Shafts exist and are shadowed.** In a fixed frame looking toward the sun through a known gap between props, the
   mean in-scatter along a row crossing the gap is higher inside the gap's projected beam than beside it, by a
   stated ratio; with the volumetric shadow map forced to all-lit, the difference vanishes.
4. **Transparents fogged.** A particle placed inside the volume is attenuated by the volume's transmittance at its
   depth: a test compares the particle's composited colour with the expected `colour x T + L` from a readback of
   the volume (in the test only).
5. **No trail.** A light toggled on for one frame changes the volume's content for at most one frame (it is not in
   the volume at all).
6. **Lightning in the fog, no trail.** A strike forced at a fixed point (T-203's debug lever, manual clock) raises the
   fog's luminance within 300 m of it during the envelope, and once the envelope ends the frame equals the frame
   before the flash within 1 LSB per channel ([`time-of-day-weather.md`](time-of-day-weather.md), "10. Oracles by level", oracle 14).

### Fix wave (T-450, 2026-11-21)

- **The volumetric shadow map was empty on every real map.** `volumetric-shadow.ts` wrote each caster's sun-axis
  distance as the override material's `colorNode` and set `isShadowPassMaterial`; in such a pass three.js r187 replaces
  the override's `colorNode` with the caster's own alpha, `vec4( 0, alpha )`, for every caster with a map or a colour
  node (`Renderer.js:3960-3976`), so the textured terrain, statics and interiors stored 0, "no caster" (coverage 0 on
  world_1 with 280 casters, `work/t-450/fix-a/w3-vol`; the slat scene's plain materials hid it). The distance is now the
  material's `outputNode` (`NodeMaterial.js:547-549`), which keeps the caster's alpha test and mask: coverage 0.11 on the
  same view (`w3-vol2`). This is why god rays did not read on real maps: forcing the map lit changed nothing there.
- **The shaft medium** (`volumetrics.beamMedium`, `beamLobe`, `beamScatter`, `beamExtinction`): a density of its own
  within the shadow map's reach, independent of the playfield haze (`airDensity`, cut to 0.0005 by T-467), scattering only
  the sun through its own lobe where the map sees it, in the volume's inject and in the `medium` march. Its default is 0:
  on the `sunward` pose (world_1, past the ribcage and skull, `work/t-450/fix-a/w3-sunward*`) values of 0.001 to 0.006
  veiled the sun's side without a readable beam, so a look pass has to tune it with the map fix in place.
- **The slat check's spread rule** fails at `medium`, `high` and `ultra` on this tree with the pre-T-467 air values too
  (`airDensity` 0.0015, `airAmbient` 0.4: spread 4.81 against 4.39 all-lit, `w3-t462c`): the band (0.52 to 0.62 of the
  height) lies on the far haze and the horizon, where the sheets under the slats add nothing that varies across the
  columns; the look pass's medium is not the cause. Open.
- **The fog scene's check at `high` and `ultra`** is back to the march's rules (4 levels per channel, the measured fog
  growing with distance, no slice bracket), with the volume forced lit, the noise and both beam media off, and 120 settle
  frames (0.95^120: 0.2 % of the state before the check; 60 left 4.6 %, 11 levels on swamp's high row). world_1 and swamp
  pass at both levels; world_4 reads 7 and 8 levels off at its 420 m probes (`w3-fog-swamp3`).

## Covers

- `apps/game/src/render-kit/stack/features/volumetrics/volumetric-params.ts` the setup per level, the levers, the slices, the CPU integrator and the inputs' shapes
- `apps/game/src/render-kit/stack/features/volumetrics/volumetric-shadow.ts` the volumetric shadow map
- `apps/game/src/render-kit/stack/features/volumetrics/fog-volume.ts` the froxel fog volume: inject, history, integrate, lookup
- `apps/game/src/render-kit/stack/features/volumetrics/light-shafts.ts` the screen-march shafts stage
- `apps/game/src/render-kit/stack/features/volumetrics/god-rays.ts` the screen-space god rays (T-467 round 4)
- `apps/game/src/render-kit/stack/features/volumetrics/volumetrics.ts` what a level builds, and the inputs other phases drive
- `apps/game/src/scenes/match/validation/features/volumetrics.ts` the volumetrics feature scene and its frame check
