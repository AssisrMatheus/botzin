//! End-to-end checker tests against small, isolated CDN releases.

use super::*;

/// Owns a temporary CDN and deletes it after each test.
struct Fixture {
    /// Its root directory.
    root: PathBuf,
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}
impl Fixture {
    /// Builds a valid release tree without depending on the developer's CDN.
    fn new(name: &str) -> Result<Self, String> {
        Self::at(std::env::temp_dir().join(format!("botzin-t365-{name}-{}", std::process::id())))
    }
    /// Builds the same valid release tree at `root`.
    fn at(root: PathBuf) -> Result<Self, String> {
        let fixture = Self { root };
        let originals = sim_derive::synthetic::originals().map_err(|e| e.to_string())?;
        let docs = sim_derive::docs::derive(&originals).map_err(|e| e.to_string())?;
        let input = fixture.root.join("input");
        write(
            &input.join("manifest.json"),
            docs.manifest.to_json()?.as_bytes(),
        )?;
        write(&input.join("content.json"), &docs.content)?;
        write(&input.join("terrain.ter"), &docs.terrain)?;
        write(&input.join("shapes.blob"), &docs.shapes)?;
        let wasm = fixture.root.join("input.wasm");
        write(&wasm, b"\0asm\x01\0\0\0")?;
        let opts = BTreeMap::from([
            ("version".into(), "2026-11-17-22.4.9".into()),
            ("assets".into(), "2026-11-17-22.4.9".into()),
            ("clients".into(), "2026-11-17-22.5.0".into()),
            ("frame".into(), "1".into()),
            ("input".into(), "1".into()),
            ("map".into(), "world_1".into()),
            ("derived".into(), input.to_string_lossy().into_owned()),
            ("wasm".into(), wasm.to_string_lossy().into_owned()),
        ]);
        sim(&fixture.root, &opts)?;
        let assets = fixture.root.join("assets/2026-11-17-22.4.9");
        let mut bundles = serde_json::Map::new();
        for name in [
            "maps/world_1",
            "bots/bot01",
            "weapons/singlecannon",
            "items/boobytrap",
            "items/doubledamage",
            "items/healthpack",
            "hud/classic",
            "music/world_1",
            "effects/common",
            "ui/atlases",
        ] {
            let _ = bundles.insert(name.into(), json!(format!("{name}/manifest.json")));
            write(&assets.join(name).join("test.ogg"), b"test")?;
            write_json(
                &assets.join(name).join("manifest.json"),
                &json!({"bundle":name,"dependencies":[],"files":{"test.ogg":{"kind":"audio","bytes":4,"sha256":hash(b"test")}},"roles":{"audio":["test.ogg"]}}),
            )?;
        }
        write_json(
            &assets.join("index.json"),
            &json!({"assets":"2026-11-17-22.4.9","bundles":bundles}),
        )?;
        write_json(
            &fixture.root.join("client/2026-11-17-22.5.0/client.json"),
            &json!({"client":"2026-11-17-22.5.0","assets":"2026-11-17-22.4.9","abi":{"frame":[1],"input":[1]}}),
        )?;
        write_json(
            &fixture.root.join("client/releases.json"),
            &json!({"format":1,"clients":["2026-11-17-22.5.0"]}),
        )?;
        write_json(
            &fixture.root.join("sim/channels/stable.json"),
            &json!({"sim":"2026-11-17-22.4.9"}),
        )?;
        write_json(
            &fixture.root.join("client/channels/stable.json"),
            &json!({"client":"2026-11-17-22.5.0"}),
        )?;
        check(&fixture.root)?;
        Ok(fixture)
    }
    /// Temporarily changes one JSON document and expects the named failure.
    fn bad_json(
        &self,
        path: &str,
        change: impl FnOnce(&mut Value),
        expected: &str,
    ) -> Result<(), String> {
        let file = self.root.join(path);
        let old = read(&file)?;
        let mut value: Value = serde_json::from_slice(&old).map_err(|e| e.to_string())?;
        change(&mut value);
        write_json(&file, &value)?;
        let result = check(&self.root);
        write(&file, &old)?;
        let error = result
            .err()
            .ok_or_else(|| format!("{path}: expected failure containing {expected}"))?;
        if !error.contains(expected) {
            return Err(format!("{path}: expected {expected}, got {error}"));
        }
        Ok(())
    }
}
/// Inserts one member into an object in a test fixture.
fn put(doc: &mut Value, key: &str, value: Value) {
    if let Some(object) = doc.as_object_mut() {
        let _ = object.insert(key.to_owned(), value);
    }
}

