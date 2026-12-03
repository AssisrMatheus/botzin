//! Tests of the offline stage: argument reading, path classification, and whole runs on small staged trees.

use super::*;

/// The arguments as owned strings.
fn args(list: &[&str]) -> Vec<String> {
    list.iter().map(|&text| text.to_owned()).collect()
}

/// The scope of the fixture's release.
fn scope() -> Scope<'static> {
    Scope {
        client_dir: "client",
        sim_dir: "sim",
        assets_dir: "assets",
        client: "2026-11-24-10.0.0",
        sim: "2026-11-24-9.0.0",
        assets: "2026-11-20-8.0.0",
    }
}

/// Defaults, a site root without its slash, and the errors for a missing root, a missing value and an unknown flag.
#[test]
fn reads_arguments() {
    let options = parse_args(&args(&[
        "--root",
        "work/site",
        "--site-root",
        "/game",
        "--check",
    ]))
    .unwrap();
    assert_eq!(options.root, PathBuf::from("work/site"));
    assert_eq!(options.site_root, "/game/");
    assert_eq!(options.channel, "stable");
    assert!(options.check);
    assert!(matches!(parse_args(&args(&[])), Err(StageError::Usage(_))));
    assert!(matches!(
        parse_args(&args(&["--root"])),
        Err(StageError::Usage(_))
    ));
    assert!(matches!(
        parse_args(&args(&["--root", "x", "--other", "y"])),
        Err(StageError::Usage(_))
    ));
    assert!(matches!(
        parse_args(&args(&["--root", "x", "--channel", "../x"])),
        Err(StageError::Usage(_))
    ));
}

/// A base maps to its folder under the site root; a base outside it or with `..` is refused.
#[test]
fn maps_bases_to_folders() {
    assert_eq!(base_dir("/", "/client").unwrap(), "client");
    assert_eq!(base_dir("/", "/client/").unwrap(), "client");
    assert_eq!(base_dir("/game/", "/game/cdn/sim").unwrap(), "cdn/sim");
    assert!(base_dir("/game/", "/client").is_err());
    assert!(base_dir("/", "/a/../b").is_err());
    assert!(base_dir("/", "/").is_err());
}

/// The current versions are kept, other versions left out; the client build, release documents and channels are
/// the shell; channels and the client list are mutable; anything else is content.
#[test]
fn classifies_tree_paths() {
    let scope = scope();
    let shell = Some((Part::Shell, false));
    let content = Some((Part::Content, false));
    let mutable = Some((Part::Shell, true));
    assert_eq!(
        scope.classify("client/2026-11-24-10.0.0/_astro/a.js"),
        shell
    );
    assert_eq!(
        scope.classify("client/2026-11-18-8.10.24/_astro/a.js"),
        None
    );
    assert_eq!(scope.classify("client/channels/stable.json"), mutable);
    assert_eq!(scope.classify("client/releases.json"), mutable);
    assert_eq!(scope.classify("sim/channels/stable.json"), mutable);
    assert_eq!(scope.classify("sim/2026-11-24-9.0.0/release.json"), shell);
    assert_eq!(
        scope.classify("sim/2026-11-24-9.0.0/botzin_sim.wasm"),
        content
    );
    assert_eq!(scope.classify("sim/2026-11-01-1.0.0/botzin_sim.wasm"), None);
    assert_eq!(scope.classify("assets/2026-11-20-8.0.0/index.json"), shell);
    assert_eq!(
        scope.classify("assets/2026-11-20-8.0.0/maps/world_1/manifest.json"),
        shell
    );
    assert_eq!(
        scope.classify("assets/2026-11-20-8.0.0/maps/world_1/sky.ktx2"),
        content
    );
    assert_eq!(scope.classify("__dev/manifest.json"), content);
    assert_eq!(scope.classify("index.html"), shell);
    assert_eq!(scope.classify(".botzin-stage-release"), None);
    assert_eq!(scope.classify("sw.js"), None);
    assert_eq!(scope.classify("offline.json"), None);
    assert_eq!(scope.classify("_headers"), None);
    assert_eq!(scope.classify(".well-known/x"), None);
}

