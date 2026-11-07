//! T-101: replay the original's action selector and thread from recorded movement observations.
#![cfg(not(target_arch = "wasm32"))]
#![expect(
    clippy::panic_in_result_fn,
    reason = "trace assertions report precise parity failures"
)]

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use botzin_game_schema::state::{ActionPlayback, ActionPose, ActionThread, BotState, MatchState};
use botzin_sim::action::{self, Motion};

/// Result of a trace read.
type Check<T> = Result<T, Box<dyn std::error::Error>>;
/// A valid example bot supplies the rest of the state; playback starts at the engine's constructor values.
const STATE: &str = include_str!("../../game-schema/fixtures/state.mvp.json");

/// Reads a hex word emitted by the debugger.
fn word(words: &[String], i: usize) -> Check<u32> {
    Ok(u32::from_str_radix(
        words.get(i).ok_or("short record")?.trim_start_matches("0x"),
        16,
    )?)
}

/// Reads the aim and launch point for a captured shot.
fn shot(n: u32) -> Check<([f32; 3], [f32; 3])> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join(format!("../../work/t-101/capture2/shot-{n}.txt"));
    let mut aim = None;
    let mut launch = None;
    for line in fs::read_to_string(path)?.lines() {
        let values: Vec<_> = line.split_whitespace().map(str::to_owned).collect();
        let vector = |i| -> Check<[f32; 3]> {
            Ok([
                f32::from_bits(word(&values, i)?),
                f32::from_bits(word(&values, i + 1)?),
                f32::from_bits(word(&values, i + 2)?),
            ])
        };
        match values.first().map(String::as_str) {
            Some("aim") => aim = Some(vector(1)?),
            Some("launch") if launch.is_none() => launch = Some(vector(3)?),
            _ => {}
        }
    }
    Ok((aim.ok_or("missing aim")?, launch.ok_or("missing launch")?))
}

/// Replays the original's ordered player updates, using captured physics and script root commands as inputs.
#[test]
#[ignore = "requires the original local T-101 capture"]
#[expect(
    clippy::too_many_lines,
    reason = "the ordered trace replay is one parity check"
)]
fn recorded_action_thread_follows_the_selector_without_a_fitted_phase() -> Check<()> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../work/t-101/capture2/gdb.log");
    let data = fs::read_to_string(path)?;
    let fixture: MatchState = serde_json::from_str(STATE)?;
    let prototype = fixture.bots.first().ok_or("fixture has no bot")?.clone();
    let mut bots: BTreeMap<u32, BotState> = BTreeMap::new();
    let mut state: Option<Vec<String>> = None;
    let mut checked = 0_u32;
    let mut changes = 0_u32;
    let mut shots = 0_u32;
    for line in data.lines() {
        if let Some(registers) = line.split_once("@@REGS 4c53c9 ").map(|(_, rest)| rest) {
            let regs: Vec<_> = registers.split_whitespace().map(str::to_owned).collect();
            let id = word(&regs, 4)?;
            if let Some(bot) = bots.get(&id) {
                shots += 1;
                let (aim, launch) = shot(shots)?;
                assert_eq!(
                    bot.action_playback.action, 0,
                    "shot {shots}: not root action"
                );
                assert_eq!(
                    bot.action_playback.sequence, 0,
                    "shot {shots}: not root sequence"
                );
                let predicted = botzin_sim::flight::muzzle_point_for_playback(
                    bot.position,
                    0.0,
                    botzin_sim::dmath::asinf(aim[2]),
                    &bot.action,
                    &bot.action_playback,
                );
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
                assert!(error < 0.003, "shot {shots}: muzzle error {error}");
            }
            continue;
        }
        let Some((_, record)) = line.split_once("@@P ") else {
            continue;
        };
        let mut parts: Vec<_> = vec!["@@P"];
        parts.extend(record.split_whitespace());
        if parts.get(1) == Some(&"state") {
            state = Some(
                parts
                    .iter()
                    .skip(2)
                    .map(|value| (*value).to_owned())
                    .collect(),
            );
            continue;
        }
        if parts.get(1) != Some(&"thread") {
            continue;
        }
        let Some(st) = state.take() else {
            continue;
        };
        let thread: Vec<_> = parts
            .iter()
            .skip(2)
            .map(|value| (*value).to_owned())
            .collect();
        let pc = word(&st, 0)?;
        let tick = word(&st, 1)?;
        let id = word(&st, 2)?;
        let bot = bots.entry(id).or_insert_with(|| {
            let mut bot = prototype.clone();
            bot.action = ActionThread {
                pose: ActionPose::Root,
                ticks: 0,
            };
            bot.action_playback = ActionPlayback::default();
            bot
        });
        bot.position = [
            f32::from_bits(word(&st, 18)?),
            f32::from_bits(word(&st, 19)?),
            f32::from_bits(word(&st, 20)?),
        ];
        if pc == 0x004a_1bb0 {
            let sequence = word(&st, 22)?;
            let pose = match sequence {
                0 => ActionPose::Root,
                10 => ActionPose::ShotRifle,
                _ => return Err(format!("unexpected root sequence {sequence}").into()),
            };
            action::set_root(&mut bot.action, &mut bot.action_playback, pose);
        } else if pc == 0x004b_054f {
            action::advance(&mut bot.action, &mut bot.action_playback);
        } else if pc == 0x004b_0792 {
            let flags = word(&st, 11)?;
            bot.action_playback.falling = flags & 0xff != 0;
            bot.action_playback.jumping = flags & 0xff00 != 0;
            bot.action_playback.contact_ticks = word(&st, 12)?;
            let velocity = [
                f32::from_bits(word(&st, 15)?),
                f32::from_bits(word(&st, 16)?),
                f32::from_bits(word(&st, 17)?),
            ];
            let old = bot.action_playback.action;
            action::pick(
                &mut bot.action,
                &mut bot.action_playback,
                Motion {
                    velocity,
                    yaw: 0.0,
                    can_pick: word(&st, 10)? == 1,
                },
            );
            changes += u32::from(old != bot.action_playback.action);
        }
        if matches!(pc, 0x0048_dd60 | 0x004b_0120 | 0x004b_054f | 0x004b_0792) {
            let actual_action = word(&st, 5)?;
            let sequence = word(&thread, 1)?
                .checked_sub(word(&thread, 8)?)
                .ok_or("sequence before base")?
                / 0x140;
            let actual_position = f32::from_bits(word(&thread, 2)?);
            let playback = bot.action_playback;
            let transitioning = word(&thread, 4)? != 0;
            assert_eq!(
                playback.transitioning, transitioning,
                "tick {tick} bot {id:#x} pc {pc:#x}: transition flag"
            );
            if transitioning {
                let actual_transition = f32::from_bits(word(&thread, 5)?);
                assert!(
                    (playback.transition_position - actual_transition).abs() < 1e-4,
                    "tick {tick} bot {id:#x} pc {pc:#x}: transition position"
                );
            }
            assert_eq!(
                u32::from(playback.action),
                actual_action,
                "tick {tick} bot {id:#x} pc {pc:#x}"
            );
            assert_eq!(
                u32::from(playback.sequence),
                sequence,
                "tick {tick} bot {id:#x} pc {pc:#x}"
            );
            let difference = (playback.position - actual_position).abs();
            assert!(
                difference < 1e-4,
                "tick {tick} bot {id:#x} pc {pc:#x}: {} vs {actual_position}",
                playback.position
            );
            checked += 1;
        }
    }
    assert!(checked > 1000, "incomplete trace: {checked} samples");
    assert!(changes >= 4, "missing movement transitions: {changes}");
    assert!(shots >= 4, "missing root shots: {shots}");
    Ok(())
}

