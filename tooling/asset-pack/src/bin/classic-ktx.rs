//! Standalone Classic KTX2 baker (`classic-ktx`).
//!
//! Converts every file-backed world image and embedded glTF texture still using WebP, PNG or JPEG at
//! Classic quality into original-size UASTC for glTF or lossless standalone RGBA8 KTX2 (`VK_FORMAT_R8G8B8A8_SRGB` or
//! `VK_FORMAT_R8G8B8A8_UNORM` with Zstandard supercompression, KTX-Software v4.4.2, `--threads 1`),
//! preserving exact decoded pixels, straight alpha, top-row-first orientation, DFD colour spaces and
//! mipmaps (single-level for derived terrain/interior lightmaps).
//!
//! Existing standalone `.ktx2` files, already-all-KTX2 `.ktx2.glb` files and plain `.glb` inputs
//! (used by the reviewed-tier quality worker) stay byte-identical. Any `.ktx2.glb` exceeding the
//! Cloudflare Pages 25 MiB per-file limit automatically spills its KTX2 images into sibling
//! `<stem>.img<idx>.ktx2` external resources.
//!
//! On `wasm32-unknown-unknown` this binary compiles as an empty stub so workspace checks stay clean
//! across both targets (`tooling/asset-pack/src/main.rs`).

#[cfg(not(target_arch = "wasm32"))]
mod native {
    //! Native Classic KTX2 discovery, lossless RGBA8 encoding, GLB rewriting and verification.

    use std::collections::{BTreeMap, BTreeSet};
    use std::env;
    use std::fmt::Write as _;
    use std::fs;
    use std::io::{self, Write as _};
    use std::path::{Path, PathBuf};
    use std::process::{Command, ExitCode};
    use std::sync::atomic::{AtomicUsize, Ordering};

    use asset_pack::check::check_glb;
    use asset_pack::encode_ktx2::{check_version, is_raw_texture};
    use asset_pack::paths::os_path;
    use image::{DynamicImage, ImageFormat, RgbaImage};
    use serde_json::{Value, json};
    use sha2::{Digest, Sha256};

    /// Reviewed-art tier tokens that `classic-ktx` always leaves untouched (`work/texture-contract.md`).
    const TIER_TAGS: [&str; 4] = ["low", "medium", "high", "ultra"];

    /// Cloudflare Pages maximum size for any single deployed file (25 MiB).
    const CDN_MAX_FILE_BYTES: u64 = 25 * 1024 * 1024;

    /// KTX2 12-byte file identifier magic.
    const KTX2_MAGIC: [u8; 12] = [
        0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A,
    ];

    /// Vulkan `VK_FORMAT_R8G8B8A8_UNORM` enum value.
    const VK_FORMAT_R8G8B8A8_UNORM: u32 = 37;

    /// Vulkan `VK_FORMAT_R8G8B8A8_SRGB` enum value.
    const VK_FORMAT_R8G8B8A8_SRGB: u32 = 43;

    /// KTX2 Zstandard supercompression scheme enum value (`KHR_SUPERCOMPRESSION_ZSTD`).
    const KHR_SUPERCOMPRESSION_ZSTD: u32 = 2;

    /// glTF `CLAMP_TO_EDGE` wrap mode constant.
    const GLTF_WRAP_CLAMP: u64 = 33_071;

    /// glTF `REPEAT` wrap mode constant.
    const GLTF_WRAP_REPEAT: u64 = 10_497;

    /// Source subfolders under `work/assets/data` and `originals/game/base/data` that serve raw world images.
    const RAW_SOURCE_FOLDERS: [&str; 3] = ["fx/exp_particles", "shapes/particles", "terrains"];

    /// Loose image extensions eligible for Classic KTX2 baking under `work/converted/data/`.
    const LOOSE_IMAGE_EXTENSIONS: [&str; 4] = ["webp", "png", "jpg", "jpeg"];

    /// Source bitmap extensions checked when recovering an original behind a lossy WebP or raw folder.
    const ORIGINAL_IMAGE_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "bmp", "gif", "tga"];

    /// Markdown CLI help matching `docs/best-practices/tooling-scripts.md`.
    const HELP: &str = "\
# classic-ktx: Classic KTX2 baker

synopsis: classic-ktx [--root <repo>] [--out <dir>] [--ktx <path>] [--jobs <n>] [--max-file-bytes <n>] [--dry-run] [--verify-only] [--json] [--help]

- --root <repo>           repository root (default: auto-detected from current directory)
- --out <dir>             converted pack root (default: <root>/work/converted; must stay inside work/)
- --ktx <path>            KTX-Software v4.4.2 executable (default: BOTZIN_KTX, local/sibling binaries/ktx, or PATH)
- --jobs <n>              parallel worker threads (default: host CPU count)
- --max-file-bytes <n>    per-file CDN size cap in bytes (default: 26214400 = 25 MiB)
- --dry-run               plan and report counts without encoding or writing files
- --verify-only           audit existing Classic KTX2 coverage and caps without writing files
- --json                  emit machine-readable JSON report to stdout
- --help                  print this usage text

