//! T-106 replay: the weapon image's `Moving` state against a recorded run of the original.
//!
//! The trace is `work/t-101/capture2` (a Proton capture under `umu-run`, provenance in its `README.md` and `run.txt`).
//! It holds, for both bots and for every server tick, the action samples of the T-101 recorder (`gdb.log`: `@@P state`
//! and `@@P thread` at `Player::processTick` entry `bin:0x4b0120`, after `updateAnimation` `bin:0x4b054f` and at the
//! end `bin:0x4b0792`) and the image records of `trace-events` (`events.txt`: `image_tick` at `bin:0x4d51f0`,
//! `image_state` at `bin:0x4d49f0`), 33 state changes, six of them into or out of `Moving` (three stays). The k-th `move_in` of a
//! bot in `events.txt` is its k-th `0x4b0120` sample in `gdb.log` (7899 and 2452 of each, equal).
//!
//! # What is replayed
//!
//! The action machinery is the one of `action_origin_capture.rs` (the selector, the thread advance and the root reset
//! with the observed motion), plus the port's moving flag: the stop and start callbacks that
//! [`botzin_sim::action::set_action`] calls (`bin:0x4a4f52..0x4a4f74`), the idle countdown (`bin:0x4b0712`) and the
//! application of the flag to a mounted image. For each tick that has an `image_tick` record, the image update runs
//! from the **recorded** state, ammo and trigger flags and the delay the engine decremented, with the **port's** moving
//! flag, through [`botzin_sim::image::advance_image`]; the state it ends in must equal the last state the engine
//! recorded in that tick. The moving flag is the only input the trace does not give, so every tick of a `Moving` stay,
//! and every tick before an entry, checks the flag's timing: it must be true on the tick the engine entered `Moving`,
//! stay true while the engine stayed, be false on the tick it left, and be false on every other tick.
//!
//! Needs `work/` (git-ignored, spec: docs/specs/release/versions.md#static-release-staging): `cargo test -p botzin-sim --test image_moving_golden -- --ignored`;
//! `BOTZIN_T106_TRACE` names another capture directory with the same files.

#![cfg(not(target_arch = "wasm32"))]
#![expect(
    clippy::panic_in_result_fn,
    reason = "trace assertions report precise parity failures"
)]

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::content::ContentPack;
use botzin_game_schema::state::{
    ActionPlayback, ActionPose, ActionThread, BotState, ImageStateName, MatchState,
};
use botzin_sim::action::{self, Motion};
use botzin_sim::image::{Flags, advance_image};

/// Result of a trace read.
type Check<T> = Result<T, Box<dyn std::error::Error>>;
/// A valid example bot supplies the rest of the state.
const STATE: &str = include_str!("../../game-schema/fixtures/state.mvp.json");
/// The MVP content: the `SingleCannon` image datablock.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// The capture directory.
fn trace() -> PathBuf {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");

    std::env::var_os("BOTZIN_T106_TRACE").map_or_else(
        || root.join("work/t-101/capture2"),
        |value| {
            let path = PathBuf::from(value);

            if path.is_relative() {
                root.join(path)
            } else {
                path
            }
        },
    )
}

/// Reads a hex word of the debugger's output.
fn word(words: &[String], i: usize) -> Check<u32> {
    Ok(u32::from_str_radix(
        words.get(i).ok_or("short record")?.trim_start_matches("0x"),
        16,
    )?)
}

/// The image state a recorded name stands for; the engine's interned spelling is case-insensitive
/// (`docs/research/sim-core.md` (a)).
fn state_named(name: &str) -> Check<ImageStateName> {
    Ok(match name.to_ascii_lowercase().as_str() {
        "preactivate" => ImageStateName::Preactivate,
        "activate" => ImageStateName::Activate,
        "ready" => ImageStateName::Ready,
        "power" => ImageStateName::Power,
        "startfire" => ImageStateName::StartFire,
        "fire" => ImageStateName::Fire,
        "reload" => ImageStateName::Reload,
        "noammo" => ImageStateName::NoAmmo,
        "dryfire" => ImageStateName::DryFire,
        "moving" => ImageStateName::Moving,
        other => return Err(format!("unknown image state {other}").into()),
    })
}

