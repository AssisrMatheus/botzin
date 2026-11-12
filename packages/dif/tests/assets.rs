//! T-012 oracle, parser half: every `.dif` under `work/assets/` parses to its last byte (`parse` fails on an unread
//! byte) and every surface of every detail level resolves to a polygon whose indices lie inside their tables.
//!
//! The files are original data under `work/assets/` (git-ignored, INV-ORIGINALS-001); when the directory is absent
//! each test says it skipped and passes, so a clean checkout stays green. Run with `--nocapture` to read the report.
#![cfg(not(target_arch = "wasm32"))]

use std::fs;
use std::path::{Path, PathBuf};

use botzin_dif::{DifError, InteriorResource};

/// Result of a fallible test step.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// Fails the test with `message` unless `condition` holds (a `Result` instead of a panic, as the lint set asks).
fn ensure(condition: bool, message: &str) -> Check<()> {
    if condition {
        Ok(())
    } else {
        Err(message.into())
    }
}

/// Prints one report line (the test binary's stdout is the oracle report).
#[expect(
    clippy::print_stdout,
    reason = "the test reports per-file results with --nocapture"
)]
fn report(line: &str) {
    println!("{line}");
}

/// `work/assets/data/interiors` of the repository checkout.
fn interiors_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../work/assets/data/interiors")
}

/// Every `.dif` below `dir`, sorted.
fn dif_files(dir: &Path) -> Check<Vec<PathBuf>> {
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(next) = stack.pop() {
        for entry in fs::read_dir(&next)? {
            let path = entry?.path();
            if path.is_dir() {
                stack.push(path);
            } else if path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("dif"))
            {
                out.push(path);
            }
        }
    }
    out.sort();
    Ok(out)
}

/// All seven files parse to the last byte and every surface resolves.
#[test]
fn all_seven_files_parse_to_the_last_byte() -> Check<()> {
    let dir = interiors_dir();
    if !dir.is_dir() {
        report("SKIP: work/assets/data/interiors is absent");
        return Ok(());
    }
    let files = dif_files(&dir)?;
    ensure(files.len() == 7, "the game ships seven DIF files")?;
    for path in &files {
        let bytes = fs::read(path)?;
        let resource = InteriorResource::parse(&bytes)?;
        let level0 = resource.detail_levels.first().ok_or("no detail level")?;
        let mut polygons = 0;
        for level in &resource.detail_levels {
            for surface in 0..level.surfaces.len() {
                let polygon = level.polygon(surface)?;
                let count = level
                    .surfaces
                    .get(surface)
                    .map(|s| usize::from(s.winding_count));
                ensure(
                    count == Some(polygon.points.len()),
                    "polygon size differs from the surface's winding count",
                )?;
                polygons += 1;
            }
        }
        report(&format!(
            "PASS {} bytes {}/{} levels {} surfaces(L0) {} polygons(all) {} lightmaps(L0) {} materials(L0) {} subobjects {} triggers {} followers {} fields {} nodes {} entities {} vehicle {} border {:?}",
            path.file_name().and_then(|n| n.to_str()).unwrap_or("?"),
            bytes.len(),
            bytes.len(),
            resource.detail_levels.len(),
            level0.surfaces.len(),
            polygons,
            level0.lightmaps.len(),
            level0.materials.len(),
            resource.sub_objects.len(),
            resource.triggers.len(),
            resource.path_followers.len(),
            resource.force_fields.len(),
            resource.ai_special_nodes.len(),
            resource.game_entities.len(),
            resource.vehicle_collision.is_some(),
            level0.lightmap_border_size,
        ));
    }
    Ok(())
}

/// A truncated real file fails (the parser does not guess), and a file with a byte appended is refused.
#[test]
fn damaged_real_files_fail() -> Check<()> {
    let dir = interiors_dir();
    if !dir.is_dir() {
        report("SKIP: work/assets/data/interiors is absent");
        return Ok(());
    }
    let Some(path) = dif_files(&dir)?.into_iter().next() else {
        return Ok(());
    };
    let mut bytes = fs::read(&path)?;
    let mut longer = bytes.clone();
    longer.push(0);
    ensure(
        matches!(
            InteriorResource::parse(&longer),
            Err(DifError::Trailing { unread: 1, .. })
        ),
        "an appended byte must be reported as unread",
    )?;
    let _last = bytes.pop();
    ensure(
        InteriorResource::parse(&bytes).is_err(),
        "a truncated file must fail",
    )?;
    Ok(())
}