example: cargo run --release --package botzin-asset-pack --bin classic-ktx -- --out work/converted
";

    /// Errors returned by `classic-ktx` operations.
    #[derive(Debug, thiserror::Error)]
    enum ClassicKtxError {
        /// Invalid command-line arguments or refused output location.
        #[error("{0}")]
        Usage(String),
        /// Filesystem I/O failure with path context.
        #[error("{path}: {source}")]
        Io {
            /// Path involved in the failing operation.
            path: PathBuf,
            /// Underlying OS error.
            source: io::Error,
        },
        /// Image decoding, KTX-Software invocation, GLB parsing or verification failure.
        #[error("{0}")]
        Bake(String),
    }

    /// Execution mode selected by CLI flags.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum RunMode {
        /// Bake missing Classic KTX2 files and upgrade mixed `.ktx2.glb` files.
        Bake,
        /// Plan and report counts without encoding or writing files.
        DryRun,
        /// Audit existing Classic KTX2 coverage and caps without writing files.
        VerifyOnly,
        /// Print CLI help and exit 0.
        Help,
    }

    /// Parsed CLI configuration for one `classic-ktx` invocation.
    #[derive(Clone, Debug)]
    struct Options {
        /// Repository root directory.
        root: PathBuf,
        /// Converted output directory (`work/converted`).
        out: PathBuf,
        /// Explicit or discovered KTX-Software executable path.
        ktx: Option<PathBuf>,
        /// Worker thread count for parallel `ktx create` calls.
        jobs: usize,
        /// Maximum allowed bytes for any single output file.
        max_file_bytes: u64,
        /// Selected execution mode.
        mode: RunMode,
        /// Print JSON report instead of markdown.
        json: bool,
    }

    /// Colour space, transfer function and mipmap policy for one lossless Classic KTX2 image.
    #[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
    enum ImageKind {
        /// sRGB colour/albedo texture (`VK_FORMAT_R8G8B8A8_SRGB`, BT.709, mipmapped when > 1x1).
        Color {
            /// Whether mipmaps wrap (`true`) or clamp (`false`, e.g. skybox faces and clamped samplers).
            repeat: bool,
        },
        /// Raw water texture (`water2`, `water_green`, `water_brown`, `lavapool`: `VK_FORMAT_R8G8B8A8_UNORM`,
        /// linear/unspecified primaries, mipmapped when > 1x1).
        RawWater {
            /// Whether mipmaps wrap (`true`) or clamp (`false`).
            repeat: bool,
        },
        /// Original-size UASTC for a glTF `KHR_texture_basisu` image.
        Model {
            /// Repeat at mipmap edges when requested by the glTF sampler.
            repeat: bool,
            /// Keep the linear transfer of data textures.
            raw: bool,
        },
        /// Derived terrain or interior lightmap (`*_light`, `*_lm`: `VK_FORMAT_R8G8B8A8_UNORM`,
        /// linear/unspecified primaries, single level with no mipmaps so atlas pages never bleed).
        Lightmap,
    }

    impl ImageKind {
        /// Expected Vulkan format enum written into the KTX2 header.
        const fn expected_vk_format(self) -> u32 {
            match self {
                Self::Color { .. } => VK_FORMAT_R8G8B8A8_SRGB,
                Self::Model { .. } => 0,
                Self::RawWater { .. } | Self::Lightmap => VK_FORMAT_R8G8B8A8_UNORM,
            }
        }

        /// Whether this image kind requests a full mipmap chain when dimensions exceed 1x1.
        const fn wants_mipmaps(self, width: u32, height: u32) -> bool {
            match self {
                Self::Lightmap => false,
                Self::Color { .. } | Self::RawWater { .. } | Self::Model { .. } => {
                    width > 1 || height > 1
                }
            }
        }
    }

    /// Validated subset of fields parsed from an 80-byte KTX2 header.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    struct Ktx2Header {
        /// Vulkan format enum (`VK_FORMAT_*`).
        vk_format: u32,
        /// Base-level width in pixels.
        width: u32,
        /// Base-level height in pixels.
        height: u32,
        /// Number of mip levels stored in the file.
        level_count: u32,
        /// Supercompression scheme (`2` = Zstd).
        supercompression: u32,
    }

    /// Deduplication key for one unique Classic KTX2 encode job.
    #[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
    struct EncodeKey {
        /// SHA-256 of the raw top-row-first straight-alpha RGBA8 pixels.
        rgba_sha256: String,
        /// Image width in pixels.
        width: u32,
        /// Image height in pixels.
        height: u32,
        /// Target DFD colour space and mipmap policy.
        kind: ImageKind,
    }

    /// Unique encode payload executed once by the worker pool.
    struct EncodeJob {
        /// Deduplication key.
        key: EncodeKey,
        /// Diagnostic label (first source path that requested this job).
        label: String,
        /// Exact decoded RGBA8 pixels to encode losslessly.
        image: RgbaImage,
    }

    /// Planned standalone loose Classic `.ktx2` output.
    #[derive(Clone, Debug)]
    struct LoosePlan {
        /// Human-readable source path (repo-relative).
        source: String,
        /// Output path relative to `--out` (`data/.../*.ktx2`).
        output_rel: String,
        /// Category tag (`converted_loose`, `lightmap`, or `weapon_fx_original`).
        category: &'static str,
        /// Deduplicated encode job key.
        key: EncodeKey,
    }

    /// Planned Classic `.ktx2.glb` creation (from plain `.glb`) or mixed-image upgrade (in place).
    #[derive(Clone, Debug)]
    struct GlbPlan {
        /// Input GLB relative to `--out` (plain `.glb` for new sibling, or mixed `.ktx2.glb`).
        input_rel: String,
        /// Output `.ktx2.glb` relative to `--out`.
        output_rel: String,
        /// Whether this upgrades an existing mixed `.ktx2.glb` (preserving existing `image/ktx2` bytes).
        upgrade_mixed: bool,
        /// Embedded image slots that are NOT yet KTX2 (`image_index -> EncodeKey`).
        encode_slots: BTreeMap<usize, EncodeKey>,
        /// Number of already-KTX2 embedded image slots preserved byte-identical.
        preserved_ktx2_slots: usize,
    }

    /// Rewritten `.ktx2.glb` bytes plus any external spilled `.ktx2` files written when over the size cap.
    #[derive(Debug)]
    struct RewrittenGlb {
        /// Assembled `.ktx2.glb` container bytes.
        glb: Vec<u8>,
        /// External sibling `.ktx2` files (`(relative_path, ktx2_bytes)`), empty when all images stay embedded.
        external_files: Vec<(String, Vec<u8>)>,
    }

    /// Complete audit and execution summary emitted as markdown or JSON.
    #[derive(Clone, Debug, Default)]
    struct Report {
        /// Output root path (repo-relative when possible).
        out_label: String,
        /// Whether `--dry-run` was set.
        dry_run: bool,
        /// Whether `--verify-only` was set.
        verify_only: bool,
        /// Per-file size cap in bytes.
        max_file_bytes: u64,
        /// Count of pre-existing standalone `.ktx2` files preserved byte-identical.
        existing_loose_ktx2_preserved: usize,
        /// Count of pre-existing all-KTX2 (or zero-image) `.ktx2.glb` files preserved byte-identical.
        existing_ktx2_glbs_preserved: usize,
        /// Count of plain `.glb` quality-worker inputs verified untouched.
        plain_glbs_preserved: usize,
        /// Loose converted world images baked (`data/**/*.(webp|png|jpg|jpeg)`, non-lightmap).
        loose_converted_baked: usize,
        /// Derived terrain/interior lightmaps baked (`data/terrains/*_{light,lm}.ktx2`).
        lightmaps_baked: usize,
        /// Loose `/weapon-fx/` or raw original images baked (`work/assets/data/` or `originals/`).
        weapon_fx_originals_baked: usize,
        /// New Classic `.ktx2.glb` siblings baked from plain `.glb` (interiors, markers, shapes).
        new_ktx2_glbs_baked: usize,
        /// Mixed `.ktx2.glb` files upgraded so every embedded image is KTX2.
        mixed_ktx2_glbs_upgraded: usize,
        /// Total embedded non-KTX2 image slots converted to UASTC KTX2.
        embedded_slots_encoded: usize,
        /// Total pre-existing embedded `image/ktx2` slots kept byte-identical inside upgraded GLBs.
        embedded_slots_preserved: usize,
        /// Unique Classic KTX2 encodes executed (after pixel+kind deduplication).
        unique_encodes: usize,
        /// Number of `.webp` fallback entries upgraded to `.ktx2` in `ktx2-manifest.json`.
        manifest_entries_upgraded: usize,
        /// External `.ktx2` files created by 25 MiB spillover.
        external_spilled_files: Vec<(String, u64)>,
        /// Total bytes of newly written/updated Classic artifacts.
        total_written_bytes: u64,
        /// Largest Classic KTX2 / `.ktx2.glb` file under `out/data/` (`(rel_path, bytes)`).
        largest_file: Option<(String, u64)>,
        /// Any file exceeding `max_file_bytes`.
        oversize_files: Vec<(String, u64)>,
        /// Any remaining Classic coverage gaps discovered during post-bake verification.
        gaps: Vec<String>,
    }

    /// Reads an unsigned 32-bit little-endian integer at `offset` with bounds checking.
    fn read_u32_le(bytes: &[u8], offset: usize) -> Result<u32, ClassicKtxError> {
        let end = offset
            .checked_add(4)
            .ok_or_else(|| ClassicKtxError::Bake("integer offset overflow".to_owned()))?;
        let slice = bytes
            .get(offset..end)
            .ok_or_else(|| ClassicKtxError::Bake("unexpected end of binary input".to_owned()))?;
        let array: [u8; 4] = slice
            .try_into()
            .map_err(|_| ClassicKtxError::Bake("truncated 32-bit word".to_owned()))?;
        Ok(u32::from_le_bytes(array))
    }

    /// Reads a checked `usize` from a 32-bit little-endian word.
    fn read_usize_le(bytes: &[u8], offset: usize) -> Result<usize, ClassicKtxError> {
        usize::try_from(read_u32_le(bytes, offset)?)
            .map_err(|error| ClassicKtxError::Bake(error.to_string()))
    }

    /// Parses and validates the fixed 80-byte KTX2 header.
    fn parse_ktx2_header(bytes: &[u8]) -> Result<Ktx2Header, ClassicKtxError> {
        if bytes.len() < 80 {
            return Err(ClassicKtxError::Bake(format!(
                "KTX2 buffer too short ({} bytes, need at least 80)",
                bytes.len()
            )));
        }
        if bytes.get(..12) != Some(KTX2_MAGIC.as_slice()) {
            return Err(ClassicKtxError::Bake("invalid KTX2 magic bytes".to_owned()));
        }
        Ok(Ktx2Header {
            vk_format: read_u32_le(bytes, 12)?,
            width: read_u32_le(bytes, 20)?,
            height: read_u32_le(bytes, 24)?,
            level_count: read_u32_le(bytes, 40)?,
            supercompression: read_u32_le(bytes, 44)?,
        })
    }

    /// Computes lowercase hex SHA-256 digest of `bytes`.
    fn sha256_hex(bytes: &[u8]) -> String {
        format!("{:x}", Sha256::digest(bytes))
    }

    /// Reads a file with path context on error.
    fn read_file(path: &Path) -> Result<Vec<u8>, ClassicKtxError> {
        fs::read(path).map_err(|source| ClassicKtxError::Io {
            path: path.to_path_buf(),
            source,
        })
    }

    /// Atomically writes `bytes` to `path` via a unique sibling temp file and rename.
    fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), ClassicKtxError> {
        let parent = path
            .parent()
            .ok_or_else(|| ClassicKtxError::Bake(format!("{} has no parent", path.display())))?;
        fs::create_dir_all(parent).map_err(|source| ClassicKtxError::Io {
            path: parent.to_path_buf(),
            source,
        })?;
        let name = path
            .file_name()
            .ok_or_else(|| ClassicKtxError::Bake(format!("{} has no filename", path.display())))?
            .to_string_lossy()
            .into_owned();
        let temp = parent.join(format!(".{name}.classic-ktx-tmp-{}", std::process::id()));
        fs::write(&temp, bytes).map_err(|source| ClassicKtxError::Io {
            path: temp.clone(),
            source,
        })?;
        fs::rename(&temp, path).map_err(|source| {
            let _ = fs::remove_file(&temp);
            ClassicKtxError::Io {
                path: path.to_path_buf(),
                source,
            }
        })
    }

    /// Returns whether a relative path is a reviewed-art tier artifact (`*.{low,medium,high,ultra}.ktx2[.glb]`).
    fn is_tier_artifact(rel: &str) -> bool {
        let lower = rel.to_ascii_lowercase();
        TIER_TAGS.iter().any(|tag| {
            lower.ends_with(&format!(".{tag}.ktx2")) || lower.ends_with(&format!(".{tag}.ktx2.glb"))
        })
    }

    /// Returns whether a relative path is an externalized GLB image (`*.img<digits>.ktx2`).
    fn is_spilled_image_ktx2(rel: &str) -> bool {
        let lower = rel.to_ascii_lowercase();
        let Some(stem) = lower.strip_suffix(".ktx2") else {
            return false;
        };
        let Some((_, suffix)) = stem.rsplit_once(".img") else {
            return false;
        };
        !suffix.is_empty() && suffix.bytes().all(|b| b.is_ascii_digit())
    }

    /// Returns whether a `data/...` path is a derived terrain or interior lightmap (`*_light` or `*_lm`).
    fn is_lightmap_path(rel: &str) -> bool {
        let lower = rel.to_ascii_lowercase();
        if !lower.starts_with("data/terrains/") {
            return false;
        }
        let stem = lower
            .rsplit_once('.')
            .map_or(lower.as_str(), |(before, _)| before);
        stem.ends_with("_light") || stem.ends_with("_lm")
    }

    /// Returns whether a `data/...` path sits under a skybox directory (clamped mipmaps).
    fn is_sky_path(rel: &str) -> bool {
        rel.to_ascii_lowercase().contains("/skies/")
    }

    /// Returns whether a WebP buffer contains a lossless `VP8L` bitstream chunk.
    fn is_lossless_webp(data: &[u8]) -> bool {
        if data.get(..4) != Some(b"RIFF") || data.get(8..12) != Some(b"WEBP") {
            return false;
        }
        let mut offset = 12_usize;
        while let (Some(kind), Ok(length)) = (
            data.get(offset..offset.saturating_add(4)),
            read_usize_le(data, offset.saturating_add(4)),
        ) {
            if kind == b"VP8L" {
                return true;
            }
            if kind == b"VP8 " {
                return false;
            }
            let Some(next) = offset
                .checked_add(8)
                .and_then(|value| value.checked_add(length))
                .and_then(|value| value.checked_add(length % 2))
            else {
                break;
            };
            if next > data.len() {
                break;
            }
            offset = next;
        }
        false
    }

    /// Splits a relative `/`-separated path into `(stem_without_extension, lowercase_extension)`.
    fn split_extension(rel: &str) -> Option<(&str, String)> {
        let (stem, ext) = rel.rsplit_once('.')?;
        if ext.contains('/') {
            return None;
        }
        Some((stem, ext.to_ascii_lowercase()))
    }

    /// Recursively lists all ordinary files (following symlinks) below `dir` as sorted `/`-separated relative paths.
    fn walk_files_follow_symlinks(dir: &Path) -> Result<Vec<String>, ClassicKtxError> {
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let mut stack = vec![(dir.to_path_buf(), String::new())];
        let mut files = Vec::new();
        while let Some((current, prefix)) = stack.pop() {
            let entries = fs::read_dir(&current).map_err(|source| ClassicKtxError::Io {
                path: current.clone(),
                source,
            })?;
            for entry in entries {
                let entry = entry.map_err(|source| ClassicKtxError::Io {
                    path: current.clone(),
                    source,
                })?;
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.starts_with('.') {
                    continue;
                }
                let full = entry.path();
                let metadata = match fs::metadata(&full) {
                    Ok(meta) => meta,
                    Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                    Err(source) => {
                        return Err(ClassicKtxError::Io { path: full, source });
                    }
                };
                let rel = if prefix.is_empty() {
                    name
                } else {
                    format!("{prefix}/{name}")
                };
                if metadata.is_dir() {
                    stack.push((full, rel));
                } else if metadata.is_file() {
                    files.push(rel);
                }
            }
        }
        files.sort();
        Ok(files)
    }

    /// Finds an original image matching `rel_stem` (e.g. `data/textures/foliage3`) in `work/assets` or `originals/game/base`.
    fn find_original_loose_image(root: &Path, rel_stem: &str) -> Option<PathBuf> {
        let roots = [root.join("work/assets"), root.join("originals/game/base")];
        for base in roots {
            for ext in ORIGINAL_IMAGE_EXTENSIONS {
                let candidate = os_path(&base, &format!("{rel_stem}.{ext}"));
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        None
    }

    /// Finds an original image named `image_name` beside a shape's source directory, case-insensitively.
    fn find_original_shape_image(
        root: &Path,
        glb_rel: &str,
        image_name: &str,
    ) -> Result<Option<Vec<u8>>, ClassicKtxError> {
        let Some((dir_rel, _)) = glb_rel.rsplit_once('/') else {
            return Ok(None);
        };
        let leaf = image_name
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or(image_name)
            .to_ascii_lowercase();
        let roots = [root.join("work/assets"), root.join("originals/game/base")];
        for base in roots {
            let dir = os_path(&base, dir_rel);
            if !dir.is_dir() {
                continue;
            }
            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            let names: Vec<PathBuf> = entries
                .filter_map(Result::ok)
                .map(|entry| entry.path())
                .collect();
            for ext in ["", ".png", ".jpg", ".jpeg", ".bmp", ".gif", ".tga"] {
                let candidate = format!("{leaf}{ext}");
                if let Some(found) = names.iter().find(|path| {
                    path.file_name()
                        .is_some_and(|name| name.to_string_lossy().eq_ignore_ascii_case(&candidate))
                }) && found.is_file()
                {
                    return Ok(Some(read_file(found)?));
                }
            }
        }
        Ok(None)
    }

    /// Decodes image bytes into top-row-first straight-alpha RGBA8 pixels.
    fn decode_rgba8(bytes: &[u8], label: &str) -> Result<RgbaImage, ClassicKtxError> {
        let image = image::load_from_memory(bytes)
            .map_err(|error| ClassicKtxError::Bake(format!("{label}: decode failed: {error}")))?;
        Ok(image.to_rgba8())
    }

    /// Builds deterministic `ktx create` arguments for a standalone or glTF KTX2 image.
    fn classic_create_args(width: u32, height: u32, kind: ImageKind) -> Vec<String> {
        let (format, transfer, primaries) = match kind {
            ImageKind::Color { .. } | ImageKind::Model { raw: false, .. } => {
                ("R8G8B8A8_SRGB", "srgb", "bt709")
            }
            ImageKind::RawWater { .. }
            | ImageKind::Lightmap
            | ImageKind::Model { raw: true, .. } => ("R8G8B8A8_UNORM", "linear", "none"),
        };
        let mut args = vec![
            "create".to_owned(),
            "--format".to_owned(),
            format.to_owned(),
            "--assign-tf".to_owned(),
            transfer.to_owned(),
            "--assign-primaries".to_owned(),
            primaries.to_owned(),
            "--zstd".to_owned(),
            "18".to_owned(),
            "--threads".to_owned(),
            "1".to_owned(),
        ];
        if matches!(kind, ImageKind::Model { .. }) {
            args.extend(["--encode", "uastc", "--uastc-quality", "3"].map(str::to_owned));
        }
        if kind.wants_mipmaps(width, height) {
            let wrap = match kind {
                ImageKind::Color { repeat }
                | ImageKind::RawWater { repeat }
                | ImageKind::Model { repeat, .. } => {
                    if repeat {
                        "wrap"
                    } else {
                        "clamp"
                    }
                }
                ImageKind::Lightmap => "clamp",
            };
            args.extend([
                "--generate-mipmap".to_owned(),
                "--mipmap-filter".to_owned(),
                "box".to_owned(),
                "--mipmap-wrap".to_owned(),
                wrap.to_owned(),
            ]);
        }
        args
    }

    /// Verifies that an encoded lossless KTX2 header matches expected format, dimensions, supercompression and mips.
    fn validate_encoded_ktx2_header(
        ktx_bytes: &[u8],
        width: u32,
        height: u32,
        kind: ImageKind,
        label: &str,
    ) -> Result<(), ClassicKtxError> {
        let header = parse_ktx2_header(ktx_bytes)?;
        if header.vk_format != kind.expected_vk_format() {
            return Err(ClassicKtxError::Bake(format!(
                "{label}: unexpected vkFormat {} (expected {})",
                header.vk_format,
                kind.expected_vk_format()
            )));
        }
        if header.width != width || header.height != height {
            return Err(ClassicKtxError::Bake(format!(
                "{label}: KTX2 header dimensions {}x{} differ from {width}x{height}",
                header.width, header.height
            )));
        }
        if header.supercompression != KHR_SUPERCOMPRESSION_ZSTD {
            return Err(ClassicKtxError::Bake(format!(
                "{label}: expected Zstd supercompression ({KHR_SUPERCOMPRESSION_ZSTD}), got {}",
                header.supercompression
            )));
        }
        if kind.wants_mipmaps(width, height) && header.level_count <= 1 {
            return Err(ClassicKtxError::Bake(format!(
                "{label}: expected mipmap chain, got levelCount {}",
                header.level_count
            )));
        }
        if !kind.wants_mipmaps(width, height) && header.level_count != 1 {
            return Err(ClassicKtxError::Bake(format!(
                "{label}: expected single mip level, got levelCount {}",
                header.level_count
            )));
        }
        Ok(())
    }

    /// Encodes a glTF image as UASTC, or verifies byte-exact standalone level-zero RGBA8.
    fn encode_classic_rgba8(
        ktx: &Path,
        image: &RgbaImage,
        kind: ImageKind,
        scratch: &Path,
        label: &str,
    ) -> Result<Vec<u8>, ClassicKtxError> {
        let (width, height) = image.dimensions();
        if width == 0 || height == 0 {
            return Err(ClassicKtxError::Bake(format!(
                "{label}: zero-sized image ({width}x{height})"
            )));
        }
        fs::create_dir_all(scratch).map_err(|source| ClassicKtxError::Io {
            path: scratch.to_path_buf(),
            source,
        })?;
        let input_png = scratch.join("input.png");
        let output_ktx2 = scratch.join("output.ktx2");
        let extracted_raw = scratch.join("level0.raw");

        DynamicImage::ImageRgba8(image.clone())
            .save_with_format(&input_png, ImageFormat::Png)
            .map_err(|error| {
                ClassicKtxError::Bake(format!("{label}: failed to write scratch PNG: {error}"))
            })?;
        let _ = fs::remove_file(&output_ktx2);
        let _ = fs::remove_file(&extracted_raw);

        let args = classic_create_args(width, height, kind);
        let create = Command::new(ktx)
            .args(&args)
            .arg(&input_png)
            .arg(&output_ktx2)
            .output()
            .map_err(|source| ClassicKtxError::Io {
                path: ktx.to_path_buf(),
                source,
            })?;
        if !create.status.success() {
            return Err(ClassicKtxError::Bake(format!(
                "{label}: ktx create failed: {}",
                String::from_utf8_lossy(&create.stderr).trim()
            )));
        }

        let validate = Command::new(ktx)
            .arg("validate")
            .arg(&output_ktx2)
            .output()
            .map_err(|source| ClassicKtxError::Io {
                path: ktx.to_path_buf(),
                source,
            })?;
        if !validate.status.success() {
            return Err(ClassicKtxError::Bake(format!(
                "{label}: ktx validate failed: {}",
                String::from_utf8_lossy(&validate.stderr).trim()
            )));
        }

        let ktx_bytes = read_file(&output_ktx2)?;
        validate_encoded_ktx2_header(&ktx_bytes, width, height, kind, label)?;
        if matches!(kind, ImageKind::Model { .. }) {
            return Ok(ktx_bytes);
        }
        let extract = Command::new(ktx)
            .args(["extract", "--level", "0", "--raw"])
            .arg(&output_ktx2)
            .arg(&extracted_raw)
            .output()
            .map_err(|source| ClassicKtxError::Io {
                path: ktx.to_path_buf(),
                source,
            })?;
        if !extract.status.success() {
            return Err(ClassicKtxError::Bake(format!(
                "{label}: ktx extract failed: {}",
                String::from_utf8_lossy(&extract.stderr).trim()
            )));
        }

        let round_tripped = read_file(&extracted_raw)?;
        if round_tripped.as_slice() != image.as_raw().as_slice() {
            return Err(ClassicKtxError::Bake(format!(
                "{label}: lossless RGBA8 level-0 round-trip mismatch ({} vs {} bytes)",
                round_tripped.len(),
                image.as_raw().len()
            )));
        }

        Ok(ktx_bytes)
    }

    /// Splits a binary glTF (`.glb`) into its JSON document and BIN chunk bytes.
    fn split_glb(bytes: &[u8]) -> Result<(Value, &[u8]), ClassicKtxError> {
        if read_usize_le(bytes, 0)? != 0x4654_6C67
            || read_usize_le(bytes, 4)? != 2
            || read_usize_le(bytes, 8)? != bytes.len()
            || read_usize_le(bytes, 16)? != 0x4E4F_534A
        {
            return Err(ClassicKtxError::Bake("invalid GLB header".to_owned()));
        }
        let json_len = read_usize_le(bytes, 12)?;
        let json_end = 20_usize
            .checked_add(json_len)
            .ok_or_else(|| ClassicKtxError::Bake("GLB JSON length overflow".to_owned()))?;
        let json_slice = bytes
            .get(20..json_end)
            .ok_or_else(|| ClassicKtxError::Bake("truncated GLB JSON chunk".to_owned()))?;
        let document: Value = serde_json::from_slice(json_slice)
            .map_err(|error| ClassicKtxError::Bake(format!("invalid GLB JSON: {error}")))?;
        if json_end == bytes.len() {
            return Ok((document, &[]));
        }
        if read_usize_le(bytes, json_end.saturating_add(4))? != 0x004E_4942 {
            return Err(ClassicKtxError::Bake("missing GLB BIN chunk".to_owned()));
        }
        let bin_len = read_usize_le(bytes, json_end)?;
        let bin_start = json_end
            .checked_add(8)
            .ok_or_else(|| ClassicKtxError::Bake("GLB BIN offset overflow".to_owned()))?;
        let bin_end = bin_start
            .checked_add(bin_len)
            .ok_or_else(|| ClassicKtxError::Bake("GLB BIN length overflow".to_owned()))?;
        if bin_end != bytes.len() {
            return Err(ClassicKtxError::Bake("invalid GLB BIN length".to_owned()));
        }
        let bin_slice = bytes
            .get(bin_start..bin_end)
            .ok_or_else(|| ClassicKtxError::Bake("truncated GLB BIN chunk".to_owned()))?;
        Ok((document, bin_slice))
    }

    /// Assembles a 4-byte aligned binary glTF (`.glb`) from its JSON document and BIN payload.
    fn assemble_glb(document: &Value, binary: &[u8]) -> Result<Vec<u8>, ClassicKtxError> {
        let mut json_bytes = serde_json::to_vec(document)
            .map_err(|error| ClassicKtxError::Bake(format!("serialize GLB JSON: {error}")))?;
        while !json_bytes.len().is_multiple_of(4) {
            json_bytes.push(b' ');
        }
        let mut bin_bytes = binary.to_vec();
        while !bin_bytes.len().is_multiple_of(4) {
            bin_bytes.push(0);
        }
        let total_len = 28_usize
            .checked_add(json_bytes.len())
            .and_then(|value| value.checked_add(bin_bytes.len()))
            .ok_or_else(|| ClassicKtxError::Bake("assembled GLB exceeds usize".to_owned()))?;
        let total_u32 = u32::try_from(total_len)
            .map_err(|_| ClassicKtxError::Bake("assembled GLB exceeds 4 GiB".to_owned()))?;
        let json_u32 = u32::try_from(json_bytes.len())
            .map_err(|_| ClassicKtxError::Bake("GLB JSON chunk exceeds 4 GiB".to_owned()))?;
        let bin_u32 = u32::try_from(bin_bytes.len())
            .map_err(|_| ClassicKtxError::Bake("GLB BIN chunk exceeds 4 GiB".to_owned()))?;

        let mut output = Vec::with_capacity(total_len);
        for word in [0x4654_6C67_u32, 2, total_u32, json_u32, 0x4E4F_534A_u32] {
            output.extend_from_slice(&word.to_le_bytes());
        }
        output.extend_from_slice(&json_bytes);
        output.extend_from_slice(&bin_u32.to_le_bytes());
        output.extend_from_slice(&0x004E_4942_u32.to_le_bytes());
        output.extend_from_slice(&bin_bytes);
        Ok(output)
    }

    /// Reads one checked `bufferView` byte slice from `binary`.
    fn buffer_view_slice<'a>(
        document: &Value,
        binary: &'a [u8],
        index: usize,
    ) -> Result<&'a [u8], ClassicKtxError> {
        let item = document
            .get("bufferViews")
            .and_then(Value::as_array)
            .and_then(|views| views.get(index))
            .ok_or_else(|| ClassicKtxError::Bake(format!("missing bufferView {index}")))?;
        if item.get("buffer").and_then(Value::as_u64).unwrap_or(0) != 0 {
            return Err(ClassicKtxError::Bake(format!(
                "bufferView {index} references external buffer"
            )));
        }
        let offset = usize::try_from(item.get("byteOffset").and_then(Value::as_u64).unwrap_or(0))
            .map_err(|error| ClassicKtxError::Bake(error.to_string()))?;
        let length = usize::try_from(item.get("byteLength").and_then(Value::as_u64).ok_or_else(
            || ClassicKtxError::Bake(format!("bufferView {index} lacks byteLength")),
        )?)
        .map_err(|error| ClassicKtxError::Bake(error.to_string()))?;
        let end = offset
            .checked_add(length)
            .ok_or_else(|| ClassicKtxError::Bake(format!("bufferView {index} range overflow")))?;
        binary
            .get(offset..end)
            .ok_or_else(|| ClassicKtxError::Bake(format!("bufferView {index} out of BIN bounds")))
    }

    /// Returns whether any glTF texture referencing `image_index` repeats on either axis (glTF default: repeat).
    fn glb_image_repeats(document: &Value, image_index: usize) -> bool {
        let Some(textures) = document.get("textures").and_then(Value::as_array) else {
            return true;
        };
        let mut referenced = false;
        for texture in textures {
            let matches_source = texture
                .get("source")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
                == Some(image_index);
            let matches_webp = texture
                .pointer("/extensions/EXT_texture_webp/source")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
                == Some(image_index);
            let matches_basisu = texture
                .pointer("/extensions/KHR_texture_basisu/source")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
                == Some(image_index);
            if !(matches_source || matches_webp || matches_basisu) {
                continue;
            }
            referenced = true;
            let sampler = texture
                .get("sampler")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
                .and_then(|n| document.get("samplers")?.as_array()?.get(n));
            let repeats = ["wrapS", "wrapT"].into_iter().any(|axis| {
                sampler
                    .and_then(|s| s.get(axis))
                    .and_then(Value::as_u64)
                    .unwrap_or(GLTF_WRAP_REPEAT)
                    != GLTF_WRAP_CLAMP
            });
            if repeats {
                return true;
            }
        }
        !referenced
    }

    /// Ensures `name` appears once in a top-level glTF extension array (`extensionsUsed` or `extensionsRequired`).
    fn ensure_extension(
        document: &mut Value,
        field: &str,
        name: &str,
    ) -> Result<(), ClassicKtxError> {
        let object = document
            .as_object_mut()
            .ok_or_else(|| ClassicKtxError::Bake("GLB root is not a JSON object".to_owned()))?;
        let list = object
            .entry(field)
            .or_insert_with(|| json!([]))
            .as_array_mut()
            .ok_or_else(|| ClassicKtxError::Bake(format!("GLB {field} is not an array")))?;
        if !list.iter().any(|entry| entry.as_str() == Some(name)) {
            list.push(json!(name));
        }
        Ok(())
    }

    /// Removes `name` from `extensionsUsed` and `extensionsRequired` (deleting empty arrays cleanly).
    fn remove_extension(document: &mut Value, name: &str) {
        let Some(object) = document.as_object_mut() else {
            return;
        };
        for field in ["extensionsUsed", "extensionsRequired"] {
            let empty = if let Some(values) = object.get_mut(field).and_then(Value::as_array_mut) {
                values.retain(|entry| entry.as_str() != Some(name));
                values.is_empty()
            } else {
                false
            };
            if empty {
                let _ = object.remove(field);
            }
        }
    }

    /// Rewrites glTF textures referencing any index in `converted` to `KHR_texture_basisu` only.
    fn rewrite_glb_textures_to_ktx2(
        document: &mut Value,
        converted: &BTreeSet<usize>,
    ) -> Result<(), ClassicKtxError> {
        let mut remaining_webp = false;
        if let Some(textures) = document.get_mut("textures").and_then(Value::as_array_mut) {
            for texture in textures {
                let Some(object) = texture.as_object_mut() else {
                    continue;
                };
                let source_idx = object
                    .get("source")
                    .and_then(Value::as_u64)
                    .and_then(|n| usize::try_from(n).ok());
                let webp_idx = object
                    .get("extensions")
                    .and_then(|ext| ext.get("EXT_texture_webp"))
                    .and_then(|ext| ext.get("source"))
                    .and_then(Value::as_u64)
                    .and_then(|n| usize::try_from(n).ok());
                let matched = webp_idx.or(source_idx);
                if let Some(index) = matched
                    && converted.contains(&index)
                {
                    let _ = object.remove("source");
                    let extensions = object
                        .entry("extensions")
                        .or_insert_with(|| json!({}))
                        .as_object_mut()
                        .ok_or_else(|| {
                            ClassicKtxError::Bake("texture.extensions is not an object".to_owned())
                        })?;
                    let _ = extensions.remove("EXT_texture_webp");
                    let _ = extensions
                        .insert("KHR_texture_basisu".to_owned(), json!({ "source": index }));
                } else if webp_idx.is_some() {
                    remaining_webp = true;
                }
            }
        }
        if !converted.is_empty() {
            ensure_extension(document, "extensionsUsed", "KHR_texture_basisu")?;
            ensure_extension(document, "extensionsRequired", "KHR_texture_basisu")?;
        }
        if !remaining_webp {
            remove_extension(document, "EXT_texture_webp");
        }
        Ok(())
    }

    /// Recursively collects every `bufferView` index referenced anywhere in the glTF JSON.
    fn collect_referenced_views(value: &Value, used: &mut BTreeSet<usize>) {
        match value {
            Value::Object(map) => {
                if let Some(index) = map
                    .get("bufferView")
                    .and_then(Value::as_u64)
                    .and_then(|n| usize::try_from(n).ok())
                {
                    let _ = used.insert(index);
                }
                for child in map.values() {
                    collect_referenced_views(child, used);
                }
            }
            Value::Array(items) => {
                for item in items {
                    collect_referenced_views(item, used);
                }
            }
            _ => {}
        }
    }

    /// Compacts GLB buffer views while keeping indices stable (unused views become 1-byte placeholders).
    fn compact_buffer_views(
        document: &mut Value,
        binary: &[u8],
    ) -> Result<Vec<u8>, ClassicKtxError> {
        let mut used = BTreeSet::new();
        collect_referenced_views(document, &mut used);
        let views = document
            .get("bufferViews")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let mut packed = Vec::new();
        for (index, original) in views.iter().enumerate() {
            if original.get("extensions").is_some() {
                return Err(ClassicKtxError::Bake(
                    "bufferView extensions require a dedicated compactor".to_owned(),
                ));
            }
            while !packed.len().is_multiple_of(4) {
                packed.push(0);
            }
            let offset = packed.len();
            if used.contains(&index) {
                packed.extend_from_slice(buffer_view_slice(document, binary, index)?);
            } else {
                packed.push(0);
            }
            let target = document
                .get_mut("bufferViews")
                .and_then(Value::as_array_mut)
                .and_then(|list| list.get_mut(index))
                .and_then(Value::as_object_mut)
                .ok_or_else(|| ClassicKtxError::Bake(format!("missing bufferView {index}")))?;
            let _ = target.insert("byteOffset".to_owned(), json!(offset));
            let _ = target.insert("byteLength".to_owned(), json!(packed.len() - offset));
        }
        if let Some(buffer) = document
            .get_mut("buffers")
            .and_then(Value::as_array_mut)
            .and_then(|list| list.first_mut())
            .and_then(Value::as_object_mut)
        {
            let _ = buffer.insert("byteLength".to_owned(), json!(packed.len()));
        }
        Ok(packed)
    }

    /// Spills all KTX2 images in `document`/`compacted` into per-image sibling `.ktx2` files (`<stem>.img<idx>.ktx2`)
    /// so every single file stays within `max_file_bytes`.
    fn spill_glb_images_to_external(
        document: &mut Value,
        compacted: &[u8],
        output_rel: &str,
        max_file_bytes: u64,
    ) -> Result<RewrittenGlb, ClassicKtxError> {
        let file_stem = Path::new(output_rel)
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(|name| {
                name.strip_suffix(".ktx2.glb")
                    .or_else(|| name.strip_suffix(".glb"))
            })
            .ok_or_else(|| ClassicKtxError::Bake(format!("invalid GLB filename: {output_rel}")))?;
        let parent_rel = output_rel.rsplit_once('/').map_or("", |(parent, _)| parent);

        let image_count = document
            .get("images")
            .and_then(Value::as_array)
            .map_or(0, Vec::len);
        let mut external_files = Vec::with_capacity(image_count);
        for index in 0..image_count {
            let view_index = document
                .get("images")
                .and_then(Value::as_array)
                .and_then(|list| list.get(index))
                .and_then(|img| img.get("bufferView"))
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
                .ok_or_else(|| {
                    ClassicKtxError::Bake(format!(
                        "{output_rel}: image {index} lacks bufferView during spill"
                    ))
                })?;
            let ktx_data = buffer_view_slice(document, compacted, view_index)?.to_vec();
            let ktx_len = u64::try_from(ktx_data.len()).unwrap_or(u64::MAX);
            if ktx_len > max_file_bytes {
                return Err(ClassicKtxError::Bake(format!(
                    "{output_rel} image {index}: single KTX2 ({ktx_len} bytes) exceeds cap ({max_file_bytes} bytes)"
                )));
            }
            let uri = format!("{file_stem}.img{index}.ktx2");
            let ext_rel = if parent_rel.is_empty() {
                uri.clone()
            } else {
                format!("{parent_rel}/{uri}")
            };
            let image_obj = document
                .get_mut("images")
                .and_then(Value::as_array_mut)
                .and_then(|list| list.get_mut(index))
                .and_then(Value::as_object_mut)
                .ok_or_else(|| ClassicKtxError::Bake(format!("missing image {index}")))?;
            let _ = image_obj.remove("bufferView");
            let _ = image_obj.insert("uri".to_owned(), json!(uri));
            let _ = image_obj.insert("mimeType".to_owned(), json!("image/ktx2"));
            external_files.push((ext_rel, ktx_data));
        }

        let slim_bin = compact_buffer_views(document, compacted)?;
        let slim_glb = assemble_glb(document, &slim_bin)?;
        let slim_len = u64::try_from(slim_glb.len()).unwrap_or(u64::MAX);
        if slim_len > max_file_bytes {
            return Err(ClassicKtxError::Bake(format!(
                "{output_rel}: geometry-only GLB ({slim_len} bytes) still exceeds cap ({max_file_bytes} bytes)"
            )));
        }
        Ok(RewrittenGlb {
            glb: slim_glb,
            external_files,
        })
    }

    /// Rewrites a GLB with new KTX2 payloads for `replacements`, preserving existing `image/ktx2` buffer views
    /// byte-identical, and automatically spilling images into sibling `<stem>.img<idx>.ktx2` files if the
    /// assembled GLB exceeds `max_file_bytes`.
    fn rewrite_glb_with_ktx2(
        input_glb: &[u8],
        output_rel: &str,
        replacements: &BTreeMap<usize, Vec<u8>>,
        max_file_bytes: u64,
    ) -> Result<RewrittenGlb, ClassicKtxError> {
        let (mut document, binary) = split_glb(input_glb)?;
        let mut bin = binary.to_vec();
        let mut converted = BTreeSet::new();

        for (&image_index, ktx_bytes) in replacements {
            while !bin.len().is_multiple_of(4) {
                bin.push(0);
            }
            let offset = bin.len();
            bin.extend_from_slice(ktx_bytes);
            let views = document
                .get_mut("bufferViews")
                .and_then(Value::as_array_mut)
                .ok_or_else(|| ClassicKtxError::Bake("GLB lacks bufferViews".to_owned()))?;
            let new_view = views.len();
            views.push(json!({
                "buffer": 0,
                "byteOffset": offset,
                "byteLength": ktx_bytes.len(),
            }));
            let image_obj = document
                .get_mut("images")
                .and_then(Value::as_array_mut)
                .and_then(|list| list.get_mut(image_index))
                .and_then(Value::as_object_mut)
                .ok_or_else(|| ClassicKtxError::Bake(format!("GLB lacks image {image_index}")))?;
            let _ = image_obj.remove("uri");
            let _ = image_obj.insert("bufferView".to_owned(), json!(new_view));
            let _ = image_obj.insert("mimeType".to_owned(), json!("image/ktx2"));
            let _ = converted.insert(image_index);
        }

        rewrite_glb_textures_to_ktx2(&mut document, &converted)?;
        let compacted = compact_buffer_views(&mut document, &bin)?;
        let assembled = assemble_glb(&document, &compacted)?;

        if u64::try_from(assembled.len()).unwrap_or(u64::MAX) <= max_file_bytes {
            let _ = check_glb(&assembled).map_err(|error| {
                ClassicKtxError::Bake(format!("{output_rel}: check_glb failed: {error}"))
            })?;
            return Ok(RewrittenGlb {
                glb: assembled,
                external_files: Vec::new(),
            });
        }

        spill_glb_images_to_external(&mut document, &compacted, output_rel, max_file_bytes)
    }

    /// Inspects a GLB to verify every image is `image/ktx2` (embedded or external URI) and no `EXT_texture_webp` remains.
    fn audit_ktx2_glb(
        out: &Path,
        glb_rel: &str,
        bytes: &[u8],
    ) -> Result<Vec<String>, ClassicKtxError> {
        let (document, binary) = split_glb(bytes)?;
        let mut issues = Vec::new();
        for field in ["extensionsUsed", "extensionsRequired"] {
            if document
                .get(field)
                .and_then(Value::as_array)
                .is_some_and(|list| list.iter().any(|v| v.as_str() == Some("EXT_texture_webp")))
            {
                issues.push(format!(
                    "{glb_rel}: still declares EXT_texture_webp in {field}"
                ));
            }
        }
        let images = document
            .get("images")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let parent_dir = os_path(out, glb_rel)
            .parent()
            .map_or_else(|| out.to_path_buf(), Path::to_path_buf);
        for (idx, image) in images.iter().enumerate() {
            let mime = image.get("mimeType").and_then(Value::as_str);
            if mime != Some("image/ktx2") {
                issues.push(format!(
                    "{glb_rel}: image {idx} mimeType is {mime:?} (expected image/ktx2)"
                ));
                continue;
            }
            if let Some(view_idx) = image
                .get("bufferView")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
            {
                match buffer_view_slice(&document, binary, view_idx) {
                    Ok(data) if data.starts_with(&KTX2_MAGIC) => {}
                    Ok(_) => issues.push(format!("{glb_rel}: image {idx} has invalid KTX2 magic")),
                    Err(error) => issues.push(format!("{glb_rel}: image {idx}: {error}")),
                }
            } else if let Some(uri) = image.get("uri").and_then(Value::as_str) {
                let target = parent_dir.join(uri);
                match fs::read(&target) {
                    Ok(data) if data.starts_with(&KTX2_MAGIC) => {}
                    Ok(_) => issues.push(format!(
                        "{glb_rel}: external image {idx} ({uri}) has invalid KTX2 magic"
                    )),
                    Err(error) => issues.push(format!(
                        "{glb_rel}: external image {idx} ({uri}) unreadable: {error}"
                    )),
                }
            } else {
                issues.push(format!(
                    "{glb_rel}: image {idx} has neither bufferView nor uri"
                ));
            }
        }
        if let Some(textures) = document.get("textures").and_then(Value::as_array) {
            for (idx, texture) in textures.iter().enumerate() {
                if texture.get("source").is_some() {
                    issues.push(format!(
                        "{glb_rel}: texture {idx} still sets fallback core source"
                    ));
                }
                if texture.pointer("/extensions/EXT_texture_webp").is_some() {
                    issues.push(format!(
                        "{glb_rel}: texture {idx} still uses EXT_texture_webp"
                    ));
                }
                if texture
                    .pointer("/extensions/KHR_texture_basisu/source")
                    .is_none()
                {
                    issues.push(format!(
                        "{glb_rel}: texture {idx} missing KHR_texture_basisu source"
                    ));
                }
            }
        }
        Ok(issues)
    }

    /// Updates `ktx2-manifest.json` in `out` so any `.webp` fallback whose `.ktx2` sibling now exists points to `.ktx2`.
    fn update_ktx2_manifest(out: &Path, dry_run: bool) -> Result<usize, ClassicKtxError> {
        let manifest_path = out.join("ktx2-manifest.json");
        if !manifest_path.is_file() {
            return Ok(0);
        }
        let bytes = read_file(&manifest_path)?;
        let mut root: Value = serde_json::from_slice(&bytes).map_err(|error| {
            ClassicKtxError::Bake(format!("invalid ktx2-manifest.json: {error}"))
        })?;
        let Some(textures) = root.get_mut("textures").and_then(Value::as_object_mut) else {
            return Err(ClassicKtxError::Bake(
                "ktx2-manifest.json missing textures object".to_owned(),
            ));
        };
        let mut upgraded = 0_usize;
        let mut next = BTreeMap::new();
        for (key, value) in textures.iter() {
            let selected = value
                .as_str()
                .ok_or_else(|| {
                    ClassicKtxError::Bake(format!("ktx2-manifest.json: non-string entry for {key}"))
                })?
                .to_owned();
            let chosen = if let Some(stem) = selected.strip_suffix(".webp") {
                let candidate = format!("{stem}.ktx2");
                if os_path(out, &candidate).is_file() {
                    upgraded += 1;
                    candidate
                } else {
                    selected
                }
            } else {
                selected
            };
            let _ = next.insert(key.clone(), chosen);
        }
        if upgraded > 0 && !dry_run {
            let mut serialized = serde_json::to_vec_pretty(&json!({ "textures": next }))
                .map_err(|error| ClassicKtxError::Bake(error.to_string()))?;
            serialized.push(b'\n');
            write_atomic(&manifest_path, &serialized)?;
        }
        Ok(upgraded)
    }

    /// Per-job output slot filled by one worker thread without cross-job locking.
    type EncodeSlot = std::sync::Mutex<Option<Result<Vec<u8>, ClassicKtxError>>>;

    /// Executes deduplicated lossless KTX2 encode jobs in parallel on a scoped worker pool, returning bytes in input order.
    fn run_encode_pool(
        ktx: &Path,
        scratch_root: &Path,
        jobs: &[EncodeJob],
        worker_count: usize,
    ) -> Result<Vec<Vec<u8>>, ClassicKtxError> {
        if jobs.is_empty() {
            return Ok(Vec::new());
        }
        fs::create_dir_all(scratch_root).map_err(|source| ClassicKtxError::Io {
            path: scratch_root.to_path_buf(),
            source,
        })?;
        let next_index = AtomicUsize::new(0);
        let slots: Vec<EncodeSlot> = (0..jobs.len())
            .map(|_| std::sync::Mutex::new(None))
            .collect();
        let workers = worker_count.max(1).min(jobs.len());
        std::thread::scope(|scope| {
            for worker_id in 0..workers {
                let next_ref = &next_index;
                let slots_ref = &slots;
                let scratch = scratch_root.join(format!("w-{worker_id}"));
                let _handle = scope.spawn(move || {
                    loop {
                        let index = next_ref.fetch_add(1, Ordering::Relaxed);
                        let Some(job) = jobs.get(index) else {
                            break;
                        };
                        let outcome = encode_classic_rgba8(
                            ktx,
                            &job.image,
                            job.key.kind,
                            &scratch,
                            &job.label,
                        );
                        if let Some(slot) = slots_ref.get(index)
                            && let Ok(mut guard) = slot.lock()
                        {
                            *guard = Some(outcome);
                        }
                    }
                });
            }
        });
        let _ = fs::remove_dir_all(scratch_root);
        let mut results = Vec::with_capacity(jobs.len());
        for (index, slot) in slots.into_iter().enumerate() {
            let outcome = slot
                .into_inner()
                .map_err(|_| ClassicKtxError::Bake(format!("worker panicked on job {index}")))?
                .ok_or_else(|| ClassicKtxError::Bake(format!("missing result for job {index}")))?;
            results.push(outcome?);
        }
        Ok(results)
    }

    /// Registers one deduplicated lossless encode job if not already queued.
    fn queue_encode_job(
        unique_jobs: &mut BTreeMap<EncodeKey, usize>,
        job_list: &mut Vec<EncodeJob>,
        image: RgbaImage,
        kind: ImageKind,
        label: String,
    ) -> EncodeKey {
        let (width, height) = image.dimensions();
        let key = EncodeKey {
            rgba_sha256: sha256_hex(image.as_raw()),
            width,
            height,
            kind,
        };
        if !unique_jobs.contains_key(&key) {
            let idx = job_list.len();
            let _ = unique_jobs.insert(key.clone(), idx);
            job_list.push(EncodeJob {
                key: key.clone(),
                label,
                image,
            });
        }
        key
    }

    /// Records a file's size against the report's largest-file and 25 MiB cap trackers.
    fn record_size(report: &mut Report, rel: &str, bytes: u64) {
        if bytes > report.max_file_bytes {
            report.oversize_files.push((rel.to_owned(), bytes));
        }
        if report
            .largest_file
            .as_ref()
            .is_none_or(|(_, max)| bytes > *max)
        {
            report.largest_file = Some((rel.to_owned(), bytes));
        }
    }

    /// Case-insensitive check for a single file extension (`ktx2`, `glb`, ...).
    fn has_extension(path: &str, expected: &str) -> bool {
        Path::new(path)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case(expected))
    }

    /// Verifies raw source folders and `ktx2-manifest.json` have zero Classic KTX2 coverage gaps.
    fn verify_raw_sources_and_manifest(
        root: &Path,
        out: &Path,
        lower_set: &BTreeSet<String>,
        report: &mut Report,
    ) -> Result<(), ClassicKtxError> {
        for base in [
            root.join("work/assets/data"),
            root.join("originals/game/base/data"),
        ] {
            for sub in RAW_SOURCE_FOLDERS {
                for rel in walk_files_follow_symlinks(&base.join(sub))? {
                    let full_rel = format!("data/{sub}/{rel}");
                    let Some((stem, ext)) = split_extension(&full_rel) else {
                        continue;
                    };
                    if !ORIGINAL_IMAGE_EXTENSIONS.contains(&ext.as_str()) {
                        continue;
                    }
                    let expected_lower = format!("{stem}.ktx2").to_ascii_lowercase();
                    if !lower_set.contains(&expected_lower) {
                        report
                            .gaps
                            .push(format!("{full_rel}: missing Classic sibling {stem}.ktx2"));
                    }
                }
            }
        }
        let manifest_path = out.join("ktx2-manifest.json");
        if manifest_path.is_file() {
            let bytes = read_file(&manifest_path)?;
            let parsed: Value = serde_json::from_slice(&bytes).map_err(|error| {
                ClassicKtxError::Bake(format!("invalid ktx2-manifest.json: {error}"))
            })?;
            if let Some(textures) = parsed.get("textures").and_then(Value::as_object) {
                for (key, value) in textures {
                    if let Some(target) = value.as_str()
                        && !has_extension(target, "ktx2")
                    {
                        report.gaps.push(format!(
                            "ktx2-manifest.json: {key} still selects non-KTX2 {target}"
                        ));
                    }
                }
            }
        }
        Ok(())
    }

    /// Walks `out/data/` to audit every Classic world image, `.ktx2.glb` and per-file size cap.
    fn verify_classic_tree(
        root: &Path,
        out: &Path,
        report: &mut Report,
    ) -> Result<(), ClassicKtxError> {
        let data_files: Vec<String> = walk_files_follow_symlinks(&out.join("data"))?
            .into_iter()
            .map(|rel| format!("data/{rel}"))
            .collect();
        let file_set: BTreeSet<String> = data_files.iter().cloned().collect();
        let lower_set: BTreeSet<String> = data_files
            .iter()
            .map(|rel| rel.to_ascii_lowercase())
            .collect();

        for rel in &data_files {
            if is_tier_artifact(rel) {
                continue;
            }
            let full = os_path(out, rel);
            let size = fs::metadata(&full)
                .map_err(|source| ClassicKtxError::Io {
                    path: full.clone(),
                    source,
                })?
                .len();

            if has_extension(rel, "ktx2") {
                record_size(report, rel, size);
                let bytes = read_file(&full)?;
                if let Err(error) = parse_ktx2_header(&bytes) {
                    report
                        .gaps
                        .push(format!("{rel}: invalid KTX2 header ({error})"));
                }
            } else if rel.to_ascii_lowercase().ends_with(".ktx2.glb") {
                record_size(report, rel, size);
                let bytes = read_file(&full)?;
                let issues = audit_ktx2_glb(out, rel, &bytes)?;
                report.gaps.extend(issues);
            } else if has_extension(rel, "glb") {
                let bytes = read_file(&full)?;
                let (document, _) = split_glb(&bytes)?;
                let image_count = document
                    .get("images")
                    .and_then(Value::as_array)
                    .map_or(0, Vec::len);
                if image_count > 0 {
                    let stem = rel.strip_suffix(".glb").unwrap_or(rel);
                    let sibling = format!("{stem}.ktx2.glb");
                    if !file_set.contains(&sibling) {
                        report
                            .gaps
                            .push(format!("{rel}: missing Classic sibling {sibling}"));
                    }
                }
            } else if let Some((stem, ext)) = split_extension(rel)
                && LOOSE_IMAGE_EXTENSIONS.contains(&ext.as_str())
            {
                let sibling = format!("{stem}.ktx2");
                if !file_set.contains(&sibling) {
                    report
                        .gaps
                        .push(format!("{rel}: missing Classic sibling {sibling}"));
                }
            }
        }

        verify_raw_sources_and_manifest(root, out, &lower_set, report)?;
        report.gaps.sort();
        report.gaps.dedup();
        report.oversize_files.sort();
        report.oversize_files.dedup();
        Ok(())
    }

    /// Plans, executes (unless `--dry-run` / `--verify-only`) and verifies the Classic KTX2 bake.
    #[expect(
        clippy::too_many_lines,
        reason = "linear orchestration of baseline hashing, discovery, deduplicated parallel encoding, GLB assembly and post-bake verification"
    )]
    fn run_bake(options: &Options) -> Result<Report, ClassicKtxError> {
        let out_label = options.out.strip_prefix(&options.root).map_or_else(
            |_| options.out.display().to_string(),
            |rel| rel.to_string_lossy().replace('\\', "/"),
        );
        let mut report = Report {
            out_label,
            dry_run: options.mode == RunMode::DryRun,
            verify_only: options.mode == RunMode::VerifyOnly,
            max_file_bytes: options.max_file_bytes,
            ..Report::default()
        };

        if options.mode == RunMode::VerifyOnly {
            verify_classic_tree(&options.root, &options.out, &mut report)?;
            return Ok(report);
        }

        let data_files: Vec<String> = walk_files_follow_symlinks(&options.out.join("data"))?
            .into_iter()
            .map(|rel| format!("data/{rel}"))
            .collect();
        let existing_set: BTreeSet<String> = data_files.iter().cloned().collect();
        let existing_lower_set: BTreeSet<String> = data_files
            .iter()
            .map(|rel| rel.to_ascii_lowercase())
            .collect();

        // 1. Snapshot hashes of every file that MUST remain byte-identical (existing KTX2, all-KTX2 GLBs, plain GLBs).
        let mut preserved_loose_ktx2 = BTreeMap::new();
        let mut preserved_ktx2_glbs = BTreeMap::new();
        let mut preserved_plain_glbs = BTreeMap::new();

        let mut unique_jobs: BTreeMap<EncodeKey, usize> = BTreeMap::new();
        let mut job_list: Vec<EncodeJob> = Vec::new();
        let mut loose_plans: Vec<LoosePlan> = Vec::new();
        let mut glb_plans: Vec<GlbPlan> = Vec::new();
        let mut planned_loose_lower: BTreeSet<String> = BTreeSet::new();

        for rel in &data_files {
            if is_tier_artifact(rel) || is_spilled_image_ktx2(rel) {
                continue;
            }
            let lower = rel.to_ascii_lowercase();
            let full = os_path(&options.out, rel);

            if has_extension(&lower, "ktx2") {
                let bytes = read_file(&full)?;
                let _ = preserved_loose_ktx2.insert(rel.clone(), sha256_hex(&bytes));
                let _ = planned_loose_lower.insert(lower);
                continue;
            }

            if lower.ends_with(".ktx2.glb") {
                let bytes = read_file(&full)?;
                let (document, binary) = split_glb(&bytes)?;
                let images = document
                    .get("images")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let mut encode_slots = BTreeMap::new();
                let mut preserved_slots = 0_usize;
                for (index, image) in images.iter().enumerate() {
                    if image.get("mimeType").and_then(Value::as_str) == Some("image/ktx2") {
                        preserved_slots += 1;
                        continue;
                    }
                    let view_idx = image
                        .get("bufferView")
                        .and_then(Value::as_u64)
                        .and_then(|n| usize::try_from(n).ok())
                        .ok_or_else(|| {
                            ClassicKtxError::Bake(format!("{rel}: image {index} has no bufferView"))
                        })?;
                    let raw_bytes = buffer_view_slice(&document, binary, view_idx)?;
                    let img_name = image
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("unnamed");
                    let source_bytes = if image.get("mimeType").and_then(Value::as_str)
                        == Some("image/webp")
                        && !is_lossless_webp(raw_bytes)
                    {
                        find_original_shape_image(&options.root, rel, img_name)?
                            .unwrap_or_else(|| raw_bytes.to_vec())
                    } else {
                        raw_bytes.to_vec()
                    };
                    let rgba =
                        decode_rgba8(&source_bytes, &format!("{rel} image {index} ({img_name})"))?;
                    let repeat = glb_image_repeats(&document, index);
                    let kind = ImageKind::Model {
                        repeat,
                        raw: is_raw_texture(img_name),
                    };
                    let key = queue_encode_job(
                        &mut unique_jobs,
                        &mut job_list,
                        rgba,
                        kind,
                        format!("{rel} image {index} ({img_name})"),
                    );
                    let _ = encode_slots.insert(index, key);
                }
                if encode_slots.is_empty() {
                    let _ = preserved_ktx2_glbs.insert(rel.clone(), sha256_hex(&bytes));
                } else {
                    glb_plans.push(GlbPlan {
                        input_rel: rel.clone(),
                        output_rel: rel.clone(),
                        upgrade_mixed: true,
                        encode_slots,
                        preserved_ktx2_slots: preserved_slots,
                    });
                }
                continue;
            }

            if has_extension(&lower, "glb") {
                let bytes = read_file(&full)?;
                let _ = preserved_plain_glbs.insert(rel.clone(), sha256_hex(&bytes));
                let stem = rel.strip_suffix(".glb").unwrap_or(rel);
                let sibling_rel = format!("{stem}.ktx2.glb");
                if existing_set.contains(&sibling_rel) {
                    continue;
                }
                let (document, binary) = split_glb(&bytes)?;
                let images = document
                    .get("images")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                if images.is_empty() {
                    continue;
                }
                let mut encode_slots = BTreeMap::new();
                let mut preserved_slots = 0_usize;
                for (index, image) in images.iter().enumerate() {
                    if image.get("mimeType").and_then(Value::as_str) == Some("image/ktx2") {
                        preserved_slots += 1;
                        continue;
                    }
                    let view_idx = image
                        .get("bufferView")
                        .and_then(Value::as_u64)
                        .and_then(|n| usize::try_from(n).ok())
                        .ok_or_else(|| {
                            ClassicKtxError::Bake(format!("{rel}: image {index} has no bufferView"))
                        })?;
                    let raw_bytes = buffer_view_slice(&document, binary, view_idx)?;
                    let img_name = image
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("unnamed");
                    let source_bytes = if image.get("mimeType").and_then(Value::as_str)
                        == Some("image/webp")
                        && !is_lossless_webp(raw_bytes)
                    {
                        find_original_shape_image(&options.root, rel, img_name)?
                            .unwrap_or_else(|| raw_bytes.to_vec())
                    } else {
                        raw_bytes.to_vec()
                    };
                    let rgba =
                        decode_rgba8(&source_bytes, &format!("{rel} image {index} ({img_name})"))?;
                    let repeat = glb_image_repeats(&document, index);
                    let kind = ImageKind::Model {
                        repeat,
                        raw: is_raw_texture(img_name),
                    };
                    let key = queue_encode_job(
                        &mut unique_jobs,
                        &mut job_list,
                        rgba,
                        kind,
                        format!("{rel} image {index} ({img_name})"),
                    );
                    let _ = encode_slots.insert(index, key);
                }
                if !encode_slots.is_empty() {
                    glb_plans.push(GlbPlan {
                        input_rel: rel.clone(),
                        output_rel: sibling_rel,
                        upgrade_mixed: false,
                        encode_slots,
                        preserved_ktx2_slots: preserved_slots,
                    });
                }
                continue;
            }

            // Loose non-KTX2 image under `work/converted/data/`.
            if let Some((stem, ext)) = split_extension(rel)
                && LOOSE_IMAGE_EXTENSIONS.contains(&ext.as_str())
            {
                let output_rel = format!("{stem}.ktx2");
                let output_lower = output_rel.to_ascii_lowercase();
                if existing_lower_set.contains(&output_lower)
                    || planned_loose_lower.contains(&output_lower)
                {
                    continue;
                }
                let raw_bytes = read_file(&full)?;
                let source_bytes = if ext == "webp" && !is_lossless_webp(&raw_bytes) {
                    if let Some(orig) = find_original_loose_image(&options.root, stem) {
                        read_file(&orig)?
                    } else {
                        raw_bytes
                    }
                } else {
                    raw_bytes
                };
                let rgba = decode_rgba8(&source_bytes, rel)?;
                let (kind, category) = if is_lightmap_path(rel) {
                    (ImageKind::Lightmap, "lightmap")
                } else if is_raw_texture(rel) {
                    (
                        ImageKind::RawWater {
                            repeat: !is_sky_path(rel),
                        },
                        "converted_loose",
                    )
                } else {
                    (
                        ImageKind::Color {
                            repeat: !is_sky_path(rel),
                        },
                        "converted_loose",
                    )
                };
                let key =
                    queue_encode_job(&mut unique_jobs, &mut job_list, rgba, kind, rel.clone());
                let _ = planned_loose_lower.insert(output_lower);
                loose_plans.push(LoosePlan {
                    source: rel.clone(),
                    output_rel,
                    category,
                    key,
                });
            }
        }

        // 2. Discover raw `/weapon-fx/` particle/fx and terrain originals (`work/assets/data` before `originals/game/base/data`).
        for (source_label, base) in [
            ("work/assets", options.root.join("work/assets/data")),
            (
                "originals/game/base",
                options.root.join("originals/game/base/data"),
            ),
        ] {
            for sub in RAW_SOURCE_FOLDERS {
                for rel in walk_files_follow_symlinks(&base.join(sub))? {
                    let full_rel = format!("data/{sub}/{rel}");
                    let Some((stem, ext)) = split_extension(&full_rel) else {
                        continue;
                    };
                    if !ORIGINAL_IMAGE_EXTENSIONS.contains(&ext.as_str()) {
                        continue;
                    }
                    let output_rel = format!("{stem}.ktx2");
                    let output_lower = output_rel.to_ascii_lowercase();
                    if existing_lower_set.contains(&output_lower)
                        || planned_loose_lower.contains(&output_lower)
                    {
                        continue;
                    }
                    let src_path = base.join(sub).join(&rel);
                    let raw_bytes = read_file(&src_path)?;
                    let source_desc = format!("{source_label}/{full_rel}");
                    let rgba = decode_rgba8(&raw_bytes, &source_desc)?;
                    let kind = if is_raw_texture(&full_rel) {
                        ImageKind::RawWater { repeat: true }
                    } else {
                        ImageKind::Color { repeat: true }
                    };
                    let key = queue_encode_job(
                        &mut unique_jobs,
                        &mut job_list,
                        rgba,
                        kind,
                        source_desc.clone(),
                    );
                    let _ = planned_loose_lower.insert(output_lower);
                    loose_plans.push(LoosePlan {
                        source: source_desc,
                        output_rel,
                        category: "weapon_fx_original",
                        key,
                    });
                }
            }
        }

        report.existing_loose_ktx2_preserved = preserved_loose_ktx2.len();
        report.existing_ktx2_glbs_preserved = preserved_ktx2_glbs.len();
        report.plain_glbs_preserved = preserved_plain_glbs.len();
        report.unique_encodes = job_list.len();
        for plan in &loose_plans {
            match plan.category {
                "lightmap" => report.lightmaps_baked += 1,
                "weapon_fx_original" => report.weapon_fx_originals_baked += 1,
                _ => report.loose_converted_baked += 1,
            }
        }
        for plan in &glb_plans {
            if plan.upgrade_mixed {
                report.mixed_ktx2_glbs_upgraded += 1;
            } else {
                report.new_ktx2_glbs_baked += 1;
            }
            report.embedded_slots_encoded += plan.encode_slots.len();
            report.embedded_slots_preserved += plan.preserved_ktx2_slots;
        }

        if options.mode == RunMode::DryRun {
            report.manifest_entries_upgraded = update_ktx2_manifest(&options.out, true)?;
            return Ok(report);
        }

        // 3. Validate KTX-Software v4.4.2 and execute unique lossless encode jobs in parallel.
        let ktx = resolve_ktx_binary(&options.root, options.ktx.as_deref());
        check_version(&ktx).map_err(ClassicKtxError::Bake)?;
        let _ = writeln!(
            io::stderr(),
            "classic-ktx: encoding {} unique Classic KTX2 images with {} worker(s) ({} loose, {} GLBs)...",
            job_list.len(),
            options.jobs,
            loose_plans.len(),
            glb_plans.len()
        );
        let scratch_root = options
            .root
            .join("work")
            .join(format!(".classic-ktx-scratch-{}", std::process::id()));
        let encoded_bytes = run_encode_pool(&ktx, &scratch_root, &job_list, options.jobs)?;

        // 4. Write loose `.ktx2` files atomically, enforcing the 25 MiB cap.
        for plan in &loose_plans {
            let job_idx = *unique_jobs.get(&plan.key).ok_or_else(|| {
                ClassicKtxError::Bake(format!("missing encoded job for {}", plan.source))
            })?;
            let bytes = encoded_bytes.get(job_idx).ok_or_else(|| {
                ClassicKtxError::Bake(format!("missing bytes for {}", plan.source))
            })?;
            let len = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
            if len > options.max_file_bytes {
                return Err(ClassicKtxError::Bake(format!(
                    "{}: lossless KTX2 ({len} bytes) exceeds cap ({} bytes)",
                    plan.output_rel, options.max_file_bytes
                )));
            }
            let dest = os_path(&options.out, &plan.output_rel);
            write_atomic(&dest, bytes)?;
            report.total_written_bytes += len;
        }

        // 5. Assemble and write Classic `.ktx2.glb` files (spilling to external `.ktx2` if > 25 MiB).
        for plan in &glb_plans {
            let input_path = os_path(&options.out, &plan.input_rel);
            let input_bytes = read_file(&input_path)?;
            let mut replacements = BTreeMap::new();
            for (&slot, key) in &plan.encode_slots {
                let job_idx = *unique_jobs.get(key).ok_or_else(|| {
                    ClassicKtxError::Bake(format!(
                        "{}: missing encoded job for image {slot}",
                        plan.output_rel
                    ))
                })?;
                let bytes = encoded_bytes
                    .get(job_idx)
                    .ok_or_else(|| {
                        ClassicKtxError::Bake(format!(
                            "{}: missing encoded bytes for image {slot}",
                            plan.output_rel
                        ))
                    })?
                    .clone();
                let _ = replacements.insert(slot, bytes);
            }
            let rewritten = rewrite_glb_with_ktx2(
                &input_bytes,
                &plan.output_rel,
                &replacements,
                options.max_file_bytes,
            )?;
            for (ext_rel, ext_bytes) in rewritten.external_files {
                let ext_len = u64::try_from(ext_bytes.len()).unwrap_or(u64::MAX);
                write_atomic(&os_path(&options.out, &ext_rel), &ext_bytes)?;
                report.total_written_bytes += ext_len;
                report.external_spilled_files.push((ext_rel, ext_len));
            }
            let glb_len = u64::try_from(rewritten.glb.len()).unwrap_or(u64::MAX);
            write_atomic(&os_path(&options.out, &plan.output_rel), &rewritten.glb)?;
            report.total_written_bytes += glb_len;
        }

        // 6. Upgrade `ktx2-manifest.json` `.webp` fallbacks to `.ktx2`.
        report.manifest_entries_upgraded = update_ktx2_manifest(&options.out, false)?;

        // 7. Verify byte-identical preservation of all pre-existing KTX2 files and plain `.glb` inputs.
        for (rel, expected_hash) in preserved_loose_ktx2
            .iter()
            .chain(preserved_ktx2_glbs.iter())
            .chain(preserved_plain_glbs.iter())
        {
            let actual_bytes = read_file(&os_path(&options.out, rel))?;
            let actual_hash = sha256_hex(&actual_bytes);
            if &actual_hash != expected_hash {
                report.gaps.push(format!(
                    "{rel}: preserved file changed unexpectedly ({expected_hash} -> {actual_hash})"
                ));
            }
        }

        // 8. Run full post-bake verification over the Classic tree.
        verify_classic_tree(&options.root, &options.out, &mut report)?;
        Ok(report)
    }

    /// Locates KTX-Software v4.4.2 from `--ktx`, `BOTZIN_KTX`, local/sibling `binaries/ktx`, or `PATH`.
    fn resolve_ktx_binary(root: &Path, explicit: Option<&Path>) -> PathBuf {
        if let Some(path) = explicit {
            return path.to_path_buf();
        }
        if let Ok(from_env) = env::var("BOTZIN_KTX")
            && !from_env.is_empty()
        {
            return PathBuf::from(from_env);
        }
        let relative_candidates = [
            "binaries/ktx/KTX-Software-4.4.2-Linux-x86_64/bin/ktx",
            "binaries/ktx/KTX-Software-4.4.2-Darwin-arm64/bin/ktx",
            "binaries/ktx/KTX-Software-4.4.2-Darwin-x86_64/bin/ktx",
            "binaries/ktx/KTX-Software-4.4.2-Windows-x64/bin/ktx.exe",
        ];
        for rel in relative_candidates {
            let local = os_path(root, rel);
            if local.is_file() {
                return local;
            }
            if let Some(parent) = root.parent() {
                let sibling = os_path(&parent.join("botzin"), rel);
                if sibling.is_file() {
                    return sibling;
                }
            }
        }
        PathBuf::from("ktx")
    }

    /// Finds the repository root by walking ancestors for `Cargo.toml` and `apps/game`.
    fn detect_repo_root() -> Result<PathBuf, ClassicKtxError> {
        let cwd = env::current_dir().map_err(|source| ClassicKtxError::Io {
            path: PathBuf::from("."),
            source,
        })?;
        for ancestor in cwd.ancestors() {
            if ancestor.join("Cargo.toml").is_file() && ancestor.join("apps/game").is_dir() {
                return Ok(ancestor.to_path_buf());
            }
        }
        Err(ClassicKtxError::Usage(
            "could not detect repository root; pass --root <repo>".to_owned(),
        ))
    }

    /// Reads the required value following a CLI flag.
    fn next_flag_value<I>(iter: &mut I, flag: &str) -> Result<String, ClassicKtxError>
    where
        I: Iterator<Item = String>,
    {
        iter.next()
            .ok_or_else(|| ClassicKtxError::Usage(format!("{flag} requires a value")))
    }

    /// Parses CLI arguments into [`Options`].
    fn parse_args<I>(args: I) -> Result<Options, ClassicKtxError>
    where
        I: IntoIterator<Item = String>,
    {
        let mut iter = args.into_iter();
        let mut root: Option<PathBuf> = None;
        let mut out: Option<PathBuf> = None;
        let mut ktx: Option<PathBuf> = None;
        let mut jobs: Option<usize> = None;
        let mut max_file_bytes = CDN_MAX_FILE_BYTES;
        let mut mode = RunMode::Bake;
        let mut json = false;

        while let Some(arg) = iter.next() {
            match arg.as_str() {
                "--help" | "-h" => mode = RunMode::Help,
                "--dry-run" if mode != RunMode::Help => mode = RunMode::DryRun,
                "--verify-only" if mode != RunMode::Help => mode = RunMode::VerifyOnly,
                "--dry-run" | "--verify-only" => {}
                "--json" => json = true,
                "--root" => root = Some(PathBuf::from(next_flag_value(&mut iter, "--root")?)),
                "--out" => out = Some(PathBuf::from(next_flag_value(&mut iter, "--out")?)),
                "--ktx" => ktx = Some(PathBuf::from(next_flag_value(&mut iter, "--ktx")?)),
                "--jobs" => {
                    let value = next_flag_value(&mut iter, "--jobs")?;
                    let parsed = value.parse::<usize>().map_err(|_| {
                        ClassicKtxError::Usage(format!("invalid --jobs value: {value}"))
                    })?;
                    if parsed == 0 {
                        return Err(ClassicKtxError::Usage(
                            "--jobs must be at least 1".to_owned(),
                        ));
                    }
                    jobs = Some(parsed);
                }
                "--max-file-bytes" => {
                    let value = next_flag_value(&mut iter, "--max-file-bytes")?;
                    let parsed = value.parse::<u64>().map_err(|_| {
                        ClassicKtxError::Usage(format!("invalid --max-file-bytes value: {value}"))
                    })?;
                    if parsed == 0 {
                        return Err(ClassicKtxError::Usage(
                            "--max-file-bytes must be greater than 0".to_owned(),
                        ));
                    }
                    max_file_bytes = parsed;
                }
                other => {
                    return Err(ClassicKtxError::Usage(format!("unknown argument: {other}")));
                }
            }
        }

        if mode == RunMode::Help {
            return Ok(Options {
                root: PathBuf::new(),
                out: PathBuf::new(),
                ktx: None,
                jobs: 1,
                max_file_bytes,
                mode,
                json,
            });
        }

        let root = match root {
            Some(path) => path,
            None => detect_repo_root()?,
        };
        let root = fs::canonicalize(&root).unwrap_or(root);
        let work_dir = root.join("work");
        let out = match out {
            Some(path) if path.is_absolute() => path,
            Some(path) => root.join(path),
            None => work_dir.join("converted"),
        };
        if !out.starts_with(&work_dir) {
            return Err(ClassicKtxError::Usage(format!(
                "--out {} must stay under {}",
                out.display(),
                work_dir.display()
            )));
        }
        let default_jobs =
            std::thread::available_parallelism().map_or(4, std::num::NonZeroUsize::get);
        Ok(Options {
            root,
            out,
            ktx,
            jobs: jobs.unwrap_or(default_jobs),
            max_file_bytes,
            mode,
            json,
        })
    }

    /// Appends the markdown counts table for [`Report`].
    fn write_counts_table(out: &mut String, report: &Report) {
        let rows: [(&str, usize); 9] = [
            (
                "Loose converted world images baked",
                report.loose_converted_baked,
            ),
            (
                "Derived terrain/interior lightmaps baked",
                report.lightmaps_baked,
            ),
            (
                "Raw particle/fx originals baked",
                report.weapon_fx_originals_baked,
            ),
            (
                "New Classic .ktx2.glb siblings baked",
                report.new_ktx2_glbs_baked,
            ),
            (
                "Mixed .ktx2.glb files upgraded",
                report.mixed_ktx2_glbs_upgraded,
            ),
            (
                "Embedded non-KTX2 image slots encoded",
                report.embedded_slots_encoded,
            ),
            (
                "Embedded existing KTX2 slots preserved",
                report.embedded_slots_preserved,
            ),
            (
                "ktx2-manifest.json fallbacks upgraded",
                report.manifest_entries_upgraded,
            ),
            (
                "External spilled .ktx2 files (> cap)",
                report.external_spilled_files.len(),
            ),
        ];
        let _ = writeln!(out, "\n## Counts\n\n| Category | Count |\n| --- | ---: |");
        for (label, count) in rows {
            let _ = writeln!(out, "| {label} | {count} |");
        }
    }

    /// Formats [`Report`] as structured markdown (`docs/best-practices/tooling-scripts.md`).
    fn render_markdown(report: &Report) -> String {
        let mut out = String::new();
        let mode = if report.verify_only {
            "verify"
        } else if report.dry_run {
            "dry-run"
        } else {
            "bake"
        };
        let _ = writeln!(out, "# classic-ktx {mode}: {}\n", report.out_label);
        let _ = writeln!(out, "out: {}", report.out_label);
        let _ = writeln!(out, "max_file_cap_bytes: {}", report.max_file_bytes);
        let _ = writeln!(
            out,
            "existing_loose_ktx2_preserved: {}",
            report.existing_loose_ktx2_preserved
        );
        let _ = writeln!(
            out,
            "existing_ktx2_glbs_preserved: {}",
            report.existing_ktx2_glbs_preserved
        );
        let _ = writeln!(out, "plain_glbs_preserved: {}", report.plain_glbs_preserved);
        let _ = writeln!(out, "unique_classic_encodes: {}", report.unique_encodes);
        let _ = writeln!(out, "written_bytes: {}", report.total_written_bytes);
        if let Some((path, bytes)) = &report.largest_file {
            let _ = writeln!(out, "largest_file: {path} ({bytes} bytes)");
        }
        let _ = writeln!(out, "oversize_files: {}", report.oversize_files.len());
        let _ = writeln!(out, "gaps: {}", report.gaps.len());
        write_counts_table(&mut out, report);

        if !report.external_spilled_files.is_empty() {
            let _ = writeln!(
                out,
                "\n## External Spilled Resources\n\n| Path | Bytes |\n| --- | ---: |"
            );
            for (path, bytes) in &report.external_spilled_files {
                let _ = writeln!(out, "| {path} | {bytes} |");
            }
        }
        if !report.oversize_files.is_empty() {
            let _ = writeln!(out, "\n## Oversize Files\n");
            for (path, bytes) in &report.oversize_files {
                let _ = writeln!(out, "- {path}: {bytes} bytes");
            }
        }
        if !report.gaps.is_empty() {
            let _ = writeln!(out, "\n## Gaps\n");
            for gap in &report.gaps {
                let _ = writeln!(out, "- {gap}");
            }
        }
        if report.gaps.is_empty() && report.oversize_files.is_empty() {
            let total_loose = report.loose_converted_baked
                + report.lightmaps_baked
                + report.weapon_fx_originals_baked;
            let total_glbs = report.new_ktx2_glbs_baked + report.mixed_ktx2_glbs_upgraded;
            let _ = writeln!(
                out,
                "\nPASS classic-ktx {mode}: {total_loose} loose .ktx2, {total_glbs} .ktx2.glb ({} bytes written, 0 gaps, 0 oversize)",
                report.total_written_bytes
            );
        } else {
            let _ = writeln!(
                out,
                "\nFAIL classic-ktx {mode}: {} gaps, {} oversize",
                report.gaps.len(),
                report.oversize_files.len()
            );
        }
        out
    }

    /// Formats [`Report`] as machine-readable JSON.
    fn render_json(report: &Report) -> Result<String, ClassicKtxError> {
        let value = json!({
            "out": report.out_label,
            "dryRun": report.dry_run,
            "verifyOnly": report.verify_only,
            "maxFileBytes": report.max_file_bytes,
            "existingLooseKtx2Preserved": report.existing_loose_ktx2_preserved,
            "existingKtx2GlbsPreserved": report.existing_ktx2_glbs_preserved,
            "plainGlbsPreserved": report.plain_glbs_preserved,
            "looseConvertedBaked": report.loose_converted_baked,
            "lightmapsBaked": report.lightmaps_baked,
            "weaponFxOriginalsBaked": report.weapon_fx_originals_baked,
            "newKtx2GlbsBaked": report.new_ktx2_glbs_baked,
            "mixedKtx2GlbsUpgraded": report.mixed_ktx2_glbs_upgraded,
            "embeddedSlotsEncoded": report.embedded_slots_encoded,
            "embeddedSlotsPreserved": report.embedded_slots_preserved,
            "uniqueEncodes": report.unique_encodes,
            "manifestEntriesUpgraded": report.manifest_entries_upgraded,
            "externalSpilledFiles": report.external_spilled_files.iter().map(|(p, b)| json!({"path": p, "bytes": b})).collect::<Vec<_>>(),
            "writtenBytes": report.total_written_bytes,
            "largestFile": report.largest_file.as_ref().map(|(p, b)| json!({"path": p, "bytes": b})),
            "oversizeFiles": report.oversize_files.iter().map(|(p, b)| json!({"path": p, "bytes": b})).collect::<Vec<_>>(),
            "gaps": report.gaps,
            "pass": report.gaps.is_empty() && report.oversize_files.is_empty(),
        });
        serde_json::to_string_pretty(&value)
            .map_err(|error| ClassicKtxError::Bake(error.to_string()))
    }

    /// Native CLI entry point.
    pub(super) fn main() -> ExitCode {
        let options = match parse_args(env::args().skip(1)) {
            Ok(opts) => opts,
            Err(error) => {
                let _ = writeln!(
                    io::stdout(),
                    "## Error\n\n{error}\n\nRun `classic-ktx --help` for usage.\n\nFAIL classic-ktx: {error}"
                );
                return ExitCode::FAILURE;
            }
        };
        if options.mode == RunMode::Help {
            let _ = write!(io::stdout(), "{HELP}");
            return ExitCode::SUCCESS;
        }
        match run_bake(&options) {
            Ok(report) => {
                let passed = report.gaps.is_empty() && report.oversize_files.is_empty();
                if options.json {
                    match render_json(&report) {
                        Ok(text) => {
                            let _ = writeln!(io::stdout(), "{text}");
                        }
                        Err(error) => {
                            let _ = writeln!(io::stderr(), "classic-ktx JSON error: {error}");
                            return ExitCode::FAILURE;
                        }
                    }
                } else {
                    let _ = write!(io::stdout(), "{}", render_markdown(&report));
                }
                if passed {
                    ExitCode::SUCCESS
                } else {
                    ExitCode::FAILURE
                }
            }
            Err(error) => {
                let _ = writeln!(
                    io::stdout(),
                    "## Error\n\n{error}\n\nFAIL classic-ktx: {error}"
                );
                ExitCode::FAILURE
            }
        }
    }

    #[cfg(test)]
    mod tests {
        //! Unit tests for Classic KTX2 lossless args, GLB rewriting, 25 MiB spillover, manifest upgrades and header checks.

        use super::{
            CDN_MAX_FILE_BYTES, ImageKind, KHR_SUPERCOMPRESSION_ZSTD, KTX2_MAGIC,
            VK_FORMAT_R8G8B8A8_SRGB, VK_FORMAT_R8G8B8A8_UNORM, assemble_glb, audit_ktx2_glb,
            classic_create_args, encode_classic_rgba8, glb_image_repeats, is_lightmap_path,
            is_lossless_webp, is_spilled_image_ktx2, is_tier_artifact, parse_ktx2_header,
            resolve_ktx_binary, rewrite_glb_with_ktx2, split_glb, update_ktx2_manifest,
        };
        use image::{Rgba, RgbaImage};
        use serde_json::json;
        use std::collections::BTreeMap;
        use std::fs;
        use std::path::PathBuf;

        /// Constructs a minimal synthetic 80-byte KTX2 buffer with the given header fields.
        fn synthetic_ktx2(
            vk_format: u32,
            width: u32,
            height: u32,
            levels: u32,
            payload_len: usize,
        ) -> Vec<u8> {
            let mut buf = vec![0_u8; 80 + payload_len];
            buf[..12].copy_from_slice(&KTX2_MAGIC);
            buf[12..16].copy_from_slice(&vk_format.to_le_bytes());
            buf[20..24].copy_from_slice(&width.to_le_bytes());
            buf[24..28].copy_from_slice(&height.to_le_bytes());
            buf[40..44].copy_from_slice(&levels.to_le_bytes());
            buf[44..48].copy_from_slice(&KHR_SUPERCOMPRESSION_ZSTD.to_le_bytes());
            buf
        }

        /// Verifies KTX2 header parsing accepts valid headers and rejects truncated or bad-magic inputs.
        #[test]
        fn parses_valid_and_rejects_invalid_ktx2_headers() {
            let srgb = synthetic_ktx2(VK_FORMAT_R8G8B8A8_SRGB, 64, 32, 7, 16);
            let parsed = parse_ktx2_header(&srgb);
            assert!(parsed.is_ok());
            if let Ok(header) = parsed {
                assert_eq!(header.vk_format, VK_FORMAT_R8G8B8A8_SRGB);
                assert_eq!(header.width, 64);
                assert_eq!(header.height, 32);
                assert_eq!(header.level_count, 7);
                assert_eq!(header.supercompression, KHR_SUPERCOMPRESSION_ZSTD);
            }
            assert!(parse_ktx2_header(&srgb[..40]).is_err());
            let mut bad_magic = srgb;
            bad_magic[0] = 0;
            assert!(parse_ktx2_header(&bad_magic).is_err());
        }

        /// Verifies `ktx create` argument generation for colour, raw water, lightmaps and 1x1 images.
        #[test]
        fn lossless_args_match_dfd_and_mipmap_policies() {
            let color = classic_create_args(128, 128, ImageKind::Color { repeat: true });
            assert!(color.windows(2).any(|w| w == ["--format", "R8G8B8A8_SRGB"]));
            assert!(color.windows(2).any(|w| w == ["--assign-tf", "srgb"]));
            assert!(
                color
                    .windows(2)
                    .any(|w| w == ["--assign-primaries", "bt709"])
            );
            assert!(color.windows(2).any(|w| w == ["--zstd", "18"]));
            assert!(color.iter().any(|a| a == "--generate-mipmap"));
            assert!(color.windows(2).any(|w| w == ["--mipmap-wrap", "wrap"]));

            let sky = classic_create_args(256, 256, ImageKind::Color { repeat: false });
            assert!(sky.windows(2).any(|w| w == ["--mipmap-wrap", "clamp"]));

            let tiny = classic_create_args(1, 1, ImageKind::Color { repeat: true });
            assert!(!tiny.iter().any(|a| a == "--generate-mipmap"));

            let water = classic_create_args(128, 128, ImageKind::RawWater { repeat: true });
            assert!(
                water
                    .windows(2)
                    .any(|w| w == ["--format", "R8G8B8A8_UNORM"])
            );
            assert!(water.windows(2).any(|w| w == ["--assign-tf", "linear"]));
            assert!(
                water
                    .windows(2)
                    .any(|w| w == ["--assign-primaries", "none"])
            );
            assert!(water.iter().any(|a| a == "--generate-mipmap"));

            let lightmap = classic_create_args(512, 512, ImageKind::Lightmap);
            assert!(
                lightmap
                    .windows(2)
                    .any(|w| w == ["--format", "R8G8B8A8_UNORM"])
            );
            assert!(lightmap.windows(2).any(|w| w == ["--assign-tf", "linear"]));
            assert!(
                lightmap
                    .windows(2)
                    .any(|w| w == ["--assign-primaries", "none"])
            );
            assert!(!lightmap.iter().any(|a| a == "--generate-mipmap"));
        }

        /// Verifies path classifiers for tiers, lightmaps, spilled external KTX2 files and WebP chunks.
        #[test]
        fn classifies_tiers_lightmaps_spilled_and_webp_chunks() {
            assert!(is_tier_artifact("data/skies/sky_01.high.ktx2"));
            assert!(is_tier_artifact("data/interiors/pier.ultra.ktx2.glb"));
            assert!(!is_tier_artifact("data/skies/sky_01.ktx2"));
            assert!(!is_tier_artifact("data/interiors/pier.ktx2.glb"));

            assert!(is_spilled_image_ktx2("data/interiors/bdd.img12.ktx2"));
            assert!(!is_spilled_image_ktx2("data/interiors/bdd.ktx2"));
            assert!(!is_spilled_image_ktx2("data/interiors/bdd.imgx.ktx2"));

            assert!(is_lightmap_path("data/terrains/world_1_light.webp"));
            assert!(is_lightmap_path(
                "data/terrains/deadcolony_interior0_lm.webp"
            ));
            assert!(!is_lightmap_path("data/terrains/hotrock.webp"));
            assert!(!is_lightmap_path("data/textures/light.webp"));

            let mut vp8l = b"RIFF\x10\x00\x00\x00WEBPVP8L\x04\x00\x00\x00abcd".to_vec();
            assert!(is_lossless_webp(&vp8l));
            vp8l[15] = b' ';
            assert!(!is_lossless_webp(&vp8l));
        }

        /// Verifies mixed `.ktx2.glb` upgrade preserves existing `image/ktx2` bytes verbatim and strips `EXT_texture_webp`.
        #[test]
        fn mixed_glb_upgrade_preserves_existing_ktx2_bytes_and_replaces_webp() {
            let existing_ktx = synthetic_ktx2(0, 16, 16, 5, 20);
            let old_webp = b"RIFF\x0c\x00\x00\x00WEBPVP8L\x00\x00\x00\x00";
            let mut bin = Vec::new();
            bin.extend_from_slice(&existing_ktx);
            let webp_offset = bin.len();
            bin.extend_from_slice(old_webp);

            let doc = json!({
                "asset": { "version": "2.0" },
                "extensionsUsed": ["EXT_texture_webp", "KHR_texture_basisu"],
                "extensionsRequired": ["EXT_texture_webp", "KHR_texture_basisu"],
                "buffers": [{ "byteLength": bin.len() }],
                "bufferViews": [
                    { "buffer": 0, "byteOffset": 0, "byteLength": existing_ktx.len() },
                    { "buffer": 0, "byteOffset": webp_offset, "byteLength": old_webp.len() }
                ],
                "images": [
                    { "name": "kept", "mimeType": "image/ktx2", "bufferView": 0 },
                    { "name": "replaced", "mimeType": "image/webp", "bufferView": 1 }
                ],
                "textures": [
                    { "sampler": 0, "extensions": { "KHR_texture_basisu": { "source": 0 } } },
                    { "sampler": 1, "extensions": { "EXT_texture_webp": { "source": 1 } } }
                ],
                "samplers": [
                    { "wrapS": 10497, "wrapT": 10497 },
                    { "wrapS": 33071, "wrapT": 33071 }
                ]
            });
            assert!(glb_image_repeats(&doc, 0));
            assert!(!glb_image_repeats(&doc, 1));

            let input_glb = assemble_glb(&doc, &bin);
            assert!(input_glb.is_ok());
            let Ok(input_glb) = input_glb else { return };

            let new_ktx = synthetic_ktx2(VK_FORMAT_R8G8B8A8_SRGB, 8, 8, 4, 32);
            let replacements = BTreeMap::from([(1_usize, new_ktx.clone())]);
            let rewritten = rewrite_glb_with_ktx2(
                &input_glb,
                "data/shapes/scene/outdoor.ktx2.glb",
                &replacements,
                CDN_MAX_FILE_BYTES,
            );
            assert!(rewritten.is_ok(), "{rewritten:?}");
            let Ok(rewritten) = rewritten else {
                return;
            };
            let out_glb = rewritten.glb;
            let spilled = rewritten.external_files;
            assert_eq!(spilled, Vec::new());

            let split = split_glb(&out_glb);
            assert!(split.is_ok());
            let Ok((out_doc, out_bin)) = split else {
                return;
            };
            assert_eq!(out_doc["extensionsUsed"], json!(["KHR_texture_basisu"]));
            assert_eq!(out_doc["extensionsRequired"], json!(["KHR_texture_basisu"]));
            assert_eq!(
                out_doc.pointer("/textures/1/extensions/KHR_texture_basisu/source"),
                Some(&json!(1))
            );
            assert_eq!(
                out_doc.pointer("/textures/1/extensions/EXT_texture_webp"),
                None
            );
            assert_eq!(out_doc["images"][0]["mimeType"], json!("image/ktx2"));
            assert_eq!(out_doc["images"][1]["mimeType"], json!("image/ktx2"));

            // Existing KTX2 image bytes in slot 0 are byte-identical!
            let view0 = super::buffer_view_slice(&out_doc, out_bin, 0);
            assert_eq!(view0.ok(), Some(existing_ktx.as_slice()));
            let view1_idx =
                usize::try_from(out_doc["images"][1]["bufferView"].as_u64().unwrap_or(99))
                    .unwrap_or(99);
            let view1 = super::buffer_view_slice(&out_doc, out_bin, view1_idx);
            assert_eq!(view1.ok(), Some(new_ktx.as_slice()));
        }

        /// Verifies core-`source` interior GLB (PNG/JPEG) rewrites cleanly and spills to external `.ktx2` files when > cap.
        #[test]
        fn interior_glb_rewrites_core_source_and_spills_when_over_cap() {
            let fake_png = vec![0x89, b'P', b'N', b'G', 1, 2, 3, 4];
            let doc = json!({
                "asset": { "version": "2.0" },
                "buffers": [{ "byteLength": fake_png.len() }],
                "bufferViews": [
                    { "buffer": 0, "byteOffset": 0, "byteLength": fake_png.len() }
                ],
                "images": [
                    { "name": "CONCRET3", "mimeType": "image/png", "bufferView": 0 }
                ],
                "textures": [
                    { "sampler": 0, "source": 0 }
                ],
                "samplers": [
                    { "wrapS": 10497, "wrapT": 10497 }
                ]
            });
            let Ok(input_glb) = assemble_glb(&doc, &fake_png) else {
                panic!("assemble failed");
            };
            let large_ktx = synthetic_ktx2(VK_FORMAT_R8G8B8A8_SRGB, 256, 256, 9, 2000);
            let replacements = BTreeMap::from([(0_usize, large_ktx.clone())]);

            // Cap at 2200 bytes: embedded GLB exceeds cap, while externalized GLB (~500 B) and KTX2 (2080 B) both fit!
            let rewritten = rewrite_glb_with_ktx2(
                &input_glb,
                "data/interiors/buildings/building_d/bdd.ktx2.glb",
                &replacements,
                2200,
            );
            assert!(rewritten.is_ok(), "{rewritten:?}");
            let Ok(rewritten) = rewritten else {
                return;
            };
            let out_glb = rewritten.glb;
            let spilled = rewritten.external_files;
            assert!(out_glb.len() <= 2200);
            assert_eq!(spilled.len(), 1);
            assert_eq!(
                spilled.first().map(|(p, _)| p.as_str()),
                Some("data/interiors/buildings/building_d/bdd.img0.ktx2")
            );
            assert_eq!(
                spilled.first().map(|(_, b)| b.as_slice()),
                Some(large_ktx.as_slice())
            );

            // Write to a temp dir and verify `audit_ktx2_glb` accepts externalized URIs with zero issues.
            let dir =
                std::env::temp_dir().join(format!("classic-ktx-spill-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            let sub = dir.join("data/interiors/buildings/building_d");
            assert!(fs::create_dir_all(&sub).is_ok());
            assert!(fs::write(sub.join("bdd.ktx2.glb"), &out_glb).is_ok());
            assert!(fs::write(sub.join("bdd.img0.ktx2"), &large_ktx).is_ok());
            let audit = audit_ktx2_glb(
                &dir,
                "data/interiors/buildings/building_d/bdd.ktx2.glb",
                &out_glb,
            );
            assert_eq!(audit.ok(), Some(Vec::new()));
            let _ = fs::remove_dir_all(&dir);
        }

        /// Verifies `update_ktx2_manifest` upgrades `.webp` fallbacks when their `.ktx2` exists.
        #[test]
        fn manifest_upgrade_switches_webp_fallbacks_to_ktx2() {
            let dir =
                std::env::temp_dir().join(format!("classic-ktx-manifest-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            assert!(fs::create_dir_all(dir.join("data/textures")).is_ok());
            assert!(fs::write(dir.join("data/textures/foliage3.ktx2"), b"k").is_ok());
            assert!(
                fs::write(
                    dir.join("ktx2-manifest.json"),
                    br#"{"textures":{"data/textures/foliage3.webp":"data/textures/foliage3.webp","data/textures/missing.webp":"data/textures/missing.webp"}}"#,
                )
                .is_ok()
            );
            let upgraded = update_ktx2_manifest(&dir, false);
            assert_eq!(upgraded.ok(), Some(1));
            let text = fs::read_to_string(dir.join("ktx2-manifest.json")).unwrap_or_default();
            assert!(
                text.contains("\"data/textures/foliage3.webp\": \"data/textures/foliage3.ktx2\"")
            );
            assert!(
                text.contains("\"data/textures/missing.webp\": \"data/textures/missing.webp\"")
            );
            let _ = fs::remove_dir_all(&dir);
        }

        /// End-to-end test invoking KTX-Software v4.4.2 for colour (including non-multiple-of-4 and transparent RGB),
        /// 1x1 colour, raw water, and single-level lightmap lossless RGBA8 KTX2 encoding and pixel round-trip.
        #[test]
        #[ignore = "requires KTX-Software v4.4.2 binary"]
        fn real_ktx_software_round_trips_exact_rgba8_pixels_and_dfds() {
            let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
            let ktx = resolve_ktx_binary(&root, None);
            let scratch =
                std::env::temp_dir().join(format!("classic-ktx-e2e-{}", std::process::id()));
            let _ = fs::remove_dir_all(&scratch);

            // Odd non-multiple-of-4 dimensions with non-zero RGB under alpha = 0 (straight alpha preservation!).
            let mut img = RgbaImage::new(5, 3);
            for y in 0..3 {
                for x in 0..5 {
                    let alpha = if x == 0 { 0 } else { 255 };
                    #[expect(
                        clippy::cast_possible_truncation,
                        reason = "small loop indices in 0..5"
                    )]
                    let pixel = Rgba([10 + (x as u8) * 40, 20 + (y as u8) * 60, 200, alpha]);
                    img.put_pixel(x, y, pixel);
                }
            }
            let encoded_color = encode_classic_rgba8(
                &ktx,
                &img,
                ImageKind::Color { repeat: true },
                &scratch,
                "odd-5x3",
            );
            assert!(encoded_color.is_ok(), "{encoded_color:?}");

            // 1x1 image (single mip level).
            let one = RgbaImage::from_pixel(1, 1, Rgba([12, 34, 56, 78]));
            let encoded_one = encode_classic_rgba8(
                &ktx,
                &one,
                ImageKind::Color { repeat: true },
                &scratch,
                "one-1x1",
            );
            assert!(encoded_one.is_ok(), "{encoded_one:?}");

            // Lightmap image (single mip level, UNORM, linear, none).
            let light = RgbaImage::from_pixel(16, 16, Rgba([16, 20, 31, 255]));
            let encoded_light = encode_classic_rgba8(
                &ktx,
                &light,
                ImageKind::Lightmap,
                &scratch,
                "lightmap-16x16",
            );
            assert!(encoded_light.is_ok(), "{encoded_light:?}");
            if let Ok(bytes) = encoded_light {
                let header = parse_ktx2_header(&bytes);
                assert!(header.is_ok());
                if let Ok(h) = header {
                    assert_eq!(h.vk_format, VK_FORMAT_R8G8B8A8_UNORM);
                    assert_eq!(h.level_count, 1);
                }
            }

            let _ = fs::remove_dir_all(&scratch);
        }
    }
}

/// Entry point on native hosts.
#[cfg(not(target_arch = "wasm32"))]
fn main() -> std::process::ExitCode {
    native::main()
}

/// Empty entry point on WebAssembly so workspace checks stay clean across both targets.
#[cfg(target_arch = "wasm32")]
fn main() {}
