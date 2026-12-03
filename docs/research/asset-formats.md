# Asset formats and renderer routes (T-004)

> **Status:** Partial. Header versions and structure are verified for every DTS, DSQ, TER, `.mv` and `.fnf` file; DIF is parsed to the last byte (T-012); `.mv` is decoded to the last byte (T-013).

All paths are relative to the install's `base/` directory, copied to `work/assets/` (1305 files, 62 MB; [analysis safety rules](../architecture/reverse-engineering.md#safety)
is kept, nothing under `vendor/` was touched). Counts come from the reusable tool
[`tooling/asset-headers`](../../tooling/index.md#asset-headers); its full per-file output is `work/t-004/headers.md`.

```text
pnpm --filter @botzin/asset-headers start scan work/assets --out work/t-004/headers.md
result: PASS dif 7/7, dsq 352/352, dts 121/121, fnf 3/3, mv 11/11, ter 9/9 files parsed
```

DTS, DSQ and TER are parsed to the last byte and fail on any unread byte. DIF reads the resource header, the preview flag,
the detail-level count and the first detail level's header (version, minPixels, bounds); the geometry body is not parsed.

## Inventory and versions

| Format   | Files   | Version read from the header                                                                  | Stock TGE 1.4 constant                                                | Evidence                                                            |
| -------- | ------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------- |
| DTS      | 121     | v24 ×119 (exporter 0 ×71, exporter 124 ×48), v22 ×1 (exporter 122), **v18 ×1** (exporter 117) | `TSShape::smVersion = 24`                                             | first `u32` = `version \| exporter << 16`; `ts/tsShape.cc` `read()` |
| DSQ      | 352     | v24 ×351, v22 ×1 (`player_celwave.dsq`)                                                       | same version word                                                     | first `u32`; `ts/tsShapeOldRead.cc` `importSequences()`             |
| DIF      | 7       | file version 44 ×7; `Interior` version 0; no preview PNG                                      | `InteriorResource::smFileVersion = 44`, `Interior::smFileVersion = 0` | `interior/interiorRes.cc:15`, `interiorIO.cc:25`                    |
| TER      | 9       | v3 ×9                                                                                         | `TerrainFile::FILE_VERSION = 3`                                       | `terrain/terrData.h:322`, `constructTerrainFile`                    |
| `.mv`    | 11      | record count 1 ×11; payload is a `BitStream` of `Actor` keys, decoded to the last byte        | not in stock Torque                                                   | see below                                                           |
| `.fnf`   | 3       | `FNF` magic, version line `1`                                                                 | not in stock Torque                                                   | see below                                                           |
| GFT      | 62      | version word 1 (e.g. `Arial_12.gft`: 1, height 12, baseline 9, 224 glyphs)                    | `GOldFont` `csm_fileVersion = 1`                                      | `dgl/gFont.cc:391`; header only, not parsed by the tool             |
| PNG, JPG | 582, 51 | 8-bit colormap ×368, RGBA ×133, RGB ×81; JFIF 1.01/1.02                                       | n/a                                                                   | `file(1)`                                                           |
| Ogg      | 88      | all Vorbis (mono 22.05 kHz ×59, mono 44.1 kHz ×18, stereo ×10)                                | n/a                                                                   | `file(1)`                                                           |
| WAV      | 5       | PCM, 5000 to 22050 Hz                                                                         | n/a                                                                   | `file(1)`                                                           |
| DML, IFL | 10, 3   | plain text lists of material or frame names (`lightning1frame1`, `fire_01.png`)               | stock                                                                 | `head`                                                              |

DTS, DSQ, DIF, TER and GFT are **stock Torque formats at stock versions**: the engine version constants of TGE 1.4 are
the same ones the files carry (24, 44, 0, 3, 1). Stock sources: `vendor/tge14/$HWNDPARENT/engine/ts/tsShape.cc`,
`ts/tsShapeOldRead.cc`, `interior/interiorRes.cc`, `terrain/terrData.cc`, `dgl/gFont.cc`. Nothing here needs engine
reverse engineering; the formats are reproduced from those readers' behaviour.

### DTS and DSQ details

- Version byte and exporter: `smReadVersion = word & 0xFF`, exporter `= word >> 16` (`tsShape.cc` `read()`). Exporter 124
  (48 files) and 0 (71 files) are two toolchains; 122 and 117 are one-offs.
- **`data/shapes/markers/octahedron.dts` is v18.** Stock reads versions below 19 through `readOldShape` (a different
  layout, `tsShape.cc`: `if (mReadVersion<19)`). The tool recognises it and does not parse its body. It is the only file
  below v22, and it is a marker shape (probably editor-only, `HYPOTHESIS`).
- Layout verified to EOF for v22 and v24: version word, `sizeMemBuffer/start16/start8`, the memory buffer (counts first:
  nodes, objects, decals, subShapes, iflMaterials, node-state counts, ground frames at v24, object/decal states,
  triggers, details, meshes), the sequence table, then the `TSMaterialList` (name table, flags, reflectance/bump/detail
  maps, detail scales, reflection amounts).
- **53 of the 121 DTS files carry sequences inside; 68 do not.** The player shapes (`data/shapes/player/botNN/`) keep
  their animations in external DSQ files: 352 sequences across 352 DSQ files, one sequence each, with 19 to 45 nodes
  per DSQ matching the target shape's node count (`player_back.dsq`: 40 nodes, `Bip01 Pelvis`...). The largest shape has 45 nodes.
- DSQ layout (v22+) as read here: version, node-name table, two legacy words, five counted node-state arrays
  (`Quat16` rotation 8 bytes, translation 12, uniform scale 4, aligned scale 12, arbitrary-scale rotation 8), the
  arbitrary-scale factors with no count of their own (they reuse the rotation count), ground translation and rotation
  (same count), an unused object-state count, the sequence records (name, then the v22+ sequence record), triggers.
  This matches `importSequences` and held for 352 of 352 files with zero unread bytes. Rotations are `Quat16`: reading
  them as four floats fails on every file (first attempt, `docs/tasks/open/T-004`).
- 119 DTS and 351 DSQ at v24 means the Unwrap plugin (v22 to 28), Vanilagy's parser (to 24) and Blender's `io_scene_dts`
  all cover the corpus except the one v18 marker.

### DIF

Parsed to the last byte, all 7 files (T-012): `botzin-dif` in `packages/dif`, converter `tooling/dif-to-gltf`.

**Verdict: stock Torque, no Botzin or Synapse extension in the interior body** (this closes the earlier `HYPOTHESIS`).
The layout stock TGE 1.4 writes (`vendor/tge14/$HWNDPARENT/engine/interior/interiorRes.cc`, `interiorIO.cc`,
`interiorResObjects.cc`, `forceField.cc`) reads all seven files with zero unread bytes, so the Lighting Pack adds nothing
to the persisted format (its lighting lives in the `.ml` caches, T-229).

| File           | Bytes read / total | Detail levels (surfaces at L0) | Lightmaps at L0 | Materials at L0 |
| -------------- | ------------------ | ------------------------------ | --------------- | --------------- |
| `bda.dif`      | 1176891 / 1176891  | 4 (4090)                       | 6               | 16              |
| `bdb.dif`      | 311693 / 311693    | 3 (976)                        | 2               | 13              |
| `bdc.dif`      | 2292402 / 2292402  | 4 (8235)                       | 9               | 16              |
| `bdd.dif`      | 3069002 / 3069002  | 3 (13341)                      | 14              | 22              |
| `pier.dif`     | 647101 / 647101    | 4 (1798)                       | 2               | 9               |
| `platform.dif` | 493134 / 493134    | 4 (1253)                       | 2               | 12              |
| `spacemap.dif` | 193545 / 193545    | 1 (1111)                       | 2               | 10              |

None has a preview PNG, sub-object, trigger, path follower, force field, AI node or game entity; all carry the vehicle
collision block (the `1` word before the entity word) and the extended lightmap block with border size 2, except
`spacemap.dif` (no extended block). Interior version words are 0, resource version 44 (earlier row).

**Binary readers** (`work/t-183/botzin.patch.exe`, Ghidra 12.1.2 via REA; function entries from the string cross
references, each function is the stock reader named): `InteriorResource::read` `0x59c260` (error string
`InteriorResource::read: incompatible file version found.` at `0x73c750`, one xref `0x59c2ad`); `Interior::read`
`0x591610` (`Interior::read: incompatible file version found.` at `0x73c4dc`, xref `0x591634`); `Interior::readVehicleCollision`
`0x590470` (same string, xref `0x590492`; 2216 bytes against 5994 for `Interior::read`); `ForceField::read` error string at
`0x73b9e7`; `Unable to read detail level %d in interior resource` at `0x73ca2c`; `Bad key in subObject stream!` at `0x73cbd0`.
**Not done:** a field-by-field decompilation of each function. The per-section layout below is stock's, accepted because it
consumes all seven files exactly (a wrong width or order would desynchronise the counted vectors within a few fields and
fail on the first), not because each section was compared with the binary's pseudocode. A later task that needs a
section's decompiled behaviour (T-228 for collision) can open the addresses above.

**Layout** (little-endian; `vector<T>` is a `u32` count then the elements):

1. Resource: `u32` version 44, `u8` preview flag (PNG if set), `vector<Interior>` detail levels, `vector<Interior>`
   sub-objects (mirrors, translucencies), `vector<Trigger>`, `vector<PathFollower>`, `vector<ForceField>`,
   `vector<AISpecialNode>`, `u32` flag `1` then the vehicle-collision block of detail level 0, `u32` flag `2` then a
   `vector<GameEntity>` and one more `u32` (stock `interiorRes.cc:read`).
2. Interior (`Interior::read`): `u32` version 0, `u32` detail level, `u32` min pixels, bounding box (6 `f32`), sphere (4
   `f32`), `bool` alarm state, `u32` light-state entries; planes as a unique-normal table plus `(u16 index, f32 d)` per
   plane; points (3 `f32`); point visibility (`u8`); texgen planes (8 `f32` per entry); BSP nodes (3 `u16`); solid leaves
   (`u32`, `u16`); a `MaterialList` (`u8` version 1, names as `u8`-length strings, path prefixes stripped); windings
   (`u32` point indices); winding runs (`u32`, `u32`); zones (`u16, u16, u32, u16, u16`); zone surfaces and zone portal
   list (`u16`); portals (`u16, u16, u32, u16, u16`); surfaces (`u32 windingStart, u8 windingCount, u16 plane,
u16 texture, u32 texGen, u8 flags, u32 fanMask`, a packed lightmap texgen `u16 + 2 f32`, `u16 lightCount, u32
lightStateInfoStart`, four `u8` map offset and size); normal and alarm lightmap indices (`u8` per surface); null
   surfaces (`u32, u16, u8, u8`); lightmaps (a whole PNG then a `bool` keep flag each); solid-leaf surfaces (`u32`);
   animated lights, light states, state data, the state data buffer (with a `u32` flags word), the name buffer;
   sub-objects (`u32` key 1 = mirror, 4 words and a centroid); convex hulls (`u32, u16, 6 f32, u32, u16, u32, u32, u32,
u32`), hull emit strings, hull, hull-plane (`u16`), hull-emit-string, hull-surface indices, poly-list planes (`u16`),
   points (`u32`) and strings; 16 x 16 coordinate bins (`u32, u32`), bin indices (`u16`), bin mode; two ambient colours
   (4 bytes each: stock stores `ColorF` through `ColorI`); three zero words; an extended-lightmap flag with the border
   size and one more zero word when it is 1.
3. Surfaces are polygons stored in triangle-strip order: the polygon order is `0, 1, 3, 5, ..., then the even indices
downward` (`Interior::fullWindingFromSurface`, `interiorCollision.cc`). A plane index has bit 15 set when the plane
   is used flipped. Texture coordinates are `(planeX . p + dX, planeY . p + dY)` per `mTexGenEQs[texGenIndex]`; no V flip
   (GL convention, row 0 of the bitmap is `t = 0`; same as glTF).
4. Winding. Polygons run **clockwise seen from the plane normal** (stock draws interiors with `GL_CW` front faces,
   `HYPOTHESIS`: not read from the binary). Measured from the first three vertices of every surface: `platform.dif` 1174
   clockwise of 1188 with a measurable area (14 collinear first triples), `spacemap.dif` 977 of 1002. The converter's
   area-vector (Newell) test found **0 exceptions in all 7 files**, so the converter reverses every polygon once.

**Render conversion** (`dif-to-gltf`, detail level 0): 7 of 7 convert, every surface has at least three vertices (0
degenerate), textures resolve for every used material (PNGs beside the DIF for the buildings, the JPGs in
`data/interiors/` for `spacemap.dif`; the engine strips path prefixes and tries `png`, `jpg`, ... in order).

| `.glb`     | Surfaces (parsed = in file) | Triangles | Materials used | Bytes   |
| ---------- | --------------------------- | --------- | -------------- | ------- |
| `bda`      | 4090 = 4090                 | 10468     | 12             | 3514288 |
| `bdb`      | 976 = 976                   | 2594      | 9              | 2035548 |
| `bdc`      | 8235 = 8235                 | 19510     | 12             | 4513792 |
| `bdd`      | 13341 = 13341               | 31378     | 18             | 6664700 |
| `pier`     | 1798 = 1798                 | 5052      | 5              | 1039704 |
| `platform` | 1253 = 1253                 | 3437      | 8              | 1833528 |
| `spacemap` | 1111 = 1111                 | 3360      | 6              | 354840  |

Khronos validator (`gltf-validator` 2.0.0-dev.3.10, through `dts-to-gltf validate`): 0 errors in 7 of 7; warnings are
`IMAGE_FEATURES_UNSUPPORTED` on the four building PNGs of `bda`, `bdb`, `bdc`, `bdd` (colour-space chunks), none on
`pier`, `platform`, `spacemap`. The converter embeds PNG and JPEG unchanged; WebP/AVIF re-encoding (INV-ASSETS) belongs to
the asset-pack step.

**Lightmaps: deferred, with the data kept.** The DIF carries pages of 256 x 256 (or 128 x 256) PNG (`platform.dif`,
whole file: 7 pages over its 4 detail levels, 2 at level 0, keep flags false), referenced per surface by `normal_lmap_indices`
(max 1 at level 0) plus `mapOffset/mapSize` and the unpacked lightmap texgen (`Surface::lm_tex_gen`). Their decoded PNG
data is almost entirely zero bytes after the PNG filter (about 220 non-zero of 196864 in `platform.dif` page 0), so they
are not the baked scene lighting (`HYPOTHESIS`: the DIF holds the mission-lighter's unlit placeholder; real lighting
comes from the `.ml` caches the engine relights from, T-229 found one lighting chunk per interior there). Converting the
DIF's own pages would therefore show nothing useful, and the right lightmap comes from the `.ml` cache, which is T-229's
data and a separate conversion. The parser exposes everything needed (`Interior::lightmaps`, surface maps and texgen).

**For T-228.** `botzin-dif` keeps the collision tables exactly as stored: planes (flip bit unresolved until
`Interior::flipped_plane`), points, windings, BSP nodes and solid leaves, convex hulls with their index lists and
poly-list planes, points and strings, coordinate bins, null surfaces, and the vehicle-collision block (`VehicleCollision`). T-228 ported the collision from them (BSP `castRay`, convex hulls and coordinate bins for the player sweep): [`interior-collision.md`](interior-collision.md).

### TER

Layout confirmed to EOF in all nine files: `u8` version, 256 x 256 `u16` heights, 256 x 256 `u8` material and flag map,
up to eight length-prefixed material names, one 256 x 256 `u8` alpha map per used material (v2+), then two length-prefixed
scripts (v3). Example, `world_1.ter`: 3 materials (`base/data/terrains/stone`, `sand`, `dirty`), heights 0..3360, a
1155-byte texture script and a 122-byte heightfield script. The scripts are the World Editor's terrain-generator text
(starts `base/data/terrains/stone\t1000\nFractal Distortion\t...`), i.e. TorqueScript-adjacent data stored in the file,
not game logic. This corrects part of Q4: terrain files do embed script text, but only editor generator parameters.

#### TER loader and renderer (T-014, 2026-10-30)

The Rust crate [`packages/terrain`](../../packages/terrain) parses TER v3 (checked reads, rejects truncation and trailing
bytes) and exports a C ABI (`src/ffi.rs`: `botzin_terrain_alloc/load/free`, `..._heights_ptr`, `..._flags_ptr`,
`..._alpha_ptr`, `..._material_name_ptr/len`, `..._height_min/max`). The shell (`src/terrain-wasm.ts`) copies the file into
linear memory, calls `load`, and copies the arrays back out; WebAssembly never renders (INV-PLATFORM-006).

- **Parity.** `bun test` in `packages/terrain` hashes (FNV-1a 32) every array the WebAssembly module returns for all nine files and
  compares them with `cargo run --example digest` (native Rust), and compares height range and material list with
  `@botzin/asset-headers`. Passes for 9/9.
- **Material map byte.** Bits 0 to 2 are the base material index (`MATERIAL_GROUP_MASK = 0x7`); bit 7 is the persisted
  `Modified` flag (`terrData.cc`, `constructTerrainFile`, `Material::PersistMask`). `Empty = 8` is not persisted: holes come from the
  mission's `emptySquares` (`world_1.mis`, four values), which the viewer ignores.
- **Heights.** `fixedToFloat(raw) = raw * 0.03125` (`terrData.h:432`), so `world_1` spans 0 to 105 world units; grid spacing is
  `squareSize` (8 in `world_1.mis`), block origin `position` (`-1024 -1024 0`); the field is periodic (`getHeight` masks with
  `BlockMask`).
- **Blend.** Stock TGE bakes the block texture as the sum over materials of `alpha_i * texel_i`, with the alpha maps
  interpolated bilinearly per grid square (`terrain/blender.cc`, `doSquare4`); a 256-texel source bitmap covers 8 squares
  (`TEXELS_PER_SOURCE_EDGE_LOG2 = 8`, `SQUARES_PER_MIPMAP_EDGE_LOG2 = 3`). [`packages/terrain-view`](../../packages/terrain-view)
  does the same in TSL (`MeshStandardNodeMaterial.colorNode`): one repeating `texture()` per material times a linearly
  filtered R8 alpha texture, 32 repeats per block. Textures are the original PNGs under `base/data/terrains/` (INV-ASSETS-001).
- **Not done (`HYPOTHESIS` where noted).** No detail texture (`detailTexture = ~/data/terrains/detail1`), bump or lightmap
  (`world_1_sl.png` is probably the shadow lightmap: `HYPOTHESIS`), no empty squares, no LOD or the stock diagonal-flip rule per
  square. Texture V orientation is not compared with the original (`HYPOTHESIS`, looks plausible).
- **Browser oracle.** `bun run e2e/run.ts` in `packages/terrain-view` (agent-browser `--webgpu`, headed on a virtual display
  on Linux, three attempts with fresh sessions): backend `WebGPUBackend`, 577,832 non-sky pixels and 430 colours in a
  1280x720 frame, console and page errors empty. Screenshot: `work/t-014/world_1-webgpu.png` (git-ignored).

### `.mv` (answer to Q11, part 1; T-013)

`data/movies/*.mv`: 11 files, 167 to 445 bytes, written 2006-08 and 2007-03. A `.mv` is a **recorded path for one scripted
actor**: timed position and rotation keys plus timed script strings. `Movie::save` writes it from the `Actor`s that sit inside
a `Movie` object, and `Movie::addActor` reads it back when the actor is added. The decoder is
[`tooling/asset-headers/src/mv.ts`](../../tooling/asset-headers/src/mv.ts); `pnpm --filter @botzin/asset-headers start scan work/assets/data/movies --all` decodes all 11 to the last byte (oracle: PASS, `mv 11/11`).
Addresses are virtual addresses in `work/unpacked/botzin.patch.exe` (`bin:`), read with REA/Ghidra 12.1.2 and, where Ghidra did not
make a function, with `objdump -d` on the same file.

**File layout** (little-endian):

| Offset     | Type  | Field                                                                           |
| ---------- | ----- | ------------------------------------------------------------------------------- |
| 0          | `u32` | record count (1 in all 11 files)                                                |
| per record | `u32` | slot: the actor's index in its movie (`0` in ten files, `2` in `dirigible1.mv`) |
| +4         | `u32` | payload size in bytes                                                           |
| +8         | bytes | payload: a Torque `BitStream`, bits read least significant first                |

The old "header" words are exactly this: word 0 is the record count, word 1 the slot, word 2 the payload size. A reader
skips a record whose slot is not the actor's (`bin:0x499d74` compares, `bin:0x499dc7` seeks by `size`).

**Payload** (`Actor::readKeys`, `bin:0x4736a0`; writer `bin:0x472880`):

```text
u16  keyCount                       readInt(16)  bin:0x4736a0
repeat keyCount:
  u2   type                         readInt(2); 1 = transform key, 2 = script key   (factory bin:0x4713d0)
  u16  tick                         readInt(16)  base unpack bin:0x4712b0
  type 1 (vtable bin:0x720e3c, unpack bin:0x471320):
    f32 x 3   position              bin:0x4541f0, raw 32-bit floats
    f32 x 4   rotation x, y, z, w   bin:0x470da0, raw 32-bit floats (quaternion)
    u2        interpolation         readInt(2)
  type 2 (vtable bin:0x720ea0, unpack bin:0x4713a0):
    string    script                readString: flag, u8 length, then Huffman codes (flag 1) or raw bytes (flag 0)
zero bits up to the next byte boundary (writer: size = (bitPos + 7) >> 3, bin:0x4544c0, buffer zeroed first, bin:0x454540)
```

Evidence it is right: all 11 payloads end with fewer than 8 bits left and those bits are zero, the byte count equals
the size word, and `platform1.mv` (no strings) uses 1236 of 1240 bits. Strings decode to readable script such as
`$ThisActor.enableEmitter(0,true);`. `Movie::addActor` also fills the actor from the same bytes, so the slot match uses
`Actor+0x760`, the mission's `id` field (`id = "2"` for `dirigible1`, `script:base/data/missions/world_2.mis:915 "id"`).

- **The string codec is stock Torque.** `BitStream::readString` with `HuffmanProcessor` (stock `core/bitStream.cc`; stock
  `csm_charFreqs`). The frequency table sits at `bin:0x71f5d8` (file offset 3,271,128, 256 `u32`) and matches the stock 1.4
  table value for value (checked by comparison; nothing was copied). The decoder reads it from the unpacked executable
  (`--exe`, default `work/unpacked/botzin.patch.exe`) so no table is committed. The tree-building rule (leaf weight
  `freq + 1`, the two lightest merge, lower slot wins ties) is the stock one and is confirmed by the output being readable.
- **About `movie.cc`.** The only reference to the string `..\engine\game\movie.cc` (`bin:0x72608c`) is `bin:0x49a299`,
  inside `bin:0x49a260`: it stores a 64-bit value at `this+0x244`/`+0x248` and queues a 0x60-byte object (vtable
  `bin:0x721ae0`). It is not a `Movie` method (`Movie` fields sit at `+0x4c` to `+0x54`), and nothing ties it to `.mv`
  (`HYPOTHESIS`: it belongs to the AVI movie recording code, which shares the name); do not use that string to find `.mv` code. The `.mv` code was found from the `Movie` class name, the `.mv` data and the stream calls.
- **The reader.** `Movie::addActor` is `bin:0x499ca0` (decompiled; assembly confirms three reads per loop at
  `0x499d3d`, `0x499d59`, `0x499d6d`). It assigns the slot, calls `Actor::setPivot` (`bin:0x471a50` stores a 4x4 matrix at
  `Actor+0x79c`), opens `Movie+0x4c` (the `fileName` string id) with `ResourceManager::openStream`, reads `u32 count`, then per
  record `u32 slot`, `u32 size`; on a match it reads `size` bytes into a 8000-byte buffer, wraps them in a `BitStream`
  (`bin:0x455490`) and calls `Actor::readKeys` (`bin:0x4736a0`); other records are skipped by seeking. The function
  at `bin:0x471750` (an `Actor` method, probably `onAdd`) casts the actor's parent group (`Actor+0x14`) to `Movie`
  (`__RTDynamicCast` to the type descriptor at `bin:0x8f9b68`, whose name `.?AVMovie@@` is at `bin:0x8f9b70`; source type
  `.?AVSimGroup@@` at `bin:0x785710`), stores the result in `Actor+0x798` and, when it is not null, the slot returned by
  `addActor` in `Actor+0x760`. So a `Movie` is a `SimGroup` subclass (it walks its children as a `SimSet`, `bin:0x49a360`).
- **The writer.** `Movie::save` is `bin:0x49a360` (opens the file for writing, `bin:0x45b400`, writes the count of actors
  in the movie, then per actor `u32 id`, `u32 size`, bytes). `0x49a610` calls it. The `.mv` files are a game-editor
  artefact: nothing at run time writes them (`toggleMovieRecord`/`recordMovie` record AVI video, a separate feature).
- **Network sharing.** `Actor::packUpdate` (`bin:0x472ab0`) sends the same key list (`0x472880`) in a ghost update, and
  `Actor::unpackUpdate` (`bin:0x47400f` area) reads it with the same `readKeys`. That is why a recording is a bit-packed
  net-stream: the engine reuses its own network serialiser.

**What an actor does with the keys** (`Actor::advanceTime`, `bin:0x473790`; interpolation lookup `bin:0x4730a0`; key times
relink `bin:0x472d90`):

- Time unit. A key's `tick` is 32 ms: `0x472d90` stores `tick << 5` as the key's time in ms, and `advanceTime` adds
  `rate * 32.0` (double at `bin:0x721310` = 32.0) per tick. The actor's `length` field (`Actor+0x758`, mission
  `length = "1200"`) is the loop length in ticks: `length << 5` = 38,400 ms for the dirigible. The last transform key of nine of
  the 11 files is tick 1200; the three whale files end at tick 1471, 1471 and 1271 (their actors' lengths are in the missions).
- Position between two transform keys A (last key at or before the time) and B (next): `B.interpolation` selects the mode.
  0 = linear (`A + (B - A) * t`, `bin:0x4739dc`), 1 = Catmull-Rom spline through the previous, A, B and next keys
  (`bin:0x4738de`, helper `bin:0x408fda`). Rotation is interpolated between the two quaternions by a helper at `bin:0x40fa0b`
  (`HYPOTHESIS`: spherical). Values 2 and 3 skip the position code and do not occur in the files. Of the 11 files, 10 use only
  mode 1 (all key-to-key motion is a spline); `platform1.mv` also uses mode 0, which gives it the stop-and-go pattern: tick 0 to 22
  holds at y = -8.9, ticks 22 to 600 travel to y = -230.75, hold again to 622, then return by tick 1200.
- Looping. With `cyclic` (`Actor+0x75c`, mission `cyclic = "1"`) the time wraps at `length << 5` and the script cursor
  (`Actor+0x790`) resets to -1 (`bin:0x473d8e`); without it, the time clamps at the end (`HYPOTHESIS` for the exact
  comparison sense, from `bin:0x473d6a` to `0x473dc4`).
- Velocity. The actor also stores a velocity from the key delta (`bin:0x473aab` to `0x473b0f`) for the physics and net layers.
- Script keys. While playing forward, `advanceTime` finds the latest script key (`bin:0x40e3bd`), and if its tick is
  past the last one run (`Actor+0x790`) it sets `$ThisActor` to the actor's id (`bin:0x473cc2`: format `%d` at `bin:0x71cbc8`,
  name `$ThisActor` at `bin:0x72131c`) and evaluates the string with `Con::evaluate` (`bin:0x4020e0`). One key runs per
  advance, so the five script keys of `dirigible2.mv` at ticks 0 to 4 run on five consecutive ticks.
