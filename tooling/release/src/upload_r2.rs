//! Publishes the asset workstation's export to R2 using conditional writes through the local Wrangler login.

use super::{check, content_type, dated, file_set, hash, read, relative};
use md5::{Digest as _, Md5};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

/// A one-part S3 object's quoted content `ETag` and byte length from `ListObjectsV2`.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Object {
    /// S3's quoted MD5 digest, suitable for an `If-Match` precondition.
    etag: String,
    /// Size in bytes.
    size: u64,
}

/// Object key and headers for a verified local file.
struct Upload {
    /// Relative to the export root; the object key adds the `botzin/` prefix.
    file: String,
    /// SHA-256 verified by R2 during upload and recorded as object metadata.
    sha256: String,
    /// Expected values in the R2 inventory after the upload.
    object: Object,
}

/// Distinguishes channel pointers from content and refuses paths outside the export layout.
fn is_pointer(file: &str) -> Result<bool, String> {
    let _ = relative(file)?;
    let components = file.split('/').collect::<Vec<_>>();
    match components.as_slice() {
        ["sim", "channels", name]
            if Path::new(name).extension().and_then(|s| s.to_str()) == Some("json") =>
        {
            Ok(true)
        }
        ["assets" | "sim", version, _, ..] => dated("content", version).map(|()| false),
        ["offline", version, name]
            if Path::new(name).extension().and_then(|s| s.to_str()) == Some("json") =>
        {
            dated("offline", version).map(|()| false)
        }
        ["email", hash, name]
            if hash.len() == 16
                && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
                && matches!(
                    *name,
                    "logo.png" | "mascot.png" | "backdrop.png" | "steel.png"
                ) =>
        {
            Ok(false)
        }
        ["validation", "content" | "terrain" | "shapes" | "blobs", _]
        | ["bootstrap-clients.sha256"] => Ok(false),
        _ => Err(format!("unexpected public export path: {file}")),
    }
}

/// Hashes the file once for the inventory comparison and R2's transport checksum.
fn fingerprint(file: String, bytes: &[u8]) -> Upload {
    let md5 = Md5::digest(bytes);
    Upload {
        file,
        sha256: hash(bytes),
        object: Object {
            etag: format!("\"{md5:x}\""),
            size: bytes.len() as u64,
        },
    }
}

/// Parses all R2 entries below the prefix from one remote binding list response.
fn inventory(document: &Value) -> Result<BTreeMap<String, Object>, String> {
    let mut objects = BTreeMap::new();
    let Some(contents) = document.get("Contents") else {
        return Ok(objects);
    };
    for item in contents.as_array().ok_or("invalid object inventory")? {
        let key = item
            .get("Key")
            .and_then(Value::as_str)
            .and_then(|s| s.strip_prefix("botzin/"))
            .ok_or("unexpected object prefix")?;
        let value = Object {
            etag: item
                .get("ETag")
                .and_then(Value::as_str)
                .ok_or("missing object ETag")?
                .to_owned(),
            size: item
                .get("Size")
                .and_then(Value::as_u64)
                .ok_or("missing object size")?,
        };
        if objects.insert(key.to_owned(), value).is_some() {
            return Err(format!("duplicate remote object: {key}"));
        }
    }
    Ok(objects)
}

/// A single local Wrangler process keeps its authenticated remote binding open across requests.
struct Binding {
    /// The process owns the remote session until stdin closes.
    child: Child,
    /// Taking the writer closes stdin so Wrangler can dispose its remote session.
    input: Option<ChildStdin>,
    /// Framed JSON replies, interleaved with optional Wrangler diagnostics.
    output: BufReader<ChildStdout>,
}

impl Binding {
    /// Start the Node-only Wrangler SDK adapter installed with this workspace.
    fn open(repository: &Path) -> Result<Self, String> {
        let script = repository.join("tooling/release/cdn/r2-binding.mjs");
        let mut child = Command::new("node")
            .arg(script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|e| format!("starting Wrangler binding: {e}"))?;
        let input = child.stdin.take().ok_or("missing Wrangler input")?;
        let output = BufReader::new(child.stdout.take().ok_or("missing Wrangler output")?);
        Ok(Self {
            child,
            input: Some(input),
            output,
        })
    }

