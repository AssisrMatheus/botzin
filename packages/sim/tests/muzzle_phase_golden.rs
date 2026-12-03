//! T-086 (a), attempt 3: the action thread's phase against the second Proton capture, `work/traces/t-086-phase2`.
//!
//! The capture (`work/t-086/capture2`, `trace-events`) fired eight shots from one bot standing still at one place with one
//! pitch (0.16), so only the action thread differs between them. `events.txt` carries the engine tick (`ProcessList::lastTick`,
//! `bin:0x93c828`) of every record; the muzzle is read when the cannon's image enters its `fire` state (`image_state ... StartFire
//! fire`, tick = the tick of the `bin:0x4c53c9` read; `shootFrom` runs one frame later). Shot 1 and shot 8 play `shotrifleroot`
//! (the client's `EquipItem` command, and `setItemAnim("rifle")`); shots 2 to 7 play `root` after `setNormalAnim`.
//!
//! What this checks, with no fitted constant except the one reset tick the run's own history holds:
//!
//! - the static `shotrifleroot` muzzle (`muzzle_point_after_equip_item`) against both rifle shots;
//! - `root`: the thread advances by `TickSec` per server tick (`ticks x 0.032 / 10.0333` of the 150-key loop). The reset tick
//!   of the thread (the last return to the root action, which sets position 0) is run-time history that the sim cannot derive
//!   from this trace (`docs/research/physics.md`, T-086 (a)), so it is taken from shot 2 alone, and shots 3 to 7, 480 to 2400
//!   ticks later, are predicted from it and must match at the per-shot best-phase level;
//! - `setNormalAnim` while the thread already plays `root` changes nothing (`bin:0x4a1bb0` returns when the sequence is
//!   unchanged): predicting from "ticks since the script call" fails by 0.03 to 0.08.
//!
//! Needs `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety), so it is `#[ignore]`d in a clean checkout:
//! `cargo test -p botzin-sim --test muzzle_phase_golden -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::Vec3;
use botzin_game_schema::state::{ActionPose, ActionThread};
use botzin_sim::flight::{muzzle_point_after_equip_item, muzzle_point_for_thread};

/// Result of a fallible test step.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// Server ticks are 32 ms.
const TICK_MS: u32 = 32;

/// Allowed error of a predicted `root` shot. The thread age is a whole number of ticks, so the position is known to
/// +/- 0.24 key (0.002 units at this pitch); the measured phase sits 0.28 key (0.59 tick) below the whole-tick model at
/// every shot, which the notes in `docs/research/physics.md` list as unexplained. A phase error of 14.8 keys (the age
/// the script call would give) is 0.03 to 0.08 units.
const HELD_OUT: f32 = 0.004;

/// One recorded shot: the shooter's position, the muzzle point the launch implies, and the aim elevation.
struct Shot {
    /// Shooter position (the `bot` record).
    position: Vec3,
    /// `launch + 0.05 x aim`, the muzzle point (`script:base/server/weapon.cs:127`).
    muzzle: Vec3,
    /// `asin(aim.z)`.
    pitch: f32,
}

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

/// Shot `n` of the capture.
fn read_shot(n: u32) -> Check<(String, Shot)> {
    let path = root().join(format!("work/traces/t-086-phase2/shot-{n}.txt"));
    let text = fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()))?;
    let (mut shooter, mut aim, mut launch, mut position) = (None, None, None, None);

    for line in text.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();

        match words.first().copied() {
            Some("shooter") => shooter = words.get(1).map(|word| (*word).to_owned()),
            Some("aim") => aim = Some(vec3(&words, 1)?),
            Some("launch") if launch.is_none() => launch = Some(vec3(&words, 3)?),
            Some("bot")
                if position.is_none() && words.get(1).map(|word| (*word).to_owned()) == shooter =>
            {
                position = Some(vec3(&words, 2)?);
            }
            _ => {}
        }
    }
    let aim = aim.ok_or("no aim record")?;
    let launch = launch.ok_or("no launch record")?;
    let [fx, fy, fz] = aim;

    Ok((
        shooter.ok_or("no shooter")?,
        Shot {
            position: position.ok_or("no shooter position")?,
            muzzle: [
                fx.mul_add(0.05, launch[0]),
                fy.mul_add(0.05, launch[1]),
                fz.mul_add(0.05, launch[2]),
            ],
            pitch: botzin_sim::dmath::asinf(fz),
        },
    ))
}

