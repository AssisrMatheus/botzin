//! Unit tests for the rules, the known-findings file and the report. They run natively and under WebAssembly.

use crate::{Disposition, Finding, Kind, Lang, Report, Scan, apply_known, render};
use crate::{scan_hook, scan_package_script, scan_source, shell_emulator_line};

/// Kinds of the findings, in order, for compact assertions.
fn kinds(findings: &[Finding]) -> Vec<Kind> {
    findings.iter().map(|finding| finding.kind).collect()
}

/// A script made of portable launchers has no finding.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn clean_scripts_pass() {
    for script in [
        "rust-gate lint && eslint . --max-warnings 0 --cache --cache-strategy content",
        "bun src/main.ts",
        "turbo run lint && pnpm lint:root",
        "prettier . --write --ignore-unknown --cache && rust-gate format",
        "echo \"a $HOME\"",
    ] {
        assert!(
            scan_package_script("package.json", 3, script, true).is_empty(),
            "{script}"
        );
    }
}

/// An inline assignment is covered by the shell emulator and open without it.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn env_assignment_depends_on_the_emulator() {
    let script = "CARGO_TARGET_DIR=../../target/x A=b rust-gate test";
    let on = scan_package_script("package.json", 1, script, true);
    assert_eq!(kinds(&on), vec![Kind::EnvAssign, Kind::EnvAssign]);
    assert!(
        on.iter()
            .all(|f| matches!(f.disposition, Disposition::Covered(_))),
        "covered"
    );
    let off = scan_package_script("package.json", 1, script, false);
    assert!(
        off.iter().all(|f| f.disposition == Disposition::Open),
        "open"
    );
}

/// Commands are classified after `&&`, `||`, `;` and `|`, and quoted operators do not split.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn classifies_each_command() {
    let found = scan_package_script(
        "p",
        1,
        "cd x && cargo run | grep a; rm -rf dist || ./go.sh",
        true,
    );
    assert_eq!(
        kinds(&found),
        vec![
            Kind::ShellBuiltin,
            Kind::DirectToolchain,
            Kind::PosixUtility,
            Kind::PosixUtility,
            Kind::ShellScript,
        ]
    );
    assert!(
        scan_package_script("p", 1, "node -e \"a && b; c | d\"", true).is_empty(),
        "quoted operators"
    );
}

/// Substitutions count unless single-quoted; tilde and absolute paths are arguments to flag.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn flags_substitution_and_paths() {
    assert_eq!(
        kinds(&scan_package_script(
            "p",
            1,
            "node a.js $(git rev-parse HEAD)",
            true
        )),
        vec![Kind::ShellExpansion]
    );
    assert!(
        scan_package_script("p", 1, "node a.js '$(x)'", true).is_empty(),
        "single quotes"
    );
    assert_eq!(
        kinds(&scan_package_script(
            "p",
            1,
            "node a.js ~/x /tmp/y /usr/lib",
            true
        )),
        vec![Kind::TildePath, Kind::TmpPath, Kind::HardcodedPath]
    );
}

/// The workspace file's emulator switch is found with its line.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn finds_the_emulator_switch() {
    assert_eq!(
        shell_emulator_line("packages:\n  - a\nshellEmulator: true\n"),
        Some(3)
    );
    assert_eq!(
        shell_emulator_line("# shellEmulator: true\nshellEmulator: false"),
        None
    );
}

/// A hook may use sh syntax and git, but not bash-only syntax or external utilities.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn scans_hooks() {
    let clean = "# note\nunset $(git rev-parse --local-env-vars)\n\npnpm typecheck\npnpm exec commitlint --edit \"$1\"\n";
    assert!(
        scan_hook(".husky/pre-commit", clean).is_empty(),
        "clean hook"
    );
    let bad = scan_hook(
        ".husky/x",
        "if [[ -f a ]]; then\n  sed -i s/a/b/ f\nfi\ncd /tmp/x\n",
    );
    assert_eq!(
        kinds(&bad),
        vec![Kind::Bashism, Kind::PosixUtility, Kind::TmpPath]
    );
}

