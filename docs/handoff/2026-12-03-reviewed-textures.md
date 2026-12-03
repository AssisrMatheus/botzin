# Reviewed world textures

T-550 adds a persisted Texture quality setting that streams changes into a running match. Classic uses original art. Low, Medium, High and Ultra use the reviewed variants available for each asset. The first frame waits for its world and roster. Weapon effects and footprints begin fetching after scene readiness. Inventory and mission art load on demand.

The [recipe manifest](../upscaling/reviewed-textures.jsonl) records all 1,183 decisions in SQLite row order. Each entry carries the selected export path, recipe ID and SHA-256. The [review archive](../upscaling/index.md) retains the selected PNGs. The machine also keeps the full results directory and the baked files under the integration checkout’s ignored `work/converted/` tree.

The [release procedure](../architecture/cloudflare.md#reviewed-texture-pack) publishes the locally exported files directly to the standalone game content origin. The [texture quality spec](../modern-rendering/quality-tiers.md#texture-quality) describes the player setting.

The bake covers all 352 reviewed world textures, including 217 image slots across 125 textured models. The release audit verified all 966 distinct reviewed outputs against the archive and staged site. A real NVIDIA Ampere browser match kept drawing for 113 frames with two replacements held. Across 296 replacements there were zero stale swaps, including when leaving a scene with requests in flight.

The largest reviewed file is the High building D model (21.17 MiB), including 18 textures and about 3 MiB of geometry and metadata. The largest individual reviewed runtime texture is 4.78 MiB. On the selected 2048 × 2048 oldpaint1 wall, direct Ultra encoding produced a 4.76 MiB mipmapped KTX2 at 43.53 dB RGB PSNR against the reviewed master. Squoosh WebP quality 99 produced a 2.48 MiB browser image. Encoding that image with the same UASTC settings produced a 4.73 MiB KTX2 at 41.37 dB. The bake uses the reviewed master directly.

The renderer now has independent internal switches for generated normal, roughness and height maps, all off by default.
Developers can select learned or Sobel normals through the same debug registry. The
[material map lever contract](../specs/game/engine/scene-levers.md#generated-material-maps) describes the settings.

All 352 world sources have four generated companion PNGs: NormalV3, Sobel normal, roughness and height. The exporter records every source path and hash without reading review-board PBR choices. The game keeps the two normal methods independently addressable. The portable [recipes](../upscaling/reviewed-material-maps.jsonl) and [release inputs](../architecture/cloudflare.md#generated-material-map-pack) reproduce the pack from the original exports.

The follow-up HUD pack includes the turn and damage font imagery, radar and compass, aiming reticles and selected weapon art. All 528 nearest-neighbor review decisions mean Classic at every texture quality. Of those, 28 are world textures. For models with mixed choices the bake preserves each affected image’s encoded Classic bytes. The weapon atlas has 58 reviewed states and 19 states that continue to use Classic. The sky and effect assets include 55 sky inputs, 24 particle inputs, 16 FX inputs and nine environment inputs. The generated Space World starfield has no standalone reviewed star texture.

On the RTX 3070, a Classic lightning strike fetched no frames. A High strike requested the authored three-frame sequence and drew 478 segments. Switching from Classic to High while aiming kept all seven trajectory dots visible. The release staging audit matched all 4,128 optional KTX2 files to their local bake and confirmed that the offline download excludes the generated maps and their index.

Both world_1 (Classic quality) and Dead Colony (High) passed all 46 material-map GPU checks. Packing the enabled terrain maps into an array keeps the combined shader within the WebGPU sampler limit. The debug registry also exposes bump scale, normal strength, baked relief and specular gain for in-game evaluation.

With real-time lighting and High shadows, the terrain's roughness contribution uses the shadowed direct sun and clears when disabled. The RTX 3070 check passed six assertions. Shape maps follow the source texture's UV channel, repeat, offset and rotation.

The production content pipeline now follows the OdinLite exporter. Run `export-cdn` on the asset workstation, upload its output unchanged, then publish the shell with its content pin. The dedicated read-only origin at `https://assets.assisr.com/botzin/` serves dated asset bundles, sim payloads, hash-addressed validation documents and the offline inventory from `server:~/dev/botzin-assets/`. GitHub Actions and Cloudflare deploy the app shell and Worker code. Legacy game-file URLs redirect to the origin. The separate private recovery directory lives outside the web root.

A fresh released shell also revealed the offline client was starting its full download automatically. A first visit now loads the shell and requested game content. An explicit offline download resumes after interruption. The rebuilt shell reached a playable world_1 match on the RTX 3070 via the real HTTPS origin, with no game payload requests to the shell host.

The production CDN now serves the workstation’s R2 export at the existing public paths. The local publisher retains immutable asset versions. Clients and simulations pin the version they use; shell publication reuses that pin. Workers Static Assets served the migration snapshot before the R2 cutover. See the [upload procedure](../../tooling/index.md#export-the-game-content-cdn).

The workstation uploaded and verified 14,644 objects in the private R2 bucket. Both R2 public access paths are disabled. The CDN Worker admitted production game requests and refused missing and foreign browser origins on a warm cache. The RTX 3070 loaded a production match from R2. The offline worker verifies the full download against the pinned release and can reuse previously requested optional material maps offline.

The production offline install verified 3,937 files (1,479,184,879 bytes) and started a solo match after a cold offline browser restart. A separate Chromium upgrade check reproduced four redundant CDN reads for an unchanged asset version. Sharing verified content by asset version reduced those reads to zero, including one previously enabled optional normal map.
