# Water surface

> **Status:** Planned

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
4. **No caustics by default.** The reference draws none, even under water. They are an Ultra option, off by default.

## Specification

### Waves

**Synthesis** (Tessendorf, `tessendorf`): heights are a sum of complex amplitudes on a 2D grid of wave vectors,
`h( k, t ) = h0( k ) e^( i w t ) + conj( h0( -k ) ) e^( -i w t )`, with `w^2 = g |k| tanh( |k| D )` (finite depth, so
waves slow and shorten in the shallows), evaluated by inverse FFT. The initial amplitudes `h0` come from a JONSWAP
spectrum with a directional spread (the modern replacement for the Phillips spectrum, `godot-ocean`, `gasgiant`),
computed on load and whenever a wave lever changes. Horizontal choppiness `lambda x D( x )` sharpens crests.

**Cascades**: several 256x256 (or 128x128) grids of different tile lengths, each limited to its own band of wave
numbers so they do not double-count; lengths related by an irrational ratio so their tiling does not line up.

**Per frame**, per cascade, in compute:

1. Advance the spectrum in time (one dispatch, 2D, 16x16).
2. Inverse FFT along rows, then along columns (two dispatches of one workgroup per row; `workgroupArray( 'vec2',
512 )`, `workgroupBarrier()` between stages; Stockham form, so no bit-reversal pass).
3. Assemble: height and horizontal displacement, slopes `( sx, sz )` and their squares `( sx^2, sz^2 )` for the
   variance mips, the Jacobian `J` of the displacement, and the persistent foam term
   `foam = clamp( foam_prev x exp( -decay dt ) + max( 0, bias - J ) x grow dt, 0, 1 )` (`godot-ocean`). Written to
   half-float array textures, one layer per cascade, with mips; foam ping-pongs between two layers instead of using
   read-write storage.

Cascades may update round-robin (one per frame) on Medium: waves stay smooth without per-frame updates
(`godot-ocean`).

**Displacement** in the water's vertex stage: the cascades sampled at the vertex's `xz`, height plus choppy
horizontal offset, scaled by the reference's depth fade `tanh( 2 x depth x 2 pi / wavelength )` from the terrain
depth under the water (the port already builds a 512x512 depth map of the terrain under the `WaterBlock`,
`research/sky-water.md`). Displacement needs a tessellated water mesh near the camera; the Classic plane is reused
with a camera-following grid of finer vertices on High and Ultra.

**Normals and roughness** in the fragment: the slopes of every cascade summed; roughness is the material's base,
pushed toward 0.8 by foam, plus `( 0.5 x variance )^( 1/4 )` with `variance = E[ s^2 ] - E[ s ]^2` read from the
mips at the fragment's footprint (the reference's formula; LEAN mapping's moment trick, `olano-lean`). Roughness then
drives both the sun glint's width and the reflection's blur ([`reflections.md`](reflections.md)).

### Foam

| Source        | How                                                                                                                            | Input                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| Whitecaps     | The persistent foam term, three foam texture layers weighted by the term to the powers 0.5, 1.5 and 4.5 (as the reference)     | FFT assembly                   |
| Shallow water | `smoothstep` of the terrain depth under the water, to the 4th power                                                            | The existing depth map         |
| Shoreline     | The same curve on the difference between the scene's depth and the water's depth: foam around bots and rocks standing in water | Pre-pass depth (Medium and up) |
| Ultra extra   | A camera-window foam buffer, blurred with feedback each frame so foam disperses (Sea of Thieves, `ang-sot`)                    | Shared with the ripple window  |

Foam textures are new art (three layers in a texture array); the original has none beyond the shore texture. That is
an asset decision for the owner before Medium's foam can ship ([`roadmap.md`](roadmap.md)).

### Ripples

The reference's equation, `new = ( sum of the 4 neighbours / 2 - previous ) x 0.97`, on two half-float fields
ping-ponged in compute, in a window that follows the camera in whole texels with wrap-around addressing (so moving
it never smears the field) and fades at its border. **Disturbances** are stamped each step from presentation events
the simulation already reports: a bot wading or swimming (position, speed), a projectile entering the water (one
strong stamp), an explosion near the water (a ring). Nothing flows back to the simulation.

The step runs at a **fixed rate from an accumulator**, a lever, not once per rendered frame: at this stability limit
waves move about 0.7 texel per step, so tying steps to frames would make ripple speed follow the frame rate.