/// Temporary and absolute paths in string literals are flagged; comments and plain URLs are not.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn flags_paths_in_sources() {
    let text = "// uses /tmp here\nconst a = '/tmp/x';\nconst b = \"/proc/net/tcp\";\nconst c = '/textures/a.png';\nconst d = 'C:\\\\Games';\n";
    let found = scan_source("a.ts", text, Lang::Script);
    assert_eq!(
        kinds(&found),
        vec![Kind::TmpPath, Kind::HardcodedPath, Kind::HardcodedPath]
    );
    assert_eq!(
        found.iter().map(|f| f.line).collect::<Vec<_>>(),
        vec![2, 3, 5]
    );
}

/// Wine is covered by a platform branch anywhere in the file; other Linux binaries only by one within three lines.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn linux_binaries_need_a_platform_branch() {
    let bare = scan_source(
        "a.ts",
        "run('wine', args);\nrun('setsid', args);\n",
        Lang::Script,
    );
    assert!(
        bare.iter().all(|f| f.disposition == Disposition::Open),
        "both open"
    );
    let near = scan_source(
        "a.ts",
        "if (process.platform === 'linux') {}\nrun('wine', args);\nrun('setsid', a);\n",
        Lang::Script,
    );
    assert!(
        near.iter()
            .all(|f| matches!(f.disposition, Disposition::Covered(_))),
        "both covered"
    );
    let far = scan_source(
        "a.ts",
        "if (process.platform === 'linux') {}\nconst a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\nrun('wine', args);\nrun('setsid', a);\n",
        Lang::Script,
    );
    assert!(
        matches!(
            far.first().map(|f| &f.disposition),
            Some(Disposition::Covered(_))
        ),
        "wine: file-level branch"
    );
    assert_eq!(
        far.get(1).map(|f| &f.disposition),
        Some(&Disposition::Open),
        "setsid is too far from the check"
    );
}

/// Shells and `cmd` started from code are flagged; `cmd` is covered by a platform branch.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn flags_shell_spawns() {
    let found = scan_source(
        "a.rs",
        "Command::new(\"sh\");\nCommand::new(\"cmd\");\nexecSync(x);\n",
        Lang::Rust,
    );
    assert_eq!(
        kinds(&found),
        vec![Kind::ShellSpawn, Kind::ShellSpawn, Kind::ShellSpawn]
    );
    assert!(
        found.iter().all(|f| f.disposition == Disposition::Open),
        "no platform branch"
    );
}

/// `.cmd` shims are flagged for Node's spawn and Rust's Command, not for Bun.spawn.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn flags_cmd_shims() {
    assert_eq!(
        kinds(&scan_source(
            "a.ts",
            "spawnSync('pnpm', ['x']);",
            Lang::Script
        )),
        vec![Kind::CmdShim]
    );
    assert_eq!(
        kinds(&scan_source("a.rs", "Command::new(\"npm\")", Lang::Rust)),
        vec![Kind::CmdShim]
    );
    assert!(
        scan_source("a.ts", "Bun.spawn(['pnpm', 'x']);", Lang::Script).is_empty(),
        "Bun resolves PATHEXT"
    );
    assert!(
        scan_source("a.ts", "spawnSync('bun', ['x']);", Lang::Script).is_empty(),
        "bun is an exe"
    );
}

/// A toolchain program started by name from JavaScript is flagged unless the file finds cargo itself.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn flags_toolchain_by_name() {
    assert_eq!(
        kinds(&scan_source(
            "a.ts",
            "run(['cargo', 'build']);",
            Lang::Script
        )),
        vec![Kind::DirectToolchain]
    );
    let located = scan_source(
        "a.ts",
        "const home = process.env.CARGO_HOME;\nrun(['cargo', 'build']);",
        Lang::Script,
    );
    assert!(
        matches!(
            located.first().map(|f| &f.disposition),
            Some(Disposition::Covered(_))
        ),
        "covered"
    );
    assert!(
        scan_source("a.rs", "Command::new(\"cargo\")", Lang::Rust).is_empty(),
        "cargo test puts cargo on PATH"
    );
}