/// Every referenced document is checked, as are pins, index membership, channels and sim files.
// spec: docs/specs/release/versions.md#release-files
#[test]
fn checker_rejects_each_broken_release() -> Result<(), String> {
    let f = Fixture::new("check")?;
    let sim = "sim/2026-11-17-22.4.9/release.json";
    let cli = "client/2026-11-17-22.5.0/client.json";
    for path in [
        sim,
        cli,
        "client/releases.json",
        "sim/channels/stable.json",
        "client/channels/stable.json",
    ] {
        f.bad_json(
            path,
            |v| put(v, "extra", json!(true)),
            path.rsplit('/').next().ok_or("path")?,
        )?;
    }
    f.bad_json(
        sim,
        |v| put(v, "clients", json!(["not a range"])),
        "not a range",
    )?;
    // A calendar date the schema's pattern cannot rule out is refused by the tool.
    f.bad_json(
        sim,
        |v| put(v, "clients", json!(["2026-2-30-0.0.0"])),
        "invalid client version: 2026-2-30-0.0.0",
    )?;
    f.bad_json(sim, |v| put(v, "clients", json!([])), "less than 1 item")?;
    f.bad_json(
        sim,
        |v| {
            put(
                v,
                "clients",
                json!(["2026-11-17-22.5.0", "2026-11-17-22.5.0"]),
            );
        },
        "non-unique",
    )?;
    f.bad_json(
        sim,
        |v| put(v, "clients", json!(["2026-11-17-22.05.0"])),
        "2026-11-17-22.05.0",
    )?;
    f.bad_json(sim, |v| put(v, "client", json!(">=0.4.0 <0.5.0")), "client")?;
    f.bad_json(
        sim,
        |v| put(v, "sim", json!("2026-11-16-22.4.9")),
        "sim folder/version mismatch",
    )?;
    f.bad_json(
        cli,
        |v| put(v, "client", json!("2026-11-17-22.6.0")),
        "client folder/version mismatch",
    )?;
    f.bad_json(
        cli,
        |v| put(v, "assets", json!("2099-1-1-0.0.0")),
        "2099-1-1-0.0.0",
    )?;
    f.bad_json(
        "client/releases.json",
        |v| put(v, "clients", json!([])),
        "client releases index differs",
    )?;
    f.bad_json(
        "sim/channels/stable.json",
        |v| put(v, "sim", json!("2099-1-1-0.0.0")),
        "channel target missing",
    )?;
    f.bad_json(
        "client/channels/stable.json",
        |v| put(v, "client", json!("2026-11-17-23.0.0")),
        "channel target missing",
    )?;
    check(&f.root)
}

/// Sim files must match their manifest and the expected release contents.
// spec: docs/specs/release/versions.md#integrity
#[test]
fn checker_rejects_broken_sim_files() -> Result<(), String> {
    let f = Fixture::new("files")?;
    let sim = "sim/2026-11-17-22.4.9/release.json";
    f.bad_json(
        sim,
        |v| {
            if let Some(m) = v
                .pointer_mut("/files/content.json")
                .and_then(Value::as_object_mut)
            {
                let _ = m.insert("bytes".into(), json!(1));
            }
        },
        "sim file hash or size mismatch",
    )?;
    f.bad_json(
        sim,
        |v| {
            if let Some(m) = v
                .pointer_mut("/files/content.json")
                .and_then(Value::as_object_mut)
            {
                let _ = m.insert("sha256".into(), json!("0".repeat(64)));
            }
        },
        "sim file hash or size mismatch",
    )?;
    let content = f.root.join("sim/2026-11-17-22.4.9/content.json");
    let old = read(&content)?;
    let mut changed = old.clone();
    changed.push(b' ');
    write(&content, &changed)?;
    let error = check(&f.root).err().ok_or("changed content was accepted")?;
    if !error.contains("sim file hash or size mismatch") {
        return Err(error);
    }
    write(&content, &old)?;
    let extra = f.root.join("sim/2026-11-17-22.4.9/extra.bin");
    write(&extra, b"extra")?;
    let error = check(&f.root).err().ok_or("unlisted file accepted")?;
    if !error.contains("unlisted or missing sim file") {
        return Err(error);
    }
    fs::remove_file(extra).map_err(|e| e.to_string())?;
    let wasm = f.root.join("sim/2026-11-17-22.4.9/botzin_sim.wasm");
    let old_wasm = read(&wasm)?;
    write(&wasm, b"invalid!")?;
    f.bad_json(
        sim,
        |v| {
            if let Some(m) = v
                .pointer_mut("/files/botzin_sim.wasm")
                .and_then(Value::as_object_mut)
            {
                let _ = m.insert("sha256".into(), json!(hash(b"invalid!")));
            }
        },
        "invalid wasm header",
    )?;
    write(&wasm, &old_wasm)?;
    fs::remove_file(&wasm).map_err(|e| e.to_string())?;
    let error = check(&f.root).err().ok_or("missing sim file accepted")?;
    if !error.contains("botzin_sim.wasm") {
        return Err(error);
    }
    write(&wasm, &old_wasm)?;
    check(&f.root)
}

/// A sim writer must reject altered inputs before publishing them.
// spec: docs/specs/release/versions.md#what-belongs-to-which
#[test]
fn sim_writer_rejects_tampered_derived_documents() -> Result<(), String> {
    let f = Fixture::new("source")?;
    let input = f.root.join("input");
    let mut content = read(&input.join("content.json"))?;
    content.push(b' ');
    write(&input.join("content.json"), &content)?;
    let mut opts = BTreeMap::from([
        ("version".into(), "2026-11-18-9.0.0".into()),
        ("assets".into(), "2026-11-17-22.4.9".into()),
        ("clients".into(), "2026-11-17-22.5.0".into()),
        ("frame".into(), "1".into()),
        ("input".into(), "1".into()),
        ("map".into(), "world_1".into()),
        ("derived".into(), input.to_string_lossy().into_owned()),
        (
            "wasm".into(),
            f.root.join("input.wasm").to_string_lossy().into_owned(),
        ),
    ]);
    let error = sim(&f.root, &opts)
        .err()
        .ok_or("tampered input was published")?;
    if !error.contains("derived document hash mismatch") {
        return Err(error);
    }
    let originals = sim_derive::synthetic::originals().map_err(|e| e.to_string())?;
    write(&input.join("content.json"), &originals.content)?;
    write(&input.join("terrain.ter"), &originals.terrain)?;
    let mut manifest: Value =
        serde_json::from_slice(&read(&input.join("manifest.json"))?).map_err(|e| e.to_string())?;
    if let Some(entry) = manifest.get_mut("terrain").and_then(Value::as_object_mut) {
        let _ = entry.insert("sha256".into(), json!(hash(&originals.terrain)));
    }
    write_json(&input.join("manifest.json"), &manifest)?;
    let _ = opts.insert("version".into(), "2026-11-17-22.4.9".into());
    let error = sim(&f.root, &opts)
        .err()
        .ok_or("rehashed original was published")?;
    if !error.contains("terrain contains original material data") {
        return Err(error);
    }
    Ok(())
}