- World position. The keys are the actor's local transform; `Actor+0x79c` holds the Movie's pivot matrix (set by
  `Movie::setPivot`, `bin:0x49a660`, from the `MoviePivot` child), and the final transform is composed with it by a matrix
  multiply at `bin:0x473b6c` (`HYPOTHESIS`: world = pivot x key; the order was not checked).
- `Movie` fields in the missions are `fileName` and `autoPlay = "1"`; its children are one `MoviePivot` (position, rotation,
  scale) and one `Actor` whose `dataBlock` is the scripted shape (`DirigibleActorData`) with `id`, `length`, `cyclic`
  (`script:base/data/missions/world_1.mis:1055 "new Movie(dirigible2)"`). The field names `autoPlay`, `length` and `cyclic` appear
  in the executable only inside embedded missions (string search: `autoPlay` at `bin:0x78f2df`, `0x793377`, ... and `0x84973f`,
  all mission text), so where the engine registers them was not found (`HYPOTHESIS`: registered through a table that Ghidra
  did not mark as strings). The mapping to `Actor+0x758` (`length`), `Actor+0x75c` (`cyclic`) and `Actor+0x760` (`id`) rests on
  the values: slot 2 in `dirigible1.mv` matches `id = "2"`, and 1200 is both `length` and the last key tick.

