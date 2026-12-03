//! Local material-review routes. Model URLs index trusted catalog entries, never arbitrary paths.
use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tiny_http::{Header, Method, Request, Response, ResponseBox};

use super::{Asset, Failure, pbr_catalog, pbr_world, response};

/// Material-map methods in the export manifest.
const NORMAL: &str = "pbr_normal_ai";
/// Original texel gradients provide the alternative to the learned normal map.
const SOBEL: &str = "pbr_normal_sobel";
/// Exported scalar roughness.
const ROUGH: &str = "pbr_roughness_ai";
/// Exported scalar relief.
const HEIGHT: &str = "pbr_height_ai";

/// The controls submitted by the reviewer.
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Choice {
    /// Index of the original owner on which the material was approved.
    model: usize,
    /// Albedo recipe observed by the reviewer, checked against the live selection.
    recipe: String,
    /// Use the selected high-resolution albedo.
    albedo: bool,
    /// Off, learned normal, or Sobel normal.
    normal: String,
    /// Use the roughness map.
    roughness: bool,
    /// Use the height map.
    height: bool,
}

/// Paths and lazily built texture-to-model associations for this manifest.
pub(super) struct Review {
    /// Converted original GLBs and material assets.
    converted: PathBuf,
    /// Root of the original asset inventory.
    originals: PathBuf,
    /// One catalog record per source, or null for UI.
    bindings: Option<Vec<Value>>,
}

impl Review {
    /// Constructs a review without requiring the game data for the older albedo workflow.
    pub(super) fn new(converted: PathBuf, originals: PathBuf) -> Self {
        Self {
            converted,
            originals,
            bindings: None,
        }
    }

    /// Builds the owner catalog once. A missing input can be supplied and the request retried.
    fn prepare(&mut self, assets: &[Asset], root: &Path, db: &Connection) -> Result<(), Failure> {
        if self.bindings.is_none() {
            let sources: Vec<_> = assets.iter().map(|a| a.source.as_str()).collect();
            let cache = root.join("pbr-review-cache");
            fs::create_dir_all(&cache)?;
            let mut models =
                pbr_catalog::catalog(&sources, &self.converted, &self.originals, &cache)?;
            pbr_world::enrich(
                &mut models,
                &sources,
                &self.converted,
                &self.originals,
                &cache,
            )?;
            if models.len() != assets.len() {
                return Err("catalog length differs from manifest".into());
            }
            db.execute_batch("CREATE TABLE IF NOT EXISTS pbr_selections(source TEXT PRIMARY KEY, decision TEXT NOT NULL)")?;
            self.bindings = Some(models);
        }
        Ok(())
    }

    /// Serves the standalone page, pinned library modules and local review data.
    pub(super) fn route(
        &mut self,
        parts: &[&str],
        request: &mut Request,
        assets: &[Asset],
        root: &Path,
        db: &Connection,
    ) -> Result<ResponseBox, Failure> {
        match (request.method(), parts) {
            (&Method::Get, ["pbr"] | ["pbr", ""]) => {
                return Ok(response(
                    include_bytes!("pbr.html").as_slice(),
                    "text/html; charset=utf-8",
                    200,
                ));
            }
            (&Method::Get, ["pbr", "view.js"]) => {
                return Ok(response(
                    include_bytes!("pbr-view.js").as_slice(),
                    "text/javascript",
                    200,
                ));
            }
            (&Method::Get, ["pbr", "three", rest @ ..]) => {
                if !(rest.starts_with(&["build"]) || rest.starts_with(&["examples", "jsm"]))
                    || rest
                        .last()
                        .is_none_or(|s| Path::new(s).extension().is_none_or(|e| e != "js"))
                {
                    return Ok(missing());
                }
                let lib = Path::new(env!("CARGO_MANIFEST_DIR")).join("node_modules/three");
                return static_file(&lib, &rest.join("/"), "text/javascript");
            }
            _ => {}
        }
        self.prepare(assets, root, db)?;
        let catalog = self.bindings.as_deref().ok_or("catalog unavailable")?;
        match (request.method(), parts) {
            (&Method::Get, ["pbr", "catalog"]) => catalog_response(assets, catalog, db),
            (&Method::Get, ["pbr", "bitmap", index]) => {
                let Some(asset) = index.parse::<usize>().ok().and_then(|i| assets.get(i)) else {
                    return Ok(missing());
                };
                if !jpeg(&asset.source) || !asset.source.starts_with("game/base/data/shapes/") {
                    return Ok(missing());
                }
                static_file(&self.originals, &asset.source, "image/jpeg")
            }
            (&Method::Get, ["pbr", "model", index, owner, rest @ ..]) => {
                let Some(model) = lookup(catalog, index)
                    .and_then(|o| o.get("models"))
                    .and_then(|m| m.get(owner.parse::<usize>().ok()?))
                else {
                    return Ok(missing());
                };
                let entry = match rest {
                    [] => model,
                    [context_index] => model
                        .pointer("/context/objects")
                        .and_then(|m| m.get(context_index.parse::<usize>().ok()?))
                        .unwrap_or(&Value::Null),
                    _ => return Ok(missing()),
                };
                let Some(path) = entry.get("path").and_then(Value::as_str) else {
                    return Ok(missing());
                };
                if let Some(file) = path.strip_prefix("@world/") {
                    static_file(&root.join("pbr-review-cache"), file, "model/gltf-binary")
                } else {
                    static_file(&self.converted, path, "model/gltf-binary")
                }
            }
            (&Method::Post, ["pbr", "approve", index]) => {
                let Some((asset, owners)) = index
                    .parse::<usize>()
                    .ok()
                    .and_then(|i| assets.get(i).zip(catalog.get(i)))
                    .filter(|(_, o)| !o.is_null())
                else {
                    return Ok(missing());
                };
                let mut body = Vec::new();
                let _ = request.as_reader().take(4097).read_to_end(&mut body)?;
                if body.len() > 4096 {
                    return Ok(response("Decision too large", "text/plain", 413));
                }
                let Ok(choice) = serde_json::from_slice::<Choice>(&body) else {
                    return Ok(response("Invalid material decision", "text/plain", 400));
                };
                approve(asset, owners, db, &choice)
            }
            _ => Ok(missing()),
        }
    }
}