/// The id depends on every file's URL and hash and on the versions, and has 16 hex digits.
#[test]
fn release_id_follows_every_file() {
    let entry = |sha: &str| Entry {
        url: "/client/v/a.js".into(),
        bytes: 1,
        sha256: sha.into(),
        part: Part::Shell,
        mutable: false,
    };
    let one = release_id("c", "s", "a", &[entry("aa")]);
    assert_eq!(one.len(), 16);
    assert!(one.chars().all(|c| c.is_ascii_hexdigit()));
    assert_eq!(one, release_id("c", "s", "a", &[entry("aa")]));
    assert_ne!(one, release_id("c", "s", "a", &[entry("bb")]));
    assert_ne!(one, release_id("c", "s2", "a", &[entry("aa")]));
}

/// Manifest paths that leave their folder are refused.
#[test]
fn manifest_paths_stay_inside() {
    assert!(is_relative("maps/world_1/manifest.json"));
    assert!(!is_relative("../x/manifest.json"));
    assert!(!is_relative("/assets/x/manifest.json"));
    assert!(!is_relative("https://cdn/x/manifest.json"));
}

/// Whole runs on a temporary tree; the file system is not available on WebAssembly.
#[cfg(not(target_arch = "wasm32"))]
mod tree {
    use super::*;

    /// The client, sim and assets versions of the fixture.
    const CLIENT: &str = "2026-11-24-10.0.0";
    /// The sim version.
    const SIM: &str = "2026-11-24-9.0.0";
    /// The assets version.
    const ASSETS: &str = "2026-11-20-8.0.0";

    /// A staged tree in a temporary folder, removed on drop.
    struct Fixture {
        /// Its root.
        root: PathBuf,
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    impl Fixture {
        /// Writes a consistent release with an older client version beside it.
        fn new(name: &str) -> Result<Self, StageError> {
            let fixture = Self {
                root: std::env::temp_dir()
                    .join(format!("botzin-pwa-stage-{name}-{}", std::process::id())),
            };
            let _ = fs::remove_dir_all(&fixture.root);
            let wasm = b"\0asm";
            let sky = b"sky-bytes";
            let (wasm_bytes, wasm_sha) = (wasm.len(), hex(&Sha256::digest(wasm)));
            let (sky_bytes, sky_sha) = (sky.len(), hex(&Sha256::digest(sky)));
            let files: [(String, Vec<u8>); 13] = [
                ("client/channels/stable.json".into(), json!({ "client": CLIENT }).to_string().into()),
                ("client/releases.json".into(), json!({ "format": 1, "clients": [CLIENT] }).to_string().into()),
                (
                    format!("client/{CLIENT}/client.json"),
                    json!({ "client": CLIENT, "assets": ASSETS, "abi": { "frame": [1], "input": [1, 2] } })
                        .to_string()
                        .into(),
                ),
                (format!("client/{CLIENT}/index.html"), b"<html>root</html>".to_vec()),
                (format!("client/{CLIENT}/en/index.html"), b"<html>en</html>".to_vec()),
                (format!("client/{CLIENT}/pwa-sw.js"), b"// worker".to_vec()),
                ("client/2026-11-18-8.10.24/index.html".into(), b"old".to_vec()),
                ("sim/channels/stable.json".into(), json!({ "sim": SIM }).to_string().into()),
                (
                    format!("sim/{SIM}/release.json"),
                    json!({ "sim": SIM, "clients": [CLIENT], "files": {
                        "botzin_sim.wasm": { "bytes": wasm_bytes, "sha256": wasm_sha }
                    } })
                    .to_string()
                    .into(),
                ),
                (format!("sim/{SIM}/botzin_sim.wasm"), wasm.to_vec()),
                (
                    format!("assets/{ASSETS}/index.json"),
                    json!({ "assets": ASSETS, "bundles": { "maps/world_1": "maps/world_1/manifest.json" } })
                        .to_string()
                        .into(),
                ),
                (
                    format!("assets/{ASSETS}/maps/world_1/manifest.json"),
                    json!({ "bundle": "maps/world_1", "dependencies": [], "roles": {}, "files": {
                        "sky.ktx2": { "bytes": sky_bytes, "kind": "ktx2", "sha256": sky_sha }
                    } })
                    .to_string()
                    .into(),
                ),
                (format!("assets/{ASSETS}/maps/world_1/sky.ktx2"), sky.to_vec()),
            ];
            for (relative, bytes) in files {
                fixture.write(&relative, &bytes)?;
            }
            fixture.write("__dev/manifest.json", b"{}")?;
            fixture.write(
                &format!("assets/{ASSETS}/game/files/material-maps.json"),
                b"{}",
            )?;
            fixture.write(
                &format!("assets/{ASSETS}/game/files/material-maps/normal/stone.ktx2"),
                b"optional",
            )?;
            fixture.write("_headers", b"/*\n")?;
            Ok(fixture)
        }

        /// Writes one file of the tree.
        fn write(&self, relative: &str, bytes: &[u8]) -> Result<(), StageError> {
            let path = self.root.join(relative);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).map_err(|source| io_error(parent, source))?;
            }
            fs::write(&path, bytes).map_err(|source| io_error(&path, source))
        }

