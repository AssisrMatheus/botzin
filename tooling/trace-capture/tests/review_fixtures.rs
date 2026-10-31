//! Negative fixtures for `trace-capture verify` (T-052, the oracle of T-053).
//!
//! `tests/fixtures/review/base/` is a synthetic run directory that the hardened verifier must accept; each other
//! directory there breaks exactly one thing named in `tests/fixtures/review/MANIFEST.md`. `base_passes` runs now.
//! The per-defect tests are `#[ignore]`d until T-053 lands: they run the `trace-capture` binary on the fixture and
//! require exit status 1, a `FAIL <n> <check>` line, and the field words the manifest promises in that line.
//!
//! T-061 adds the clamp fixtures for the `MissionArea` counter rule (`k*` negative, `p*` positive; see the manifest section
//! on that clamp). Their tests are `#[ignore]`d until T-062 implements the rule in `verify`; run them with
//! `cargo test --test review_fixtures -- --include-ignored`.
#![cfg(not(target_arch = "wasm32"))]

#[cfg(test)]
/// Fixture runner and the tests.
mod tests {
    use std::collections::BTreeSet;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    /// Directory holding the review fixtures.
    fn root() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/review")
    }

    /// Runs `trace-capture verify` on fixture `id`; returns the exit code and standard output.
    fn run(id: &str, scenario: Option<&str>) -> (Option<i32>, String) {
        let mut command = Command::new(env!("CARGO_BIN_EXE_trace-capture"));
        let _ = command.arg("verify").arg(root().join(id));
        if let Some(name) = scenario {
            let _ = command.args(["--scenario", name]);
        }
        let output = command.output().unwrap();
        (
            output.status.code(),
            String::from_utf8_lossy(&output.stdout).into_owned(),
        )
    }

    /// Asserts that `verify` FAILs fixture `id` on check `check`, naming each of `words` (and `shot N` when
    /// `shot` is given) in that check's line.
    fn fails(id: &str, scenario: Option<&str>, check: &str, shot: Option<u32>, words: &[&str]) {
        let (code, out) = run(id, scenario);
        assert_eq!(
            code,
            Some(1),
            "{id}: expected FAIL (exit 1), output:\n{out}"
        );
        let line = out
            .lines()
            .find(|line| {
                line.strip_prefix("FAIL ")
                    .and_then(|rest| rest.split_once(' '))
                    .is_some_and(|(_, rest)| rest.starts_with(&format!("{check}:")))
            })
            .unwrap_or_else(|| panic!("{id}: no `FAIL <n> {check}:` line in:\n{out}"))
            .to_lowercase();
        for word in words {
            assert!(
                line.contains(&word.to_lowercase()),
                "{id}: FAIL line lacks {word:?}: {line}"
            );
        }
        if let Some(n) = shot {
            assert!(
                line.contains(&format!("shot {n}")),
                "{id}: FAIL line does not name shot {n}: {line}"
            );
        }
    }

    /// Asserts that `verify` accepts fixture `id`: exit status 0, check 3 passes, last line `PASS`.
    fn accepts(id: &str) {
        let (code, out) = run(id, None);
        assert_eq!(
            code,
            Some(0),
            "{id}: expected PASS (exit 0), output:\n{out}"
        );
        assert!(out.contains("PASS 3 trajectory"), "{id}: {out}");
        assert_eq!(out.lines().last(), Some("PASS"), "{id}: {out}");
    }

    /// The base run directory passes the current verifier (all four checks).
    #[test]
    fn base_passes() {
        let (code, out) = run("base", None);
        assert_eq!(code, Some(0), "base must PASS, output:\n{out}");
        assert_eq!(out.lines().last(), Some("PASS"), "{out}");
    }

    /// The base also satisfies the `golden-2` scenario; expected to fail until `--scenario` exists.
    #[test]
    #[ignore = "T-053: --scenario golden-2 is not implemented yet"]
    fn base_satisfies_scenario() {
        let (code, out) = run("base", Some("golden-2"));
        assert_eq!(code, Some(0), "base must PASS with the scenario:\n{out}");
        assert!(
            out.contains("PASS 5 scenario"),
            "no scenario check ran:\n{out}"
        );
        assert_eq!(out.lines().last(), Some("PASS"), "{out}");
    }

    /// Every fixture directory has one manifest row, and `base/` differs from it in exactly the row's files.
    #[test]
    fn manifest_matches_diffs() {
        let manifest = fs::read_to_string(root().join("MANIFEST.md")).unwrap();
        let mut listed = BTreeSet::new();
        for line in manifest.lines().filter(|line| line.starts_with("| ")) {
            let cells: Vec<&str> = line.split('|').map(str::trim).collect();
            let (Some(id), Some(dir), Some(files)) = (cells.get(1), cells.get(2), cells.get(3))
            else {
                continue;
            };
            if *dir == "base" || !dir.starts_with('`') {
                continue;
            }
            let dir = dir.trim_matches('`');
            assert_eq!(*id, dir, "row id and directory differ");
            let want: BTreeSet<String> = files
                .split(',')
                .map(|f| f.trim().trim_matches('`').to_owned())
                .collect();
            let mut got = BTreeSet::new();
            for entry in fs::read_dir(root().join("base")).unwrap() {
                let name = entry.unwrap().file_name().to_string_lossy().into_owned();
                let same = fs::read(root().join("base").join(&name)).unwrap()
                    == fs::read(root().join(dir).join(&name)).unwrap();
                if !same {
                    let _ = got.insert(name);
                }
            }
            assert_eq!(
                got, want,
                "{dir}: differing files do not match the manifest row"
            );
            let _ = listed.insert(dir.to_owned());
        }
        let dirs: BTreeSet<String> = fs::read_dir(root())
            .unwrap()
            .map(|entry| entry.unwrap())
            .filter(|entry| entry.path().is_dir() && entry.file_name() != "base")
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(dirs, listed, "fixture directories and manifest rows differ");
        assert_eq!(listed.len(), 49);
    }

    /// 1a: a write whose tick is `heartbeat`.
    #[test]
    #[ignore = "T-053: verify does not check write provenance yet"]
    fn defect_1a() {
        fails("1a", None, "provenance", None, &["write", "tick"]);
    }

    /// 1b: a `Con::evaluate` write without `effect` records.
    #[test]
    #[ignore = "T-053: verify does not check write effects yet"]
    fn defect_1b() {
        fails("1b", None, "provenance", None, &["write", "effect"]);
    }

    /// 1c: a write without its reason.
    #[test]
    #[ignore = "T-053: verify does not check write fields yet"]
    fn defect_1c() {
        fails("1c", None, "provenance", None, &["write", "reason"]);
    }

    /// 1d: a non-retail exe hash with no `exe_origin`.
    #[test]
    #[ignore = "T-053: verify does not check the exe origin yet"]
    fn defect_1d() {
        fails("1d", None, "provenance", None, &["exe_origin"]);
    }

    /// 2a: a ticked projectile with no `object` record.
    #[test]
    #[ignore = "T-053: verify does not check companion objects yet"]
    fn defect_2a() {
        fails("2a", None, "trajectory", Some(1), &["object"]);
    }

    /// 2b: a companion with no class evidence.
    #[test]
    #[ignore = "T-053: verify does not check companion classes yet"]
    fn defect_2b() {
        fails("2b", None, "trajectory", Some(1), &["object", "class"]);
    }

    /// 2c: two server objects in one shot.
    #[test]
    #[ignore = "T-053: verify does not check the server count yet"]
    fn defect_2c() {
        fails("2c", None, "trajectory", Some(1), &["object", "server"]);
    }

    /// 3a: `launch` cited at the tick.
    #[test]
    #[ignore = "T-053: verify does not check the launch citation yet"]
    fn defect_3a() {
        fails("3a", None, "trajectory", Some(1), &["launch"]);
    }

    /// 3b: launch velocity off aim x muzzle velocity x power.
    #[test]
    #[ignore = "T-053: verify does not cross-check the launch velocity yet"]
    fn defect_3b() {
        fails("3b", None, "trajectory", Some(2), &["launch", "velocity"]);
    }

    /// 4a: a NaN in a tick.
    #[test]
    #[ignore = "T-053: verify does not check floats are finite yet"]
    fn defect_4a() {
        fails("4a", None, "trajectory", Some(2), &["tick", "finite"]);
    }

    /// 4b: a bot record missing a field.
    #[test]
    #[ignore = "T-053: verify must name the bot field"]
    fn defect_4b() {
        fails("4b", None, "provenance", Some(2), &["bot"]);
    }

    /// 4c: damage `before` differing from the bot's last level.
    #[test]
    #[ignore = "T-053: verify does not chain damage levels yet"]
    fn defect_4c() {
        fails("4c", None, "damage", Some(3), &["before"]);
    }

    /// 4d: `disabled` with no width citation.
    #[test]
    #[ignore = "T-053: verify does not check the disabled width yet"]
    fn defect_4d() {
        fails("4d", None, "provenance", Some(1), &["disabled", "width"]);
    }

    /// 4e: a tick without the `+0x40` flags citation.
    #[test]
    #[ignore = "T-053: verify does not check the flags citation yet"]
    fn defect_4e() {
        fails("4e", None, "trajectory", Some(2), &["tick", "flags"]);
    }

    /// 4f: a truncated flight: base shot 1 (20 ticks) recorded as its first tick only, with the base impact
    /// (counter 20) kept. Rewritten by re-architect for T-069: a one-tick flight with an in-reach armed impact is legal
    /// under Rule A (`bin:0x4b5a90`), so the defect is the dropped ticks, caught by the impact counter.
    #[test]
    #[ignore = "T-053: verify must reject a truncated flight"]
    fn defect_4f() {
        fails(
            "4f",
            None,
            "trajectory",
            Some(1),
            &["tick", "impact", "counter"],
        );
    }

    /// 4g: damage at the max bound that is not clamped.
    #[test]
    #[ignore = "T-053: verify must name the clamp"]
    fn defect_4g() {
        fails("4g", None, "damage", Some(3), &["after"]);
    }

    /// s1: no flight of 45 or more ticks.
    #[test]
    #[ignore = "T-053: --scenario golden-2 is not implemented yet"]
    fn defect_s1() {
        fails("s1", Some("golden-2"), "scenario", None, &["flight", "45"]);
    }

    /// s2: no damage to a bot other than the shooter.
    #[test]
    #[ignore = "T-053: --scenario golden-2 is not implemented yet"]
    fn defect_s2() {
        fails(
            "s2",
            Some("golden-2"),
            "scenario",
            None,
            &["damage", "shooter"],
        );
    }

    /// s3: fewer than 3 distinct aim pitches.
    #[test]
    #[ignore = "T-053: --scenario golden-2 is not implemented yet"]
    fn defect_s3() {
        fails("s3", Some("golden-2"), "scenario", None, &["pitch"]);
    }

    /// s4: no kill.
    #[test]
    #[ignore = "T-053: --scenario golden-2 is not implemented yet"]
    fn defect_s4() {
        fails("s4", Some("golden-2"), "scenario", None, &["kill"]);
    }

    /// k1: counter jumps to `L-32` while the previous position is inside the area.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn defect_k1() {
        fails(
            "k1",
            None,
            "trajectory",
            Some(2),
            &["counter", "expected 10"],
        );
    }

    /// k2: previous position outside, `n < L-32`, counter contiguous: the clamp is missing.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn defect_k2() {
        fails(
            "k2",
            None,
            "trajectory",
            Some(2),
            &["counter", "expected 436"],
        );
    }

    /// k3: previous position outside but the counter jumps to `L-31`, not `L-32`.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn defect_k3() {
        fails(
            "k3",
            None,
            "trajectory",
            Some(2),
            &["counter", "expected 436"],
        );
    }

    /// k4: counter jumps to `L-32` although the area is null (no clamp can run).
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn defect_k4() {
        fails(
            "k4",
            None,
            "trajectory",
            Some(2),
            &["counter", "expected 11"],
        );
    }

    /// k5: both `mission_area` records are missing from a shot.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn defect_k5() {
        fails("k5", None, "trajectory", Some(2), &["mission_area"]);
    }

    /// k6a: the first `mission_area` read is missing.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn defect_k6a() {
        fails("k6a", None, "trajectory", Some(1), &["mission_area"]);
    }

    /// k6b: the second `mission_area` read is missing.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn defect_k6b() {
        fails("k6b", None, "trajectory", Some(3), &["mission_area"]);
    }

    /// k7: the two `mission_area` reads disagree (`w` 1024 vs 1023).
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn defect_k7() {
        fails("k7", None, "trajectory", Some(1), &["mission_area"]);
    }

    /// k8: read 1 cites `bin:0x497b60+...` but not `bin:0x4b5baf`.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn defect_k8() {
        fails(
            "k8",
            None,
            "trajectory",
            Some(1),
            &["mission_area", "bin:0x4b5baf"],
        );
    }

    /// k9: read 2 cites `bin:0x497b60` without the `+0x68` (bottom) word.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn defect_k9() {
        fails("k9", None, "trajectory", Some(2), &["mission_area", "0x68"]);
    }

    /// k10: the last tick sample is outside with `n < L-32` but the impact counter is `n`, not `L-32`.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn defect_k10() {
        fails("k10", None, "trajectory", Some(1), &["impact"]);
    }

    /// k11: the last tick sample is inside but the impact counter is `L-32`.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn defect_k11() {
        fails("k11", None, "trajectory", Some(1), &["impact"]);
    }

    /// k12: a legitimate clamp followed by tick samples whose counter reaches `L` (468) and beyond.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn defect_k12() {
        fails("k12", None, "trajectory", Some(3), &["lifetime"]);
    }

    /// p1: a legitimate clamp: the sample at counter 10 is outside the area, the next counter is `L-32`.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn accepts_p1() {
        accepts("p1");
    }

    /// p2: a position exactly on `x + w` is inside, so no clamp is predicted and the counter is contiguous.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn accepts_p2() {
        accepts("p2");
    }

    /// p3: every sample from counter 10 on is outside: one clamp, then `n >= L-32` so no further clamp.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn accepts_p3() {
        accepts("p3");
    }

    /// p4: positions exactly on the other four edges (`x`, `y`, `y + h`, `bottom`) are inside.
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn accepts_p4() {
        accepts("p4");
    }

    /// p5: the last tick sample is outside, so the impact counter is `L-32` (the clamp runs on the last tick).
    #[test]
    #[ignore = "T-062: verify does not implement the MissionArea clamp rule yet"]
    fn accepts_p5() {
        accepts("p5");
    }
    /// q1: A first-tick impact within reach.
    #[test]
    #[ignore = "T-069: first-tick impact and respawn rules are not implemented yet"]
    fn accepts_q1() {
        accepts("q1");
        let (_, out) = run("q1", None);
        let (_, base) = run("base", None);
        for line in out.lines().filter(|line| line.starts_with("caveat ")) {
            assert!(
                base.lines().any(|base_line| base_line == line),
                "new caveat: {line}"
            );
        }
    }

    /// q2: A reset after an earlier kill.
    #[test]
    #[ignore = "T-069: first-tick impact and respawn rules are not implemented yet"]
    fn accepts_q2() {
        accepts("q2");
        let (_, out) = run("q2", None);
        let (_, base) = run("base", None);
        for line in out.lines().filter(|line| line.starts_with("caveat ")) {
            assert!(
                base.lines().any(|base_line| base_line == line),
                "new caveat: {line}"
            );
        }
    }

    /// r1: A first-tick impact counter with a gap.
    #[test]
    #[ignore = "T-069: first-tick impact and respawn rules are not implemented yet"]
    fn defect_r1() {
        fails("r1", None, "trajectory", Some(1), &["impact", "gap"]);
    }

    /// r2: A one-tick flight without an impact.
    #[test]
    #[ignore = "T-069: first-tick impact and respawn rules are not implemented yet"]
    fn defect_r2() {
        fails("r2", None, "trajectory", Some(1), &["impact"]);
    }

    /// r3: An impact beyond one tick of reach.
    #[test]
    #[ignore = "T-069: first-tick impact and respawn rules are not implemented yet"]
    fn defect_r3() {
        fails("r3", None, "trajectory", Some(1), &["reach"]);
    }

    /// r4: An unarmed first-tick impact.
    #[test]
    #[ignore = "T-069: first-tick impact and respawn rules are not implemented yet"]
    fn defect_r4() {
        fails("r4", None, "trajectory", Some(1), &["armingTicks"]);
    }

    /// r5: A first-tick impact without armingTicks.
    #[test]
    #[ignore = "T-069: first-tick impact and respawn rules are not implemented yet"]
    fn defect_r5() {
        fails("r5", None, "trajectory", Some(1), &["armingTicks"]);
    }

    /// r6: A reset before the target was killed.
    #[test]
    #[ignore = "T-069: first-tick impact and respawn rules are not implemented yet"]
    fn defect_r6() {
        fails("r6", None, "damage", Some(2), &["field before"]);
    }

    /// r7: A nonzero reset value.
    #[test]
    #[ignore = "T-069: first-tick impact and respawn rules are not implemented yet"]
    fn defect_r7() {
        fails("r7", None, "damage", Some(2), &["field before"]);
    }

    /// r8: A reset without a change of position.
    #[test]
    #[ignore = "T-069: first-tick impact and respawn rules are not implemented yet"]
    fn defect_r8() {
        fails("r8", None, "damage", Some(2), &["field before"]);
    }

    /// r9: A damage record that breaks the chain after a reset.
    #[test]
    #[ignore = "T-069: first-tick impact and respawn rules are not implemented yet"]
    fn defect_r9() {
        fails("r9", None, "damage", Some(2), &["field before: 1"]);
    }
}