/// Work paths cannot escape through a symbolic link.
// spec: docs/specs/release/versions.md#local-now-cdn-later
#[cfg(unix)]
#[test]
fn root_rejects_symlink_escape() -> Result<(), String> {
    let base = std::env::temp_dir().join(format!("botzin-t365-root-{}", std::process::id()));
    let guard = Fixture { root: base };
    fs::create_dir_all(guard.root.join("work")).map_err(|e| e.to_string())?;
    fs::create_dir_all(guard.root.join("outside")).map_err(|e| e.to_string())?;
    std::os::unix::fs::symlink(guard.root.join("outside"), guard.root.join("work/escape"))
        .map_err(|e| e.to_string())?;
    let error = local_root_from(&guard.root, Path::new("work/escape"))
        .err()
        .ok_or("symlink escape was accepted")?;
    if !error.contains("CDN root escapes work/") {
        return Err(error);
    }
    Ok(())
}

/// A CDN root directly outside the repository's work directory is refused.
// spec: docs/specs/release/versions.md#local-now-cdn-later
#[test]
fn root_rejects_outside_work() -> Result<(), String> {
    let guard = Fixture {
        root: std::env::temp_dir().join(format!("botzin-t365-outside-{}", std::process::id())),
    };
    fs::create_dir_all(guard.root.join("work")).map_err(|e| e.to_string())?;
    let error = local_root_from(&guard.root, &guard.root.join("outside"))
        .err()
        .ok_or("outside root accepted")?;
    if !error.contains("CDN root must be under work/") {
        return Err(error);
    }
    Ok(())
}

/// Dated folder names must be actual calendar dates and have a sequence number.
// spec: docs/specs/release/versions.md#the-three-versions
#[test]
fn invalid_release_dates_are_never_immutable() -> Result<(), String> {
    for id in [
        "2026-11-17-22.4",
        "2026-0-17-22.4.9",
        "2026-13-17-22.4.9",
        "2026-4-31-22.4.9",
        "2026-2-29-22.4.9",
    ] {
        if release_id(id) || cache(&format!("/assets/{id}/index.json")) != "no-cache" {
            return Err(format!("invalid date accepted: {id}"));
        }
    }
    if !release_id("2024-2-29-0.0.0") {
        return Err("leap day rejected".into());
    }
    if !release_id("2026-2-28-0.0.0")
        || cache("/assets/2026-2-28-0.0.0/index.json") != "public, max-age=31536000, immutable"
    {
        return Err("February 28 of a common year rejected".into());
    }
    let f = Fixture::new("date")?;
    fs::create_dir(f.root.join("sim/2026-13-17-22.4.9")).map_err(|e| e.to_string())?;
    let error = check(&f.root).err().ok_or("invalid folder accepted")?;
    if !error.contains("invalid sim version") {
        return Err(error);
    }
    Ok(())
}

/// Returns an error only when the operation failed with the expected diagnostic.
fn rejects(result: Result<(), String>, expected: &str) -> Result<(), String> {
    let error = result.err().ok_or_else(|| format!("expected {expected}"))?;
    if !error.contains(expected) {
        return Err(format!("expected {expected}, got {error}"));
    }
    Ok(())
}

/// A client build is checked against its declaration and pinned assets before publication.
// spec: docs/specs/release/versions.md#release-files
#[test]
fn client_command_checks_inputs_and_updates_index() -> Result<(), String> {
    let f = Fixture::new("client-command")?;
    let build = f.root.join("build");
    write_json(
        &build.join("client.json"),
        &json!({"client":"2026-11-17-22.6.0","assets":"2026-11-17-22.4.9","abi":{"frame":[1],"input":[1]}}),
    )?;
    let mut opts = BTreeMap::from([
        ("version".into(), "2026-11-17-22.6.0".into()),
        ("assets".into(), "2026-11-17-22.4.9".into()),
        ("frame".into(), "1".into()),
        ("input".into(), "1".into()),
        ("build".into(), build.to_string_lossy().into_owned()),
    ]);
    let _ = opts.insert("version".into(), "invalid".into());
    rejects(client(&f.root, &opts), "invalid client version")?;
    let _ = opts.insert("version".into(), "2026-11-17-22.6.0".into());
    let _ = opts.insert("assets".into(), "invalid".into());
    rejects(client(&f.root, &opts), "invalid assets version")?;
    let _ = opts.insert("assets".into(), "2099-1-1-0.0.0".into());
    rejects(client(&f.root, &opts), "2099-1-1-0.0.0")?;
    let _ = opts.insert("assets".into(), "2026-11-17-22.4.9".into());
    let _ = opts.insert("input".into(), "2".into());
    rejects(
        client(&f.root, &opts),
        "client build declaration does not match",
    )?;
    let _ = opts.insert("input".into(), "1".into());
    client(&f.root, &opts)?;
    let index = document(&f.root.join("client/releases.json"), RELEASES_SCHEMA)?;
    if index.get("clients") != Some(&json!(["2026-11-17-22.5.0", "2026-11-17-22.6.0"])) {
        return Err("client index not updated".into());
    }
    check(&f.root)
}