        /// The command line for this tree.
        fn args(&self, extra: &[&str]) -> Vec<String> {
            let mut list = vec!["--root".to_owned(), self.root.display().to_string()];
            list.extend(args(extra));
            list
        }
    }

    /// A run writes both files; the manifest lists the current release only, flags the shell and the mutable files,
    /// maps the root and the locale pages, and `--check` then passes until a file changes.
    #[test]
    fn writes_and_checks_the_current_release() {
        let fixture = Fixture::new("writes").unwrap();
        let report = run(&fixture.args(&[])).unwrap();
        assert!(report.starts_with("PASS pwa-stage: release "), "{report}");
        let manifest: Value = serde_json::from_str(
            &fs::read_to_string(fixture.root.join("offline.json"))
                .map_err(|e| io_error(&fixture.root, e))
                .unwrap(),
        )
        .map_err(|e| StageError::Release(e.to_string()))
        .unwrap();
        assert_eq!(manifest["client"], CLIENT);
        assert_eq!(manifest["sim"], SIM);
        assert_eq!(manifest["assets"], ASSETS);
        assert_eq!(manifest["worker"], format!("/client/{CLIENT}/pwa-sw.js"));
        assert_eq!(
            manifest["navigation"]["/"],
            format!("/client/{CLIENT}/index.html")
        );
        assert_eq!(
            manifest["navigation"][format!("/client/{CLIENT}/en/")],
            format!("/client/{CLIENT}/en/index.html")
        );
        let files = manifest["files"].as_array().cloned().unwrap_or_default();
        let urls: Vec<&str> = files
            .iter()
            .filter_map(|file| file["url"].as_str())
            .collect();
        assert!(urls.contains(&"/__dev/manifest.json"));
        assert!(!urls.iter().any(|url| url.contains("/material-maps")));
        assert!(!urls.iter().any(|url| url.contains("2026-11-18-8.10.24")));
        assert!(!urls.contains(&"/_headers"));
        let find = |url: &str| {
            files
                .iter()
                .find(|file| file["url"] == url)
                .cloned()
                .unwrap_or_default()
        };
        assert_eq!(find("/client/channels/stable.json")["mutable"], true);
        assert_eq!(find(&format!("/sim/{SIM}/release.json"))["shell"], true);
        assert_eq!(
            find(&format!("/sim/{SIM}/botzin_sim.wasm"))["shell"],
            Value::Null
        );
        let worker = fs::read_to_string(fixture.root.join("sw.js"))
            .map_err(|e| io_error(&fixture.root, e))
            .unwrap();
        assert!(worker.contains(&format!("importScripts(\"/client/{CLIENT}/pwa-sw.js\")")));
        assert!(worker.contains(&format!(
            "\"id\":\"{}\"",
            manifest["id"].as_str().unwrap_or_default()
        )));
        assert!(
            run(&fixture.args(&["--check"]))
                .unwrap()
                .contains("checked")
        );
        fixture
            .write(
                &format!("assets/{ASSETS}/maps/world_1/sky.ktx2"),
                b"changed!!",
            )
            .unwrap();
        assert!(matches!(
            run(&fixture.args(&["--check"])),
            Err(StageError::Release(_))
        ));
    }

    /// A shell rebuild uses the published hashes after both payload directories have been removed.
    #[test]
    fn external_inventory_supplies_content_without_payloads() {
        let fixture = Fixture::new("external").unwrap();
        let path = fixture.root.join("offline").join("inventory.json");
        let inventory = path.to_str().unwrap();
        let _ = run(&fixture.args(&["--export-content", inventory])).unwrap();
        let descriptor = format!("sim/{SIM}/release.json");
        let mut release: Value =
            serde_json::from_slice(&fs::read(fixture.root.join(&descriptor)).unwrap()).unwrap();
        release["payloadVersion"] = json!(SIM);
        fs::remove_dir_all(fixture.root.join("assets")).unwrap();
        fs::remove_dir_all(fixture.root.join(format!("sim/{SIM}"))).unwrap();
        fixture
            .write(&descriptor, &serde_json::to_vec(&release).unwrap())
            .unwrap();
        let arguments = fixture.args(&[
            "--content-index",
            inventory,
            "--content-base",
            "https://cdn.example/botzin",
        ]);
        let _ = run(&arguments).unwrap();
        let offline: Value =
            serde_json::from_slice(&fs::read(fixture.root.join("offline.json")).unwrap()).unwrap();
        let urls: Vec<_> = offline["files"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["url"].as_str().unwrap())
            .collect();
        assert!(urls.contains(
            &format!("https://cdn.example/botzin/assets/{ASSETS}/maps/world_1/sky.ktx2").as_str()
        ));
        assert!(
            urls.contains(
                &format!("https://cdn.example/botzin/sim/{SIM}/botzin_sim.wasm").as_str()
            )
        );
        release["files"]["botzin_sim.wasm"]["bytes"] = json!(12345);
        fixture
            .write(&descriptor, &serde_json::to_vec(&release).unwrap())
            .unwrap();
        assert!(matches!(run(&arguments), Err(StageError::Release(_))));
    }

    /// `--check` refuses a manifest written for another tree.
    #[test]
    fn check_finds_a_stale_manifest() {
        let fixture = Fixture::new("stale").unwrap();
        let _ = run(&fixture.args(&[])).unwrap();
        fixture.write("__dev/extra.json", b"{}").unwrap();
        assert!(matches!(
            run(&fixture.args(&["--check"])),
            Err(StageError::Stale(_))
        ));
    }

    /// A sim that does not list the client, and a client build without the worker, are refused.
    #[test]
    fn refuses_an_inconsistent_release() {
        let fixture = Fixture::new("refuses").unwrap();
        fixture
            .write(
                &format!("sim/{SIM}/release.json"),
                json!({ "sim": SIM, "clients": ["2026-1-1-0.0.0"], "files": {} })
                    .to_string()
                    .as_bytes(),
            )
            .unwrap();
        assert!(matches!(
            run(&fixture.args(&[])),
            Err(StageError::Release(_))
        ));
        let fixture = Fixture::new("no-worker").unwrap();
        fs::remove_file(fixture.root.join(format!("client/{CLIENT}/pwa-sw.js")))
            .map_err(|e| io_error(&fixture.root, e))
            .unwrap();
        assert!(matches!(
            run(&fixture.args(&[])),
            Err(StageError::Release(_))
        ));
    }
}