/// Serializes every eligible source and its last saved review.
fn catalog_response(
    assets: &[Asset],
    catalog: &[Value],
    db: &Connection,
) -> Result<ResponseBox, Failure> {
    let mut items = Vec::new();
    for (index, (asset, owners)) in assets
        .iter()
        .zip(catalog)
        .enumerate()
        .filter(|(_, (_, o))| !o.is_null())
    {
        let recipe = albedo_recipe(db, asset)?;
        let saved: Option<String> = db
            .query_row(
                "SELECT decision FROM pbr_selections WHERE source=?1",
                [&asset.source],
                |r| r.get(0),
            )
            .optional()?;
        let saved = saved
            .map(|value| serde_json::from_str::<Value>(&value))
            .transpose()?
            .filter(|choice| {
                choice.pointer("/settings/recipe").and_then(Value::as_str) == Some(recipe.as_str())
                    && choice["files"].as_object().is_some_and(|files| {
                        files.values().all(|file| {
                            asset
                                .exports
                                .values()
                                .any(|path| Some(path.as_str()) == file.as_str())
                        })
                    })
            });
        items.push(json!({"index":index,"source":asset.source,"recipe":recipe,"size":asset.size,"maps":map_urls(asset,index,&recipe),"owners":owners,"saved":saved}));
    }
    Ok(response(
        serde_json::to_vec(&items)?,
        "application/json",
        200,
    ))
}

/// Finds one manifest entry by numeric URL component.
fn lookup<'a>(catalog: &'a [Value], index: &str) -> Option<&'a Value> {
    catalog.get(index.parse::<usize>().ok()?)
}

/// Resolves the exact selected albedo path to its recipe key.
fn albedo_recipe(db: &Connection, asset: &Asset) -> Result<String, Failure> {
    let selected: Option<String> = db
        .query_row(
            "SELECT file FROM selections WHERE source=?1",
            [&asset.source],
            |r| r.get(0),
        )
        .optional()?;
    Ok(asset
        .exports
        .iter()
        .find(|(_, path)| Some(*path) == selected.as_ref())
        .map_or("", |(key, _)| key)
        .into())
}

/// A DTS texture that was recompressed inside its converted model.
fn jpeg(path: &str) -> bool {
    Path::new(path)
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("jpg") || ext.eq_ignore_ascii_case("jpeg"))
}

/// Available full-resolution layers, served by the same whitelist as the albedo board.
fn map_urls(asset: &Asset, index: usize, recipe: &str) -> Value {
    let url = |k: &str| {
        asset
            .exports
            .contains_key(k)
            .then(|| format!("/image/{index}/{k}"))
    };
    json!({"albedo":url(recipe),"normal":url(NORMAL),"sobel":url(SOBEL),"roughness":url(ROUGH),"height":url(HEIGHT),"original":url("original_nearest")})
}