**Verified in T-110** (`scene-objects.md`): the pivot order is `pivot * key` (`bin:0x473b6c`), rotation interpolation is the stock
`QuatF::interpolate` (spherical, `bin:0x5aa7b0`), and playback starts when `Movie::play` sets the actors' time scale to 1 from `onGameRunning`
(`script:base/server/fxdata.cs:2412 "Movie::play"`). The `HYPOTHESIS` labels above on those points are settled there.

**Decoded contents of the 11 files** (position in metres, ticks of 32 ms):

| File            | Slot | Transform keys | Script keys | Last tick | Script text (ticks)                                                                                    |
| --------------- | ---- | -------------- | ----------- | --------- | ------------------------------------------------------------------------------------------------------ |
| dirigible1      | 2    | 7              | 3           | 1200      | `enableEmitter(0,1,2,true)` (0, 2), `PlayAudio(0,SFX_Dirigible)` (1)                                   |
| dirigible2      | 0    | 9              | 5           | 1200      | `playThread(0, "ambient")` (0), `enableEmitter(2,1,0,true)` (1 to 3), `PlayAudio(0,SFX_Dirigible)` (4) |
| dirigible4 to 7 | 0    | 9              | 2           | 1200      | `enableEmitter(0,1,2,true)` (0), `PlayAudio(0,SFX_Dirigible)` (1)                                      |
| dirigible8      | 0    | 9              | 4           | 1200      | as dirigible4, plus two empty strings at ticks 303 and 469                                             |
| platform1       | 0    | 5              | 0           | 1200      | none; moves 222 m along -Y and back                                                                    |
| whale, whale1   | 0    | 12             | 1           | 1471      | `playThread(0, "ambient")`; `whale1` adds `PlayAudio(0,SFX_Whales)`                                    |
| whale2          | 0    | 12             | 1           | 1271      | `playThread(0, "ambient"); PlayAudio(0,SFX_Whales)`                                                    |

