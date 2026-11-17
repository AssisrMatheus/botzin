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
            ("version".into(), "2026.11.17.1".into()),
            ("client".into(), ">=0.4.0 <0.5.0".into()),
            ("frame".into(), "1".into()),
            ("input".into(), "1".into()),
            ("map".into(), "world_1".into()),
            ("derived".into(), input.to_string_lossy().into_owned()),
            ("wasm".into(), wasm.to_string_lossy().into_owned()),
        ]);
        sim(&fixture.root, &opts)?;
        let assets = fixture.root.join("assets/2026.11.17.1");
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
            &json!({"assets":"2026.11.17.1","bundles":bundles}),
        )?;
        write_json(
            &fixture.root.join("client/0.4.2/client.json"),
            &json!({"client":"0.4.2","assets":"2026.11.17.1","abi":{"frame":[1],"input":[1]}}),
        )?;
        write_json(
            &fixture.root.join("client/releases.json"),
            &json!({"format":1,"clients":["0.4.2"]}),
        )?;
        write_json(
            &fixture.root.join("sim/channels/stable.json"),
            &json!({"sim":"2026.11.17.1"}),
        )?;
        write_json(
            &fixture.root.join("client/channels/stable.json"),
            &json!({"client":"0.4.2"}),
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
    let sim = "sim/2026.11.17.1/release.json";
    let cli = "client/0.4.2/client.json";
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
        |v| put(v, "client", json!("not a range")),
        "invalid client range",
    )?;
    f.bad_json(
        sim,
        |v| put(v, "sim", json!("2026.11.16.1")),
        "sim folder/version mismatch",
    )?;
    f.bad_json(
        cli,
        |v| put(v, "client", json!("0.4.3")),
        "client folder/version mismatch",
    )?;
    f.bad_json(
        cli,
        |v| put(v, "assets", json!("2099.01.01.1")),
        "2099.01.01.1",
    )?;
    f.bad_json(
        "client/releases.json",
        |v| put(v, "clients", json!([])),
        "client releases index differs",
    )?;
    f.bad_json(
        "sim/channels/stable.json",
        |v| put(v, "sim", json!("2099.01.01.1")),
        "channel target missing",
    )?;
    f.bad_json(
        "client/channels/stable.json",
        |v| put(v, "client", json!("9.9.9")),
        "channel target missing",
    )?;
    check(&f.root)
}

/// Sim files must match their manifest and the expected release contents.
// spec: docs/specs/release/versions.md#integrity
#[test]
fn checker_rejects_broken_sim_files() -> Result<(), String> {
    let f = Fixture::new("files")?;
    let sim = "sim/2026.11.17.1/release.json";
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
    let content = f.root.join("sim/2026.11.17.1/content.json");
    let old = read(&content)?;
    let mut changed = old.clone();
    changed.push(b' ');
    write(&content, &changed)?;
    let error = check(&f.root).err().ok_or("changed content was accepted")?;
    if !error.contains("sim file hash or size mismatch") {
        return Err(error);
    }
    write(&content, &old)?;
    let extra = f.root.join("sim/2026.11.17.1/extra.bin");
    write(&extra, b"extra")?;
    let error = check(&f.root).err().ok_or("unlisted file accepted")?;
    if !error.contains("unlisted or missing sim file") {
        return Err(error);
    }
    fs::remove_file(extra).map_err(|e| e.to_string())?;
    let wasm = f.root.join("sim/2026.11.17.1/botzin_sim.wasm");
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
        ("version".into(), "2026.11.18.1".into()),
        ("client".into(), ">=0.4.0 <0.5.0".into()),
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
    let _ = opts.insert("version".into(), "2026.11.17.1".into());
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
        "2026.11.17.",
        "2026.00.17.1",
        "2026.13.17.1",
        "2026.04.31.1",
        "2026.02.29.1",
    ] {
        if release_id(id) || cache(&format!("/assets/{id}/index.json")) != "no-cache" {
            return Err(format!("invalid date accepted: {id}"));
        }
    }
    if !release_id("2024.02.29.1") {
        return Err("leap day rejected".into());
    }
    if !release_id("2026.02.28.1")
        || cache("/assets/2026.02.28.1/index.json") != "public, max-age=31536000, immutable"
    {
        return Err("February 28 of a common year rejected".into());
    }
    let f = Fixture::new("date")?;
    fs::create_dir(f.root.join("sim/2026.13.17.1")).map_err(|e| e.to_string())?;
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
        &json!({"client":"0.4.3","assets":"2026.11.17.1","abi":{"frame":[1],"input":[1]}}),
    )?;
    let mut opts = BTreeMap::from([
        ("version".into(), "0.4.3".into()),
        ("assets".into(), "2026.11.17.1".into()),
        ("frame".into(), "1".into()),
        ("input".into(), "1".into()),
        ("build".into(), build.to_string_lossy().into_owned()),
    ]);
    let _ = opts.insert("version".into(), "invalid".into());
    rejects(client(&f.root, &opts), "invalid client version")?;
    let _ = opts.insert("version".into(), "0.4.3".into());
    let _ = opts.insert("assets".into(), "invalid".into());
    rejects(client(&f.root, &opts), "invalid assets release id")?;
    let _ = opts.insert("assets".into(), "2099.01.01.1".into());
    rejects(client(&f.root, &opts), "2099.01.01.1")?;
    let _ = opts.insert("assets".into(), "2026.11.17.1".into());
    let _ = opts.insert("input".into(), "2".into());
    rejects(
        client(&f.root, &opts),
        "client build declaration does not match",
    )?;
    let _ = opts.insert("input".into(), "1".into());
    client(&f.root, &opts)?;
    let index = document(&f.root.join("client/releases.json"), RELEASES_SCHEMA)?;
    if index.get("clients") != Some(&json!(["0.4.2", "0.4.3"])) {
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
        ("version".into(), "2026.11.17.1".into()),
    ]);
    rejects(channel(&f.root, &opts), "kind must be sim or client")?;
    let _ = opts.insert("kind".into(), "sim".into());
    let _ = opts.insert("name".into(), "Bad!".into());
    rejects(channel(&f.root, &opts), "invalid channel name")?;
    let _ = opts.insert("name".into(), "test".into());
    let _ = opts.insert("version".into(), "invalid".into());
    rejects(channel(&f.root, &opts), "invalid sim version")?;
    let _ = opts.insert("version".into(), "2099.01.01.1".into());
    rejects(channel(&f.root, &opts), "channel target missing")?;
    let _ = opts.insert("version".into(), "2026.11.17.1".into());
    channel(&f.root, &opts)
}

