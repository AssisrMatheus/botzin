//! T-305: wall-clock timings of the wrappers of the tick that `botzin-validate bench` does not reach natively (its native
//! engine drives `Session::replay_step`): the shell's local tick and frame, the shell's rollback tick (step, receive and
//! frame over a lagged link) and the snapshot ring's save and restore. Native only, and meaningful only on the release
//! profile: `cargo test -p botzin-sim --release --lib -- --ignored --nocapture wrapper_timing`. Each figure is the median
//! of 15 runs over the same inputs; the runs are printed sorted so the spread shows.

#![cfg(not(target_arch = "wasm32"))]

use std::time::Instant;

use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::{MatchState, TurnPhase};
use botzin_input_codec::encode_tick_inputs;
use botzin_terrain::CELLS;

use crate::ffi::Session;
use crate::rollback::SnapshotRing;

/// The MVP content document.
const CONTENT: &str = include_str!("../../../game-schema/fixtures/content.mvp.json");
/// Two clients on opposite teams, `Bot01Shape` with `SingleCannon`, the default 15 s clock.
const SETUP: &str = r#"{"mapId":"world_1","seed":[1,2],"settings":{"turnTimeMs":15000,"playersPerClient":1,"windEnabled":true},"clients":[{"id":0,"team":1,"isAdmin":true,"botDef":"Bot01Shape","items":["SingleCannon"]},{"id":1,"team":2,"isAdmin":false,"botDef":"Bot01Shape","items":["SingleCannon"]}]}"#;
/// Runs per figure.
const RUNS: usize = 15;
/// Ticks per run.
const TICKS: u32 = 4_000;

/// A flat `.ter` v3 file: every height 0, one material.
fn flat_terrain() -> Vec<u8> {
    let mut bytes = vec![3];

    bytes.extend(std::iter::repeat_n(0_u8, CELLS * 2));
    bytes.extend(std::iter::repeat_n(0x80, CELLS));
    bytes.extend_from_slice(&[3, b'r', b'o', b'c', 0, 0, 0, 0, 0, 0, 0]);
    bytes.extend(std::iter::repeat_n(255, CELLS));
    bytes.extend_from_slice(&[0; 8]);
    bytes
}

/// The encoded inputs of a local match: both bots walk on a pattern, fire on another, and the turn client presses tray
/// key 1 while its turn is starting or active. Recorded once by playing the match, so every run replays the same bytes.
fn local_inputs() -> Vec<Vec<u8>> {
    let mut session = Session::create(CONTENT.as_bytes(), &flat_terrain(), SETUP.as_bytes());
    let mut recorded = Vec::new();

    for tick in 1..=TICKS {
        let state = session.state().unwrap();
        let turn = crate::access::turn_client_id(state);
        let playing = matches!(state.turn.phase, TurnPhase::Starting | TurnPhase::Active);
        let inputs = TickInputs {
            tick,
            inputs: (0..2)
                .map(|client_id| ClientInput {
                    client_id,
                    axes: [0.0, if tick % 50 < 20 { 1.0 } else { 0.0 }, 0.0],
                    yaw: 0.0,
                    pitch: 0.0,
                    fire: tick % 90 < 12,
                    jump: false,
                    first_person: false,
                    free_look: false,
                    equip_slot: (playing && turn == Some(client_id)).then_some(0),
                })
                .collect(),
        };
        let bytes = encode_tick_inputs(&inputs).unwrap();

        assert_eq!(session.step(&bytes), 0);
        recorded.push(bytes);
    }
    recorded
}

/// The median of `runs` and the sorted runs, in microseconds per tick.
fn median(mut runs: Vec<f64>) -> (f64, Vec<f64>) {
    runs.sort_by(f64::total_cmp);
    (runs[runs.len() / 2], runs)
}

/// Prints one figure.
#[expect(
    clippy::print_stdout,
    reason = "the timing is the test's output, read by the worker"
)]
fn report(name: &str, runs: Vec<f64>) {
    let (middle, sorted) = median(runs);
    let shown: Vec<String> = sorted.iter().map(|run| format!("{run:.3}")).collect();

    println!(
        "{name}: median {middle:.3} us per tick; runs {}",
        shown.join(", ")
    );
}

/// Microseconds per tick of `ticks` ticks that took `seconds`.
fn per_tick(seconds: f64, ticks: u32) -> f64 {
    seconds * 1e6 / f64::from(ticks)
}

#[test]
#[ignore = "timing; run on the release profile with --ignored --nocapture"]
/// The shell's local tick (`Session::step`, input decoding included) and frame (`Session::frame`), timed apart.
fn wrapper_timing_local_tick_and_frame() {
    let inputs = local_inputs();
    let terrain = flat_terrain();
    let mut steps = Vec::with_capacity(RUNS);
    let mut frames = Vec::with_capacity(RUNS);

    for _ in 0..RUNS {
        let mut session = Session::create(CONTENT.as_bytes(), &terrain, SETUP.as_bytes());
        let mut step_seconds = 0.0;
        let mut frame_seconds = 0.0;

        for bytes in &inputs {
            let started = Instant::now();
            let code = session.step(bytes);

            step_seconds += started.elapsed().as_secs_f64();
            let started = Instant::now();
            let frame = session.frame(0.5);

            frame_seconds += started.elapsed().as_secs_f64();
            assert_eq!((code, frame), (0, 0));
        }
        steps.push(per_tick(step_seconds, TICKS));
        frames.push(per_tick(frame_seconds, TICKS));
    }
    report("local Session::step", steps);
    report("local Session::frame", frames);
}

