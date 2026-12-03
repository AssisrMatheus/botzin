# Reviewed world textures

T-550 adds a persisted Texture quality setting that streams changes into a running match. Classic uses original art. Low, Medium, High and Ultra use the reviewed variants available for each asset. The first frame waits for its world and roster. Weapon effects and footprints begin fetching after scene readiness. Inventory and mission art load on demand.

The [recipe manifest](../upscaling/reviewed-textures.jsonl) records all 1,183 decisions in SQLite row order. Each entry carries the selected export path, recipe ID and SHA-256. The [review archive](../upscaling/index.md) retains the selected PNGs. The machine also keeps the full results directory and the baked files under the integration checkout’s ignored `work/converted/` tree.

The [release procedure](../architecture/cloudflare.md#reviewed-texture-pack) pins a private binary pack alongside the recipes. The [texture quality spec](../modern-rendering/quality-tiers.md#texture-quality) describes the player setting.

The bake covers all 352 reviewed world textures, including 217 image slots across 125 textured models. The release audit verified all 966 distinct reviewed outputs against the archive and staged site. A real NVIDIA Ampere browser match kept drawing for 113 frames with two replacements held. Across 296 replacements there were zero stale swaps, including when leaving a scene with requests in flight.

The largest reviewed file is the High building D model (21.17 MiB), including 18 textures and about 3 MiB of geometry and metadata. The largest individual reviewed runtime texture is 4.78 MiB. On the selected 2048 × 2048 oldpaint1 wall, direct Ultra encoding produced a 4.76 MiB mipmapped KTX2 at 43.53 dB RGB PSNR against the reviewed master. Squoosh WebP quality 99 produced a 2.48 MiB browser image. Encoding that image with the same UASTC settings produced a 4.73 MiB KTX2 at 41.37 dB. The bake uses the reviewed master directly.