/// A checker must validate all assets versions and reject malformed version folders.
// spec: docs/specs/release/versions.md#release-files
#[test]
fn checker_checks_every_version() -> Result<(), String> {
    let f = Fixture::new("versions")?;
    fs::create_dir_all(f.root.join("assets/2099.01.01.1")).map_err(|e| e.to_string())?;
    if check(&f.root).is_ok() {
        return Err("broken assets version accepted".into());
    }
    fs::remove_dir(f.root.join("assets/2099.01.01.1")).map_err(|e| e.to_string())?;
    fs::create_dir_all(f.root.join("assets/invalid")).map_err(|e| e.to_string())?;
    rejects(check(&f.root), "unexpected assets entry")?;
    fs::remove_dir(f.root.join("assets/invalid")).map_err(|e| e.to_string())?;
    fs::create_dir_all(f.root.join("client/not-semver")).map_err(|e| e.to_string())?;
    rejects(check(&f.root), "invalid client version")?;
    fs::remove_dir(f.root.join("client/not-semver")).map_err(|e| e.to_string())?;
    f.bad_json(
        "client/0.4.2/client.json",
        |v| put(v, "assets", json!("2026.13.17.1")),
        "invalid assets pin",
    )?;
    f.bad_json(
        "sim/2026.11.17.1/release.json",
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
        ("client".into(), ">=0.4.0".into()),
        ("map".into(), "nested/map".into()),
    ]);
    rejects(sim(&f.root, &opts), "invalid sim release id")?;
    let _ = opts.insert("version".into(), "2026.11.18.1".into());
    rejects(sim(&f.root, &opts), "map must be one path component")
}

/// Lists a file in a release with the correct size and digest.
fn add_sim_file(f: &Fixture, name: &str, bytes: &[u8]) -> Result<(), String> {
    let root = f.root.join("sim/2026.11.17.1");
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
    let base = f.root.join("sim/2026.11.17.1");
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
    write(&f.root.join("client/0.4.2/index.html"), b"stable client")?;
    let root = request(&f.root, "GET", "/")?;
    if !root.starts_with("HTTP/1.1 200") || !root.ends_with("stable client") {
        return Err(root);
    }
    let directory = request(&f.root, "GET", "/client/0.4.2/")?;
    if !directory.starts_with("HTTP/1.1 200") || !directory.ends_with("stable client") {
        return Err(directory);
    }
    let denied = request(&f.root, "POST", "/client/0.4.2/index.html")?;
    if !denied.starts_with("HTTP/1.1 404") {
        return Err(denied);
    }
    let missing = request(&f.root, "GET", "/sim/2026.11.17.1/nope")?;
    if !missing.starts_with("HTTP/1.1 404") || !missing.contains("Cache-Control: no-cache\r\n") {
        return Err(missing);
    }
    let wasm = request(&f.root, "GET", "/sim/2026.11.17.1/botzin_sim.wasm")?;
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
    fs::create_dir(base.join(".2026.11.18.1.lock")).map_err(|e| e.to_string())?;
    rejects(publish(&base, "2026.11.18.1", |_| Ok(())), "cannot claim")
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
    let base = f.root.join("client/0.4.2");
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