/// Channel writes require a safe name, kind and a published target.
// spec: docs/specs/release/versions.md#serving
#[test]
fn channel_command_checks_targets() -> Result<(), String> {
    let f = Fixture::new("channel-command")?;
    let mut opts = BTreeMap::from([
        ("kind".into(), "bogus".into()),
        ("name".into(), "stable".into()),
        ("version".into(), "2026-11-17-22.4.9".into()),
    ]);
    rejects(channel(&f.root, &opts), "kind must be sim or client")?;
    let _ = opts.insert("kind".into(), "sim".into());
    let _ = opts.insert("name".into(), "Bad!".into());
    rejects(channel(&f.root, &opts), "invalid channel name")?;
    let _ = opts.insert("name".into(), "test".into());
    let _ = opts.insert("version".into(), "invalid".into());
    rejects(channel(&f.root, &opts), "invalid sim version")?;
    let _ = opts.insert("version".into(), "2099-1-1-0.0.0".into());
    rejects(channel(&f.root, &opts), "channel target missing")?;
    let _ = opts.insert("version".into(), "2026-11-17-22.4.9".into());
    channel(&f.root, &opts)
}

/// A checker must validate all assets versions and reject malformed version folders.
// spec: docs/specs/release/versions.md#release-files
#[test]
fn checker_checks_every_version() -> Result<(), String> {
    let f = Fixture::new("versions")?;
    fs::create_dir_all(f.root.join("assets/2099-1-1-0.0.0")).map_err(|e| e.to_string())?;
    if check(&f.root).is_ok() {
        return Err("broken assets version accepted".into());
    }
    fs::remove_dir(f.root.join("assets/2099-1-1-0.0.0")).map_err(|e| e.to_string())?;
    fs::create_dir_all(f.root.join("assets/invalid")).map_err(|e| e.to_string())?;
    rejects(check(&f.root), "unexpected assets entry")?;
    fs::remove_dir(f.root.join("assets/invalid")).map_err(|e| e.to_string())?;
    fs::create_dir_all(f.root.join("client/not-dated")).map_err(|e| e.to_string())?;
    rejects(check(&f.root), "invalid client version")?;
    fs::remove_dir(f.root.join("client/not-dated")).map_err(|e| e.to_string())?;
    f.bad_json(
        "client/2026-11-17-22.5.0/client.json",
        |v| put(v, "assets", json!("2026-2-30-0.0.0")),
        "invalid assets version",
    )?;
    f.bad_json(
        "sim/2026-11-17-22.4.9/release.json",
        |v| put(v, "contentVersion", json!("wrong")),
        "content version mismatch",
    )
}

/// The sim command rejects invalid release and map names before writing.
// spec: docs/specs/release/versions.md#release-files
#[test]
fn sim_command_validates_names() -> Result<(), String> {
    let f = Fixture::new("sim-names")?;
    let mut opts = BTreeMap::from([
        ("version".into(), "bad".into()),
        ("assets".into(), "2026-11-17-22.4.9".into()),
        ("clients".into(), "2026-11-17-22.5.0".into()),
        ("map".into(), "nested/map".into()),
    ]);
    rejects(sim(&f.root, &opts), "invalid sim version")?;
    let _ = opts.insert("version".into(), "2026-11-18-9.0.0".into());
    rejects(sim(&f.root, &opts), "map must be one path component")
}

/// Lists a file in a release with the correct size and digest.
fn add_sim_file(f: &Fixture, name: &str, bytes: &[u8]) -> Result<(), String> {
    let root = f.root.join("sim/2026-11-17-22.4.9");
    write(&root.join(name), bytes)?;
    let path = root.join("release.json");
    let mut doc: Value = serde_json::from_slice(&read(&path)?).map_err(|e| e.to_string())?;
    let files = doc
        .get_mut("files")
        .and_then(Value::as_object_mut)
        .ok_or("files")?;
    let _ = files.insert(
        name.into(),
        json!({"bytes":bytes.len(),"sha256":hash(bytes)}),
    );
    write_json(&path, &doc)
}

/// The sim file list admits only paired, single-component map names.
// spec: docs/specs/release/versions.md#what-belongs-to-which
#[test]
fn checker_rejects_unexpected_and_unpaired_files() -> Result<(), String> {
    let f = Fixture::new("extra-shape")?;
    add_sim_file(&f, "maps/world_1/original.dts", b"original")?;
    rejects(check(&f.root), "unexpected sim file")?;
    let f = Fixture::new("unpaired")?;
    add_sim_file(&f, "maps/other/shapes.blob", b"blob")?;
    rejects(check(&f.root), "unpaired shape blob")?;
    let listed = serde_json::Map::new();
    rejects(
        validate_map_count(0, &listed),
        "sim must contain only paired",
    )
}

/// Nested map names are refused before attempting to read their paired blob.
// spec: docs/specs/release/versions.md#release-files
#[test]
fn checker_rejects_nested_map_names() -> Result<(), String> {
    let f = Fixture::new("nested-map")?;
    let base = f.root.join("sim/2026-11-17-22.4.9");
    let terrain = read(&base.join("maps/world_1/terrain.ter"))?;
    add_sim_file(&f, "maps/a/b/terrain.ter", &terrain)?;
    rejects(check(&f.root), "invalid map name")
}