**For the MVP's ambient dirigible (`dirigible2.mv`, `world_1`):** 9 transform keys at ticks 0, 149, 300, 446, 600, 748, 900, 1048
and 1200 (38.4 s), all spline mode, first and last key identical (`(33.84, 146.34, 58.24)`, yaw quaternion `z = -0.497`,
`w = 0.868`) so the loop is seamless; height varies 46 to 60 m, small roll and pitch. The port plays it as: time `t` in ms,
`t mod 38,400`, find the surrounding keys, Catmull-Rom the position, slerp the rotation, compose with the pivot at
`(-16.4673, -312.932, 50.6788)` (`script:base/data/missions/world_1.mis:1058 "MoviePivot"`). Script keys at ticks 0 to 4
start the idle animation thread, three emitters and the engine sound (`SFX_Dirigible`); they run once at start and again after
each wrap (cursor reset). The decoder exports `decodeMv` (`MvTrack`, `MvKey`, `MS_PER_TICK`), so a loader needs no new parsing.
The `.mv` is a path, so it converts to a JSON track (position, quaternion, tick) rather than a glTF animation.

### `.fnf` (answer to Q11, part 2)

A Botzin-specific, **text** font definition read by `FUN_00467060` in `botzin.patch.exe` (decompiled with REA/Ghidra,
`ev_6b69e36e...`; it references `Not a FNF file` at `0x720708`, `Invalid version`, `%d %d %d %d %d` at `0x7206e0`,
`%d\t%d\t%d\t%d\t%d\t%d\t%d\t%d` at `0x7206c4`, `$GUI::fontCacheDirectory` and `%s/%s%03d.png`; an allocation in it is tagged `..\engine\dgl\gFont.cc` line 0x255).
It is a variant of stock `GFont` that builds the glyph table from this file plus glyph-sheet PNGs, and the engine can
convert it to a `.gft` (`convertFNF`, `%s/%s_%d.gft`).

```text
FNF\r\n                      magic ("Not a FNF file" otherwise)
1\r\n                        version (anything else: "Invalid version")
Pixel_EX_20\r\n              face name
13 1 32 57 20\r\n            glyph count, sheet count, first char, last char, height
32\t0\t0\t0\t4\t20\t0\t4     one row per glyph (tab-separated, 8 integers)
...
```

Field meaning, from the disassembly of `FUN_00467060` (`work/t-049/full.dis`, verified 2026-11-08):

