//! T-086 (a) oracle: the muzzle point the sim computes from the shapes' nodes (`botzin_sim::flight::muzzle_point`)
//! against the launches the golden traces recorded.
//!
//! A shot's `launch` record is the projectile's position after `shootFrom` moved it `0.05 x front` behind the muzzle
//! point (`script:base/server/weapon.cs:127 "VectorScale(%front, -0.05)"`), `aim` is the muzzle vector the engine
//! returned and `bot` is the shooter's position. The test rebuilds the muzzle point as `launch + 0.05 x aim` and
//! requires `muzzle_point(position, 0, asin(aim.z))` within 0.045 units: the model uses the `root` idle sequence at key 93
//! and the original's phase is not tracked (`muzzle_rig` docs), which moves the point by up to 0.04 at these pitches.
//!
//! The shooter's position is the `damage` record's (the shape when the explosion read it, before its own push), else the
//! `bot` record. Used: golden-1a shots 1 to 3, golden-2 shots 1 to 4, golden-3 shots 1 and 3. Not used: golden-2 shot 5 and
//! golden-3 shots 2, 4, 5 and 6, whose shooter was pushed or respawned between the position record and the launch.
//!
//! Needs `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety), so it is `#[ignore]`d in a clean checkout:
//! `cargo test -p botzin-sim --test muzzle_golden -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::Vec3;
use botzin_sim::flight::muzzle_point;

/// Result of a fallible test step.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// Allowed distance between the model and a recorded launch, in world units.
const TOLERANCE: f32 = 0.045;

/// The shots used: trace directory and shot number.
const SHOTS: [(&str, u32); 9] = [
    ("t-042-golden-1a", 1),
    ("t-042-golden-1a", 2),
    ("t-042-golden-1a", 3),
    ("t-054-golden-2", 1),
    ("t-054-golden-2", 2),
    ("t-054-golden-2", 3),
    ("t-054-golden-2", 4),
    ("t-072-golden-3", 1),
    ("t-072-golden-3", 3),
];

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// A `0x...` word as an `f32`.
fn float(word: &str) -> Check<f32> {
    Ok(f32::from_bits(u32::from_str_radix(
        word.trim_start_matches("0x"),
        16,
    )?))
}

/// The three floats at `words[at..at + 3]`.
fn vec3(words: &[&str], at: usize) -> Check<Vec3> {
    let word = |i: usize| words.get(i).copied().ok_or("short trace record");

    Ok([
        float(word(at)?)?,
        float(word(at + 1)?)?,
        float(word(at + 2)?)?,
    ])
}

/// The shooter's position, aim and launch position of one shot.
fn read_shot(dir: &str, n: u32) -> Check<(Vec3, Vec3, Vec3)> {
    let path = root().join(format!("work/traces/{dir}/shot-{n}.txt"));
    let text = fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()))?;
    let (mut shooter, mut aim, mut launch) = (None, None, None);
    let (mut position, mut damaged) = (None, None);

    for line in text.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();

        match words.first().copied() {
            Some("shooter") => shooter = words.get(1).map(|word| (*word).to_owned()),
            Some("aim") => aim = Some(vec3(&words, 1)?),
            Some("launch") if launch.is_none() => launch = Some(vec3(&words, 3)?),
            // The damage record's position is the shape's when the explosion read it: the shooter has not been pushed yet.
            Some("damage")
                if damaged.is_none() && words.get(1).map(|word| (*word).to_owned()) == shooter =>
            {
                damaged = Some(vec3(&words, 7)?);
            }
            Some("bot")
                if position.is_none() && words.get(1).map(|word| (*word).to_owned()) == shooter =>
            {
                position = Some(vec3(&words, 2)?);
            }
            _ => {}
        }
    }
    Ok((
        damaged.or(position).ok_or("no shooter position record")?,
        aim.ok_or("no aim record")?,
        launch.ok_or("no launch record")?,
    ))
}

/// Distance between two points.
fn distance(a: Vec3, b: Vec3) -> f32 {
    a.iter()
        .zip(b)
        .map(|(p, q)| (p - q) * (p - q))
        .sum::<f32>()
        .sqrt()
}

/// T-086 (a): the model reproduces every usable recorded launch within the idle-phase residual.
#[test]
#[ignore = "needs the git-ignored work/ traces"]
#[expect(
    clippy::print_stderr,
    reason = "the per-shot errors are the oracle's measurement; `cargo test -- --nocapture` shows them"
)]
fn muzzle_point_matches_the_recorded_launches() {
    for (dir, n) in SHOTS {
        let (position, aim, launch) = read_shot(dir, n).unwrap();
        let [fx, fy, fz] = aim;
        let observed = [
            fx.mul_add(0.05, launch[0]),
            fy.mul_add(0.05, launch[1]),
            fz.mul_add(0.05, launch[2]),
        ];
        let model = muzzle_point(position, 0.0, botzin_sim::dmath::asinf(fz));
        let error = distance(model, observed);

        eprintln!("{dir}/shot-{n}: error {error:.4} model {model:?} observed {observed:?}");
        assert!(error < TOLERANCE, "{dir}/shot-{n}: {error}");
    }
}
