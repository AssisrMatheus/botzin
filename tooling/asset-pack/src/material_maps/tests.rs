//! Regression tests for tier deduplication, portable recipes and tangent-space filtering.
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

use image::{Rgb, RgbImage};
use serde_json::json;

use super::{Job, channel, digest, encode};

/// The small-source high and ultra tiers coincide. Classic and low share a file, scalar and normal encodes differ.
#[test]
fn planning_keeps_channel_semantics_and_verifies_the_recipe() {
    let scratch = std::env::temp_dir().join(format!("material-plan-{}", std::process::id()));
    fs::create_dir_all(&scratch).unwrap();
    let path = scratch.join("source.png");
    RgbImage::new(32, 16).save(&path).unwrap();
    let row = json!({"file":"source.png", "sha256":digest(&fs::read(&path).unwrap())});
    let mut jobs = BTreeMap::new();
    let normals = channel(&row, "normal", &scratch, &mut jobs).unwrap();
    assert_eq!(normals.get("classic"), normals.get("low"));
    assert!(normals.contains_key("high"));
    assert!(!normals.contains_key("ultra"));
    assert_eq!(
        channel(&row, "sobel", &scratch, &mut jobs).unwrap(),
        normals
    );
    let roughness = channel(&row, "roughness", &scratch, &mut jobs).unwrap();
    assert_ne!(roughness, normals);
    assert_eq!(jobs.len(), 6);
    fs::write(path, b"changed").unwrap();
    assert!(channel(&row, "height", &scratch, &mut jobs).is_err());
    fs::remove_dir_all(scratch).unwrap();
}

/// Exercises the actual transcoder on opposed tilted normals. Their coarsest mip must point straight out.
#[test]
#[ignore = "requires KTX-Software 4.4.2 on PATH or BOTZIN_KTX"]
fn normal_map_preserves_xyz_and_renormalizes_the_mip_tail() {
    let ktx = PathBuf::from(std::env::var_os("BOTZIN_KTX").unwrap_or_else(|| "ktx".into()));
    let scratch = std::env::temp_dir().join(format!("material-mip-{}", std::process::id()));
    fs::create_dir_all(&scratch).unwrap();
    let input = scratch.join("normals.png");
    let positive = [204_u8, 128, 230];
    let negative = [51_u8, 128, 230];
    RgbImage::from_fn(8, 8, |x, _| Rgb(if x < 4 { positive } else { negative }))
        .save(&input)
        .unwrap();
    let dst = scratch.join("normals.ktx2");
    encode(
        &ktx,
        &Job {
            input,
            size: (8, 8),
            normal: true,
        },
        &dst,
    )
    .unwrap();
    for (level, expected) in [("0", positive), ("3", [128, 128, 255])] {
        let png = scratch.join(format!("{level}.png"));
        let result = Command::new(&ktx)
            .args(["extract", "--transcode", "rgba8", "--level", level])
            .arg(&dst)
            .arg(&png)
            .output()
            .unwrap();
        assert!(result.status.success(), "{result:?}");
        let pixel = image::open(png).unwrap().into_rgb8().get_pixel(0, 0).0;
        assert!(
            pixel
                .into_iter()
                .zip(expected)
                .all(|(a, b)| a.abs_diff(b) <= 3),
            "{pixel:?} expected {expected:?}"
        );
    }
    fs::remove_dir_all(scratch).unwrap();
}
