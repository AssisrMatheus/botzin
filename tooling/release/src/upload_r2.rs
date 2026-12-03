//! Publishes the asset workstation's export to R2 using conditional single-object S3 writes.

use super::{check, content_type, dated, file_set, hash, read, relative};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use md5::{Digest as _, Md5};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::process::Command;

/// The production R2 bucket. Keys live below the same folder as the public CDN route.
const BUCKET: &str = "botzin-game-content";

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
    /// Binary MD5 in base64, checked by R2 before a PUT commits.
    content_md5: String,
    /// SHA-256 of the original file, recorded as object metadata.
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
        content_md5: STANDARD.encode(md5),
        sha256: hash(bytes),
        object: Object {
            etag: format!("\"{md5:x}\""),
            size: bytes.len() as u64,
        },
    }
}

/// Parses all R2 entries below the prefix from the AWS CLI's paginated JSON response.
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

/// A bucket-specific S3 request. The AWS CLI supplies its local profile or environment credentials.
fn command(endpoint: &str, operation: &str) -> Command {
    let mut cmd = Command::new("aws");
    let _ = cmd
        .env("AWS_PAGER", "")
        .env("AWS_CLI_AUTO_PROMPT", "off")
        .env("AWS_REQUEST_CHECKSUM_CALCULATION", "when_required")
        .args([
            "--region",
            "auto",
            "--endpoint-url",
            endpoint,
            "--output",
            "json",
            "s3api",
            operation,
            "--bucket",
            BUCKET,
        ]);
    cmd
}

/// Executes a read or write, requiring a successful JSON response.
fn request(command: &mut Command) -> Result<Value, String> {
    let output = command.output().map_err(|e| format!("AWS CLI: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
    }
    serde_json::from_slice(&output.stdout).map_err(|e| format!("invalid S3 response: {e}"))
}

/// Reads the whole remote inventory in one paginated CLI invocation.
fn list(endpoint: &str) -> Result<BTreeMap<String, Object>, String> {
    inventory(&request(
        command(endpoint, "list-objects-v2").args(["--prefix", "botzin/"]),
    )?)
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

/// Conditionally creates a key, or advances a channel from its observed `ETag`.
fn put(
    root: &Path,
    endpoint: &str,
    upload: &Upload,
    existing: Option<&Object>,
) -> Result<(), String> {
    let (mime, cache) = headers(&upload.file, is_pointer(&upload.file)?);
    let mut cmd = command(endpoint, "put-object");
    let _ = cmd
        .args(["--key", &format!("botzin/{}", upload.file), "--body"])
        .arg(root.join(&upload.file))
        .args([
            "--content-type",
            mime,
            "--cache-control",
            cache,
            "--content-md5",
            &upload.content_md5,
            "--metadata",
            &format!("sha256={}", upload.sha256),
        ]);
    if let Some(previous) = existing {
        let _ = cmd.args(["--if-match", &previous.etag]);
    } else {
        let _ = cmd.args(["--if-none-match", "*"]);
    }
    let result = request(&mut cmd).map_err(|e| format!("{}: {e}", upload.file))?;
    if result.get("ETag").and_then(Value::as_str) != Some(upload.object.etag.as_str()) {
        return Err(format!("R2 returned a different ETag for {}", upload.file));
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
pub(super) fn run(root: &Path) -> Result<String, String> {
    let account =
        std::env::var("CLOUDFLARE_ACCOUNT_ID").map_err(|_| "set CLOUDFLARE_ACCOUNT_ID")?;
    if account.len() != 32 || !account.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("invalid CLOUDFLARE_ACCOUNT_ID".into());
    }
    let endpoint = format!("https://{account}.r2.cloudflarestorage.com");
    let keys = file_set(root)?;
    check(root)?;
    let previous = list(&endpoint)?;
    let Plan {
        files,
        pointers,
        expected,
    } = plan(root, keys, &previous)?;
    let batch = files.len().div_ceil(8).max(1);
    std::thread::scope(|scope| {
        let endpoint_ref = endpoint.as_str();
        let jobs = files
            .chunks(batch)
            .map(|group| {
                scope.spawn(move || {
                    for upload in group {
                        put(root, endpoint_ref, upload, None)?;
                    }
                    Ok::<(), String>(())
                })
            })
            .collect::<Vec<_>>();
        for job in jobs {
            job.join().map_err(|_| "upload thread failed")??;
        }
        Ok::<(), String>(())
    })?;
    let actual = list(&endpoint)?;
    for (key, object) in &expected {
        if actual.get(key) != Some(object) {
            return Err(format!(
                "R2 verification failed before channel publication: {key}"
            ));
        }
    }
    for pointer in &pointers {
        put(root, &endpoint, pointer, previous.get(&pointer.file))?;
    }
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
        assert_eq!(file.content_md5, "kAFQmDzST7DWlj99KOF/cg==");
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