/// The engine tick (ms) of each shot's muzzle read: the `StartFire -> fire` records of `shooter` in `events.txt`, in order.
fn read_ticks(shooter: &str) -> Check<Vec<u32>> {
    let text = fs::read_to_string(root().join("work/traces/t-086-phase2/events.txt"))?;
    let mut ticks = Vec::new();

    for line in text.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();

        if words.first() == Some(&"image_state")
            && words.get(3) == Some(&shooter)
            && words.get(5) == Some(&"StartFire")
            && words.get(6) == Some(&"fire")
        {
            ticks.push(words.get(2).ok_or("short image_state")?.parse()?);
        }
    }
    Ok(ticks)
}

/// The tick (ms) of the `SetNormalAnim` script write of shot `k`, from `run.txt` (`T086RESET k=<k>` in the injected text).
fn read_resets() -> Check<BTreeMap<u32, u32>> {
    let text = fs::read_to_string(root().join("work/traces/t-086-phase2/run.txt"))?;
    let mut resets = BTreeMap::new();

    for line in text.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();

        if words.first() != Some(&"write") {
            continue;
        }
        let hex = words.get(2).ok_or("short write")?;
        let bytes: Vec<u8> = (0..hex.len() / 2)
            .map(|i| u8::from_str_radix(hex.get(2 * i..2 * i + 2).unwrap_or("00"), 16))
            .collect::<Result<_, _>>()?;
        let script = String::from_utf8_lossy(&bytes);

        if let Some(rest) = script.split("T086RESET k=").nth(1)
            && let Some(k) = rest.split(|c: char| !c.is_ascii_digit()).next()
        {
            let _ = resets.insert(k.parse()?, words.get(3).ok_or("no tick")?.parse()?);
        }
    }
    Ok(resets)
}

/// Distance between two points.
fn distance(a: Vec3, b: Vec3) -> f32 {
    a.iter()
        .zip(b)
        .map(|(p, q)| (p - q) * (p - q))
        .sum::<f32>()
        .sqrt()
}

/// The root shots' error for a thread `ticks` ticks old.
fn root_error(shot: &Shot, ticks: u32) -> f32 {
    let action = ActionThread {
        pose: ActionPose::Root,
        ticks,
    };

    distance(
        muzzle_point_for_thread(shot.position, 0.0, shot.pitch, &action),
        shot.muzzle,
    )
}

/// T-086 (a): the equipped pose and the thread's phase match the original's launches.
#[test]
#[ignore = "needs the git-ignored work/ traces"]
#[expect(
    clippy::print_stderr,
    reason = "the per-shot errors are the oracle's measurement; `cargo test -- --nocapture` shows them"
)]
fn the_thread_phase_predicts_the_original_launches() {
    let shots: Vec<(String, Shot)> = (1..=8).map(|n| read_shot(n).unwrap()).collect();
    let shooter = shots.first().map(|(id, _)| id.clone()).unwrap();
    let reads = read_ticks(&shooter).unwrap();
    let resets = read_resets().unwrap();

    assert_eq!(reads.len(), 8, "one muzzle read per shot");

    // The static pose: shots 1 and 8.
    for n in [1_usize, 8] {
        let shot = &shots[n - 1].1;
        let model = muzzle_point_after_equip_item(shot.position, 0.0, shot.pitch);
        let error = distance(model, shot.muzzle);

        eprintln!("rifle shot {n}: error {error:.5}");
        assert!(error < 0.002, "rifle shot {n}: {error}");
    }

    // `root`: the reset tick from shot 2 alone (the first of the thread's 313.5-tick loop, whole ticks), then 3 to 7 predicted.
    let first = &shots[1].1;
    let at = |n: usize| reads.get(n - 1).copied().unwrap();
    let best = (0..314_u32)
        .min_by(|a, b| root_error(first, *a).total_cmp(&root_error(first, *b)))
        .unwrap();

    eprintln!(
        "shot 2: thread age {best} ticks at the read, error {:.5}",
        root_error(first, best)
    );
    assert!(root_error(first, best) < 0.002);
    for n in 3_usize..=7 {
        let shot = &shots[n - 1].1;
        let age = best + (at(n) - at(2)) / TICK_MS;
        let error = root_error(shot, age);

        eprintln!("shot {n}: predicted age {age} ticks, error {error:.5}");
        assert!(error < HELD_OUT, "root shot {n}: {error}");
    }

    // The call of `setNormalAnim` is not a reset: ticks since the script's write fail.
    let mut worst = 0.0_f32;

    for n in 2_usize..=7 {
        let shot = &shots[n - 1].1;
        let since_write =
            (at(n) - resets.get(&u32::try_from(n).unwrap()).copied().unwrap()) / TICK_MS;

        worst = worst.max(root_error(shot, since_write));
    }
    eprintln!("ticks since the script's write: worst error {worst:.4}");
    assert!(worst > 0.02, "the write would explain the phase: {worst}");
}
