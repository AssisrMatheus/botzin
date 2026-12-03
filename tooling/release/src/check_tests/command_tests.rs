//! What `client`, `sim` and `channel` leave on disk, the running `serve` loop and the command line (`run_in`).

use super::*;
use std::io::{Read, Write};

/// Owned arguments, as `std::env::args` would give them.
fn args(list: &[&str]) -> Vec<String> {
    list.iter().map(|&s| s.to_owned()).collect()
}

/// The `sim` options that publish the fixture's derived input as `version`.
fn sim_options(f: &Fixture, version: &str) -> BTreeMap<String, String> {
    BTreeMap::from([
        ("version".into(), version.into()),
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
    ])
}

/// Writes a client build for `2026-11-17-22.6.0` with a page and a script beside its declaration.
fn client_build(dir: &Path) -> Result<(), String> {
    write_json(
        &dir.join("client.json"),
        &json!({"client":"2026-11-17-22.6.0","assets":"2026-11-17-22.4.9","abi":{"frame":[1],"input":[1]}}),
    )?;
    write(
        &dir.join("index.html"),
        b"<!doctype html><title>2026-11-17-22.6.0</title>",
    )?;
    write(&dir.join("assets/app.js"), b"export const build = 3;\n")
}

/// A loopback address no listener holds at the moment of asking.
fn free_address() -> Result<String, String> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    Ok(listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .to_string())
}

/// Sends one GET to a server started in another thread.
fn get(address: &str, path: &str) -> Result<String, String> {
    send(address, "GET", path)
}