/// Sends one request to the real response handler over loopback.
fn request(root: &Path, method: &str, path: &str) -> Result<String, String> {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let address = listener.local_addr().map_err(|e| e.to_string())?;
    let dir = root.to_path_buf();
    let worker = std::thread::spawn(move || -> Result<(), String> {
        let (mut stream, _) = listener.accept().map_err(|e| e.to_string())?;
        respond(&dir, &mut stream)
    });
    let mut stream = std::net::TcpStream::connect(address).map_err(|e| e.to_string())?;
    write!(
        stream,
        "{method} {path} HTTP/1.1\r\nHost: localhost\r\n\r\n"
    )
    .map_err(|e| e.to_string())?;
    let mut response = String::new();
    let _ = stream
        .read_to_string(&mut response)
        .map_err(|e| e.to_string())?;
    worker.join().map_err(|_| "HTTP worker panicked")??;
    Ok(response)
}

/// Stable root, directories, method, MIME and missing files follow the local CDN contract.
// spec: docs/specs/release/versions.md#serving
#[test]
fn http_responses_follow_release_contract() -> Result<(), String> {
    let f = Fixture::new("http")?;
    write(
        &f.root.join("client/2026-11-17-22.5.0/index.html"),
        b"stable client",
    )?;
    let root = request(&f.root, "GET", "/")?;
    if !root.starts_with("HTTP/1.1 200") || !root.ends_with("stable client") {
        return Err(root);
    }
    let directory = request(&f.root, "GET", "/client/2026-11-17-22.5.0/")?;
    if !directory.starts_with("HTTP/1.1 200") || !directory.ends_with("stable client") {
        return Err(directory);
    }
    let denied = request(&f.root, "POST", "/client/2026-11-17-22.5.0/index.html")?;
    if !denied.starts_with("HTTP/1.1 404") {
        return Err(denied);
    }
    let missing = request(&f.root, "GET", "/sim/2026-11-17-22.4.9/nope")?;
    if !missing.starts_with("HTTP/1.1 404") || !missing.contains("Cache-Control: no-cache\r\n") {
        return Err(missing);
    }
    let wasm = request(&f.root, "GET", "/sim/2026-11-17-22.4.9/botzin_sim.wasm")?;
    if !wasm.contains("Content-Type: application/wasm\r\n") {
        return Err(wasm);
    }
    Ok(())
}

/// The local server refuses non-loopback binds before trying to bind.
// spec: docs/specs/release/versions.md#local-now-cdn-later
#[test]
fn server_refuses_public_bind() -> Result<(), String> {
    let listener = std::net::TcpListener::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    rejects(
        serve(Path::new("."), &format!("0.0.0.0:{port}")),
        "local CDN must listen on loopback",
    )
}

/// A version claim is exclusive even if its target does not yet exist.
// spec: docs/specs/release/versions.md#serving
#[test]
fn publish_respects_existing_claim() -> Result<(), String> {
    let f = Fixture::new("claim")?;
    let base = f.root.join("sim");
    fs::create_dir(base.join(".2026-11-18-9.0.0.lock")).map_err(|e| e.to_string())?;
    rejects(
        publish(&base, "2026-11-18-9.0.0", |_| Ok(())),
        "cannot claim",
    )
}

/// Paths cannot use reserved URL characters or escape through links.
// spec: docs/specs/release/versions.md#integrity
#[test]
fn relative_paths_refuse_url_metacharacters() -> Result<(), String> {
    for path in ["a%2fb", "a\\b", "a:b", "a?b", "a#b"] {
        if relative(path).is_ok() {
            return Err(format!("unsafe path accepted: {path}"));
        }
    }
    Ok(())
}

/// Symbolic links are neither copied into builds nor read outside the release.
// spec: docs/specs/release/versions.md#integrity
#[cfg(unix)]
#[test]
fn symlinks_cannot_escape_release() -> Result<(), String> {
    let f = Fixture::new("link")?;
    let base = f.root.join("client/2026-11-17-22.5.0");
    std::os::unix::fs::symlink(f.root.join("input.wasm"), base.join("outside.wasm"))
        .map_err(|e| e.to_string())?;
    if !read_under(&base, "outside.wasm")
        .err()
        .is_some_and(|e| e.contains("path escapes"))
    {
        return Err("link read escaped".into());
    }
    if !file_set(&base)
        .err()
        .is_some_and(|e| e.contains("not a regular file"))
    {
        return Err("link accepted in tree".into());
    }
    Ok(())
}

/// Tests of what the writing commands leave on disk, the running server and the command line.
#[cfg(not(target_arch = "wasm32"))]
mod command_tests;

/// The client index lists versions in numeric order, never text order (`22.9.0` before `22.10.0`).
// spec: docs/specs/release/versions.md#the-three-versions
#[test]
fn client_index_sorts_dated_versions_by_number() -> Result<(), String> {
    let f = Fixture::new("client-order")?;
    let build = f.root.join("build");
    for version in ["2026-11-17-22.9.0", "2026-11-17-22.10.0"] {
        write_json(
            &build.join("client.json"),
            &json!({"client":version,"assets":"2026-11-17-22.4.9","abi":{"frame":[1],"input":[1]}}),
        )?;
        let opts = BTreeMap::from([
            ("version".into(), version.into()),
            ("assets".into(), "2026-11-17-22.4.9".into()),
            ("frame".into(), "1".into()),
            ("input".into(), "1".into()),
            ("build".into(), build.to_string_lossy().into_owned()),
        ]);
        client(&f.root, &opts)?;
    }
    let index = document(&f.root.join("client/releases.json"), RELEASES_SCHEMA)?;
    if index.get("clients")
        != Some(&json!([
            "2026-11-17-22.5.0",
            "2026-11-17-22.9.0",
            "2026-11-17-22.10.0"
        ]))
    {
        return Err(format!("client index not in numeric order: {index}"));
    }
    check(&f.root)
}