/// `HOME` is flagged unless the file also handles `USERPROFILE`; `PATH` splits on `:` are flagged.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn flags_home_and_path_delimiter() {
    assert_eq!(
        kinds(&scan_source(
            "a.ts",
            "const h = process.env.HOME;",
            Lang::Script
        )),
        vec![Kind::HomeEnv]
    );
    assert!(
        scan_source("a.ts", "const h = process.env.HOMEDRIVE;", Lang::Script).is_empty(),
        "other variable"
    );
    let both = scan_source(
        "a.ts",
        "const h = process.env.HOME ?? process.env.USERPROFILE;",
        Lang::Script,
    );
    assert!(
        matches!(
            both.first().map(|f| &f.disposition),
            Some(Disposition::Covered(_))
        ),
        "covered"
    );
    assert_eq!(
        kinds(&scan_source("a.rs", "env::var_os(\"HOME\")", Lang::Rust)),
        vec![Kind::HomeEnv]
    );
    assert_eq!(
        kinds(&scan_source(
            "a.ts",
            "process.env.PATH.split(':')",
            Lang::Script
        )),
        vec![Kind::PathDelimiter]
    );
    assert!(
        scan_source("a.ts", "process.env.PATH.split(delimiter)", Lang::Script).is_empty(),
        "portable"
    );
}

/// A directory joined with a literal slash is flagged; ratios, URLs and normalised display paths are not.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn flags_slash_joined_paths() {
    assert_eq!(
        kinds(&scan_source(
            "a.ts",
            "const p = `${stageDirectory}/${name}`;",
            Lang::Script
        )),
        vec![Kind::PathJoin]
    );
    assert_eq!(
        kinds(&scan_source(
            "a.ts",
            "const p = root + '/' + name;",
            Lang::Script
        )),
        vec![Kind::PathJoin]
    );
    assert_eq!(
        kinds(&scan_source(
            "a.rs",
            "format!(\"{dir}/{name}\")",
            Lang::Rust
        )),
        vec![Kind::PathJoin]
    );
    assert!(
        scan_source("a.ts", "`${String(a)}/${String(b)}`", Lang::Script).is_empty(),
        "ratio"
    );
    assert!(
        scan_source("a.ts", "`http://${host}/${rootPath}`", Lang::Script).is_empty(),
        "url"
    );
    assert!(
        scan_source("a.ts", "relative(a, b).split(sep).join('/')", Lang::Script).is_empty(),
        "normalised"
    );
    assert_eq!(
        kinds(&scan_source(
            "a.rs",
            "path.to_string_lossy().split('/')",
            Lang::Rust
        )),
        vec![Kind::PathJoin]
    );
}

/// The POSIX quoting idiom is flagged in JavaScript but a Rust quote character literal is not.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn flags_posix_quoting() {
    assert_eq!(
        kinds(&scan_source(
            "a.mjs",
            "v.replaceAll(\"'\", \"'\\\\''\")",
            Lang::Script
        )),
        vec![Kind::PosixQuoting]
    );
    assert!(
        scan_source("a.rs", "let q = '\\'';", Lang::Rust).is_empty(),
        "rust char literal"
    );
}

/// A `portability-ok` comment on the line or the line above answers a finding, but only with a reason and the right kind.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn allow_comments_need_a_reason() {
    let text = "// portability-ok: tmp-path -- test fixture name only\nconst a = '/tmp/x';\nconst b = '/tmp/y'; // portability-ok: tmp-path\nconst c = '/tmp/z'; // portability-ok: hardcoded-path -- wrong kind\n";
    let found = scan_source("a.ts", text, Lang::Script);
    assert_eq!(found.len(), 3, "three hits");
    assert!(
        matches!(
            found.first().map(|f| &f.disposition),
            Some(Disposition::Allowed(_))
        ),
        "above"
    );
    assert_eq!(
        found.get(1).map(|f| &f.disposition),
        Some(&Disposition::Open)
    );
    assert_eq!(
        found.get(2).map(|f| &f.disposition),
        Some(&Disposition::Open)
    );
}