/// One `image_tick` record: the image's state before the update, the flags and the delay.
#[derive(Clone, Copy, Debug)]
struct ImageTick {
    /// State name read from `[[slot+4]]`.
    state: ImageStateName,
    /// The `dt` the update receives (`0.032f`).
    dt: f32,
    /// `delayTime` before the update subtracts `dt`.
    delay: f32,
    /// `triggerDown`.
    trigger: bool,
    /// `ammo`.
    ammo: bool,
}

/// What `events.txt` holds for one server tick of one bot.
#[derive(Clone, Debug, Default)]
struct TickRecord {
    /// The tick's `image_tick`, when slot 0 has an image.
    image: Option<ImageTick>,
    /// Every `image_state` of the tick, `(old, new)`, in order.
    changes: Vec<(ImageStateName, ImageStateName)>,
}

/// The per-tick records of each bot, keyed by the object address as printed in `events.txt`.
fn read_events() -> Check<BTreeMap<u32, Vec<TickRecord>>> {
    let mut bots: BTreeMap<u32, Vec<TickRecord>> = BTreeMap::new();

    for line in fs::read_to_string(trace().join("events.txt"))?.lines() {
        let w: Vec<&str> = line.split_whitespace().collect();
        let Some(kind) = w.first() else { continue };

        if !matches!(*kind, "move_in" | "image_tick" | "image_state") {
            continue;
        }
        let id = u32::from_str_radix(w.get(3).ok_or("no bot")?.trim_start_matches("0x"), 16)?;
        let ticks = bots.entry(id).or_default();

        match *kind {
            "move_in" => ticks.push(TickRecord::default()),
            "image_tick" => {
                let float = |at: usize| -> Check<f32> {
                    Ok(f32::from_bits(u32::from_str_radix(
                        w.get(at)
                            .ok_or("short image_tick")?
                            .trim_start_matches("0x"),
                        16,
                    )?))
                };
                let tick = ticks.last_mut().ok_or("image_tick before move_in")?;

                tick.image = Some(ImageTick {
                    state: state_named(w.get(7).ok_or("no state")?)?,
                    dt: float(5)?,
                    delay: float(6)?,
                    trigger: *w.get(8).ok_or("no trigger")? != "0",
                    ammo: *w.get(9).ok_or("no ammo")? != "0",
                });
            }
            _ => {
                let tick = ticks.last_mut().ok_or("image_state before move_in")?;

                tick.changes.push((
                    state_named(w.get(5).ok_or("no old state")?)?,
                    state_named(w.get(6).ok_or("no new state")?)?,
                ));
            }
        }
    }
    Ok(bots)
}

