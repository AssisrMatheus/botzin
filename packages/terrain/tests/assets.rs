//! Compare all local TER assets with the independent header scanner.
#![cfg(not(target_arch = "wasm32"))]

use std::{fs, path::Path, process::Command};

/// Compares each terrain's raw range and layer names to asset-headers.
fn compare_assets() -> Result<usize, Box<dyn std::error::Error>> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let assets = root.join("work/assets/data/missions");
    let mut count = 0;
    for entry in fs::read_dir(assets)? {
        let path = entry?.path();
        if path
            .extension()
            .is_none_or(|extension| !extension.eq_ignore_ascii_case("ter"))
        {
            continue;
        }
        let terrain = botzin_terrain::parse(&fs::read(&path)?)?;
        let output = Command::new("bun")
            .arg(root.join("tooling/asset-headers/src/main.ts"))
            .arg("file")
            .arg(&path)
            .current_dir(&root)
            .output()?;
        let report = String::from_utf8(output.stdout)?;
        let range = format!(
            "| heightRange | {}..{} |",
            terrain.heights.iter().min().ok_or("empty heights")?,
            terrain.heights.iter().max().ok_or("empty heights")?
        );
        let names = format!("| materials | {} |", terrain.material_names.join(","));
        if !output.status.success() || !report.contains(&range) || !report.contains(&names) {
            return Err(format!(
                "{}: header mismatch: {range}, {names}\n{report}",
                path.display()
            )
            .into());
        }
        count += 1;
    }
    Ok(count)
}

/// The local asset set contains nine files and every report agrees.
#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and asset-headers"]
fn asset_headers_parity() {
    let result = compare_assets();
    assert!(matches!(result, Ok(9)), "{result:?}");
}