/// Commits the exact layer files together. Rejects stale albedo and unknown models or methods.
fn approve(
    asset: &Asset,
    owners: &Value,
    db: &Connection,
    choice: &Choice,
) -> Result<ResponseBox, Failure> {
    let models = owners.get("models").and_then(Value::as_array);
    let model = models.and_then(|items| items.get(choice.model));
    if model.is_none() && !(choice.model == 0 && models.is_some_and(Vec::is_empty)) {
        return Ok(missing());
    }
    if albedo_recipe(db, asset)? != choice.recipe {
        return Ok(response(
            "Albedo changed. Reload the review.",
            "text/plain",
            409,
        ));
    }
    if model.is_some_and(|m| m["slot"] == "lightMap" || m["unlit"] == true)
        && (choice.normal != "off" || choice.roughness || choice.height)
    {
        return Ok(response("This material is unlit", "text/plain", 400));
    }
    let normal = match choice.normal.as_str() {
        "off" => None,
        "normal" => Some(NORMAL),
        "sobel" => Some(SOBEL),
        _ => return Ok(response("Unknown normal method", "text/plain", 400)),
    };
    let mut files = serde_json::Map::new();
    for (layer, key) in [
        ("albedo", choice.albedo.then_some(choice.recipe.as_str())),
        ("normal", normal),
        ("roughness", choice.roughness.then_some(ROUGH)),
        ("height", choice.height.then_some(HEIGHT)),
    ] {
        if let Some(key) = key {
            let Some(path) = asset.exports.get(key) else {
                return Ok(response("Layer is unavailable", "text/plain", 400));
            };
            let _ = files.insert(layer.into(), json!(path));
        }
    }
    let binding = model.map(|m| json!({
        "materials": m["materials"], "slot": m["slot"], "ifl": m["ifl"], "lightmap": m["lightmap"]
    }));
    let decision = json!({"settings": choice,"files":files,"owner":model.and_then(|v|v.get("path")),"binding":binding});
    let _ = db.execute("INSERT INTO pbr_selections(source,decision) VALUES (?1,?2) ON CONFLICT(source) DO UPDATE SET decision=excluded.decision", [&asset.source,&decision.to_string()])?;
    Ok(response(
        serde_json::to_vec(&decision)?,
        "application/json",
        200,
    ))
}

/// Streams only files below one canonical asset directory.
fn static_file(root: &Path, relative: &str, mime: &str) -> Result<ResponseBox, Failure> {
    if !Path::new(relative)
        .components()
        .all(|c| matches!(c, Component::Normal(_)))
    {
        return Ok(missing());
    }
    let root = root.canonicalize()?;
    let Ok(path) = root.join(relative).canonicalize() else {
        return Ok(missing());
    };
    if !path.starts_with(&root) || !path.is_file() {
        return Ok(missing());
    }
    let mut reply = Response::from_file(File::open(path)?);
    if let Ok(header) = Header::from_bytes("Content-Type", mime) {
        reply.add_header(header);
    }
    Ok(reply.boxed())
}

/// Uniform response for invalid indices and inaccessible files.
fn missing() -> ResponseBox {
    response("Unknown review asset", "text/plain", 404)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An approval stores the actual enabled exports, can replace an earlier answer, and preserves the albedo review.
    #[test]
    fn approvals_round_trip_and_reject_stale_recipes() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE selections(source TEXT PRIMARY KEY,file TEXT); CREATE TABLE pbr_selections(source TEXT PRIMARY KEY,decision TEXT); INSERT INTO selections VALUES ('skin','skin.png')").unwrap();
        let asset: Asset = serde_json::from_value(json!({
            "source":"skin","size":[2,2],"exports":{"selected":"skin.png",SOBEL:"surface.png"}
        }))
        .unwrap();
        let owners = json!({"models":[{"path":"bot.glb"}]});
        let mut choice = Choice {
            model: 0,
            recipe: "selected".into(),
            albedo: true,
            normal: "sobel".into(),
            roughness: false,
            height: false,
        };
        let read = || -> Result<Value, Failure> {
            let value: String = db.query_row(
                "SELECT decision FROM pbr_selections WHERE source='skin'",
                [],
                |r| r.get(0),
            )?;
            Ok(serde_json::from_str(&value)?)
        };
        assert_eq!(
            approve(&asset, &owners, &db, &choice)
                .unwrap()
                .status_code()
                .0,
            200
        );
        assert_eq!(
            read().unwrap()["files"],
            json!({"albedo":"skin.png","normal":"surface.png"})
        );
        choice.normal = "off".into();
        assert_eq!(
            approve(&asset, &owners, &db, &choice)
                .unwrap()
                .status_code()
                .0,
            200
        );
        assert_eq!(read().unwrap()["files"], json!({"albedo":"skin.png"}));
        choice.roughness = true;
        assert_eq!(
            approve(&asset, &owners, &db, &choice)
                .unwrap()
                .status_code()
                .0,
            400
        );
        choice.recipe = "old".into();
        assert_eq!(
            approve(&asset, &owners, &db, &choice)
                .unwrap()
                .status_code()
                .0,
            409
        );
        assert_eq!(read().unwrap()["settings"]["recipe"], "selected");
        assert_eq!(albedo_recipe(&db, &asset).unwrap(), "selected");
    }
}