#[test]
#[ignore = "timing; run on the release profile with --ignored --nocapture"]
/// The shell's rollback tick: per round, each peer's `net_step`, `frame` and `net_outgoing`, and every `net_receive`
/// due, over a link of one round one way and three the other (so one peer predicts wrongly and rolls back).
fn wrapper_timing_rollback_round() {
    /// Delivery lag in rounds of the messages each peer sends.
    const LAG: [u32; 2] = [1, 3];
    let terrain = flat_terrain();
    let mut rounds = Vec::with_capacity(RUNS);
    let mut rollbacks = 0;

    for _ in 0..RUNS {
        let mut peers = [
            Session::create_net(CONTENT.as_bytes(), &terrain, SETUP.as_bytes(), 0),
            Session::create_net(CONTENT.as_bytes(), &terrain, SETUP.as_bytes(), 1),
        ];
        let mut queues: [std::collections::VecDeque<(u32, Vec<u8>)>; 2] = Default::default();
        let mut seconds = 0.0;

        for round in 1..=TICKS {
            let now = round * 32;
            let mut samples = [Vec::new(), Vec::new()];

            for (index, sample) in samples.iter_mut().enumerate() {
                let local = u8::try_from(index).unwrap();
                let tick = peers[index].state().unwrap().tick + 1;

                *sample = encode_tick_inputs(&TickInputs {
                    tick,
                    inputs: vec![ClientInput {
                        client_id: local,
                        axes: [0.0, if tick % 50 < 20 { 1.0 } else { 0.0 }, 0.0],
                        yaw: 0.0,
                        pitch: 0.0,
                        fire: tick % 90 < 12 + u32::from(local) * 3,
                        jump: false,
                        first_person: false,
                        free_look: false,
                        equip_slot: None,
                    }],
                })
                .unwrap();
            }
            let started = Instant::now();

            for (to, queue) in queues.iter_mut().enumerate() {
                while queue.front().is_some_and(|(at, _)| *at <= now) {
                    let (_, bytes) = queue.pop_front().unwrap();

                    assert_eq!(peers[to].net_receive(now, &bytes), 0);
                }
            }
            for (index, peer) in peers.iter_mut().enumerate() {
                let code = peer.net_step(now, &samples[index]);

                assert!(code == 0 || code == 10, "unexpected code {code}");
                assert_eq!(peer.frame(0.5), 0);
                assert_eq!(peer.net_outgoing(now), 0);
                let message = peer.outgoing_bytes().to_vec();

                if !message.is_empty() {
                    queues[1 - index].push_back((now + LAG[index] * 32, message));
                }
            }
            seconds += started.elapsed().as_secs_f64();
        }
        rollbacks = peers[0].net().unwrap().stats().rollbacks;
        rounds.push(per_tick(seconds, TICKS));
    }
    report(
        &format!("rollback round (two peers, {rollbacks} rollbacks per run)"),
        rounds,
    );
}

#[test]
#[ignore = "timing; run on the release profile with --ignored --nocapture"]
/// `SnapshotRing::save` of every state of a local match and `restore` of the state eight ticks before it.
fn wrapper_timing_snapshot_ring() {
    let inputs = local_inputs();
    let mut session = Session::create(CONTENT.as_bytes(), &flat_terrain(), SETUP.as_bytes());
    let mut states: Vec<MatchState> = Vec::with_capacity(inputs.len());

    for bytes in &inputs {
        assert_eq!(session.step(bytes), 0);
        states.push(session.state().unwrap().clone());
    }
    let initial = states[0].clone();
    let mut target = initial.clone();
    let mut ring = SnapshotRing::new(8, &initial);
    let mut runs = Vec::with_capacity(RUNS);

    for _ in 0..RUNS {
        let started = Instant::now();

        for state in &states {
            ring.save(state);
            let back = state.tick.saturating_sub(8).max(initial.tick);

            ring.restore(back, &mut target).unwrap();
        }
        runs.push(per_tick(started.elapsed().as_secs_f64(), TICKS));
    }
    report("SnapshotRing save + restore", runs);
}

#[test]
#[ignore = "timing; run on the release profile with --ignored --nocapture"]
/// The in-place tick the native validator drives (`Session::replay_step`, inputs already decoded): the tick itself with
/// its world and projectile stepper, for the static-dispatch experiments.
fn wrapper_timing_replay_step() {
    let inputs: Vec<TickInputs> = local_inputs()
        .iter()
        .map(|bytes| botzin_input_codec::decode_tick_inputs(bytes).unwrap())
        .collect();
    let terrain = flat_terrain();
    let mut runs = Vec::with_capacity(RUNS);
    let mut hash = 0;

    for _ in 0..RUNS {
        let mut session = Session::create(CONTENT.as_bytes(), &terrain, SETUP.as_bytes());
        let started = Instant::now();

        for input in &inputs {
            assert_eq!(session.replay_step(input), 0);
        }
        runs.push(per_tick(started.elapsed().as_secs_f64(), TICKS));
        hash = session.state_hash();
    }
    report(
        &format!("Session::replay_step (final hash {hash:#018x})"),
        runs,
    );
}