/// Known entries track open findings by path and kind, and an entry that matches nothing is stale.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn known_entries_track_and_go_stale() {
    let mut findings = vec![
        Finding::open("a/b.rs", 7, Kind::LinuxBinary, "x"),
        Finding::open("c.rs", 1, Kind::TmpPath, "y"),
    ];
    let known = "# header\na/b.rs linux-binary T-100 first\na/b.rs tmp-path T-101\nbroken line\nc.rs nope T-1\n";
    let stale = apply_known(&mut findings, known);
    assert_eq!(
        findings.first().map(|f| &f.disposition),
        Some(&Disposition::Tracked("T-100 first".to_owned()))
    );
    assert_eq!(
        findings.get(1).map(|f| &f.disposition),
        Some(&Disposition::Open)
    );
    assert_eq!(
        stale.iter().map(|s| s.line).collect::<Vec<_>>(),
        vec![3, 4, 5]
    );
}

/// The report passes only when nothing is open and nothing is stale, and says so on its last line.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn report_verdict() {
    let mut scan = Scan::default();
    scan.findings.push(Finding::open(
        "a.ts",
        2,
        Kind::TmpPath,
        "const a = '/tmp/x' | y",
    ));
    let report = Report {
        scan: scan.clone(),
        stale: Vec::new(),
    };
    let text = render(&report, 10);
    assert!(!report.passed(), "open finding fails");
    assert!(
        text.contains("| a.ts:2 | tmp-path | `const a = '/tmp/x' \\| y` |"),
        "{text}"
    );
    assert!(
        text.trim_end().ends_with(
            "FAIL portability-scan: 1 open finding(s), 0 tracked, 0 stale known entries"
        ),
        "{text}"
    );

    scan.findings = vec![Finding {
        disposition: Disposition::Tracked("T-1".to_owned()),
        ..Finding::open("a.ts", 2, Kind::TmpPath, "x")
    }];
    let tracked = Report {
        scan,
        stale: Vec::new(),
    };
    assert!(tracked.passed(), "tracked finding passes");
    assert!(
        render(&tracked, 10)
            .trim_end()
            .contains("PASS portability-scan: 0 open"),
        "pass line"
    );
}

/// A scan of a small tree finds script, hook and source findings and ignores `node_modules`.
#[cfg(not(target_arch = "wasm32"))]
#[test]
fn scans_a_tree() {
    use std::fs;
    let root = std::env::temp_dir().join(format!("portability-scan-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let package = root.join("tooling").join("t");
    fs::create_dir_all(package.join("src")).unwrap_or_default();
    fs::create_dir_all(package.join("node_modules").join("x")).unwrap_or_default();
    fs::create_dir_all(root.join(".husky").join("_")).unwrap_or_default();
    let write = |path: std::path::PathBuf, text: &str| fs::write(path, text).unwrap_or_default();
    write(root.join("pnpm-workspace.yaml"), "shellEmulator: true\n");
    write(
        root.join("package.json"),
        "{\n  \"scripts\": {\n    \"a\": \"rm -rf dist\"\n  }\n}\n",
    );
    write(
        package.join("package.json"),
        "{\"scripts\": {\"b\": \"cargo test\"}}",
    );
    write(package.join("src").join("m.ts"), "const t = '/tmp/x';\n");
    write(
        package.join("node_modules").join("x").join("i.ts"),
        "const t = '/tmp/x';\n",
    );
    write(root.join(".husky").join("pre-commit"), "grep a b\n");
    write(root.join(".husky").join("_").join("h"), "grep a b\n");

    let scan = crate::scan_repo(&root).unwrap_or_default();
    let _ = fs::remove_dir_all(&root);
    let seen: Vec<(String, usize, Kind)> = scan
        .findings
        .iter()
        .map(|f| (f.path.clone(), f.line, f.kind))
        .collect();
    assert_eq!(
        seen,
        vec![
            (".husky/pre-commit".to_owned(), 1, Kind::PosixUtility),
            ("package.json".to_owned(), 3, Kind::PosixUtility),
            (
                "tooling/t/package.json".to_owned(),
                1,
                Kind::DirectToolchain
            ),
            ("tooling/t/src/m.ts".to_owned(), 1, Kind::TmpPath),
        ]
    );
    assert_eq!(scan.emulator_line, Some(1));
}