### Refraction, absorption and scattering

In the water's fragment, as the reference does, with the inputs a forward material has:

1. **Thickness**: the view-ray length from the water surface to the scene behind it, from the pre-pass depth (Medium
   and up; no copy needed) or `viewportDepthTexture`.
2. **Refracted colour**: the scene colour behind the water (`viewportSharedTexture`) at the screen position offset by
   `slope x 0.005 x min( 50, thickness )`; if the depth at the offset position is in front of the water, the offset
   is dropped (no foreground bleeding).
3. **Fog**: remove the fog the scene already applied over the segment behind the water ([`fog.md`](fog.md)), so it is
   not counted twice; the material's own fog applies at the surface.
4. **Absorption**: `refracted x exp( -thickness x absorption.rgb )`, red absorbed first. Three coefficients per map
   (look values), first fitted so that at the map's `ShoreDepth` the deep colour matches Classic's water.
5. **In-water scatter**: `( 1 - transmittance ) x scatterColour x ( sun x shadow x transmissionFresnel x
HG( mu, g ) + skyAmbient )`, the scatter colour shifting slightly with wave height (the reference's term).
6. **Fresnel**: Schlick with `F0 = 0.02` blends the result with the reflection ([`reflections.md`](reflections.md)).
7. **Shore fade**: the whole result mixed with the unmodified scene by `saturate( 2 x thickness )`.

**From below** (the camera under water, `EyeSubmerged`): the water's back faces refract with `refract( V, -N, 1 /
1.33 )`; where that fails (total internal reflection, outside Snell's window of about 97 degrees) they show the
underwater fog colour; inside it, the scene above. Combined with the underwater fog layer list
([`fog.md`](fog.md), "Underwater"), this replaces Classic's flat filter in Modern.

### Levels (the Water setting)

| Feature             | Low                                                              | Medium                                      | High                                       | Ultra                                           |
| ------------------- | ---------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------ | ----------------------------------------------- |
| Wave source         | Baked FFT loop, 128x128 x 32 frames (or two flowing normal maps) | Live FFT, 3 cascades x 128x128, round-robin | Live FFT, 4 cascades x 256x256             | 7 cascades x 256x256 (the reference)            |
| Displacement        | none                                                             | height only, depth fade                     | choppy, depth fade                         | choppy, finer grid near the camera              |
| Normal filtering    | bilinear                                                         | bilinear                                    | bilinear                                   | bicubic within about 50 m                       |
| Roughness           | constant                                                         | from slope variance                         | same                                       | same                                            |
| Foam                | baked into the loop; shallow from the depth map                  | Jacobian, 1 layer; + shoreline              | Jacobian with persistence, 3 layers        | + camera-window foam with blur feedback         |
| Ripples             | —                                                                | 256x256 window                              | 512x512 window                             | 1024x1024 window                                |
| Refraction          | Classic alpha by depth                                           | colour copy, slope offset, depth rejection  | same                                       | same                                            |
| Absorption, scatter | per channel by depth map; constant tint                          | by view thickness; sun x phase              | + sky ambient, height colour shift         | same                                            |
| Underside           | Classic filter                                                   | Classic filter                              | Snell's window + total internal reflection | same                                            |
| Caustics            | —                                                                | —                                           | —                                          | option, off by default                          |
| Target cost         | about 0.4 ms on a phone                                          | 0.5 ms on an integrated GPU                 | 0.8 ms on a mid-range GPU                  | 1.0 ms; with reflection, the reference's 1.2 ms |

Costs are proposals anchored on the reference's measured 1.2 ms; no FFT ocean timing in a browser is published, so a
timed TSL prototype comes first (M-17 in [`roadmap.md`](roadmap.md)).

### Levers

`water.cascades`, `water.fftSize`, `water.lengths`, `water.wind`, `water.fetch`, `water.choppiness`,
`water.updateHz`; `foam.grow`, `foam.decay`, `foam.whitecapBias`, `foam.shoreDepth`; `ripples.size`,
`ripples.stepHz`, `ripples.damping` (0.97); `water.absorption` (RGB), `water.scatter` (RGB), `water.phaseG`,
`water.refractionScale` (0.005, the reference's), `water.shoreFade` (0.5). The wave and foam values and the colours
are look values tuned against the reference shots.

### Code sketch: the ripple step

The smallest of the compute jobs, as the shape the others follow ([`compute-and-threads.md`](compute-and-threads.md)).
Written against the installed r186 API; not run.

```ts
import {
  Fn,
  globalId,
  If,
  ivec2,
  Return,
  textureLoad,
  textureStore,
  uniform,
  vec4
} from 'three/tsl';
import {
  HalfFloatType,
  StorageTexture,
  type WebGPURenderer
} from 'three/webgpu';

