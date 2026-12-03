//! Join the existing release route resolver and albedo coverage to the reviewed source IDs.
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;
use std::process::Command;

use asset_pack::reviewed_ktx::{Selection, glb_images, resolve_glb_image_selection};
use serde_json::Value;

use super::Result;

/// Route basename without a file format and optional quality suffix. Dot suffixes inside an original stem survive.
fn stem(path: &str) -> Option<&str> {
    let path = path.trim_start_matches('/');
    let base = [
        ".ktx2.glb",
        ".glb",
        ".ktx2",
        ".webp",
        ".png",
        ".jpg",
        ".jpeg",
    ]
    .iter()
    .find_map(|ext| path.strip_suffix(ext))?;
    Some(
        [".classic", ".low", ".medium", ".high", ".ultra"]
            .iter()
            .find_map(|tier| base.strip_suffix(tier))
            .unwrap_or(base),
    )
}

/// Stores a normalized alias and rejects conflicting source assignments.
fn bind<T: PartialEq>(map: &mut BTreeMap<String, T>, key: &str, value: T) -> Result<()> {
    if let Some(old) = map.get(key) {
        if old != &value {
            return Err(format!("conflicting material-map binding: {key}").into());
        }
    } else {
        let _ = map.insert(key.to_owned(), value);
    }
    Ok(())
}

/// Named image sources per model alias.
type Models = BTreeMap<String, BTreeMap<String, String>>;

/// Reuses the release stager's own mapping so future route families participate automatically.
fn routes() -> Result<Vec<(String, String)>> {
    let result = Command::new("bun").args(["-e",
        "import {listReleaseRoutes} from './apps/game/dev-routes.mjs'; console.log(JSON.stringify([...listReleaseRoutes({materialMaps:false})]))"
    ]).output()?;
    if !result.status.success() {
        return Err(String::from_utf8_lossy(&result.stderr).into_owned().into());
    }
    Ok(serde_json::from_slice(&result.stdout)?)
}

/// Resolves physical names, game file routes, world library routes and legacy lobby aliases.
pub(super) fn build(
    out: &Path,
    world: &BTreeMap<String, Selection>,
) -> Result<(BTreeMap<String, String>, Models)> {
    let coverage: Value =
        serde_json::from_slice(&fs::read(out.join("reviewed-ktx-coverage.json"))?)?;
    let mut loose = BTreeMap::new();
    let mut models = Models::new();
    for (original, entry) in coverage
        .get("world")
        .and_then(Value::as_object)
        .ok_or("missing reviewed coverage")?
    {
        let id = original
            .trim_start_matches("game/base/")
            .to_ascii_lowercase();
        for output in entry
            .get("outputs")
            .and_then(Value::as_array)
            .ok_or("missing albedo outputs")?
        {
            let path = output
                .get("path")
                .and_then(Value::as_str)
                .ok_or("missing output path")?;
            let extension = Path::new(path).extension();
            if extension.is_some_and(|ext| ext.eq_ignore_ascii_case("ktx2"))
                && !path.contains(".img")
            {
                bind(
                    &mut loose,
                    &stem(path)
                        .ok_or("invalid texture path")?
                        .to_ascii_lowercase(),
                    id.clone(),
                )?;
            }
            if !extension.is_some_and(|ext| ext.eq_ignore_ascii_case("glb")) {
                continue;
            }
            let model = stem(path).ok_or("invalid model path")?;
            let key = model.to_ascii_lowercase();
            if models.contains_key(&key) {
                continue;
            }
            let dir = model.rsplit_once('/').ok_or("missing model directory")?.0;
            let mut names = BTreeMap::new();
            for (name, _) in glb_images(&fs::read(out.join(format!("{model}.glb")))?)? {
                if let Some(selection) = resolve_glb_image_selection(world, dir, &name) {
                    bind(
                        &mut names,
                        &name.to_ascii_lowercase(),
                        selection
                            .source
                            .trim_start_matches("game/base/")
                            .to_ascii_lowercase(),
                    )?;
                }
            }
            if let Some(tail) = key.strip_prefix("data/shapes/scene/") {
                bind(&mut models, &format!("statics/{tail}"), names.clone())?;
            }
            bind(&mut models, &key, names)?;
        }
    }
    for (route, file) in routes()? {
        let route = route.to_ascii_lowercase();
        let Some(alias) = stem(&route) else { continue };
        let file = file.replace('\\', "/").to_ascii_lowercase();
        let Some((_, tail)) = file.rsplit_once("/data/") else {
            continue;
        };
        let full = format!("data/{tail}");
        let Some(key) = stem(&full) else { continue };
        if Path::new(&route)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("glb"))
        {
            if let Some(names) = models.get(key).cloned() {
                bind(&mut models, alias, names)?;
            }
        } else if let Some(source) = loose
            .get(key)
            .cloned()
            .or_else(|| world.contains_key(&full).then_some(full.clone()))
        {
            bind(&mut loose, alias, source)?;
        }
    }
    // The lobby flattens scene/ statics and also accepts shape paths outside scene/.
    for (key, names) in models.clone() {
        if let Some(tail) = key.strip_prefix("data/shapes/")
            && !tail.starts_with("scene/")
        {
            let _ = models.entry(format!("statics/{tail}")).or_insert(names);
        }
    }
    let covered: BTreeSet<_> = loose
        .values()
        .chain(models.values().flat_map(BTreeMap::values))
        .collect();
    if let Some(id) = world.keys().find(|id| !covered.contains(id)) {
        return Err(format!("reviewed source has no material-map binding: {id}").into());
    }
    Ok((loose, models))
}

#[cfg(test)]
mod tests {
    //! Tests runtime normalization for both standalone and model routes.
    use super::stem;

    /// Retains the individual source extension for same-stem albedos and strips quality for classic model aliases.
    #[test]
    fn normalized_routes_preserve_disambiguated_stems() {
        assert_eq!(
            stem("/world-library/terrains/detail1.png.high.ktx2"),
            Some("world-library/terrains/detail1.png")
        );
        assert_eq!(stem("statics/tree.classic.ktx2.glb"), Some("statics/tree"));
        assert_eq!(stem("environment/sky_01.webp"), Some("environment/sky_01"));
        assert_eq!(stem("content.json"), None);
    }
}