/// Sends one request to a server started in another thread, retrying the connection while it binds.
fn send(address: &str, method: &str, path: &str) -> Result<String, String> {
    let mut stream = None;
    for _ in 0..500 {
        if let Ok(open) = std::net::TcpStream::connect(address) {
            stream = Some(open);
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    let mut stream = stream.ok_or_else(|| format!("nothing listens on {address}"))?;
    stream
        .set_read_timeout(Some(std::time::Duration::from_secs(5)))
        .map_err(|e| e.to_string())?;
    write!(
        stream,
        "{method} {path} HTTP/1.1\r\nHost: localhost\r\n\r\n"
    )
    .map_err(|e| e.to_string())?;
    let mut reply = String::new();
    let _ = stream
        .read_to_string(&mut reply)
        .map_err(|e| e.to_string())?;
    Ok(reply)
}

/// Fails unless `reply` carries every header line and ends with `body`.
fn expect(reply: &str, headers: &[&str], body: &str) -> Result<(), String> {
    if headers.iter().all(|h| reply.contains(h)) && reply.ends_with(body) {
        Ok(())
    } else {
        Err(format!("unexpected HTTP response: {reply}"))
    }
}

/// A published client folder holds the build's own files, byte for byte, and nothing else.
// spec: docs/specs/release/versions.md#serving
#[test]
fn client_publishes_the_build_files() -> Result<(), String> {
    let f = Fixture::new("client-files")?;
    let build = f.root.join("build");
    client_build(&build)?;
    let opts = BTreeMap::from([
        ("version".into(), "2026-11-17-22.6.0".into()),
        ("assets".into(), "2026-11-17-22.4.9".into()),
        ("frame".into(), "1".into()),
        ("input".into(), "1".into()),
        ("build".into(), build.to_string_lossy().into_owned()),
    ]);
    client(&f.root, &opts)?;
    let published = f.root.join("client/2026-11-17-22.6.0");
    if file_set(&published)? != file_set(&build)? {
        return Err("published client files differ from the build's".into());
    }
    for name in ["index.html", "assets/app.js"] {
        if read(&published.join(name))? != read(&build.join(name))? {
            return Err(format!("published {name} differs from the build"));
        }
    }
    if document(&published.join("client.json"), CLIENT_SCHEMA)?
        != json!({"client":"2026-11-17-22.6.0","assets":"2026-11-17-22.4.9","abi":{"frame":[1],"input":[1]}})
    {
        return Err("published client.json differs from the declaration".into());
    }
    check(&f.root)
}

/// A client that writes several input layouts is published with `--input 1,2` in its own order; a list that differs
/// from the build's declaration, or repeats a layout, is refused.
// spec: docs/specs/release/versions.md#release-files
#[test]
fn client_publishes_several_input_layouts() -> Result<(), String> {
    let f = Fixture::new("client-layouts")?;
    let build = f.root.join("build");
    client_build(&build)?;
    write_json(
        &build.join("client.json"),
        &json!({"client":"2026-11-17-22.6.0","assets":"2026-11-17-22.4.9","abi":{"frame":[1],"input":[1,2]}}),
    )?;
    let opts = |input: &str| {
        BTreeMap::from([
            ("version".into(), "2026-11-17-22.6.0".into()),
            ("assets".into(), "2026-11-17-22.4.9".into()),
            ("frame".into(), "1".into()),
            ("input".into(), input.to_owned()),
            ("build".into(), build.to_string_lossy().into_owned()),
        ])
    };
    for refused in ["2", "2,1", "1,1,2"] {
        if client(&f.root, &opts(refused)).is_ok() {
            return Err(format!("--input {refused} was accepted"));
        }
    }
    client(&f.root, &opts("1,2"))?;
    check(&f.root)
}

/// `sim` publishes only the documents the sim-derive manifest names: a terrain or shapes blob that is already in
/// derived form, so only its hash can tell it apart, is refused and nothing is written.
// spec: docs/specs/release/versions.md#what-belongs-to-which
#[test]
fn sim_binds_terrain_and_shapes_to_the_manifest() -> Result<(), String> {
    let f = Fixture::new("manifest-bind")?;
    let input = f.root.join("input");
    let terrain = read(&input.join("terrain.ter"))?;
    let shapes = read(&input.join("shapes.blob"))?;
    let mut other_terrain = terrain.clone();
    *other_terrain.get_mut(1).ok_or("empty terrain")? ^= 1;
    let entries = sim_derive::docs::decode_blob(&shapes).ok_or("invalid shapes blob")?;
    let other_shapes =
        sim_derive::docs::encode_blob(&entries.into_iter().skip(1).collect::<Vec<_>>());
    if other_shapes == shapes {
        return Err("the altered blob equals the derived one".into());
    }
    derived(&other_terrain, &shapes, true)?;
    derived(&terrain, &other_shapes, true)?;
    for (file, altered, kept) in [
        ("terrain.ter", &other_terrain, &terrain),
        ("shapes.blob", &other_shapes, &shapes),
    ] {
        write(&input.join(file), altered)?;
        rejects(
            sim(&f.root, &sim_options(&f, "2026-11-18-9.0.0")),
            "derived document hash mismatch",
        )?;
        if f.root.join("sim/2026-11-18-9.0.0").exists() {
            return Err(format!("an unlisted {file} was published"));
        }
        write(&input.join(file), kept)?;
    }
    sim(&f.root, &sim_options(&f, "2026-11-18-9.0.0"))?;
    check(&f.root)
}

/// `channel` writes `{ <kind>: <version> }` for both kinds, and the result passes `check`.
// spec: docs/specs/release/versions.md#serving
#[test]
fn channel_file_names_its_target() -> Result<(), String> {
    let f = Fixture::new("channel-file")?;
    for (kind, version) in [
        ("sim", "2026-11-17-22.4.9"),
        ("client", "2026-11-17-22.5.0"),
    ] {
        let opts = BTreeMap::from([
            ("kind".into(), kind.into()),
            ("name".into(), "beta".into()),
            ("version".into(), version.into()),
        ]);
        channel(&f.root, &opts)?;
        let mut expected = serde_json::Map::new();
        let _ = expected.insert(kind.into(), json!(version));
        let file = f.root.join(kind).join("channels/beta.json");
        if document(&file, CHANNEL_SCHEMA)? != Value::Object(expected) {
            return Err(format!("{kind} channel does not name {version}"));
        }
    }
    let opts = BTreeMap::from([
        ("kind".into(), "client".into()),
        ("name".into(), "beta".into()),
        ("version".into(), "invalid".into()),
    ]);
    rejects(channel(&f.root, &opts), "invalid client version")?;
    check(&f.root)
}

/// The `serve` loop itself answers on loopback: a client script with a JavaScript type and the immutable policy,
/// a channel with `no-cache`, a missing file with 404 and `no-cache`.
// spec: docs/specs/release/versions.md#serving
#[test]
fn serve_answers_with_cdn_headers() -> Result<(), String> {
    let f = Fixture::new("serve-loop")?;
    write(
        &f.root.join("client/2026-11-17-22.5.0/app.js"),
        b"export const answer = 42;\n",
    )?;
    let address = free_address()?;
    let (root, listen) = (f.root.clone(), address.clone());
    let _server = std::thread::spawn(move || serve(&root, &listen));
    expect(
        &get(&address, "/client/2026-11-17-22.5.0/app.js")?,
        &[
            "HTTP/1.1 200 OK\r\n",
            "Content-Type: text/javascript; charset=utf-8\r\n",
            "Cache-Control: public, max-age=31536000, immutable\r\n",
        ],
        "export const answer = 42;\n",
    )?;
    expect(
        &get(&address, "/client/channels/stable.json")?,
        &[
            "HTTP/1.1 200 OK\r\n",
            "Content-Type: application/json\r\n",
            "Cache-Control: no-cache\r\n",
        ],
        "}",
    )?;
    expect(
        &get(&address, "/client/2026-11-17-22.5.0/missing.js")?,
        &["HTTP/1.1 404 Not Found\r\n", "Cache-Control: no-cache\r\n"],
        "not found",
    )
}

/// A reload keeps its query (`?scene=…`, `?room=…`): the server finds the file by path alone, and the cache policy
/// is the path's. HEAD answers with GET's headers and no body.
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
#[test]
fn serve_ignores_the_query_and_answers_head() -> Result<(), String> {
    let f = Fixture::new("serve-query")?;
    write(
        &f.root.join("client/2026-11-17-22.5.0/index.html"),
        b"<title>2026-11-17-22.5.0</title>",
    )?;
    write(
        &f.root.join("client/2026-11-17-22.5.0/app.js"),
        b"export const v = 2;\n",
    )?;
    write(
        &f.root.join("client/2026-11-17-22.5.0/br/index.html"),
        b"Portuguese",
    )?;
    let address = free_address()?;
    let (root, listen) = (f.root.clone(), address.clone());
    let _server = std::thread::spawn(move || serve(&root, &listen));
    expect(
        &get(&address, "/br/game?version=2026-11-17-22.5.0")?,
        &["HTTP/1.1 200 OK"],
        "Portuguese",
    )?;
    expect(
        &get(&address, "/en?lobby=abc")?,
        &["HTTP/1.1 302 Found", "Location: /en/game?version="],
        "\r\n\r\n",
    )?;
    let immutable = "Cache-Control: public, max-age=31536000, immutable\r\n";
    for url in [
        "/client/2026-11-17-22.5.0/?scene=lobby",
        "/client/2026-11-17-22.5.0/?room=abc",
        "/client/2026-11-17-22.5.0/index.html?v=1",
        "/client/2026-11-17-22.5.0/#fragment",
    ] {
        expect(
            &get(&address, url)?,
            &[
                "HTTP/1.1 200 OK\r\n",
                "Content-Type: text/html; charset=utf-8\r\n",
                immutable,
            ],
            "<title>2026-11-17-22.5.0</title>",
        )
        .map_err(|e| format!("{url}: {e}"))?;
    }
    expect(
        &get(&address, "/client/channels/stable.json?x=1")?,
        &["HTTP/1.1 200 OK\r\n", "Cache-Control: no-cache\r\n"],
        "}",
    )?;
    let head = send(&address, "HEAD", "/client/2026-11-17-22.5.0/app.js?v=2")?;
    expect(
        &head,
        &[
            "HTTP/1.1 200 OK\r\n",
            "Content-Type: text/javascript; charset=utf-8\r\n",
            "Content-Length: 20\r\n",
            immutable,
        ],
        "\r\n\r\n",
    )?;
    expect(
        &send(&address, "HEAD", "/client/2026-11-17-22.5.0/missing.js")?,
        &["HTTP/1.1 404 Not Found\r\n", "Content-Length: 9\r\n"],
        "\r\n\r\n",
    )
}

/// A repository-like directory with a release tree at `work/other` (not the default `work/cdn`).
fn cli_fixture(name: &str) -> Result<(Fixture, Fixture), String> {
    let base = Fixture {
        root: std::env::temp_dir().join(format!("botzin-t365-{name}-{}", std::process::id())),
    };
    let tree = Fixture::at(base.root.join("work/other"))?;
    Ok((base, tree))
}

/// Help, `--root`, and malformed, duplicate or unknown options and commands.
// spec: docs/specs/release/versions.md#local-now-cdn-later
#[test]
fn run_parses_options_and_root() -> Result<(), String> {
    let (base, _tree) = cli_fixture("run-options")?;
    let cwd = &base.root;
    for flag in ["--help", "-h", "help"] {
        let out = run_in(cwd, &args(&[flag]))?;
        if !out.contains("CDN commands accept --root") || !out.ends_with("PASS release help") {
            return Err(format!("{flag}: {out}"));
        }
    }
    if run_in(cwd, &args(&["check", "--root", "work/other"]))? != "PASS release check" {
        return Err("check did not pass on --root".into());
    }
    if run_in(cwd, &args(&["check"])).is_ok() {
        return Err("check ignored the default root".into());
    }
    let cases: [(&[&str], &str); 7] = [
        (
            &["check", "--root", "work/other", "--root", "work/cdn"],
            "duplicate option root",
        ),
        (&["check", "root", "work/other"], "expected --option"),
        (&["check", "--root"], "options require values"),
        (&["deploy", "--root", "work/other"], "expected sim, client"),
        (&[], "expected sim, client"),
        (
            &["check", "--root", "outside"],
            "CDN root must be under work/",
        ),
        (&["check", "--root", "work/../outside"], "unsafe CDN root"),
    ];
    for (list, expected) in cases {
        rejects(run_in(cwd, &args(list)).map(|_| ()), expected)?;
    }
    Ok(())
}

/// Each subcommand reaches its command through the command line and reports `PASS release <command>`.
// spec: docs/specs/release/versions.md#local-now-cdn-later
#[test]
fn run_dispatches_each_command() -> Result<(), String> {
    let (base, tree) = cli_fixture("run-commands")?;
    let cwd = &base.root;
    let mut sim_args = vec!["sim".to_owned(), "--root".into(), "work/other".into()];
    for (key, value) in sim_options(&tree, "2026-11-18-9.0.0") {
        sim_args.extend([format!("--{key}"), value]);
    }
    if run_in(cwd, &sim_args)? != "PASS release sim"
        || !tree
            .root
            .join("sim/2026-11-18-9.0.0/release.json")
            .is_file()
    {
        return Err("sim was not dispatched".into());
    }
    let build = base.root.join("build");
    client_build(&build)?;
    let build = build.to_string_lossy().into_owned();
    let client_args = [
        "client",
        "--root",
        "work/other",
        "--version",
        "2026-11-17-22.6.0",
        "--assets",
        "2026-11-17-22.4.9",
        "--frame",
        "1",
        "--input",
        "1",
        "--build",
        &build,
    ];
    if run_in(cwd, &args(&client_args))? != "PASS release client"
        || !tree
            .root
            .join("client/2026-11-17-22.6.0/index.html")
            .is_file()
    {
        return Err("client was not dispatched".into());
    }
    let channel_args = [
        "channel",
        "--root",
        "work/other",
        "--kind",
        "client",
        "--name",
        "beta",
        "--version",
        "2026-11-17-22.6.0",
    ];
    if run_in(cwd, &args(&channel_args))? != "PASS release channel"
        || document(&tree.root.join("client/channels/beta.json"), CHANNEL_SCHEMA)?
            != json!({"client":"2026-11-17-22.6.0"})
    {
        return Err("channel was not dispatched".into());
    }
    if run_in(cwd, &args(&["check", "--root", "work/other"]))? != "PASS release check" {
        return Err("check was not dispatched".into());
    }
    let address = free_address()?;
    let (dir, listen) = (base.root.clone(), address.clone());
    let _server = std::thread::spawn(move || {
        run_in(
            &dir,
            &args(&["serve", "--root", "work/other", "--address", &listen]),
        )
    });
    expect(
        &get(&address, "/client/2026-11-17-22.6.0/")?,
        &[
            "HTTP/1.1 200 OK\r\n",
            "Content-Type: text/html; charset=utf-8\r\n",
        ],
        "<title>2026-11-17-22.6.0</title>",
    )
}

/// Old browser bookmarks enter the public route with their pin; raw assets keep their immutable response.
#[test]
fn archive_navigation_keeps_the_pin_and_other_query_fields() {
    let archive = archived_game("/client/2026-11-17-22.6.0/br/index.html");
    let navigate = "Sec-Fetch-Mode: navigate";
    assert_eq!(
        archive_redirect(archive, "GET", navigate, "match=one&version=old").as_deref(),
        Some("/br/game?version=2026-11-17-22.6.0&match=one")
    );
    assert!(archive_redirect(archive, "GET", "", "").is_none());
    assert!(archived_game("/client/2026-11-17-22.6.0/br/migration/").is_none());
}