/** The ripple field: three half-float textures (previous, current, next) rotated each step; created once. */
export const createRipples = (size: number) => {
  const make = () => {
    const texture = new StorageTexture(size, size);
    texture.type = HalfFloatType;
    return texture;
  };
  const fields = [make(), make(), make()];
  const damping = uniform(0.97);

  /** One step: next = ( sum of the 4 neighbours / 2 - previous ) x damping (the reference's equation). */
  const step = (
    previous: StorageTexture,
    current: StorageTexture,
    next: StorageTexture
  ) =>
    Fn(() => {
      const cell = ivec2(globalId.xy);
      If(
        cell.x.greaterThanEqual(size).or(cell.y.greaterThanEqual(size)),
        () => {
          Return();
        }
      );
      const at = (dx: number, dy: number) =>
        textureLoad(
          current,
          cell.add(ivec2(dx, dy)).clamp(ivec2(0), ivec2(size - 1))
        ).r;
      const sum = at(1, 0).add(at(-1, 0)).add(at(0, 1)).add(at(0, -1));
      const height = sum
        .mul(0.5)
        .sub(textureLoad(previous, cell).r)
        .mul(damping);
      textureStore(next, cell, vec4(height, 0, 0, 1)).toWriteOnly();
    })()
      .compute([Math.ceil(size / 8), Math.ceil(size / 8)], [8, 8])
      .setName('water ripples');

  // Three nodes, one per rotation of the fields, built once.
  const nodes = [0, 1, 2].map((i) =>
    step(fields[i], fields[(i + 1) % 3], fields[(i + 2) % 3])
  );
  let rotation = 0;
  let pending = 0;

  return {
    /** The field the water material samples. */
    current: () => fields[(rotation + 1) % 3],
    dispose: () => {
      for (const node of nodes) node.dispose();
      for (const field of fields) field.dispose();
    },
    /** Steps at a fixed rate from the frame's time, so ripple speed does not depend on the frame rate. */
    update: (renderer: WebGPURenderer, seconds: number, stepHz: number) => {
      pending += seconds * stepHz;
      while (pending >= 1) {
        renderer.compute(nodes[rotation]);
        rotation = (rotation + 1) % 3;
        pending -= 1;
      }
    }
  };
};
```

Disturbance stamps (bots, projectiles) are added by a second small compute node that writes into `next` before the
step, from a fixed-size storage buffer the shell fills each frame.

## Pitfalls

- **Phone bandwidth.** The FFT is bandwidth-bound; the per-stage ping-pong form moves eight times the data of the
  shared-memory form. Only the shared-memory form is specified.
- **Mips of array textures.** Whether r186 regenerates mips for every layer of a storage array texture is
  unverified; a compute downsample (the reference uses two dispatches) is the fallback.
- **Ripple speed** depends on the step rate; never step per rendered frame.
- **Waterline.** Without the depth fade, the shore fade and the shoreline foam, displaced water cuts the terrain with
  a hard edge.
- **Particles under the surface.** The water writes depth and draws first among transparents, so splashes below it
  are hidden and those above sort normally.
- **Classic untouched.** Every Modern water term is a hook the Classic material does not set; the Classic water
  readback must not move.

## Oracle additions

Beyond the shared oracles in [`frame.md`](frame.md):

1. **FFT against a CPU reference.** For a 64x64 test spectrum, the compute inverse FFT equals a TypeScript
   (or Rust) DFT within 1e-4 per sample, for every cascade layout.
2. **Spectrum statistics.** The variance of the synthesised heights equals the integral of the spectrum within 5%.
3. **Loop.** The Low baked loop's first and last frames differ by less than 1/255 everywhere.
4. **Ripple speed.** A single stamp's ring radius after one second is the same within 5% at 30, 60 and 144 frames per
   second.
5. **Depth fade.** In a fixed frame, displacement at a vertex with zero water depth is zero.
6. **Classic.** The Classic water readback is within 1 LSB with the Modern water module loaded.