    /// Submit a page or a batch and read its result before proceeding.
    fn request(&mut self, message: &Value) -> Result<Value, String> {
        let input = self.input.as_mut().ok_or("closed Wrangler binding")?;
        writeln!(input, "{message}").map_err(|e| e.to_string())?;
        let mut line = String::new();
        loop {
            line.clear();
            if self
                .output
                .read_line(&mut line)
                .map_err(|e| e.to_string())?
                == 0
            {
                return Err(
                    "Wrangler binding exited without a response; check wrangler login".into(),
                );
            }
            if let Some(json) = line.strip_prefix("r2:") {
                let response: Value = serde_json::from_str(json).map_err(|e| e.to_string())?;
                if let Some(error) = response.get("error").and_then(Value::as_str) {
                    return Err(format!("Wrangler R2: {error}"));
                }
                return response
                    .get("result")
                    .cloned()
                    .ok_or_else(|| "missing Wrangler response".into());
            }
            std::io::stderr()
                .write_all(line.as_bytes())
                .map_err(|e| e.to_string())?;
        }
    }

    /// Collect the entire private bucket prefix before comparing any local files.
    fn list(&mut self) -> Result<BTreeMap<String, Object>, String> {
        let mut all = BTreeMap::new();
        let mut cursor = None;
        loop {
            let page = self.request(&json!({"operation":"list","cursor":cursor}))?;
            for (key, value) in inventory(&page)? {
                if all.insert(key, value).is_some() {
                    return Err("duplicate R2 object across pages".into());
                }
            }
            cursor = page
                .get("cursor")
                .and_then(Value::as_str)
                .map(str::to_owned);
            if cursor.is_none() {
                return Ok(all);
            }
        }
    }
}

impl Drop for Binding {
    fn drop(&mut self) {
        drop(self.input.take());
        let _ = self.child.wait();
    }
}

/// Chooses the public headers for versioned payloads and mutable channel pointers.
fn headers(file: &str, pointer: bool) -> (&'static str, &'static str) {
    let mime = match Path::new(file).extension().and_then(|value| value.to_str()) {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("wav") => "audio/wav",
        Some("sha256") => "text/plain; charset=utf-8",
        _ => content_type(file),
    };
    let cache = if pointer || file == "bootstrap-clients.sha256" {
        "no-cache"
    } else {
        "public, max-age=31536000, immutable"
    };
    (mime, cache)
}

/// Reports whether a key needs a write, refusing to replace a published payload with different bytes.
fn needs_put(upload: &Upload, existing: Option<&Object>, pointer: bool) -> Result<bool, String> {
    match existing {
        Some(obj) if obj == &upload.object => Ok(false),
        Some(_) if !pointer => Err(format!("immutable R2 object differs: {}", upload.file)),
        _ => Ok(true),
    }
}

/// Conditionally writes one batch. R2 checks the SHA-256 at upload; Rust checks each returned `ETag`.
fn put(
    binding: &mut Binding,
    root: &Path,
    uploads: &[Upload],
    previous: &BTreeMap<String, Object>,
) -> Result<(), String> {
    for group in uploads.chunks(8) {
        let mut objects = Vec::with_capacity(group.len());
        for upload in group {
            let (mime, cache) = headers(&upload.file, is_pointer(&upload.file)?);
            let precondition = previous.get(&upload.file).map(|o| o.etag.trim_matches('"'));
            objects.push(json!({
                "key": format!("botzin/{}", upload.file), "path": root.join(&upload.file),
                "previous": precondition, "mime": mime, "cache": cache, "sha256": upload.sha256,
            }));
        }
        let reply = binding.request(&json!({"operation":"put","objects":objects}))?;
        let etags = reply.as_array().ok_or("missing R2 upload results")?;
        if etags.len() != group.len() {
            return Err("incomplete R2 upload results".into());
        }
        for (upload, etag) in group.iter().zip(etags) {
            if etag.as_str() != Some(&upload.object.etag) {
                return Err(format!("R2 returned a different ETag for {}", upload.file));
            }
        }
    }
    Ok(())
}

/// Writes required to publish the export and the complete immutable inventory that gates its channels.
#[derive(Default)]
struct Plan {
    /// Payloads absent from the observed bucket inventory.
    files: Vec<Upload>,
    /// Channel pointers whose observed `ETag` differs from the export.
    pointers: Vec<Upload>,
    /// Every immutable file, including previously uploaded files skipped by this run.
    expected: BTreeMap<String, Object>,
}