/// Replays the recorded run: the image state the port ends each tick in, against the engine's.
#[test]
#[ignore = "requires the original local T-101 capture"]
#[expect(
    clippy::too_many_lines,
    reason = "the ordered trace replay is one parity check"
)]
fn recorded_moving_flag_and_image_transitions_match_the_port() -> Check<()> {
    let events = read_events()?;
    let fixture: MatchState = serde_json::from_str(STATE)?;
    let content: ContentPack = serde_json::from_str(CONTENT)?;
    let def = &content
        .weapons
        .get("SingleCannon")
        .ok_or("no SingleCannon")?
        .image;
    let prototype = fixture.bots.first().ok_or("fixture has no bot")?.clone();
    let mut bots: BTreeMap<u32, BotState> = BTreeMap::new();
    let mut ticks_seen: BTreeMap<u32, usize> = BTreeMap::new();
    let mut state: Option<Vec<String>> = None;
    let (mut checked, mut moving_ticks, mut entries, mut exits) = (0_u32, 0_u32, 0_u32, 0_u32);

    for line in fs::read_to_string(trace().join("gdb.log"))?.lines() {
        let Some((_, record)) = line.split_once("@@P ") else {
            continue;
        };
        let mut parts: Vec<&str> = vec!["@@P"];

        parts.extend(record.split_whitespace());
        if parts.get(1) == Some(&"state") {
            state = Some(parts.iter().skip(2).map(|v| (*v).to_owned()).collect());
            continue;
        }
        if parts.get(1) != Some(&"thread") {
            continue;
        }
        let Some(st) = state.take() else { continue };
        let pc = word(&st, 0)?;
        let id = word(&st, 2)?;
        let bot = bots.entry(id).or_insert_with(|| {
            let mut bot = prototype.clone();

            bot.action = ActionThread {
                pose: ActionPose::Root,
                ticks: 0,
            };
            bot.action_playback = ActionPlayback::default();
            bot.mounted_weapon = None;
            bot.image.moving = false;
            bot
        });

        bot.position = [
            f32::from_bits(word(&st, 18)?),
            f32::from_bits(word(&st, 19)?),
            f32::from_bits(word(&st, 20)?),
        ];
        match pc {
            // `Player::processTick` entry: the image advances in this tick, with the flag the previous tick left.
            0x004b_0120 => {
                let index = {
                    let seen = ticks_seen.entry(id).or_default();
                    let index = *seen;

                    *seen += 1;
                    index
                };
                let record = events
                    .get(&id)
                    .and_then(|ticks| ticks.get(index))
                    .ok_or("gdb.log has a tick events.txt lacks")?;

                // A weapon is mounted from its first image tick on.
                bot.mounted_weapon = (bot.mounted_weapon.is_some() || record.image.is_some())
                    .then(|| "SingleCannon".to_owned());
                if let Some(tick) = record.image {
                    let expected = record.changes.last().map_or(tick.state, |&(_, new)| new);
                    let expired = tick.delay - tick.dt <= 0.0;
                    let mut image = bot.image;

                    image.state = tick.state;
                    // The deadline decides `expired` alone: now is 1000 ms, a tick is 32 ms.
                    image.timeout_at_ms = Some(if expired { 1000 } else { 1032 });
                    advance_image(
                        &mut image,
                        def,
                        Flags {
                            has_ammo: tick.ammo,
                            trigger_down: tick.trigger,
                            moving: bot.image.moving,
                        },
                        1000,
                        32,
                    );
                    assert_eq!(
                        image.state,
                        expected,
                        "bot {id:#x} tick {index} (tick {}): from {:?} with moving {}",
                        word(&st, 1)?,
                        tick.state,
                        bot.image.moving
                    );
                    checked += 1;
                    moving_ticks += u32::from(tick.state == ImageStateName::Moving);
                    for &(old, new) in &record.changes {
                        entries += u32::from(new == ImageStateName::Moving);
                        exits += u32::from(old == ImageStateName::Moving);
                    }
                }
            }
            // The root reset of `setNormalAnim` / `setItemAnim`.
            0x004a_1bb0 => {
                let sequence = word(&st, 22)?;
                let pose = match sequence {
                    0 => ActionPose::Root,
                    10 => ActionPose::ShotRifle,
                    _ => return Err(format!("unexpected root sequence {sequence}").into()),
                };

                action::set_root(&mut bot.action, &mut bot.action_playback, pose);
            }
            // After `updateAnimation`.
            0x004b_054f => action::advance(&mut bot.action, &mut bot.action_playback),
            // The end of `processTick`: the idle countdown, then the selector, then the flag reaches the image.
            0x004b_0792 => {
                let flags = word(&st, 11)?;

                bot.action_playback.falling = flags & 0xff != 0;
                bot.action_playback.jumping = flags & 0xff00 != 0;
                bot.action_playback.contact_ticks = word(&st, 12)?;
                let velocity = [
                    f32::from_bits(word(&st, 15)?),
                    f32::from_bits(word(&st, 16)?),
                    f32::from_bits(word(&st, 17)?),
                ];

                action::tick_idle(&mut bot.action_playback, true);
                action::pick(
                    &mut bot.action,
                    &mut bot.action_playback,
                    Motion {
                        velocity,
                        yaw: 0.0,
                        can_pick: word(&st, 10)? == 1,
                    },
                );
                action::apply_moving(bot);
            }
            _ => {}
        }
    }
    assert!(checked > 2000, "incomplete trace: {checked} image ticks");
    assert_eq!(
        (entries, exits),
        (3, 3),
        "the capture holds three stays in Moving"
    );
    assert!(moving_ticks >= 40, "Moving ticks: {moving_ticks}");
    Ok(())
}