/// The sim command writes the listed clients in numeric order and refuses a list that is not dated clients.
// spec: docs/specs/release/versions.md#who-requires-whom
#[test]
fn sim_command_lists_clients() -> Result<(), String> {
    let f = Fixture::new("sim-clients")?;
    let mut opts = BTreeMap::from([
        ("version".into(), "2026-11-18-9.0.0".into()),
        ("assets".into(), "2026-11-17-22.4.9".into()),
        (
            "clients".into(),
            "2026-11-17-22.10.0,2026-11-17-22.9.0".into(),
        ),
        ("frame".into(), "1".into()),
        ("input".into(), "1".into()),
        ("map".into(), "world_1".into()),
        (
            "derived".into(),
            f.root.join("input").to_string_lossy().into_owned(),
        ),
        (
            "wasm".into(),
            f.root.join("input.wasm").to_string_lossy().into_owned(),
        ),
    ]);
    for (list, expected) in [
        ("", "invalid client version"),
        ("dev", "invalid client version: dev"),
        (">=0.4.0 <0.5.0", "invalid client version"),
        ("2026-11-17-22.05.0", "invalid client version"),
        (
            "2026-11-17-22.9.0,2026-11-17-22.9.0",
            "client listed twice: 2026-11-17-22.9.0",
        ),
    ] {
        let _ = opts.insert("clients".into(), list.into());
        rejects(sim(&f.root, &opts), expected)?;
        if f.root.join("sim/2026-11-18-9.0.0").exists() {
            return Err(format!("a sim with clients {list:?} was published"));
        }
    }
    let _ = opts.insert(
        "clients".into(),
        "2026-11-17-22.10.0,2026-11-17-22.9.0".into(),
    );
    sim(&f.root, &opts)?;
    let release = document(
        &f.root.join("sim/2026-11-18-9.0.0/release.json"),
        SIM_SCHEMA,
    )?;
    if release.get("clients") != Some(&json!(["2026-11-17-22.9.0", "2026-11-17-22.10.0"]))
        || release.get("client").is_some()
    {
        return Err(format!("unexpected clients: {release}"));
    }
    check(&f.root)
}

/// A publisher takes the stamp as given: a stamp older than the newest published one is published, and one that
/// names an existing folder is refused, never overwritten (INV-RELEASE-003).
// spec: docs/specs/release/versions.md#serving
#[test]
fn publishers_stamp_without_an_order_check_and_never_overwrite() -> Result<(), String> {
    let f = Fixture::new("stamp-only")?;
    // The fixture's sim is 2026-11-17-22.4.9.
    let mut opts = BTreeMap::from([
        ("version".into(), "2026-11-17-22.4.9".into()),
        ("assets".into(), "2026-11-17-22.4.9".into()),
        ("clients".into(), "2026-11-17-22.5.0".into()),
        ("frame".into(), "1".into()),
        ("input".into(), "1".into()),
        ("map".into(), "world_1".into()),
        (
            "derived".into(),
            f.root.join("input").to_string_lossy().into_owned(),
        ),
        (
            "wasm".into(),
            f.root.join("input.wasm").to_string_lossy().into_owned(),
        ),
    ]);
    rejects(sim(&f.root, &opts), "version already exists")?;
    // Older than the newest published: published all the same.
    let _ = opts.insert("version".into(), "2026-11-17-22.4.8".into());
    sim(&f.root, &opts)?;
    if !f.root.join("sim/2026-11-17-22.4.8").exists() {
        return Err("the older sim stamp was not published".into());
    }
    check(&f.root)
}

/// The schema files themselves, run on whole documents: the release code re-checks every field, so only these tests
/// pin the schemas.
mod schema_tests {
    use super::*;

    /// Whether `doc` is valid against `schema`.
    fn valid(schema: &str, doc: &Value) -> Result<bool, String> {
        let schema: Value = serde_json::from_str(schema).map_err(|e| e.to_string())?;
        Ok(jsonschema::validator_for(&schema)
            .map_err(|e| e.to_string())?
            .is_valid(doc))
    }

    /// Fails with `label` unless `doc` is (or is not) valid against `schema`, as `want` says.
    fn expect(schema: &str, doc: &Value, want: bool, label: &str) -> Result<(), String> {
        if valid(schema, doc)? == want {
            Ok(())
        } else {
            Err(format!("{label}: expected valid = {want}"))
        }
    }

    /// A document builder: the same document with `version` in the field under test.
    type Build = fn(&str) -> Value;

    /// A `files` object of a valid sim release.
    fn files() -> Value {
        let entry = json!({"bytes":1,"sha256":"a".repeat(64)});
        json!({"a":entry,"b":entry,"c":entry,"d":entry})
    }

