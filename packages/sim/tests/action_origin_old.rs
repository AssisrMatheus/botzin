//! T-101: replay the old capture's root launches from the script reset and the engine's sample ordering.
#![cfg(not(target_arch = "wasm32"))]
#![expect(
    clippy::panic_in_result_fn,
    reason = "trace assertions report precise parity failures"
)]

use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::Vec3;
use botzin_game_schema::state::{ActionPose, ActionThread};
use botzin_sim::flight::muzzle_point_for_thread;

/// A fallible trace read.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The old capture's directory, which contains owner-supplied game evidence and is not distributed.
fn trace() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../work/traces/t-086-phase2")
}

/// Decodes a recorded single-precision word.
fn float(word: &str) -> Check<f32> {
    Ok(f32::from_bits(u32::from_str_radix(
        word.trim_start_matches("0x"),
        16,
    )?))
}

/// Reads three adjacent recorded float words.
fn vector(words: &[&str], at: usize) -> Check<Vec3> {
    Ok([
        float(words.get(at).ok_or("missing x")?)?,
        float(words.get(at + 1).ok_or("missing y")?)?,
        float(words.get(at + 2).ok_or("missing z")?)?,
    ])
}

/// Extracts the actual injected `setNormalAnim` event, rather than choosing a phase from a launch.
fn reset_tick() -> Check<u32> {
    for line in fs::read_to_string(trace().join("run.txt"))?.lines() {
        let words: Vec<_> = line.split_whitespace().collect();
        if words.first() != Some(&"write") {
            continue;
        }
        let hex = words.get(2).ok_or("short write")?;
        let bytes = (0..hex.len() / 2)
            .map(|i| {
                u8::from_str_radix(hex.get(i * 2..i * 2 + 2).ok_or("short hex")?, 16)
                    .map_err(Into::into)
            })
            .collect::<Check<Vec<u8>>>()?;
        let script = String::from_utf8_lossy(&bytes);
        if script.contains("T086RESET k=2") && script.contains("setNormalAnim") {
            return Ok(words.get(3).ok_or("missing reset tick")?.parse()?);
        }
    }
    Err("missing setNormalAnim write".into())
}

/// The muzzle-sampling ticks, not the one-second-later `StartFire -> fire` callbacks.
fn sample_ticks(shooter: &str) -> Check<Vec<u32>> {
    let mut ticks = Vec::new();
    for line in fs::read_to_string(trace().join("events.txt"))?.lines() {
        let words: Vec<_> = line.split_whitespace().collect();
        if words.first() == Some(&"image_state")
            && words.get(3) == Some(&shooter)
            && words.get(5) == Some(&"Power")
            && words.get(6) == Some(&"StartFire")
        {
            ticks.push(words.get(2).ok_or("missing sample tick")?.parse()?);
        }
    }
    Ok(ticks)
}

/// Shooter, position, aim and launch of one shot.
fn shot(n: u32) -> Check<(String, Vec3, Vec3, Vec3)> {
    let text = fs::read_to_string(trace().join(format!("shot-{n}.txt")))?;
    let (mut shooter, mut position, mut aim, mut launch) = (None, None, None, None);
    for line in text.lines() {
        let w: Vec<_> = line.split_whitespace().collect();
        match w.first().copied() {
            Some("shooter") => shooter = w.get(1).map(|v| (*v).to_owned()),
            Some("aim") => aim = Some(vector(&w, 1)?),
            Some("launch") if launch.is_none() => launch = Some(vector(&w, 3)?),
            Some("bot") if position.is_none() && w.get(1).copied() == shooter.as_deref() => {
                position = Some(vector(&w, 2)?);
            }
            _ => {}
        }
    }
    Ok((
        shooter.ok_or("missing shooter")?,
        position.ok_or("missing position")?,
        aim.ok_or("missing aim")?,
        launch.ok_or("missing launch")?,
    ))
}

/// The corrected muzzle sample time and script reset predict all six root shots without fitting a launch.
#[test]
#[ignore = "needs the git-ignored original trace"]
fn old_root_launches_follow_the_script_reset_without_a_fit() -> Check<()> {
    let first = shot(2)?;
    let shooter = &first.0;
    let ticks = sample_ticks(shooter)?;
    let reset = reset_tick()?;
    assert_eq!(ticks.len(), 8);
    for n in 2..=7_u32 {
        let (id, position, aim, launch) = shot(n)?;
        assert_eq!(&id, shooter);
        let tick = *ticks
            .get(usize::try_from(n - 1)?)
            .ok_or("missing shot tick")?;
        // The injected call stops at `processTick` entry, before that same tick's `updateAnimation`.
        let age = (tick.checked_sub(reset).ok_or("shot predates reset")? / 32) + 1;
        let action = ActionThread {
            pose: ActionPose::Root,
            ticks: age,
        };
        let predicted =
            muzzle_point_for_thread(position, 0.0, botzin_sim::dmath::asinf(aim[2]), &action);
        let observed = [
            launch[0] + 0.05 * aim[0],
            launch[1] + 0.05 * aim[1],
            launch[2] + 0.05 * aim[2],
        ];
        let error = predicted
            .iter()
            .zip(observed)
            .map(|(a, b)| (a - b) * (a - b))
            .sum::<f32>()
            .sqrt();
        assert!(error < 0.003, "shot {n}: muzzle error {error}");
    }
    Ok(())
}