/// Plans immutable files and channel updates from an exact local export.
fn plan(
    root: &Path,
    keys: BTreeSet<String>,
    previous: &BTreeMap<String, Object>,
) -> Result<Plan, String> {
    if !keys.contains("sim/channels/stable.json") {
        return Err("missing exported sim/channels/stable.json".into());
    }
    let mut plan = Plan::default();
    for key in keys {
        let pointer = is_pointer(&key)?;
        let bytes = read(&root.join(&key))?;
        let upload = fingerprint(key, &bytes);
        if !pointer {
            let _ = plan
                .expected
                .insert(upload.file.clone(), upload.object.clone());
        }
        if needs_put(&upload, previous.get(&upload.file), pointer)? {
            if pointer {
                plan.pointers.push(upload);
            } else {
                plan.files.push(upload);
            }
        }
    }
    Ok(plan)
}

/// Uploads from this machine, checks all payloads against R2, then advances the observed channels.
pub(super) fn run(repository: &Path, root: &Path) -> Result<String, String> {
    let keys = file_set(root)?;
    check(root)?;
    let mut binding = Binding::open(repository)?;
    let previous = binding.list()?;
    let Plan {
        files,
        pointers,
        expected,
    } = plan(root, keys, &previous)?;
    put(&mut binding, root, &files, &previous)?;
    let actual = binding.list()?;
    for (key, object) in &expected {
        if actual.get(key) != Some(object) {
            return Err(format!(
                "R2 verification failed before channel publication: {key}"
            ));
        }
    }
    put(&mut binding, root, &pointers, &previous)?;
    Ok(format!(
        "PASS release upload-r2: {} immutable files verified, {} uploaded, {} channels advanced",
        expected.len(),
        files.len(),
        pointers.len()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A single-part R2 `ETag` and transport digest identify the bytes independently of filename.
    #[test]
    fn checksum_and_immutable_conflict() {
        let file = fingerprint("assets/2026-12-3-16.45.0/wall.ktx2".into(), b"abc");
        assert_eq!(file.object.etag, "\"900150983cd24fb0d6963f7d28e17f72\"");
        assert_eq!(
            file.sha256,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(needs_put(&file, None, false), Ok(true));
        assert_eq!(needs_put(&file, Some(&file.object), false), Ok(false));
        let other = fingerprint(file.file.clone(), b"abd");
        assert!(needs_put(&file, Some(&other.object), false).is_err());
        assert_eq!(needs_put(&file, Some(&other.object), true), Ok(true));
    }

    /// Only actual sim pointers advance, and payloads retain their runtime MIME and cache policy.
    #[test]
    fn select_public_files_and_headers() {
        assert_eq!(is_pointer("sim/channels/stable.json"), Ok(true));
        assert_eq!(is_pointer("sim/2026-12-3-16.45.0/release.json"), Ok(false));
        assert!(is_pointer("sim/channels/error.log").is_err());
        assert_eq!(is_pointer("email/0123456789abcdef/logo.png"), Ok(false));
        assert!(is_pointer("email/0123456789ABCDEF/logo.png").is_err());
        assert!(is_pointer("email/0123456789abcdef/other.png").is_err());
        assert_eq!(
            headers("email/0123456789abcdef/logo.png", false).0,
            "image/png"
        );
        assert!(is_pointer("assets/latest/private.txt").is_err());
        assert!(is_pointer("private/recovery.tar.zst").is_err());
        assert!(is_pointer("bootstrap-clients.sha256/../private.sqlite").is_err());
        for (file, mime) in [
            ("file.ktx2", "image/ktx2"),
            ("file.glb", "model/gltf-binary"),
            ("map.wasm", "application/wasm"),
            ("shader.blob", "application/octet-stream"),
        ] {
            assert_eq!(
                headers(file, false),
                (mime, "public, max-age=31536000, immutable")
            );
        }
        assert_eq!(
            headers("sim/channels/stable.json", true),
            ("application/json", "no-cache")
        );
    }

    /// Missing, repeated or misrouted objects cannot count as successful remote verification.
    #[test]
    fn read_paginated_inventory() {
        let row = json!({"Key":"botzin/texture.ktx2","Size":7,"ETag":"\"123\""});
        assert_eq!(
            inventory(&json!({"Contents":[row]}))
                .ok()
                .and_then(|map| map.get("texture.ktx2").cloned()),
            Some(Object {
                etag: "\"123\"".into(),
                size: 7
            })
        );
        assert!(inventory(&json!({"Contents":[row,row]})).is_err());
        assert!(
            inventory(&json!({"Contents":[{"Key":"private/texture","Size":7,"ETag":"123"}]}))
                .is_err()
        );
        assert!(inventory(&json!({"Contents":[{"Key":"botzin/texture"}]})).is_err());
    }
}