    /// Every version-bearing field of the five schemas: name, schema, builder, whether `dev` is allowed.
    fn cases() -> Vec<(&'static str, &'static str, Build, bool)> {
        vec![
            (
                "sim.sim",
                SIM_SCHEMA,
                |v| json!({"sim":v,"clients":["2026-11-17-22.5.0"],"abi":{"frame":1,"input":1},"contentVersion":"x","files":files()}),
                true,
            ),
            (
                "sim.clients",
                SIM_SCHEMA,
                |v| json!({"sim":"2026-11-17-22.4.9","clients":[v],"abi":{"frame":1,"input":1},"contentVersion":"x","files":files()}),
                true,
            ),
            (
                "releases.clients",
                RELEASES_SCHEMA,
                |v| json!({"format":1,"clients":[v]}),
                false,
            ),
            (
                "channel.client",
                CHANNEL_SCHEMA,
                |v| json!({"client":v}),
                false,
            ),
            ("channel.sim", CHANNEL_SCHEMA, |v| json!({"sim":v}), false),
            (
                "client.client",
                CLIENT_SCHEMA,
                |v| json!({"client":v,"assets":"2026-11-17-22.4.9","abi":{"frame":[1],"input":[1]}}),
                true,
            ),
            (
                "client.assets",
                CLIENT_SCHEMA,
                |v| json!({"client":"2026-11-17-22.5.0","assets":v,"abi":{"frame":[1],"input":[1]}}),
                true,
            ),
            (
                "assets.assets",
                ASSETS_SCHEMA,
                |v| json!({"assets":v,"bundles":{"maps/world_1":"maps/world_1/manifest.json"}}),
                true,
            ),
        ]
    }

    /// The assets index schema (not loaded by the release tool, which asks `asset-pack` to check an index).
    const ASSETS_SCHEMA: &str =
        include_str!("../../../packages/game-schema/schema/assets-index-v1.schema.json");

    // spec: docs/specs/release/versions.md#the-three-versions
    #[test]
    fn every_schema_accepts_a_dated_version_and_refuses_the_old_forms() -> Result<(), String> {
        for (name, schema, build, dev) in cases() {
            for good in [
                "2026-11-17-22.4.9",
                "2026-1-2-0.0.0",
                "2026-12-31-23.59.59",
                "2026-11-17-22.10.0",
            ] {
                expect(
                    schema,
                    &build(good),
                    true,
                    &format!("{name} refuses {good}"),
                )?;
            }
            expect(schema, &build("dev"), dev, &format!("{name} and dev"))?;
            for bad in [
                "2026-11-17-22.04.9",
                "2026-11-17-22.4.09",
                "2026-11-17-02.4.9",
                "2026-11-07-22.4.9",
                "2026-01-17-22.4.9",
                "2026-11-17-22.60.9",
                "2026-11-17-22.4.60",
                "2026-11-17-24.4.9",
                "2026-13-17-22.4.9",
                "2026-11-32-22.4.9",
                "2026.11.17.1",
                "0.4.2",
                "0.4.2-t366",
                ">=0.4.0 <0.5.0",
                "2026-11-17-22.4.9-x",
                "x2026-11-17-22.4.9",
                "2026.11-17-22.4.9",
                "0.4.2-1-1-0.0.0",
                "0.4.2--1-1-0.0.0",
                "2026.11.17.1-1-1-0.0.0",
                "1.-1-1-0.0.0",
                "2026-11-17-22.4",
                "",
            ] {
                expect(
                    schema,
                    &build(bad),
                    false,
                    &format!("{name} accepts {bad:?}"),
                )?;
            }
        }
        Ok(())
    }

    // spec: docs/specs/release/versions.md#who-requires-whom
    #[test]
    fn the_sim_schema_requires_a_clients_list_and_refuses_the_old_client_range()
    -> Result<(), String> {
        let (_, schema, build, _) = cases().remove(0);
        let good = build("2026-11-17-22.4.9");
        expect(schema, &good, true, "valid sim release")?;
        let mut without = good.clone();
        if let Some(object) = without.as_object_mut() {
            let _ = object.remove("clients");
        }
        expect(schema, &without, false, "no clients")?;
        let mut old = without;
        put(&mut old, "client", json!(">=0.4.0 <0.5.0"));
        expect(schema, &old, false, "old client range")?;
        let mut both = good;
        put(&mut both, "client", json!("2026-11-17-22.5.0"));
        expect(schema, &both, false, "client and clients")?;
        Ok(())
    }
}

/// The CDN gets the validated game bytes and per-map replay records. The shell stays at its own origin.
// spec: docs/specs/release/versions.md#serving
#[cfg(not(target_arch = "wasm32"))]
#[test]
fn content_export_preserves_bytes_and_rejects_version_rewrites() -> Result<(), String> {
    let f = Fixture::new("export")?;
    let site = f.root.join("site");
    let dest = f.root.join("cdn");
    fs::create_dir_all(&site).map_err(|e| e.to_string())?;
    for name in ["client", "sim", "assets"] {
        fs::rename(f.root.join(name), site.join(name)).map_err(|e| e.to_string())?;
    }
    let map = f.root.join("derived/world_1");
    fs::create_dir_all(&map).map_err(|e| e.to_string())?;
    copy_tree(&f.root.join("input"), &map)?;
    let pin = "2026-11-17-22.4.9";
    let offline = format!("offline/{pin}/{pin}.json");
    write_json(
        &site.join(&offline),
        &json!({"assets":pin,"sim":pin,"files":[{"url":format!("/assets/{pin}/maps/world_1/test.ogg"),"bytes":4,"sha256":hash(b"test")}]}),
    )?;
    let report = export_cdn::export(&site, &dest, &f.root.join("derived"))?;
    if !report.contains("Validator maps: 1")
        || dest.join("client").exists()
        || !dest.join("validation/blobs").is_dir()
        || read(&site.join(&offline))? != read(&dest.join(&offline))?
    {
        return Err("wrong CDN contents".into());
    }
    for kind in ["assets", "sim"] {
        for path in file_set(&site.join(kind))? {
            if read_under(&site.join(kind), &path)? != read_under(&dest.join(kind), &path)? {
                return Err(format!("changed during export: {kind}/{path}"));
            }
        }
    }
    let _ = export_cdn::export(&site, &dest, &f.root.join("derived"))?;
    let file = dest.join(format!("assets/{pin}/maps/world_1/test.ogg"));
    write(&file, b"changed")?;
    if export_cdn::export(&site, &dest, &f.root.join("derived")).is_ok()
        || read(&file)? != b"changed"
    {
        return Err("a published asset version could be overwritten".into());
    }
    Ok(())
}