| Field                            | Read at                                                                        | Goes to                                                                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header 1, glyph count            | `sscanf("%d %d %d %d %d")` `bin:0x467190`, local `0x1c`                        | size of the glyph table (`edi+0x18`, resized `bin:0x4671bb`) and the row loop bound (`bin:0x467278`)                                                |
| Header 2, sheet count            | local `0x30`                                                                   | `edi+0x8` (`bin:0x467291`); sheets `0..n-1` load as `%s/%s%03d.png` from `$GUI::fontCacheDirectory` (`bin:0x467320`)                                |
| Header 3, 4, first and last char | locals `0x38`, `0x3c`                                                          | not read by the loader (the remap comes from each row's char code)                                                                                  |
| Header 5, height                 | local `0x34`                                                                   | `edi+0x10`, the font height; `edi+0x14` (baseline) is set to 0 (`bin:0x4671ab`)                                                                     |
| Row 1, char code                 | `sscanf("%d\t%d\t%d\t%d\t%d\t%d\t%d\t%d")` `bin:0x46722c`, local `0x28`        | `remap[char] = row index` (`WORD [edi + char*2 + 0x24]`, `bin:0x467239`)                                                                            |
| Row 2 to 6                       | written straight into the 16-byte glyph record at `+0`, `+2`, `+3`, `+4`, `+5` | stock `CharInfo` layout: sheet (`bitmapIndex`), x, y, width, height on the sheet                                                                    |
| Row 7, left shift `s`            | local `0x2c`                                                                   | `xOrigin = -s` (`neg dl`, `bin:0x467242`); `yOrigin = 0` (`bin:0x46724a`)                                                                           |
| Row 8, advance `a`               | local `0x20`                                                                   | `xIncrement = a - s` (`bin:0x467255-0x46725d`); for char 32 (space) `xIncrement = a` and width and height are forced to 0 (`bin:0x467262-0x46726d`) |

So every glyph is a full-height cell (`height` = font height, `yOrigin` 0, baseline 0) placed at the pen position minus
`s`, and the pen moves by `a - s`. Example: `Impact_Bold_Italic_80` `A` is `65 1 157 162 45 80 1 33`: sheet 1, cell
(157,162) 45x80, drawn 1 px left of the pen, advance 32. `s` is 0 to 4 in the shipped files (non-zero only in
`Impact_Bold_Italic_80`: the italic overhang).

Sheets are `<cache>/<face><NNN>.png`, three digits, RGBA (`Impact_Bold_Italic_80000.png` to `...008.png` at 256x256,
`Pixel_EX_20000.png` at 128x128); colour is baked into the sheet (`Pixel_EX_Green_20` is the green copy). The engine
can also write a loaded `.fnf` out as a `.gft` (`convertFNF`, `%s/%s_%d.gft`). Shipped files: `Impact_Bold_Italic_80`
(127 glyphs, 9 sheets, chars 32 to 251, height 80), `Pixel_EX_20` and `Pixel_EX_Green_20` (13 glyphs, 1 sheet, chars
32 to 57: space, `+`, `-`, `0`-`9`, height 20). All three parse and their glyph count matches the header.

## Existing parsers surveyed

Searched 2026-10-30 (GitHub search and API, web search). No parser or three.js loader for DTS, DIF or TER exists on npm
or in a three.js package; the closest are listed.

| Project                                                                                                         | Formats                                                            | Language, licence, last push                                                             | Fit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Vanilagy/MarbleBlast](https://github.com/Vanilagy/MarbleBlast) `src/ts/parsing/`                               | DTS (v<19 through 24), IFL, MIS, DDS; DIF via `hx_dif.js`          | TypeScript, MIT, 2026-10-24                                                              | Best fit: browser TypeScript, same TGE lineage. DTS parser handles `readOldShape` (v18) and the v22 to v24 layouts we verified. **No external DSQ import** (grep finds none), which Botzin needs. DIF parsing is the Haxe output `hx_dif.js`, whose upstream has no licence file                                                                                                                                                                                                                                                        |
| [RandomityGuy/hxDIF](https://github.com/RandomityGuy/hxDIF)                                                     | DIF to many languages                                              | Haxe, no licence on GitHub, 2026-10-23                                                   | Unlicensed: read, do not copy, until the owner of the repo grants terms. `interiorVersion >= 14` branches show it targets newer DIFs; Botzin's is 44/0 like Marble Blast's. Full-DIF coverage not yet tested on Botzin's files                                                                                                                                                                                                                                                                                                          |
| [qoh/io_scene_dts](https://github.com/qoh/io_scene_dts)                                                         | DTS and DSQ import and export, TGE 1.0 to T3D versions             | Python (Blender), MIT, 2021-08-22                                                        | Usable for an offline route (Blender import, glTF export) and as a second format reference. Unmaintained since 2021, targets Blender 2.77                                                                                                                                                                                                                                                                                                                                                                                               |
| [OvanProger/torque_dts_dsq_importer_blender45](https://github.com/OvanProger/torque_dts_dsq_importer_blender45) | DTS, DSQ import                                                    | Python (Blender 4.5), no licence on GitHub, 2026-09-16                                   | Current Blender; unlicensed, use as a check only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [GarageGames/Torque3D](https://github.com/GarageGames/Torque3D)                                                 | DTS, DIF, TER, DSQ readers (C++)                                   | C++, MIT, 2022-04-03                                                                     | MIT, so its readers are licence-clean references for the engine side; T3D's shape code reads v24 files                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [HiGuyMB/DifViewer-JS](https://github.com/HiGuyMB/DifViewer-JS)                                                 | DIF viewer                                                         | JavaScript, no licence, 2017-08-04                                                       | Stale and unlicensed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Ultimate Unwrap3D DTS plugin, `vendor/Torque Engine DTS Unwrap parser/`                                         | DTS import v22 to 28 (and `.cdae` v31), DSQ import, DTS v24 export | Closed-source x86-64 DLL, built 2026-03-20 (PE timestamp), freeware, "personal use only" | Inspected statically on a copy, `work/t-004/unwrap-plugin/`: PE32+, MSVC 14, imports `KERNEL32`, `USER32`, `GDI32`, `COMDLG32`, `MSVCP140`; strings `Version not supported`, `Detail-1`, `Collision-%d`, `External sequences are not valid`, ZSTD and msgpack symbols. It is a plugin for a Windows GUI program we do not have, so it cannot be a pipeline step. Value is the version range: **22 to 28 covers all Botzin DTS except the v18 marker**, and its readme confirms DSQ-with-DTS import and collision meshes. Nothing copied |
| Marble Blast Gold tree, `vendor/Torque-Marble-Blast-Gold/`, `vendor/tge14/`                                     | all stock readers (C++)                                            | no licence stated; read-only                                                             | Primary reference for "is this stock?": the answer for DTS, DSQ, DIF, TER, GFT is yes. Copy nothing                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Licence consequence: Vanilagy's MIT code may be reused with attribution; the Haxe DIF code and the two other DIF/DTS
tools may be read but not copied. `tooling/asset-headers` is our own code written from the stock behaviour documented
above; it copies none of them.

## Renderer routes

INV-ASSETS-001 lets the renderer load an original directly if a loader works, and requires conversion to glTF,
WebP/AVIF or Ogg otherwise. The WASM engine may read originals for collision and terrain. These are recommendations
for the tasks that implement them; T-009 validates the DTS route.

| Format         | Route                                                                                                                 | Why                                                                                                                                                                                                                                                                                                                                  | Next task                                       |
| -------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| DTS + DSQ      | **Convert** to glTF (skinned mesh, one animation per DSQ sequence), build step; done by `tooling/dts-to-gltf` (T-011) | No three.js loader exists. Our parser verified the layout end to end; Vanilagy's MIT parser covers the DTS half. LODs map to separate nodes with extras; the v18 marker needs `readOldShape` or is dropped. A direct runtime loader stays possible (INV allows it), but conversion lets three.js use stock `GLTFLoader` and skinning | T-009 (spike), new task for the DSQ importer    |
| DIF            | **Convert** to glTF (static geometry; lightmaps as textures)                                                          | Static BSP geometry flattens well; needs a full DIF reader, written from stock behaviour since hxDIF is unlicensed. The engine WASM keeps the original DIF for collision                                                                                                                                                             | new task: full DIF parse (header verified here) |
| TER            | **Direct loader**, no conversion                                                                                      | 131 KB of `u16` heights plus per-material alpha maps map to a generated mesh and a splat shader; glTF has no terrain or alpha-map splat concept. The format is small and stock. WASM reads the same file for collision                                                                                                               | new task: TER loader                            |
| PNG, JPG       | **Convert** to WebP or AVIF (build step); originals load as-is meanwhile                                              | three.js loads PNG and JPG natively; INV prefers WebP/AVIF. 368 PNGs are 8-bit colormap, so check alpha and palette handling when converting                                                                                                                                                                                         | asset pipeline                                  |
| Ogg            | **As is**                                                                                                             | All 88 are Ogg Vorbis already, which is the preferred format                                                                                                                                                                                                                                                                         | none                                            |
| WAV            | **Convert** to Ogg                                                                                                    | Only 5 files                                                                                                                                                                                                                                                                                                                         | asset pipeline                                  |
| `.fnf` and GFT | **Direct loader**, or convert to an atlas JSON                                                                        | `.fnf` is a text glyph table plus sheet PNGs; trivial to read, and a canvas or MSDF font replaces GFT in the browser                                                                                                                                                                                                                 | GUI task                                        |
| `.mv`          | **Convert to a JSON track**                                                                                           | Decoded (T-013): a timed position and rotation path plus script strings for one actor; the runtime plays it with spline interpolation and the actor's `length`/`cyclic`                                                                                                                                                              | loader reads `decodeMv`                         |
| DML, IFL       | **Direct**, tiny text parsers                                                                                         | Lists of material or frame names                                                                                                                                                                                                                                                                                                     | with the material loader                        |

## DTS and DSQ to `.glb` converter (T-011)

Tool: [`tooling/dts-to-gltf`](../../tooling/index.md#dts-to-gltf). Result of the oracle (`verify`, 2026-10-30):

```text
PASS 121/121 glb validated with 0 errors (0 warnings), node/mesh counts equal for 120, 817 sequence durations equal, dsq applied 352/352, 0 failures
```

121 `.glb` files, 25 MB, under `work/converted/` (mirrors `work/assets/`).

### Facing and texture V (T-041, 2026-10-30)

The first converter (T-011) turned roots by -90 degrees about X, which sends Torque +Y to glTF -Z: every model faced away from
glTF's front. Owner report: `view=front` showed the bot's back, and textures looked wrong.

**Forward axis, with evidence** (stock TGE 1.4 in `vendor/tge14/$HWNDPARENT/engine/`):

- `game/player.cc:1449-1451`: the move vector is `zRot` column 0 times `move->x` plus column 1 times `move->y`. Column 0 is
  right, column 1 is forward, and `zRot.set(EulerF(0, 0, mRot.z))` (`player.cc:1439`) makes Z the yaw axis, so Z is up.
- `game/player.cc:2270` and `Point3F rot(0,0,-mAtan(-vec.x,vec.y))`: the heading is the atan of column 1's x over y.
- `game/shapeBase.cc:1131`: the AI query's `orientation` is the `eye` node's transform column 1, so the eye node looks along its
  local +Y. `shapeBase.cc:261` finds the node named `eye`.
- Botzin's own data agrees (`pnpm exec bun` over `work/assets`, default pose, node offset from the root node in Torque space): all
  23 `Eye` nodes in 12 player shapes and the missile sit in front of the root: `bot01` `(0, +0.352, +0.826)`, `bot12`
  `(0, +0.308, +0.966)`, `botg2_02` `(0, +0.841, +0.884)`; their local +Y axis is the view direction, for example `bot01`
  `(0.02, 0.98, -0.18)`, tilted slightly down. The third-person `Cam` node in `player_view.dts` sits behind and above:
  `bot06` `(0, -2.06, +2.77)`, `bot07` `(0, -2.35, +2.85)`, which is the chase camera. The `Cam` nodes in `player.dts` sit
  0.24 m in front of the root, so `Cam` alone is not a facing marker; `verify` checks `Eye`.

**Mapping.** glTF faces +Z, +Y up, right-handed, so a model's own right is -X. `(x, y, z) -> (-x, z, y)` sends forward +Y to +Z,
up +Z to +Y and right +X to -X. Its determinant is +1 (a rotation, not a mirror), so triangle winding, normals and the
Hamilton products in the animation tracks need no change. `verify` now checks, for every `.glb`: each DTS root node's world
matrix is orthonormal with determinant +1, and each `Eye` node's local +Y maps to +Z (cosine at least 0.9) with its offset from
the root at +Z and +Y.

**Texture V.** Stock `TSMesh::assemble` reads `tverts` raw (`ts/tsMesh.cc:2904`) and `render` hands them to
`glTexCoordPointer` unchanged (`tsMesh.cc:177`). `GBitmap` is top-down: the PNG reader fills row `i` from `getAddress(0, i)`
(`dgl/bitmapPng.cc:256`), the BMP reader flips the bottom-up file ("our data is top-down", `dgl/bitmapBmp.cc:101,129`), and
`gTexManager.cc:750` uploads `getBits(i)` with `glTexImage2D` with no flip. OpenGL's first uploaded row is `t = 0`, so Torque
`v = 0` is the top row. glTF's `v = 0` is also the top row (origin top-left), so the right rule is `v' = v`; the T-011 `1 - v`
was the bug. Botzin's binary was not consulted: its textures are the same PNG/JPEG files and the visible result (chest
lettering reads upright, `work/t-041/spike-front.png`) agrees. Test: `uv.test.ts` checks that the glTF `TEXCOORD_0` equals the DTS tvert
and that the converted WebP, sampled at 40 vertices' UVs counting rows from the top, equals the source PNG texel.

Captures for the independent review (clause 4): `work/t-041/original-bot01-front.png` (the original's lobby object view of
`Bot01Shape`, Wine and Xvfb, `-mase none`, OFFLINE button; the view sways, so frame 6 of 12 was chosen as the most frontal, all
frames in `work/t-041/wine/seq/`), `work/t-041/original-lobby-full.png` (same frame, uncropped), `work/t-041/spike-front.png` and
`spike-side.png` (T-009 viewer, `?model=data/shapes/player/bot01/player_view.glb&view=front&t=0`, agent-browser 0.41.0 headed on
Xvfb with Chrome 156; the original shows `player_view.dts`). The original's pose is its idle animation, the spike's is the
`root` clip at t = 0.

### Bot01 collar black region (T-043, 2026-10-30)

The flat black area inside bot01's shoulder collar (`work/t-041/spike-side.png`) is **in the texture, not a converter fault**.
Evidence:

- `player.glb` has one material `player` (DTS flags 67 = `sWrap | tWrap | NeverEnvMap`; not translucent, additive or
  self-illuminated), one skinned mesh per detail level (largest `Detail145`, 1124 triangles), no double-sided flag exists in
  stock `TSMaterialList`.
- Back faces are not involved: with `debug=face` (back faces magenta) nothing is magenta in the side or back view, and
  `cull=double` renders identically (`work/t-043/face-side.png`, `double-side.png`). Only 4 of 1124 triangles disagree between winding and
  vertex normals (`work/t-043/dump-black-tris.mts`).
- The collar samples near-black texels: with `debug=black` (texels with R+G+B < 0.06 magenta) the collar interior turns
  magenta (`work/t-043/black-side.png`). `work/assets/data/shapes/player/bot01/player.png` has a solid black swatch at
  x 0..60, y 265..325 (1097 of 1200 texels in x 0..59, y 280..299 are black; `work/t-043/crop2.png`), which the DTS UVs of the
  collar and of the vent bars use. The converted WebP equals the source PNG (`uv.test.ts`).
- The original shows the same black crescent: `work/t-041/wine/seq/f0.png`, `f3.png`, `c0.png` (Wine, lobby object view,
  `player_view.dts`) at the left shoulder, and only when the sway turns the figure so the collar interior is visible.
  Spike views at the same yaw (`work/t-043/compare-original-vs-spike.png`, `compare-3q.png`) show it on the same shoulder. No
  new Wine capture was needed.

Result: no converter change. The viewer (`work/t-009/src/main.ts`) gained debug switches `view=back|front-right|front-left|
front-left-wide`, `cull=double` and `debug=face|black|uvbox`. Capture script: `work/t-043/run.sh` (Xvfb `:77`,
`DISPLAY=:77 AGENT_BROWSER_ARGS=--ozone-platform=x11`; on a Wayland desktop Chrome gets no WebGPU adapter).

### Options compared (checked 2026-10-30)

| Option                                                                                 | Licence, last release  | Result                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Vanilagy/MarbleBlast](https://github.com/Vanilagy/MarbleBlast) `dts_parser.ts`        | MIT, pushed 2026-10-24 | Run on our files (copy kept in `work/t-011/ref/`): parses the v18 marker (2 nodes, 1 object, 1 mesh, 6 vertices, same as ours) but throws in `assembleShape` on the first skin mesh of `bot01/player.dts` (skin meshes that share a parent), has no external DSQ import and writes no glTF. Used only as a cross-check; **no code reused, so no attribution is owed** |
| [qoh/io_scene_dts](https://github.com/qoh/io_scene_dts) (Blender add-on)               | MIT, 2021-08-22        | Needs Blender 2.77 and a GUI session; no headless Blender on this machine, so not run. Kept as a format reference. Route is Blender import then glTF export, which cannot be one repeatable CLI step here                                                                                                                                                             |
| [OvanProger importer](https://github.com/OvanProger/torque_dts_dsq_importer_blender45) | none on GitHub         | Not usable (unlicensed, Blender)                                                                                                                                                                                                                                                                                                                                      |
| [@gltf-transform/core](https://gltf-transform.dev) 4.5.1                               | MIT, 2026-09           | **Used** to write the glTF (accessors, skins, animations, extensions). Pure JavaScript, all platforms                                                                                                                                                                                                                                                                 |
| [gltf-validator](https://www.npmjs.com/package/gltf-validator) 2.0.0-dev.3.10          | Apache-2.0, 2024-10    | **Used** by `verify`. Supports `EXT_texture_webp`; does not know `EXT_texture_avif` (reports it as unsupported and cannot check the image)                                                                                                                                                                                                                            |
| [sharp](https://sharp.pixelplumbing.com) 0.35.5                                        | Apache-2.0             | **Used** for WebP and AVIF. Prebuilt binaries for Windows, Linux and macOS (INV-PLATFORM-005); the one platform-specific dependency                                                                                                                                                                                                                                   |
| `../odinlite-game` exporter                                                            | own                    | Approach copied, no code: deterministic output, lossless WebP for lossless sources, one GLB per asset                                                                                                                                                                                                                                                                 |

Choice: our own reader, written from the stock behaviour in `vendor/tge14/.../engine/ts/` (`tsShape.cc` `assembleShape`,
`tsMesh.cc` `assemble`, `tsShapeOldRead.cc` `importSequences` and `readOldShape`, `tsAnimate.cc`, `tsThread.cc`), with
gltf-transform as the writer. Nothing was copied from any source.

### What the reader established

- **The memory buffer holds three parallel streams** (32-bit words `[0, start16)`, 16-bit `[start16, start8)`, bytes), each
  with its own cursor, and every section ends with a guard value that increments in all three. All 120 DTS files at v19+
  pass every guard, which confirms the layout end to end (it is stronger evidence than header-only parsing). The 8-bit and
  16-bit guards wrap (`debris_player.dts` reaches 256).
- **Skin meshes chain through `parentMesh`** (`bot01/player.dts`: the 8 LODs of `bodymesh` are meshes 16..23, each the
  child of the previous). A child stores its counts but none of the arrays: vertices, tex-coords, normals and all skin
  arrays are the parent's. 22 bones, up to 2 influences per vertex in that file; no file exceeds 4.
- **Rotations**: `Quat16` is four `S16` divided by `0x7FFF`; the usable rotation is its **conjugate** (Vanilagy's note says the
  same). Bone transforms are row-major 4x4 with column-vector maths. Verified numerically: at the default pose
  `sum(w * nodeWorld * initialTransform * v)` reproduces every bind vertex of `bot01/player.dts` and
  `drones_g2/repairdrone.dts` with 0.0000 deviation; with raw (unconjugated) quaternions it deviates by 2.17. The same check
  runs on the finished glTF in `shape.test.ts`.
- **Winding**: Torque triangles are clockwise. 139135 of 141682 triangles in the corpus have `cross(b-a, c-a)` against the
  stored normal. The converter swaps two corners per triangle. Strips and fans are unwound exactly as stock
  `convertToTris` does (both as alternating strips, degenerate triangles dropped).
- **Axes and texture V (T-041 corrected both).** Torque is right-handed, +X right, +Y forward, +Z up. The root nodes (parent
  -1) carry the rotation `(x, y, z) -> (-x, z, y)` (180 degrees about `(0, 1, 1)/sqrt(2)`, quaternion `[0, sqrt(1/2), sqrt(1/2), 0]`,
  determinant +1), baked into their TRS and animation tracks; every other node keeps its Torque values, so a model faces glTF +Z
  with +Y up. Skinned meshes sit at the scene root with an identity transform; their vertices and inverse bind matrices stay
  in Torque space, because `jointWorld * inverseBind` then carries the root rotation. **Texture V is not flipped**: glTF's `v = 0`
  is the top row, and so is Torque's (see the T-041 subsection below).
- **Zero-length normals** exist (16 files failed the validator on them in the first run; the validator rejects them as `ACCESSOR_VECTOR3_NON_UNIT`). They take the
  area-weighted normal of their faces, or +Z.
- **DSQ to DTS matching** follows stock `importSequences`: a DSQ applies to a shape only if every DSQ node name exists in
  it (case-insensitive; the n-th duplicate name maps to the n-th node). In each player folder all DSQs match both
  `player.dts` and `player_view.dts` and none match `debris*.dts`, so a DSQ appears in two glb files. 352 of 352 DSQ files
  are applied.
- **Data order in a DSQ**: a sequence's n-th animated node takes the n-th set of keyframes in _ascending shape node
  index_ after the node-name remap (`animateNodes`), not in DSQ order. The two orders differ only where a DSQ lists
  `Mount1` before `Mount2` and the shape has `Mount2` first (for example `bot10/player_back.dsq` against `bot10/player.dts`):
  8 membership sets across the 681 DSQ and DTS pairs. The converter keeps the stock behaviour, so what is exported is what
  the original game showed.
- **Key times**: a one-shot sequence of `n` keys spans `[0, duration]` inclusive, a cyclic one `[0, duration)`
  (`TSThread::selectKeyframes`). Cyclic sequences get a closing copy of key 0 at `duration` so the glTF animation lasts
  exactly the sequence's duration. Stock interpolates rotations with a normalised lerp, glTF `LINEAR` is slerp (tiny difference).
- **Sequences glTF cannot express**: object visibility becomes a stepped scale channel (0 or 1) on the object's mesh nodes
  (exact fractions in `extras.dts.visibility`); a sequence that animates only texture frames (`weapons/wall/wall.dts`
  `ambient`) keeps its duration through a constant translation on node 0 (`extras.dts.carrier`); `Blend` sequences keep
  their stored deltas and are flagged `extras.dts.blend` (glTF has no additive animation; stock post-multiplies them onto
  the node's local transform); arbitrary-scale tracks are skipped (none exist). Ground transforms and triggers are
  copied into the animation's extras unchanged.
- **Two textures do not exist** in the install: `skins\base.lmale` (`bot02/debris_player.dts`) and `dualcannon`
  (`lightdualcannon/projectile.dts`). Their materials are exported without a texture and listed in the convert output.
- **Counts**: 121 DTS; DTS meshes include null meshes (type 4, 14 of the 24 in `bot01/player.dts`), which have no glTF
  form. `extras.botzin.dts.nullMeshes` records them, so `glTF meshes + nullMeshes` equals the `meshes` count that
  `@botzin/asset-headers` prints. Every DTS node is a glTF node with `extras.dtsNode`; mesh holders are extra nodes
  (one per object and detail level, `extras.dtsDetail`, `dtsDetailSize`, `role` = `visual`, `collision` or `los`). LODs and
  collision hulls are all kept; a viewer should filter on `extras.role` and `dtsDetailSize`.
- **The v18 marker** (`markers/octahedron.dts`) is read by a port of `readOldShape` that rewrites it into the v19 stream layout
  (guards pass). `@botzin/asset-headers` does not parse v18 bodies, so the oracle cannot compare its counts; Vanilagy's
  parser independently gives 2 nodes, 1 mesh, 6 vertices, equal to ours. Versions below 17, skin or sorted meshes in old
  files and decal meshes are reported as unsupported (none in the corpus).

### Reproduce

```text
pnpm --filter @botzin/dts-to-gltf start convert work/assets
pnpm --filter @botzin/dts-to-gltf start verify work/assets
```

## How to reproduce

```text
mkdir -p work/assets && cp -a "vendor/Botzin!!!/drive_c/Program Files (x86)/Green Land Studios/BOTZIN/base/." work/assets/
pnpm --filter @botzin/asset-headers start scan work/assets --all
pnpm --filter @botzin/asset-headers start file work/assets/data/missions/world_1.ter
```

## Renders in WebGPU (T-009 spike, 2026-10-30)

The converted `bot12/player.glb` loads with the stock three.js `GLTFLoader` (three 0.187) into
`WebGPURenderer` from `three/webgpu` (`forceWebGL: false`; the backend is `WebGPUBackend`), with node-material and TSL materials, and
the `root` clip plays. Counts match the DTS and DSQ headers (`@botzin/asset-headers`): 30 nodes, 8 meshes, 16.7 s. Mixed notes:

- LODs and collision hulls are all in the glb, so a viewer filters on `extras.role` and `extras.dtsDetailSize` (the spike shows the
  `visual` mesh of size 145). All 8 meshes share one skin (19 joints).
- Chrome's `--headless` cannot present WebGPU on this Linux machine (Vulkan surface), so automated runs use a windowed Chrome on Xvfb
  and read pixels back through a render target. The visual match with the original is an owner check; the original could not be shown
  with bot12 without a MASE session (T-010).
- Evidence and how to rerun: the T-009 task file, `node work/t-009/oracle.mjs` (scratch, git-ignored).

## MVP asset pack (T-060, 2026-10-30)

Tool: [`tooling/asset-pack`](../../tooling/index.md#asset-pack) (Rust). Roots: the mission `world_1`, the datablocks `Bot01Shape` and
`SingleCannon` (the MVP of [`game-rules.md`](game-rules.md#mvp-content)). Result of `pnpm --filter @botzin/asset-pack start`:

```text
PASS asset-pack: 85 assets (animation 27, image 24, list 1, movie 1, shape 19, sound 12, terrain 1): 43 converted, 12 copied, 27 merged into glTF, 2 read directly, 0 waiting (none), 1 absent from the install, 0 missing; 34 TSStatic objects match the content pack
```

Every asset is listed with the line that names it, for example
`script:base/server/weapons/singlecannon.cs:85 "~/data/shapes/weapons/singlecannon/projectile.dts"`; `asset-pack list` prints all
85 with the chain of datablocks they were reached through (`SingleCannon > SingleCannonImage > SingleCannonProjectile > ...`).
Outputs are under `work/converted/` (git-ignored, [release asset staging](../specs/release/versions.md#static-release-staging)), and each passed its check: 19 `.glb` (container structure,
every embedded WebP decodes, and `dts-to-gltf verify` with the Khronos validator PASS per directory), 23 WebP images decoded again and compared with the source (22 lossless, every visible
pixel equal; `detail1.jpg` lossy at 42.7 dB), 12 Ogg files decoded to the end, `sky_day.json` (the `.dml` manifest), and `world_1.ter` parsed to the last byte.

### Constructor names (T-067)

`dts-to-gltf convert` reads every `datablock TSShapeConstructor` under `--scripts` (default `work/scripts/decompiled`, 11 blocks, all `player.cs`) and, for a shape
whose `baseShape` resolves to the DTS being converted, gives each listed DSQ's sequence the name written after the path. Stock behaviour
(`vendor/tge14/$HWNDPARENT/engine/ts/tsShapeConstruct.cc:78-99`, not copied): `importSequences` on the file, then `shape->sequences.last().nameIndex` is set to the new
name; the text after the first space or tab is the name. So the rename applies to the last sequence a DSQ adds (every Botzin DSQ adds one). Botzin's constructor syntax
is identical (`script:base/data/shapes/player/bot01/player.cs:4 "./player_look.dsq look"`); that its engine renames the same way is `HYPOTHESIS`, supported by the
three differing names matching the DSQs' own (`shotlook` to `look`, `sideL` to `strafeL`, `sideR` to `strafeR`), which is what a rename would produce.

- Paths resolve as `./x` against the script's directory, then `base/` is the asset root (`work/assets/data/...`), compared ignoring case.
- A DSQ the constructor does not list (`die*`, `head*`, `player_view.dsq`) keeps its own name and is still applied, so `verify`'s DSQ coverage holds.
- The glTF `extras.botzin.sequences` entry of a renamed sequence also carries `dsqName`, the name inside the DSQ.
- Result for `Bot01Shape`: `look` 0.967 s, `strafeL` and `strafeR` 0.833 s, equal to their DSQs; 27/27 constructor sequences renamed on every one of the 11 player shapes
  (25/25 for `botg2_01`, `botg2_02`); `dts-to-gltf verify` PASS, `asset-pack` PASS with 27 `animation ... present` and 0 `has no animation`.

### What the MVP names

- **Mission `world_1`** (`script:base/data/missions/world_1.mis:22 "~/data/skies/sky_day.dml"`): the sky material list (five sky faces and one cloud
  layer; `cloud1` is listed twice), the terrain (`script:base/data/missions/world_1.mis:64 "./world_1.ter"`) with its three materials `stone`, `sand`, `dirty`
  (read from the `.ter` itself) and the detail texture, the water texture `water2`, the foliage texture `foliage3`, the sun flare `corona`, the
  mission-area texture `wire`, the background track `world_1.ogg`, the 34 `TSStatic` objects (six distinct shapes: `woodbridge` 9,
  `woodbridge2` 7, `alientree` 6, `ribon` 6, `moai` 5, `skull` 1), the `dirigible` actor and the `outdoor` flash shape through their datablocks
  in `script:base/server/fxdata.cs:69 "~/data/shapes/scene/dirigible.dts"`, the spawn marker `octahedron` (`SpawnSphereMarker`,
  `script:base/server/editor.cs:28 "~/data/shapes/markers/octahedron.dts"`), and the five loop sounds of its `AudioEmitter` profiles.
- **`Bot01Shape`**: `player.dts` and the 27 `.dsq` files its `TSShapeConstructor` names
  (`script:base/data/shapes/player/bot01/player.cs:4 "./player_look.dsq look"`), the footstep, splash and footprint effects, and the explosion
  debris and sounds of `DefaultShape`.
- **`SingleCannon`**: `weapon.dts`, `projectile.dts`, `debris.dts`, the explosion shape `shockwave.dts`, its particle textures, and the firing,
  explosion and pickup sounds.
- The walk follows datablock names, parents and the functions of a datablock's namespaces, so it over-approximates: the two drone shapes
  (`script:base/server/player.cs:737 "~/data/shapes/weapons/drones/repairdrone.dts"`, a `DefaultShape` property) and the `DoubleDamage` pack
  (named in `Armor::Damage`) are in the list although the MVP never spawns them. They are cited, so they can be dropped.

### Findings

- **`.dsq` names.** The `TSShapeConstructor` renames sequences (`script:base/data/shapes/player/bot01/player.cs:7 "./player_sideL.dsq strafeL"`), and the DSQ's own
  names differ for three of the 27: `player_look.dsq` holds `shotlook`, `player_sidel.dsq` `sideL`, `player_sider.dsq` `sideR`. Since T-067 `dts-to-gltf` applies the
  constructor names (see [Constructor names (T-067)](#constructor-names-t-067)); before it, `look`, `strafeL` and `strafeR` had no glTF animation of that name. The glTF
  carries 33 animations, six more than the constructor names: the three `die*` DSQs, `head` and `headside`, and `player_view.dsq` (its `root` is a second animation named `root`).
- **One absent file.** The water's `envMapTexture = "fps/data/skies/sunset_0007"` (`script:base/data/missions/world_1.mis:893 "fps/data/skies/sunset_0007"`)
  is outside `base/` and has no counterpart in the install. The tool counts it as `absent`, not missing; whether the original draws the water without
  it is `HYPOTHESIS` (stock `WaterBlock` leaves a failed texture load null).
- **`detail1`.** Both `detail1.jpg` and `detail1.png` exist; the engine tries `.jpg` first (`vendor/tge14/$HWNDPARENT/engine/dgl/gTexManager.cc:74`), so the
  terrain's detail texture is the JPEG.
- **Case.** The install was written for a case-insensitive file system: `./player_sideL.dsq` is the file `player_sidel.dsq`, `weapon_pickup.ogg` is `Weapon_pickup.ogg`.
  Anything that reads script paths on Linux or macOS must match ignoring case.
- **No DIF.** `world_1` has no interior; the interiors (`data/interiors`) belong to other maps (`InteriorInstance` appears in `metalworld_2.mis`, `world_2.mis` and `deadcolony.mis`, 0 times in `world_1.mis`), so nothing in the pack waits on T-012. The tool still marks a DIF as
  waiting on T-012. The one movie, `dirigible2.mv` (`script:base/data/missions/world_1.mis:1056 "base/data/movies/dirigible2.mv"`), is decoded by T-013 (see the `.mv` section); since T-070 the pack counts it as read directly: it runs `asset-headers file` (`decodeMv`) on it and reports `decoded to the last byte, 9 transform keys, 5 script keys, 38400 ms`, and fails if the decoder rejects the file. It can be converted to a JSON track.
- **Sounds.** All 12 are Ogg Vorbis already, so they are copied; no WAV is named. Encoder comparison (libwebp, `image-webp`, `avifenc`; ffmpeg libvorbis and libopus)
  and the choice are in [`tooling/asset-pack/README.md`](../../tooling/asset-pack/README.md#encoder-choice).
- **Decoding ffmpeg's Vorbis.** `lewton`'s `OggStreamReader` panics on overflow in a debug build (`inside_ogg.rs:200`, `*absgp += ...` when a page has no granule
  position), so `check::decode_ogg` reads packets with `ogg` and decodes them with `lewton::audio` itself. ffmpeg's libvorbis writes a last granule up to one
  block (512 samples seen) past what the decoder returns, so the length check allows one block either way.
