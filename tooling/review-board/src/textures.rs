//! Local, resumable review of full-resolution texture exports.

#[path = "pbr.rs"]
mod pbr;
#[path = "pbr_catalog.rs"]
mod pbr_catalog;
#[path = "pbr_world.rs"]
mod pbr_world;

use std::collections::{BTreeMap, HashSet};
use std::error::Error;
use std::fs::File;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tiny_http::{Header, Method, Request, Response, ResponseBox, Server};

/// Errors visible to the operator at the CLI or through the local API.
type Failure = Box<dyn Error + Send + Sync>;

/// Subset of the batch manifest used for visual review.
#[derive(Deserialize)]
struct Manifest {
    /// Assets in stable batch order.
    assets: Vec<Asset>,
}

/// All the selectable files for one source.
#[derive(Deserialize, Serialize)]
struct Asset {
    /// Stable identifier for persisted decisions.
    source: String,
    /// Original dimensions in pixels.
    size: [u32; 2],
    /// Method id to exact path relative to the export directory.
    exports: BTreeMap<String, String>,
}

/// Constructs a typed HTTP response.
fn response(body: impl Into<Vec<u8>>, mime: &str, status: u16) -> ResponseBox {
    let mut reply = Response::from_data(body).with_status_code(status);
    for (name, value) in [
        ("Content-Type", mime),
        ("Cache-Control", "no-store"),
        ("X-Frame-Options", "DENY"),
    ] {
        if let Ok(header) = Header::from_bytes(name, value) {
            reply.add_header(header);
        }
    }
    reply.boxed()
}

/// Finds the requested header without case sensitivity.
fn header<'a>(request: &'a Request, key: &str) -> Option<&'a str> {
    request
        .headers()
        .iter()
        .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(key))
        .map(|h| h.value.as_str())
}

/// Returns the queue and the latest committed selections, including revisions from other tabs.
fn catalog(assets: &[Asset], db: &Connection) -> Result<ResponseBox, Failure> {
    let mut statement = db.prepare("SELECT source, file, rowid FROM selections")?;
    let saved: BTreeMap<String, (String, i64)> = statement
        .query_map([], |row| Ok((row.get(0)?, (row.get(1)?, row.get(2)?))))?
        .collect::<Result<_, _>>()?;
    let queue: Vec<_> = assets
        .iter()
        .map(|asset| {
            let selection = saved
                .get(&asset.source)
                .and_then(|(path, order)| {
                    let (key, _) = asset.exports.iter().find(|(_, value)| *value == path)?;
                    Some((path, key, order))
                });
            serde_json::json!({"source": asset.source, "picked": selection.map(|s| s.0), "method": selection.map(|s| s.1), "order": selection.map(|s| s.2)})
        })
        .collect();
    Ok(response(
        serde_json::to_vec(&queue)?,
        "application/json",
        200,
    ))
}

/// Serves only manifest-listed PNGs and commits exactly one source/file pair per choice.
fn route(
    request: &mut Request,
    assets: &[Asset],
    root: &Path,
    db: &Connection,
    host: &str,
    physical: &mut pbr::Review,
) -> Result<ResponseBox, Failure> {
    let method = request.method();
    if header(request, "Host") != Some(host)
        || (method == &Method::Post
            && header(request, "Origin") != Some(format!("http://{host}").as_str()))
    {
        return Ok(response("Invalid origin", "text/plain", 403));
    }
    let url = request.url().to_string();
    let parts: Vec<_> = url.trim_start_matches('/').split('/').collect();
    let missing = || response("Unknown texture or option", "text/plain", 404);
    if parts.first() == Some(&"pbr") {
        return physical.route(&parts, request, assets, root, db);
    }
    match (method, parts.as_slice()) {
        (&Method::Get, [""]) => Ok(response(
            include_bytes!("textures.html").as_slice(),
            "text/html; charset=utf-8",
            200,
        )),
        (&Method::Get, ["queue"]) => catalog(assets, db),
        (&Method::Get, ["sheet", index]) => {
            let Some(asset) = index.parse::<usize>().ok().and_then(|i| assets.get(i)) else {
                return Ok(missing());
            };
            Ok(response(
                serde_json::to_vec(asset)?,
                "application/json",
                200,
            ))
        }
        (&Method::Get, ["image", index, key]) | (&Method::Post, ["pick", index, key]) => {
            let Some(asset) = index.parse::<usize>().ok().and_then(|i| assets.get(i)) else {
                return Ok(missing());
            };
            let Some(relative) = asset.exports.get(*key) else {
                return Ok(missing());
            };
            let path = root.join(relative).canonicalize()?;
            if !path.starts_with(root) || !path.is_file() {
                return Ok(missing());
            }
            if method == &Method::Post {
                let _ = db.execute("INSERT INTO selections(source,file) VALUES (?1,?2) ON CONFLICT(source) DO UPDATE SET file=excluded.file", [&asset.source, relative])?;
                Ok(response("", "text/plain", 204))
            } else {
                let mut image = Response::from_file(File::open(path)?);
                if let Ok(h) = Header::from_bytes("Content-Type", "image/png") {
                    image.add_header(h);
                }
                Ok(image.boxed())
            }
        }
        _ => Ok(missing()),
    }
}

/// Opens the texture board and streams original PNG bytes from the batch directory.
///
/// # Errors
///
/// Returns an error if the manifest, database or listener cannot be opened.
pub fn serve(
    manifest: &Path,
    port: u16,
    converted: PathBuf,
    originals: PathBuf,
    out: &mut impl Write,
) -> Result<(), Failure> {
    let manifest = manifest.canonicalize()?;
    let root = manifest.parent().ok_or("missing batch directory")?;
    let Manifest { assets } = serde_json::from_reader(File::open(&manifest)?)?;
    let mut sources = HashSet::new();
    for asset in &assets {
        if !sources.insert(&asset.source) || asset.exports.is_empty() {
            return Err("duplicate or empty texture sheet".into());
        }
        for (key, path) in &asset.exports {
            let file = Path::new(path);
            if key.is_empty()
                || !key
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
                || !file
                    .components()
                    .all(|part| matches!(part, Component::Normal(_)))
                || !file
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("png"))
            {
                return Err(format!("invalid export {key} {path}").into());
            }
        }
    }
    let db = Connection::open(root.join("texture-selections.sqlite3"))?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS selections (source TEXT PRIMARY KEY, file TEXT NOT NULL)",
    )?;
    let server = Server::http(("127.0.0.1", port))?;
    let host = server
        .server_addr()
        .to_ip()
        .ok_or("missing bound address")?
        .to_string();
    writeln!(out, "READY http://{host}/")?;
    out.flush()?;
    let mut physical = pbr::Review::new(converted, originals);
    for mut request in server.incoming_requests() {
        let reply = route(&mut request, &assets, root, &db, &host, &mut physical)
            .unwrap_or_else(|e| response(e.to_string(), "text/plain", 500));
        let _ = request.respond(reply);
    }
    Ok(())
}