/// Identical bytes (including retries and rollbacks) select the same retained asset snapshot; a changed file
/// receives its own export second and cannot overwrite an earlier published ID.
// spec: docs/specs/release/versions.md#static-release-staging
#[test]
fn asset_versions_belong_to_the_exported_bytes() -> Result<(), String> {
    let f = Fixture::new("asset-snapshot")?;
    let pin = "2026-11-17-22.4.9";
    let source = f.root.join("candidate");
    copy_tree(&f.root.join("assets").join(pin), &source)?;
    let root = f.root.join("export");
    let mut opts = BTreeMap::from([
        ("candidate".into(), source.to_string_lossy().into_owned()),
        (
            "prior".into(),
            f.root.join("assets").to_string_lossy().into_owned(),
        ),
    ]);
    let now = "2026-12-03T12:00:00Z"
        .parse::<jiff::Timestamp>()
        .map_err(|e| e.to_string())?;
    let _ = opts.insert("baseline".into(), "2026-12-4-12.0.0".into());
    rejects(
        asset_snapshot::select(&root, &opts, now).map(|_| ()),
        "restore the published assets",
    )?;
    let _ = opts.insert("baseline".into(), pin.into());
    let earlier = asset_snapshot::select(&root, &opts, now)?;
    if !earlier.contains(pin) {
        return Err(earlier);
    }
    let _ = opts.remove("prior");
    let payload = source.join("maps/world_1/test.ogg");
    let manifest = source.join("maps/world_1/manifest.json");
    let original_manifest = read(&manifest)?;
    let update = |bytes: &[u8]| -> Result<(), String> {
        write(&payload, bytes)?;
        let mut updated: Value =
            serde_json::from_slice(&original_manifest).map_err(|e| e.to_string())?;
        let checksum = updated
            .pointer_mut("/files/test.ogg/sha256")
            .ok_or("missing fixture hash")?;
        *checksum = json!(hash(bytes));
        write_json(&manifest, &updated)
    };
    update(b"next")?;
    let changed = asset_snapshot::select(&root, &opts, now)?;
    if !changed.contains("2026-12-3-12.0.0")
        || changed != asset_snapshot::select(&root, &opts, now)?
    {
        return Err(format!("wrong new or retry pin: {changed}"));
    }
    update(b"more")?;
    let concurrent = asset_snapshot::select(&root, &opts, now)?;
    if !concurrent.contains("2026-12-3-12.0.1") {
        return Err(concurrent);
    }
    write(&payload, b"test")?;
    write(&manifest, &original_manifest)?;
    if earlier != asset_snapshot::select(&root, &opts, now)? {
        return Err("lost original asset pin".into());
    }
    let _ = opts.insert("version".into(), "2026-12-4-12.0.0".into());
    rejects(
        asset_snapshot::select(&root, &opts, now).map(|_| ()),
        "identical",
    )?;
    let _ = opts.insert("version".into(), "2026-12-3-12.0.0".into());
    rejects(
        asset_snapshot::select(&root, &opts, now).map(|_| ()),
        "different content",
    )?;
    Ok(())
}

/// The stable client and simulation must pin matching assets; retained legacy sim documents remain readable.
// spec: docs/specs/release/versions.md#release-files
#[test]
fn sim_assets_agree_with_clients() -> Result<(), String> {
    let f = Fixture::new("sim-assets")?;
    let pin = "2026-11-17-22.4.9";
    let manifest = f.root.join("sim").join(pin).join("release.json");
    let doc = document(&manifest, SIM_SCHEMA)?;
    if doc.get("assets") != Some(&json!(pin)) {
        return Err("sim writer omitted its assets pin".into());
    }
    let other = "2026-11-17-22.4.10";
    f.bad_json(
        "sim/2026-11-17-22.4.9/release.json",
        |v| put(v, "assets", json!(other)),
        "pins missing assets",
    )?;
    let next = f.root.join("assets").join(other);
    copy_tree(&f.root.join("assets").join(pin), &next)?;
    let mut index: Value =
        serde_json::from_slice(&read(&next.join("index.json"))?).map_err(|e| e.to_string())?;
    put(&mut index, "assets", json!(other));
    write_json(&next.join("index.json"), &index)?;
    f.bad_json(
        "sim/2026-11-17-22.4.9/release.json",
        |v| put(v, "assets", json!(other)),
        "client 2026-11-17-22.5.0 pins",
    )?;
    let mut legacy = doc;
    let _ = legacy
        .as_object_mut()
        .ok_or("missing sim object")?
        .remove("assets");
    write_json(&manifest, &legacy)?;
    check(&f.root)
}