/// The strong oracle requires a memory sample for each live player on every server tick.
#[test]
#[ignore = "requires the original local T-101 capture"]
fn capture_samples_every_server_tick() -> Check<()> {
    use std::collections::BTreeSet;
    let path =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../work/t-101/capture2/phase-raw.txt");
    let mut active = BTreeSet::new();
    let mut expected = BTreeSet::new();
    let mut sampled = BTreeSet::new();
    let mut seen_players = BTreeSet::new();
    let mut current_tick: Option<u32> = None;
    let mut clocks = 0_u32;
    for line in fs::read_to_string(path)?.lines() {
        let fields: Vec<_> = line.split_whitespace().map(str::to_owned).collect();
        match fields.get(1).map(String::as_str) {
            Some("track_add") => {
                let id = word(&fields, 3)?;
                let _ = active.insert(id);
                let _ = seen_players.insert(id);
            }
            Some("track_remove") => {
                let _ = active.remove(&word(&fields, 3)?);
            }
            Some("clock") => {
                if let Some(tick) = current_tick {
                    assert_eq!(
                        sampled, expected,
                        "missing direct reads at server tick {tick}"
                    );
                }
                let tick = word(&fields, 2)?;
                if let Some(previous) = current_tick {
                    assert_eq!(tick, previous + 32, "server clock discontinuity");
                }
                current_tick = Some(tick);
                expected.clone_from(&active);
                sampled.clear();
                clocks += 1;
            }
            Some("state") if word(&fields, 2)? == 0x0048_dd60 => {
                let tick = word(&fields, 3)?;
                let id = word(&fields, 4)?;
                assert_eq!(Some(tick), current_tick, "sample at wrong tick");
                assert!(
                    expected.contains(&id),
                    "sample for untracked player {id:#x}"
                );
                assert!(sampled.insert(id), "duplicate global sample {id:#x}");
            }
            _ => {}
        }
    }
    assert_eq!(sampled, expected, "missing reads on final server tick");
    assert!(seen_players.len() >= 2, "capture needs both players");
    assert!(clocks > 1000, "capture is too short: {clocks} ticks");
    Ok(())
}
