//! Oracle tests for T-066: two rollback sessions over a simulated link (virtual clock, latency, jitter, loss,
//! reordering), every message through the real encoder and decoder. The strongest check is the reference replay:
//! the inputs both peers confirmed, run straight through the plain tick function, must hash exactly like the
//! peers did at every confirmed tick.

use botzin_game_schema::common::Attributes;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::ClientInput;
use botzin_game_schema::state::{MatchSettings, MatchState, TurnPhase};

use super::delay::{D_MAX, DelayController, WINDOW};
use super::message::{Echo, NetMessage, decode_message, encode_message};
use super::{Env, NetSession, Stall, StepOutcome};
use crate::access::turn_client_id;
use crate::hash::state_hash;
use crate::projectile::FixedFlight;
use crate::setup::{ClientSetup, MatchConfig, start_match};
use crate::tests::tick_with_compat as tick_with;
use crate::world::MissionAreaWorld;

/// The MVP content fixture.
pub(super) const CONTENT: &str = include_str!("../../../game-schema/fixtures/content.mvp.json");
/// Milliseconds per tick of the content.
pub(super) const TICK_MS: u32 = 32;
/// The stub flight the shell uses.
pub(super) const FLIGHT: FixedFlight = FixedFlight { flight_ms: 1500 };

/// The parsed content.
fn content() -> ContentPack {
    serde_json::from_str(CONTENT).unwrap()
}

/// Everything a match needs except the sessions.
pub(super) struct Fixture {
    /// The content.
    pub(super) content: ContentPack,
    /// The static world.
    pub(super) world: MissionAreaWorld,
    /// The state at tick 0.
    pub(super) initial: MatchState,
}

/// A two-client match on `world_1`.
pub(super) fn fixture() -> Fixture {
    team_fixture(2)
}

/// Builds a balanced lobby roster.
pub(super) fn team_fixture(count: u8) -> Fixture {
    let content = content();
    let map = &content.maps["world_1"];
    let world = MissionAreaWorld::new(map.mission_area);
    let config = MatchConfig {
        map_id: "world_1".to_owned(),
        settings: MatchSettings {
            turn_time_ms: 15_000,
            players_per_client: 1,
            wind_enabled: true,
            mission_type: 1,
        },
        seed: [2, 3],
    };
    let clients: Vec<ClientSetup> = (0..count)
        .map(|id| ClientSetup {
            id,
            team: 1 + u8::from(id >= count / 2),
            is_admin: id == 0,
            base_attributes: Attributes::DEFAULT,
            bot_def: "Bot01Shape".to_owned(),
            items: vec!["SingleCannon".to_owned()],
            cpu: None,
        })
        .collect();
    let (initial, _) = start_match(&content, &world, &config, &clients).unwrap();

    Fixture {
        content,
        world,
        initial,
    }
}

impl Fixture {
    /// The environment the sessions simulate in.
    pub(super) fn env(&self) -> Env<'_> {
        Env {
            content: &self.content,
            world: &self.world,
            projectiles: &FLIGHT,
        }
    }
}

/// The local player's input: hold the trigger for ten ticks out of forty while it is this client's active turn
/// (read from the speculative state, as the shell reads the snapshot), and move the stick on a slow pattern.
pub(super) fn sample(client: u8, state: &MatchState, equip: bool) -> ClientInput {
    let mine = turn_client_id(state) == Some(client) && state.turn.phase == TurnPhase::Active;
    let next = state.tick + 1;

    ClientInput {
        client_id: client,
        axes: [
            f32::from(u8::try_from(next / 7 % 3).unwrap()) - 1.0,
            0.0,
            0.0,
        ],
        yaw: 0.0,
        pitch: 0.0,
        fire: mine && next % 40 < 10,
        jump: false,
        first_person: false,
        free_look: false,
        equip_slot: (equip && next.is_multiple_of(53)).then_some(1),
    }
}

/// A link: latency, jitter, loss and reordering, from a fixed seed.
pub(super) struct Wire {
    /// `(deliver at, to peer, bytes)`.
    queue: Vec<(u32, usize, Vec<u8>)>,
    /// A xorshift state.
    rng: u64,
    /// One-way base latency, ms.
    base: u32,
    /// Extra uniform jitter, ms.
    jitter: u32,
    /// Loss per thousand.
    loss: u32,
}

impl Wire {
    /// A link with the given profile.
    pub(super) fn new(base: u32, jitter: u32, loss: u32) -> Self {
        Self {
            queue: Vec::new(),
            rng: 0x9e37_79b9_7f4a_7c15,
            base,
            jitter,
            loss,
        }
    }

    /// The next pseudo-random number.
    fn next(&mut self) -> u64 {
        self.rng ^= self.rng << 13;
        self.rng ^= self.rng >> 7;
        self.rng ^= self.rng << 17;
        self.rng
    }

    /// Puts `bytes` on the link toward peer `to`.
    pub(super) fn send(&mut self, now: u32, to: usize, bytes: Vec<u8>) {
        if u32::try_from(self.next() % 1000).unwrap() < self.loss {
            return;
        }
        let extra = u32::try_from(self.next() % u64::from(self.jitter + 1)).unwrap();

        self.queue.push((now + self.base + extra, to, bytes));
    }

    /// Takes what is due at `now`, oldest arrival first.
    pub(super) fn due(&mut self, now: u32) -> Vec<(usize, Vec<u8>)> {
        let (ready, rest): (Vec<_>, Vec<_>) = self.queue.drain(..).partition(|(at, ..)| *at <= now);

        self.queue = rest;
        let mut ready = ready;

        ready.sort_by_key(|(at, ..)| *at);
        ready
            .into_iter()
            .map(|(_, to, bytes)| (to, bytes))
            .collect()
    }
}

/// What a run produced.
pub(super) struct Run {
    /// The two sessions.
    pub(super) peers: [NetSession; 2],
}

/// Runs two peers to `target` ticks over `wire`, each peer's clock starting `phase` ms after the first, and lets
/// them settle on the same confirmed tick. `hitch` freezes peer 0's simulation (not its link) between two times.
fn run(fixture: &Fixture, wire: &mut Wire, target: u32, phase: [u32; 2], equip: bool) -> Run {
    run_with(fixture, wire, target, phase, &mut |_, client, state| {
        sample(client, state, equip)
    })
}

/// Like [`run`], with the local input of each peer (its index, client id and state) from `sampler`. Every peer
/// records a replay from the start (T-134).
pub(super) fn run_with(
    fixture: &Fixture,
    wire: &mut Wire,
    target: u32,
    phase: [u32; 2],
    sampler: &mut dyn FnMut(usize, u8, &MatchState) -> ClientInput,
) -> Run {
    run_with_setup(fixture, wire, target, phase, sampler, &mut |_, _| {})
}

/// Like [`run_with`], and `setup` gets each peer (its index and session) once its recording started, before the
/// first tick: to restart the recording with another header or set its signer (T-526).
pub(super) fn run_with_setup(
    fixture: &Fixture,
    wire: &mut Wire,
    target: u32,
    phase: [u32; 2],
    sampler: &mut dyn FnMut(usize, u8, &MatchState) -> ClientInput,
    setup: &mut dyn FnMut(usize, &mut NetSession),
) -> Run {
    let mut peers = [
        NetSession::new(&fixture.initial, 0, TICK_MS).unwrap(),
        NetSession::new(&fixture.initial, 1, TICK_MS).unwrap(),
    ];
    let env = fixture.env();
    let mut next_due = phase;
    let mut pending = [0_u32; 2];
    let mut now = 0_u32;

    for peer in &mut peers {
        peer.set_limit(Some(target));
        peer.start_recording(
            super::replay_tests::header(),
            super::replay::ReplayLimits {
                max_ticks: target,
                max_runs: usize::try_from(target).unwrap(),
            },
        )
        .unwrap();
    }
    for (index, peer) in peers.iter_mut().enumerate() {
        setup(index, peer);
    }
    while now
        < target
            .saturating_mul(TICK_MS)
            .saturating_mul(2)
            .max(600_000)
    {
        for index in 0..2 {
            while now >= next_due[index] {
                pending[index] += 1;
                next_due[index] += TICK_MS;
            }
            pending[index] = pending[index].min(10);
        }
        for (to, bytes) in wire.due(now) {
            let message = decode_message(&bytes).unwrap();

            peers[to].receive(&env, now, &message).unwrap();
        }
        for index in 0..2 {
            while pending[index] > 0 {
                let input = sampler(index, peers[index].local(), peers[index].state());

                match peers[index].step(&env, now, input).unwrap() {
                    StepOutcome::Advanced => pending[index] -= 1,
                    StepOutcome::Stalled(Stall::Limit) => {
                        pending[index] = 0;
                    }
                    StepOutcome::Stalled(Stall::Window) => break,
                }
                if let Some(message) = peers[index].outgoing(now) {
                    wire.send(now, 1 - index, encode_message(&message).unwrap());
                }
            }
            if let Some(message) = peers[index].outgoing(now) {
                wire.send(now, 1 - index, encode_message(&message).unwrap());
            }
        }
        now += 1;
        if peers.iter().all(|peer| peer.confirmed_tick() == target) {
            break;
        }
    }
    Run { peers }
}

/// The hash of every tick of the confirmed inputs run straight through the plain tick function.
fn reference(fixture: &Fixture, session: &NetSession) -> Vec<(u32, u64)> {
    let mut state = fixture.initial.clone();

    session
        .confirmed_log
        .iter()
        .map(|inputs| {
            let _ = tick_with(
                &fixture.content,
                &mut state,
                inputs,
                &fixture.world,
                &FLIGHT,
            )
            .unwrap();

            (inputs.tick, state_hash(&state))
        })
        .collect()
}

/// Both peers confirmed every tick `1..=target`, with equal hashes, equal to the straight replay.
fn assert_agree(fixture: &Fixture, run: &Run, target: u32) {
    let [a, b] = &run.peers;

    assert_eq!(
        a.confirmed_tick(),
        target,
        "peer 0 settled at {}",
        a.confirmed_tick()
    );
    assert_eq!(
        b.confirmed_tick(),
        target,
        "peer 1 settled at {}",
        b.confirmed_tick()
    );
    assert_eq!(a.hashes().len(), usize::try_from(target).unwrap());
    assert_eq!(a.hashes(), b.hashes(), "confirmed hashes differ");
    assert_eq!(
        a.hashes(),
        reference(fixture, a).as_slice(),
        "peer 0 differs from the straight replay"
    );
    assert_eq!(
        b.confirmed_log, a.confirmed_log,
        "the peers confirmed different inputs"
    );
    assert_eq!(a.desync(), None);
    assert_eq!(b.desync(), None);
    for (index, (tick, _)) in a.hashes().iter().enumerate() {
        assert_eq!(
            usize::try_from(*tick).unwrap(),
            index + 1,
            "gap in the hash log"
        );
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A message survives the encoder and decoder, and the decoder refuses damaged or foreign bytes.
fn messages_round_trip_and_garbage_is_refused() {
    let message = NetMessage {
        seq: 7,
        sent: 123_456,
        echo: Some(Echo {
            sent: 120_000,
            hold: 4,
        }),
        delay: 2,
        rise: 1,
        fall: 2,
        ack: 99,
        hashes: vec![(30, u64::MAX), (60, 0x0123_4567_89ab_cdef)],
        frames: (100..103)
            .map(|tick| botzin_game_schema::input::TickInputs {
                tick,
                inputs: vec![ClientInput {
                    client_id: 1,
                    axes: [1.0, -0.5, 0.0],
                    yaw: 0.25,
                    pitch: -0.125,
                    fire: tick % 2 == 0,
                    jump: false,
                    first_person: false,
                    free_look: false,
                    equip_slot: (tick == 101).then_some(2),
                }],
            })
            .collect(),
        commands: Vec::new(),
    };
    let bytes = encode_message(&message).unwrap();

    assert_eq!(decode_message(&bytes).unwrap(), message);
    assert!(decode_message(&[]).is_err());
    assert!(decode_message(&bytes[..bytes.len() - 3]).is_err());
    assert!(decode_message(&[0x81, 0xa1, b'x', 0x01]).is_err());
    let mut changed = bytes.clone();

    changed.push(0);
    assert!(decode_message(&changed).is_err(), "trailing bytes");
    let without_echo = NetMessage {
        echo: None,
        frames: Vec::new(),
        hashes: Vec::new(),
        ..message
    };

    assert_eq!(
        decode_message(&encode_message(&without_echo).unwrap()).unwrap(),
        without_echo
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// With no messages at all a peer runs exactly `WINDOW` ticks ahead of the confirmed one, then stalls instead of
/// dropping inputs (ADR 0006), and runs again when the other peer's inputs arrive.
fn a_peer_stalls_when_the_window_is_full_and_resumes() {
    let fixture = fixture();
    let env = fixture.env();
    let mut a = NetSession::new(&fixture.initial, 0, TICK_MS).unwrap();
    let mut b = NetSession::new(&fixture.initial, 1, TICK_MS).unwrap();

    for tick in 1..=WINDOW {
        let input = sample(0, a.state(), false);

        assert_eq!(
            a.step(&env, tick * TICK_MS, input).unwrap(),
            StepOutcome::Advanced
        );
    }
    let input = sample(0, a.state(), false);

    assert_eq!(
        a.step(&env, 9 * TICK_MS, input).unwrap(),
        StepOutcome::Stalled(Stall::Window)
    );
    assert_eq!(a.state().tick, WINDOW);
    assert_eq!(a.confirmed_tick(), 0);
    assert_eq!(a.stats().stalls, 1);
    assert_eq!(a.stats().predicted, WINDOW);
    // The other peer runs the same ticks; its message confirms them and the stalled peer moves again.
    for tick in 1..=WINDOW {
        let input = sample(1, b.state(), false);

        assert_eq!(
            b.step(&env, tick * TICK_MS, input).unwrap(),
            StepOutcome::Advanced
        );
    }
    let message = b.outgoing(300).unwrap();

    a.receive(
        &env,
        300,
        &decode_message(&encode_message(&message).unwrap()).unwrap(),
    )
    .unwrap();
    assert_eq!(a.confirmed_tick(), WINDOW);
    let input = sample(0, a.state(), false);

    assert_eq!(a.step(&env, 310, input).unwrap(), StepOutcome::Advanced);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A late input that differs from the prediction rolls the state back to the first tick it changes and
/// re-simulates; the result equals a run that had the input in time.
fn a_late_input_rolls_back_and_re_simulates_to_the_same_state() {
    let fixture = fixture();
    let env = fixture.env();
    let mut a = NetSession::new(&fixture.initial, 0, TICK_MS).unwrap();
    let mut b = NetSession::new(&fixture.initial, 1, TICK_MS).unwrap();
    let mut straight = fixture.initial.clone();

    // Peer 1 holds the trigger from tick 3 to 5 in the real stream; peer 0 predicts "not held" for 6 ticks.
    let remote = |tick: u32| ClientInput {
        client_id: 1,
        axes: [0.0; 3],
        yaw: 0.0,
        pitch: 0.0,
        fire: (3..=5).contains(&tick),
        jump: false,
        first_person: false,
        free_look: false,
        equip_slot: None,
    };

    for tick in 1..=6_u32 {
        let neutral = ClientInput {
            client_id: 0,
            axes: [0.0; 3],
            yaw: 0.0,
            pitch: 0.0,
            fire: false,
            jump: false,
            first_person: false,
            free_look: false,
            equip_slot: None,
        };

        assert_eq!(a.step(&env, tick, neutral).unwrap(), StepOutcome::Advanced);
        assert_eq!(
            b.step(&env, tick, remote(tick)).unwrap(),
            StepOutcome::Advanced
        );
    }
    assert_eq!(a.stats().rollbacks, 0);
    let message = b.outgoing(1_000).unwrap();

    assert_eq!(message.frames.len(), 6);
    a.receive(&env, 1_000, &message).unwrap();
    assert_eq!(a.stats().rollbacks, 1);
    assert_eq!(
        a.stats().max_depth,
        4,
        "ticks 3..=6 differ from the prediction"
    );
    assert_eq!(a.confirmed_tick(), 6);
    for tick in 1..=6_u32 {
        let neutral = ClientInput {
            client_id: 0,
            axes: [0.0; 3],
            yaw: 0.0,
            pitch: 0.0,
            fire: false,
            jump: false,
            first_person: false,
            free_look: false,
            equip_slot: None,
        };
        let inputs = botzin_game_schema::input::TickInputs {
            tick,
            inputs: vec![neutral, remote(tick)],
        };
        let _ = tick_with(
            &fixture.content,
            &mut straight,
            &inputs,
            &fixture.world,
            &FLIGHT,
        )
        .unwrap();
    }
    assert_eq!(a.state(), &straight);
    assert_eq!(state_hash(a.state()), state_hash(&straight));
    assert_eq!(a.hashes().last().unwrap().1, state_hash(&straight));
    // The interpolation source is the state one tick earlier on the corrected timeline.
    assert_eq!(a.prev().tick, 5);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Prediction repeats the held state but never an edge action: an equip request is not duplicated.
fn prediction_repeats_the_held_state_without_edges() {
    let fixture = fixture();
    let env = fixture.env();
    let mut a = NetSession::new(&fixture.initial, 0, TICK_MS).unwrap();
    let mut b = NetSession::new(&fixture.initial, 1, TICK_MS).unwrap();
    let neutral = |client: u8, equip: Option<u8>| ClientInput {
        client_id: client,
        axes: [1.0, 0.0, 0.0],
        yaw: 0.0,
        pitch: 0.0,
        fire: true,
        jump: false,
        first_person: false,
        free_look: false,
        equip_slot: equip,
    };

    assert_eq!(
        b.step(&env, 1, neutral(1, Some(3))).unwrap(),
        StepOutcome::Advanced
    );
    assert_eq!(
        b.step(&env, 2, neutral(1, None)).unwrap(),
        StepOutcome::Advanced
    );
    a.receive(&env, 5, &b.outgoing(5).unwrap()).unwrap();
    assert_eq!(
        a.step(&env, 6, neutral(0, None)).unwrap(),
        StepOutcome::Advanced
    );
    assert_eq!(
        a.step(&env, 7, neutral(0, None)).unwrap(),
        StepOutcome::Advanced
    );
    assert_eq!(
        a.step(&env, 8, neutral(0, None)).unwrap(),
        StepOutcome::Advanced
    );
    let predicted = a.desired(3)[1];

    assert!(predicted.fire && predicted.axes.iter().eq([1.0, 0.0, 0.0].iter()));
    assert_eq!(
        predicted.equip_slot, None,
        "a prediction carries no edge action"
    );
}

/// The link profiles the agreement test runs.
const PROFILES: [(&str, u32, u32, u32, [u32; 2]); 5] = [
    ("lan", 1, 1, 0, [0, 0]),
    ("one tick", 32, 8, 0, [0, 11]),
    ("three ticks and jitter", 96, 60, 0, [0, 17]),
    ("loss", 40, 30, 80, [5, 0]),
    ("skewed start", 20, 10, 20, [0, 700]),
];

/// A room of two people (clients 0 and 1, one per team) and three CPU seats, two of them on team 1 (ADR 0061; owner,
/// 2026-11-30: several CPUs per team).
fn cpu_fixture() -> Fixture {
    use botzin_game_schema::state::CpuDifficulty;

    let content = content();
    let map = &content.maps["world_1"];
    let world = MissionAreaWorld::new(map.mission_area);
    let config = MatchConfig {
        map_id: "world_1".to_owned(),
        settings: MatchSettings {
            turn_time_ms: 15_000,
            players_per_client: 1,
            wind_enabled: true,
            mission_type: 1,
        },
        seed: [4, 5],
    };
    let seats = [
        (1, None),
        (2, None),
        (1, Some(CpuDifficulty::Pro)),
        (1, Some(CpuDifficulty::Novice)),
        (2, Some(CpuDifficulty::Advanced)),
    ];
    let clients: Vec<ClientSetup> = seats
        .iter()
        .zip(0_u8..)
        .map(|((team, cpu), id)| ClientSetup {
            id,
            team: *team,
            is_admin: id == 0,
            base_attributes: Attributes::DEFAULT,
            bot_def: "Bot01Shape".to_owned(),
            items: vec!["SingleCannon".to_owned()],
            cpu: *cpu,
        })
        .collect();
    let (initial, _) = start_match(&content, &world, &config, &clients).unwrap();

    Fixture {
        content,
        world,
        initial,
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// ADR 0061 (`docs/specs/game/cpu-players.md`, "Seat" and "Determinism"): two peers with CPU seats over a bad link
/// confirm every tick with equal hashes, equal to a straight replay of the people's confirmed inputs. The session
/// never sends, waits for or predicts a CPU seat: no CPU input is confirmed or exchanged, yet the CPUs play.
fn peers_with_cpu_seats_agree_and_never_exchange_their_inputs() {
    let fixture = cpu_fixture();
    let target = 2400;
    let mut wire = Wire::new(64, 40, 30);
    let run = run(&fixture, &mut wire, target, [0, 150], false);

    assert_agree(&fixture, &run, target);
    let [a, b] = &run.peers;

    for confirmed in &a.confirmed_log {
        assert!(
            confirmed.inputs.iter().all(|input| input.client_id < 2),
            "a CPU seat's input was confirmed at tick {}",
            confirmed.tick
        );
    }
    assert!(
        a.stats().rollbacks + b.stats().rollbacks > 0,
        "no rollback happened"
    );
    assert!(
        a.state().cpus.iter().any(|cpu| cpu.draws > 0),
        "no CPU settled a shot"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Under latency, jitter, reordering, loss and a late start, both peers confirm every tick with equal hashes,
/// equal to a straight replay of the confirmed inputs, and rollbacks really happen.
fn peers_agree_on_every_confirmed_tick_over_a_bad_link() {
    let fixture = fixture();

    for (name, base, jitter, loss, phase) in PROFILES {
        let target = 900;
        let mut wire = Wire::new(base, jitter, loss);
        let run = run(&fixture, &mut wire, target, phase, true);

        assert_agree(&fixture, &run, target);
        let [a, b] = &run.peers;

        assert!(
            a.stats().predicted + b.stats().predicted > 0,
            "{name}: nothing was predicted"
        );
        if base >= 32 {
            assert!(
                a.stats().rollbacks + b.stats().rollbacks > 0,
                "{name}: no rollback happened"
            );
        }
        assert!(
            a.stats().max_depth <= WINDOW && b.stats().max_depth <= WINDOW,
            "{name}"
        );
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A match that plays through shots and turn changes keeps agreeing: the confirmed events are the same on both
/// peers and arrive in tick order.
fn confirmed_events_match_on_both_peers() {
    let fixture = fixture();
    let mut wire = Wire::new(50, 20, 0);
    let mut run = run(&fixture, &mut wire, 1_200, [0, 3], false);
    let [a, b] = &mut run.peers;
    let events_a = a.take_events();
    let events_b = b.take_events();

    assert_ne!(events_a.len(), 0);
    assert_eq!(events_a, events_b);
    assert!(events_a.windows(2).all(|pair| pair[0].tick <= pair[1].tick));
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A healthy link keeps the delay at zero for the whole match (INV-NET-005); a degraded one raises it inside
/// `0..=D_MAX`; both still agree on every hash.
fn delay_stays_zero_on_a_healthy_link_and_rises_on_a_slow_one() {
    let fixture = fixture();
    let mut healthy = Wire::new(22, 6, 0);
    let run_healthy = run(&fixture, &mut healthy, 1_500, [0, 4], false);

    assert_agree(&fixture, &run_healthy, 1_500);
    for peer in &run_healthy.peers {
        assert_eq!(peer.stats().max_delay, 0, "healthy link changed the delay");
        assert_eq!(peer.stats().delay_changes, 0);
    }
    let mut slow = Wire::new(75, 30, 0);
    let run_slow = run(&fixture, &mut slow, 1_500, [0, 4], false);

    assert_agree(&fixture, &run_slow, 1_500);
    for peer in &run_slow.peers {
        assert!(
            (1..=D_MAX).contains(&peer.stats().max_delay),
            "150 ms RTT should raise the delay, got {}",
            peer.stats().max_delay
        );
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Delay changes keep the sender's stream gapless (exactly one stamp per tick) and lose no press: a rise fills
/// the skipped tick with held state only, a fall merges the sample into the next stamp (ADR 0010, rule 4).
#[expect(
    clippy::too_many_lines,
    reason = "one scripted scenario with its inline messages"
)]
fn delay_changes_keep_one_stamp_per_tick_and_lose_no_press() {
    let fixture = fixture();
    let env = fixture.env();
    let mut a = NetSession::new(&fixture.initial, 0, TICK_MS).unwrap();
    let plan: [(u32, u8); 4] = [(10, 2), (40, 3), (70, 1), (100, 0)];
    let presses: Vec<u32> = (1..=140_u32).filter(|tick| tick % 9 == 0).collect();
    let mut stalled = 0_u32;

    for tick in 1..=140_u32 {
        if let Some((_, delay)) = plan.iter().find(|(at, _)| *at == tick) {
            a.controller_mut().pin(*delay);
        }
        let held = ClientInput {
            client_id: 0,
            axes: [1.0, 0.0, 0.0],
            yaw: 0.5,
            pitch: 0.0,
            fire: true,
            jump: false,
            first_person: false,
            free_look: false,
            equip_slot: presses
                .contains(&tick)
                .then_some(u8::try_from(tick).unwrap()),
        };

        match a.step(&env, tick, held).unwrap() {
            StepOutcome::Advanced => {}
            StepOutcome::Stalled(_) => {
                stalled += 1;
                // Keep the window open: confirm with the other peer's neutral inputs, as a healthy peer would.
                let silent = (0..=a.state().tick + 6)
                    .map(|tick| botzin_game_schema::input::TickInputs {
                        tick,
                        inputs: vec![ClientInput {
                            client_id: 1,
                            axes: [0.0; 3],
                            yaw: 0.0,
                            pitch: 0.0,
                            fire: false,
                            jump: false,
                            first_person: false,
                            free_look: false,
                            equip_slot: None,
                        }],
                    })
                    .filter(|frame| frame.tick > a.confirmed_tick())
                    .collect();
                let message = NetMessage {
                    seq: tick,
                    sent: tick,
                    echo: None,
                    delay: 0,
                    rise: 0,
                    fall: 0,
                    ack: 0,
                    hashes: Vec::new(),
                    frames: silent,
                    commands: Vec::new(),
                };

                a.receive(&env, tick, &message).unwrap();
                assert_eq!(a.step(&env, tick, held).unwrap(), StepOutcome::Advanced);
            }
        }
        // The other peer, always on time and idle, confirms what a has run.
        let reply = NetMessage {
            seq: tick,
            sent: tick,
            echo: None,
            delay: 0,
            rise: 0,
            fall: 0,
            ack: 0,
            hashes: Vec::new(),
            frames: vec![botzin_game_schema::input::TickInputs {
                tick,
                inputs: vec![ClientInput {
                    client_id: 1,
                    axes: [0.0; 3],
                    yaw: 0.0,
                    pitch: 0.0,
                    fire: false,
                    jump: false,
                    first_person: false,
                    free_look: false,
                    equip_slot: None,
                }],
            }],
            commands: Vec::new(),
        };

        a.receive(&env, tick, &reply).unwrap();
    }
    assert_eq!(stalled, 0);
    let ticks: Vec<u32> = a.stamp_log.iter().map(|(tick, _)| *tick).collect();

    assert!(
        ticks
            .iter()
            .enumerate()
            .all(|(index, tick)| usize::try_from(*tick).unwrap() == index + 1),
        "stamps are not one per tick, in order: {ticks:?}"
    );
    assert_eq!(a.delay(), 0);
    // Every press shows up in some stamp (merged ones may share a stamp, never vanish).
    for press in presses {
        let tag = u8::try_from(press).unwrap();

        assert!(
            a.stamp_log
                .iter()
                .any(|(_, input)| input.equip_slot == Some(tag)),
            "press {press} was lost"
        );
    }
    // A filler is a copy of the held state with no edge and no look delta.
    let fillers = a
        .stamp_log
        .iter()
        .filter(|(_, input)| input.yaw == 0.0)
        .count();

    assert!(
        fillers >= 3,
        "expected the fills of three rises, got {fillers}"
    );
    assert_eq!(a.stats().max_delay, 3);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A peer that leaves is neutral from then on; the other keeps running and confirming, and a prediction that
/// differs from neutral is rolled back.
fn a_departed_peer_is_neutral_and_the_match_goes_on() {
    let fixture = fixture();
    let env = fixture.env();
    let mut a = NetSession::new(&fixture.initial, 0, TICK_MS).unwrap();
    let held = ClientInput {
        client_id: 1,
        axes: [1.0, 0.0, 0.0],
        yaw: 0.0,
        pitch: 0.0,
        fire: true,
        jump: false,
        first_person: false,
        free_look: false,
        equip_slot: None,
    };
    let mut b = NetSession::new(&fixture.initial, 1, TICK_MS).unwrap();

    let _ = b.step(&env, 1, held).unwrap();
    a.receive(&env, 2, &b.outgoing(2).unwrap()).unwrap();
    let mine = sample(0, a.state(), false);

    for tick in 1..=6_u32 {
        let _ = a.step(&env, tick, mine).unwrap();
    }
    assert_eq!(a.confirmed_tick(), 1);
    a.peer_left(&env).unwrap();
    assert_eq!(a.confirmed_tick(), 6);
    assert!(
        a.stats().rollbacks >= 1,
        "the predicted held trigger differs from neutral"
    );
    for _ in 0..40 {
        let input = sample(0, a.state(), false);

        assert_eq!(a.step(&env, 100, input).unwrap(), StepOutcome::Advanced);
    }
    assert_eq!(a.confirmed_tick(), a.state().tick);
}

/// The controller tests start the monotonic clock here, so round-trip arithmetic never goes below zero.
const CLOCK_START: u32 = 100_000;

/// Builds a message from a peer with a measured round trip and jitter, for the controller tests.
fn heard(seq: u32, sent: u32, echo: Option<Echo>, rise: u8, fall: u8) -> NetMessage {
    NetMessage {
        seq,
        sent,
        echo,
        delay: 0,
        rise,
        fall,
        ack: 0,
        hashes: Vec::new(),
        frames: Vec::new(),
        commands: Vec::new(),
    }
}

/// Feeds a controller `evaluations` evaluations of a link with `rtt` ms round trip, `loss` per thousand lost
/// messages and no jitter; returns the delays after each.
fn drive_controller(
    controller: &mut DelayController,
    rtt: u32,
    loss: u32,
    from_tick: u32,
    evaluations: u32,
) -> Vec<u8> {
    let mut delays = Vec::new();
    let mut seq = from_tick;

    for step in 1..=evaluations {
        let tick = from_tick + step * 16;
        let now = CLOCK_START + tick * TICK_MS;

        // Sixteen messages per evaluation, one per tick, every `loss`-th one dropped.
        for local in 0..16 {
            seq += 1;
            if loss > 0 && seq.is_multiple_of(1000 / loss) {
                continue;
            }
            let sent = now - 16 * TICK_MS + local * TICK_MS;

            controller.on_message(
                1,
                sent + rtt / 2,
                &heard(
                    seq,
                    sent,
                    Some(Echo {
                        sent: sent + rtt / 2 - rtt,
                        hold: 0,
                    }),
                    0,
                    0,
                ),
            );
        }
        controller.evaluate(now, tick);
        delays.push(controller.delay());
    }
    delays
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// ADR 0010 rules, one by one: healthy stays zero; a 150 ms round trip rises by one at a time and at most once
/// per 32 ticks; it never falls while the link stays degraded; it falls after about ten calm evaluations.
fn the_controller_follows_the_rules_of_adr_0010() {
    let mut healthy = DelayController::new(TICK_MS);

    assert!(
        drive_controller(&mut healthy, 50, 0, 0, 60)
            .iter()
            .all(|delay| *delay == 0)
    );
    // A steady 128 ms round trip with no jitter is exactly the prediction budget: rollback absorbs it.
    let mut budget = DelayController::new(TICK_MS);

    assert!(
        drive_controller(&mut budget, 128, 0, 0, 60)
            .iter()
            .all(|delay| *delay == 0),
        "128 ms is inside the budget"
    );

    let mut slow = DelayController::new(TICK_MS);
    let trail = drive_controller(&mut slow, 150, 0, 0, 40);

    assert_eq!(
        trail.first(),
        Some(&0),
        "no rise at the first evaluation (two are needed)"
    );
    assert!(
        trail.windows(2).all(|pair| pair[1].abs_diff(pair[0]) <= 1),
        "{trail:?}"
    );
    assert!(
        trail.windows(2).all(|pair| pair[1] >= pair[0]),
        "fell while degraded: {trail:?}"
    );
    assert!(matches!(trail.last(), Some(1..=3)), "{trail:?}");
    let degraded_end = 40 * 16;
    let recovery = drive_controller(&mut slow, 40, 0, degraded_end, 30);

    assert!(
        recovery.iter().take(9).all(|delay| *delay == trail[39]),
        "fell sooner than ten calm evaluations: {recovery:?}"
    );
    assert_eq!(
        recovery.last(),
        Some(&0),
        "did not return to zero: {recovery:?}"
    );
    assert!(recovery.windows(2).all(|pair| pair[1] <= pair[0]));

    let mut lossy = DelayController::new(TICK_MS);
    let lossy_trail = drive_controller(&mut lossy, 100, 80, 0, 60);

    assert!(
        matches!(lossy_trail.last(), Some(1..=3)),
        "loss should raise the delay: {lossy_trail:?}"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A stall counts as pressure only when the link is not healthy (rule 3): on a healthy link nothing rises.
fn a_stall_on_a_healthy_link_raises_nothing_but_on_a_bad_one_it_rises_at_once() {
    let mut healthy = DelayController::new(TICK_MS);

    for step in 1..=20_u32 {
        healthy.note_stall();
        healthy.note_rollback(8);
        healthy.evaluate(CLOCK_START + step * 512, step * 16);
    }
    assert_eq!(healthy.delay(), 0);

    let mut bad = DelayController::new(TICK_MS);
    let _ = drive_controller(&mut bad, 40, 0, 0, 1);
    let before = bad.delay();

    // Make the link unhealthy (fall target 1) but not past the rise target, then stall: rises at the next evaluation.
    for step in 1..=16_u32 {
        let sent = CLOCK_START + 1_000 + step * 32;

        // One way 56 ms, round trip 112 ms: E = 56 ms, so rise target 0 and fall target 1.
        bad.on_message(
            1,
            sent + 56,
            &heard(
                500 + step,
                sent,
                Some(Echo {
                    sent: sent - 56,
                    hold: 0,
                }),
                0,
                0,
            ),
        );
    }
    assert_eq!(before, 0);
    bad.note_stall();
    bad.evaluate(CLOCK_START + 1_700, 64);
    assert_eq!(
        bad.delay(),
        1,
        "a stall on a link whose fall target is 1 raises at once"
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The session also accepts the other peer's advertised targets: the larger rise target wins.
fn advertised_targets_take_the_maximum() {
    let mut controller = DelayController::new(TICK_MS);
    let _ = drive_controller(&mut controller, 40, 0, 0, 1);

    for step in 1..=4_u32 {
        let tick = 16 + step * 16;

        for local in 0..16_u32 {
            controller.on_message(
                1,
                CLOCK_START + tick * TICK_MS + local,
                &heard(1000 + step * 16 + local, tick * TICK_MS, None, 3, 3),
            );
        }
        controller.evaluate(CLOCK_START + tick * TICK_MS, tick);
    }
    assert!(
        controller.delay() >= 1,
        "a peer asking for 3 pulls this one up"
    );
}

/// Two clients on opposite teams, `Bot01Shape` with `SingleCannon`.
pub(super) const SETUP: &str = r#"{"mapId":"world_1","seed":[1,2],"settings":{"turnTimeMs":15000,"playersPerClient":1,"windEnabled":true},"clients":[{"id":0,"team":1,"isAdmin":true,"botDef":"Bot01Shape","items":["SingleCannon"]},{"id":1,"team":2,"isAdmin":false,"botDef":"Bot01Shape","items":["SingleCannon"]}]}"#;

/// A flat `.ter` v3 file: every height 0, one material.
pub(super) fn flat_terrain() -> Vec<u8> {
    let mut bytes = vec![3];

    bytes.extend(std::iter::repeat_n(0_u8, botzin_terrain::CELLS * 2));
    bytes.extend(std::iter::repeat_n(0x80, botzin_terrain::CELLS));
    bytes.extend_from_slice(&[3, b'r', b'o', b'c', 0, 0, 0, 0, 0, 0, 0]);
    bytes.extend(std::iter::repeat_n(255, botzin_terrain::CELLS));
    bytes.extend_from_slice(&[0; 8]);
    bytes
}

/// The local player's neutral input as the shell would encode it for the next tick.
pub(super) fn encoded_sample(client: u8, tick: u32, fire: bool) -> Vec<u8> {
    botzin_input_codec::encode_tick_inputs(&botzin_game_schema::input::TickInputs {
        tick,
        inputs: vec![ClientInput {
            client_id: client,
            axes: [0.0; 3],
            yaw: 0.0,
            pitch: 0.0,
            fire,
            jump: false,
            first_person: false,
            free_look: false,
            equip_slot: None,
        }],
    })
    .unwrap()
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Two sessions through the safe `Session` API, a link of two ticks each way: the shell's call pattern
/// (step, outgoing, receive) keeps both on the same confirmed hashes, and the failure codes are the documented ones.
fn two_sessions_play_through_the_ffi_surface() {
    use crate::ffi::Session;

    let terrain = flat_terrain();
    let mut peers = [
        Session::create_net(CONTENT.as_bytes(), &terrain, SETUP.as_bytes(), 0),
        Session::create_net(CONTENT.as_bytes(), &terrain, SETUP.as_bytes(), 1),
    ];
    let mut in_flight: Vec<(u32, usize, Vec<u8>)> = Vec::new();

    assert!(peers.iter().all(|peer| peer.error() == 0));
    assert_eq!(
        peers[0].step(&[]),
        12,
        "the local-match step refuses a rollback session"
    );
    for round in 0..400_u32 {
        let now = round * TICK_MS;

        for (at, to, bytes) in std::mem::take(&mut in_flight) {
            if at <= now {
                assert_eq!(peers[to].net_receive(now, &bytes), 0);
            } else {
                in_flight.push((at, to, bytes));
            }
        }
        for (index, peer) in peers.iter_mut().enumerate() {
            let local = u8::try_from(index).unwrap();
            let tick = peer.state().unwrap().tick + 1;
            let code = peer.net_step(now, &encoded_sample(local, tick, tick % 90 < 12));

            assert!(code == 0 || code == 10, "unexpected code {code}");
            assert_eq!(peer.net_outgoing(now), 0);
            let bytes = peer.outgoing_bytes().to_vec();

            if !bytes.is_empty() {
                in_flight.push((now + 2 * TICK_MS, 1 - index, bytes));
            }
        }
    }
    assert_eq!(
        peers[0].net_receive(0, &[1, 2, 3]),
        11,
        "garbage is refused, not applied"
    );
    let stats = peers[0].net_stats().to_vec();

    assert_eq!(stats.len(), 13);
    let [first, second] = &mut peers;
    let hashes_a = first.net_hashes(0).to_vec();
    let hashes_b = second.net_hashes(0).to_vec();
    let common = hashes_a.len().min(hashes_b.len());

    assert!(common > 300, "only {common} hash words");
    assert_eq!(hashes_a.get(..common), hashes_b.get(..common));
    assert_eq!(stats[12], 0, "no desync");
    assert!(first.net().unwrap().confirmed_tick() > 100);
    assert_eq!(
        Session::create_net(CONTENT.as_bytes(), &terrain, SETUP.as_bytes(), 7).error(),
        13
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[expect(
    unsafe_code,
    reason = "the test drives the unsafe C ABI the way the shell does"
)]
/// The `botzin_net_*` exports themselves: creation with a local client id, a step, the prepared message read
/// through its pointer, the counters and hashes read as words, and the handle released.
fn the_net_c_abi_round_trips() {
    use crate::ffi::{
        botzin_net_create, botzin_net_hashes, botzin_net_outgoing, botzin_net_outgoing_len,
        botzin_net_outgoing_ptr, botzin_net_receive, botzin_net_set_limit, botzin_net_stats,
        botzin_net_step, botzin_net_words_ptr, botzin_sim_alloc, botzin_sim_dealloc,
        botzin_sim_error, botzin_sim_free, botzin_sim_tick,
    };

    let terrain = flat_terrain();
    let copy = |bytes: &[u8]| {
        let buffer = botzin_sim_alloc(bytes.len());

        // SAFETY: `buffer` has `bytes.len()` bytes from `botzin_sim_alloc`.
        unsafe { core::ptr::copy_nonoverlapping(bytes.as_ptr(), buffer, bytes.len()) };
        buffer
    };
    let content = copy(CONTENT.as_bytes());
    let ter = copy(&terrain);
    let setup = copy(SETUP.as_bytes());
    let create = |local: u32| {
        // SAFETY: each pointer addresses its length of initialised bytes.
        unsafe {
            botzin_net_create(
                content,
                CONTENT.len(),
                ter,
                terrain.len(),
                setup,
                SETUP.len(),
                local,
            )
        }
    };
    let (a, b) = (create(0), create(1));

    // SAFETY: the buffers came from `botzin_sim_alloc` with those lengths and are not used again.
    unsafe { botzin_sim_dealloc(content, CONTENT.len()) };
    // SAFETY: as above.
    unsafe { botzin_sim_dealloc(ter, terrain.len()) };
    // SAFETY: as above.
    unsafe { botzin_sim_dealloc(setup, SETUP.len()) };
    for handle in [a, b] {
        // SAFETY: the handle is live until `botzin_sim_free` below.
        assert_eq!(unsafe { botzin_sim_error(handle) }, 0);
        // SAFETY: as above.
        assert_eq!(unsafe { botzin_net_set_limit(handle, 40) }, 0);
    }
    for round in 0..200_u32 {
        let now = round * 10;

        for (me, other) in [(a, b), (b, a)] {
            // SAFETY: `me` is live; a null pointer with length 0 is the neutral input.
            let code = unsafe { botzin_net_step(me, now, core::ptr::null(), 0) };

            assert!(code == 0 || code == 10);
            // SAFETY: as above.
            assert_eq!(unsafe { botzin_net_outgoing(me, now) }, 0);
            // SAFETY: as above.
            let len = unsafe { botzin_net_outgoing_len(me) };
            // SAFETY: as above.
            let ptr = unsafe { botzin_net_outgoing_ptr(me) };
            let bytes = if len == 0 {
                Vec::new()
            } else {
                // SAFETY: `ptr` addresses `len` bytes owned by the live session.
                unsafe { core::slice::from_raw_parts(ptr, len) }.to_vec()
            };

            if !bytes.is_empty() {
                // SAFETY: `other` is live; the pointer addresses the bytes just copied.
                let received =
                    unsafe { botzin_net_receive(other, now, bytes.as_ptr(), bytes.len()) };

                assert_eq!(received, 0);
            }
        }
    }
    // SAFETY: both handles are live.
    assert_eq!(unsafe { botzin_sim_tick(a) }, 40);
    // SAFETY: as above.
    assert_eq!(unsafe { botzin_sim_tick(b) }, 40);
    // SAFETY: as above.
    assert_eq!(unsafe { botzin_net_stats(a) }, 13);
    // SAFETY: the 13 words written by the call above are owned by the live session.
    let words_ptr = unsafe { botzin_net_words_ptr(a, 0) };
    // SAFETY: as above.
    let words = unsafe { core::slice::from_raw_parts(words_ptr, 13) };

    assert_eq!(
        words.get(..2),
        Some(&[40, 40][..]),
        "both peers confirmed the limit tick"
    );
    // SAFETY: as above.
    let count = unsafe { botzin_net_hashes(a, 39) };

    assert_eq!(count, 6, "two ticks of three words");
    // SAFETY: `count` words were just written.
    let hashes_ptr = unsafe { botzin_net_words_ptr(a, 1) };
    // SAFETY: as above.
    let hashes = unsafe { core::slice::from_raw_parts(hashes_ptr, count) }.to_vec();

    // SAFETY: as above.
    assert_eq!(unsafe { botzin_net_hashes(b, 39) }, 6);
    // SAFETY: as above.
    let others_ptr = unsafe { botzin_net_words_ptr(b, 1) };
    // SAFETY: as above.
    let others = unsafe { core::slice::from_raw_parts(others_ptr, 6) };

    assert_eq!(others, hashes.as_slice());
    // SAFETY: the handles are not used afterwards.
    unsafe { botzin_sim_free(a) };
    // SAFETY: as above.
    unsafe { botzin_sim_free(b) };
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// The shell asks before it samples input: a full window is one stall episode however often it asks, and the
/// question changes nothing else.
fn polling_a_full_window_counts_one_stall_episode() {
    let fixture = fixture();
    let env = fixture.env();
    let mut a = NetSession::new(&fixture.initial, 0, TICK_MS).unwrap();

    for tick in 1..=WINDOW {
        let input = sample(0, a.state(), false);

        assert_eq!(a.poll_stall(), None);
        assert_eq!(a.step(&env, tick, input).unwrap(), StepOutcome::Advanced);
    }
    for _ in 0..50 {
        assert_eq!(a.poll_stall(), Some(Stall::Window));
    }
    assert_eq!(a.stats().stalls, 1);
    assert_eq!(a.state().tick, WINDOW);
    a.set_limit(Some(3));
    assert_eq!(a.stall(), Some(Stall::Limit), "the limit is checked first");
}

/// What [`session_step_and_resimulate_allocate_nothing_once_warm`] counted over its measured rounds.
#[cfg(not(target_arch = "wasm32"))]
#[derive(Debug, Default)]
struct SessionAllocations {
    /// Allocations inside [`NetSession::step`].
    step: u64,
    /// Allocations inside [`NetSession::receive`], which re-simulates on a late input.
    receive: u64,
    /// Ticks stepped.
    steps: u32,
    /// Messages received.
    received: u32,
    /// Rollbacks performed while measuring.
    rollbacks: u32,
}

/// Takes a session's confirmed events as the shell does (`ffi.rs`, `Run::sync_net`) and hands their text back.
#[cfg(not(target_arch = "wasm32"))]
fn consume_events(peer: &mut NetSession, drained: &mut Vec<crate::events::TickEvent>) {
    drained.extend(peer.drain_events());
    for event in drained.drain(..) {
        if let crate::events::TickEventKind::Game(game) = event.kind {
            peer.recycle_event(game);
        }
    }
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
/// T-305: two peers over a fixed asymmetric lag (peer 0's messages arrive one tick later, peer 1's three), so peer 0
/// predicts peer 1's changing stick and edge presses wrongly and rolls back. After 3 600 rounds of warm-up (by then the
/// match has reached its most field items, so every saved state has held the largest state), the next 12 000 allocate
/// nothing inside `step` (stamp, tick, save, record, confirm, delay evaluation) or inside `receive` (which
/// re-simulates), and both peers still agree on every confirmed hash.
#[expect(
    clippy::print_stdout,
    reason = "the oracle requires the allocation count in test output"
)]
fn session_step_and_resimulate_allocate_nothing_once_warm() {
    /// Rounds before counting.
    const WARM: u32 = 3_600;
    /// Rounds counted.
    const MEASURED: u32 = 12_000;
    /// Delivery lag in rounds of the messages each peer sends.
    const LAG: [u32; 2] = [1, 3];
    let fixture = fixture();
    let env = fixture.env();
    let mut peers = [
        NetSession::new(&fixture.initial, 0, TICK_MS).unwrap(),
        NetSession::new(&fixture.initial, 1, TICK_MS).unwrap(),
    ];
    let mut queues: [std::collections::VecDeque<(u32, NetMessage)>; 2] = [
        std::collections::VecDeque::with_capacity(64),
        std::collections::VecDeque::with_capacity(64),
    ];
    let mut counted = SessionAllocations::default();
    let mut drained = Vec::with_capacity(256);

    for peer in &mut peers {
        peer.test_logs = false;
    }
    for round in 1..=WARM + MEASURED {
        let now = round * TICK_MS;
        let measuring = round > WARM;
        let rollbacks = peers[0].stats().rollbacks + peers[1].stats().rollbacks;

        for (to, queue) in queues.iter_mut().enumerate() {
            while queue.front().is_some_and(|(at, _)| *at <= now) {
                let (_, message) = queue.pop_front().unwrap();
                let peer = &mut peers[to];
                let info =
                    allocation_counter::measure(|| peer.receive(&env, now, &message).unwrap());

                if measuring {
                    counted.receive += info.count_total;
                    counted.received += 1;
                }
                consume_events(peer, &mut drained);
            }
        }
        for index in 0..2 {
            let peer = &mut peers[index];
            let input = sample(peer.local(), peer.state(), true);
            let mut outcome = None;
            let info = allocation_counter::measure(|| {
                outcome = Some(peer.step(&env, now, input).unwrap());
            });

            if measuring {
                counted.step += info.count_total;
                counted.steps += u32::from(outcome == Some(StepOutcome::Advanced));
            }
            consume_events(peer, &mut drained);
            if let Some(message) = peer.outgoing(now) {
                queues[1 - index].push_back((now + LAG[index] * TICK_MS, message));
            }
        }
        if measuring {
            counted.rollbacks +=
                peers[0].stats().rollbacks + peers[1].stats().rollbacks - rollbacks;
        }
    }
    println!("rollback session over {MEASURED} rounds after warm-up: {counted:?}");
    let common = peers[0].hashes().len().min(peers[1].hashes().len());

    assert!(common > 4_000, "only {common} confirmed ticks");
    assert_eq!(
        peers[0].hashes().get(..common),
        peers[1].hashes().get(..common)
    );
    assert_eq!(peers[0].desync(), None);
    assert!(counted.rollbacks > 1_000, "{counted:?}");
    assert!(counted.steps > 20_000, "{counted:?}");
    assert_eq!((counted.step, counted.receive), (0, 0), "{counted:?}");
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
/// T-305: the shell's rollback tick through the safe `Session` API (`net_step`, `net_receive`, then a frame, as the shell
/// calls them), over a link of one tick one way and three the other. After 3 600 rounds of warm-up the next 3 000
/// allocate nothing in the wrappers: what `net_step` and `net_receive` allocate is exactly what their decoders
/// (`botzin-input-codec`, `net::message`) allocate on the same bytes, counted on their own.
#[expect(
    clippy::print_stdout,
    reason = "the oracle requires the allocation count in test output"
)]
fn the_shell_rollback_tick_allocates_nothing_but_its_decoders_once_warm() {
    use crate::ffi::Session;

    /// Rounds before counting.
    const WARM: u32 = 3_600;
    /// Rounds counted.
    const MEASURED: u32 = 3_000;
    /// Delivery lag in rounds of the messages each peer sends.
    const LAG: [u32; 2] = [1, 3];
    let _log_guard = crate::tests::LOG_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let terrain = flat_terrain();
    let mut peers = [
        Session::create_net(CONTENT.as_bytes(), &terrain, SETUP.as_bytes(), 0),
        Session::create_net(CONTENT.as_bytes(), &terrain, SETUP.as_bytes(), 1),
    ];
    let mut queues: [std::collections::VecDeque<(u32, Vec<u8>)>; 2] = Default::default();
    // [net_step, input decoder, net_receive, message decoder]
    let mut counted = [0_u64; 4];

    for peer in &mut peers {
        // The tests' log of confirmed inputs allocates; the shell has none.
        peer.net_mut().unwrap().test_logs = false;
    }

    for round in 1..=WARM + MEASURED {
        let now = round * TICK_MS;
        let measuring = round > WARM;

        for (to, queue) in queues.iter_mut().enumerate() {
            while queue.front().is_some_and(|(at, _)| *at <= now) {
                let (_, bytes) = queue.pop_front().unwrap();
                let mut code = 0;
                let receive =
                    allocation_counter::measure(|| code = peers[to].net_receive(now, &bytes));
                let decode = allocation_counter::measure(|| drop(decode_message(&bytes).unwrap()));

                assert_eq!(code, 0);
                if measuring {
                    counted[2] += receive.count_total;
                    counted[3] += decode.count_total;
                }
            }
        }
        for (index, peer) in peers.iter_mut().enumerate() {
            let local = u8::try_from(index).unwrap();
            let tick = peer.state().unwrap().tick + 1;
            let bytes = encoded_sample(local, tick, tick % 90 < 12 + u32::from(local) * 3);
            let mut code = 0;
            let step = allocation_counter::measure(|| code = peer.net_step(now, &bytes));
            let decode = allocation_counter::measure(|| {
                drop(botzin_input_codec::decode_tick_inputs(&bytes).unwrap());
            });

            assert!(code == 0 || code == 10, "unexpected code {code}");
            assert_eq!(peer.frame(0.5), 0);
            if measuring {
                counted[0] += step.count_total;
                counted[1] += decode.count_total;
            }
            assert_eq!(peer.net_outgoing(now), 0);
            let message = peer.outgoing_bytes().to_vec();

            if !message.is_empty() {
                queues[1 - index].push_back((now + LAG[index] * TICK_MS, message));
            }
        }
    }
    let wrappers = [counted[0] - counted[1], counted[2] - counted[3]];

    println!(
        "shell rollback tick over {MEASURED} rounds after warm-up: net_step {} (input decoder {}), net_receive {} (message decoder {}); the wrappers {wrappers:?}",
        counted[0], counted[1], counted[2], counted[3]
    );
    let stats = peers[0].net().unwrap().stats();

    assert!(stats.rollbacks > 100, "{stats:?}");
    assert_eq!(peers[0].net().unwrap().desync(), None);
    assert_eq!(wrappers, [0, 0]);
}

/// T-486: both owned players use the seat's chosen `PlayerData` (game.cs:675,689).
/// Per-client attack, defence, speed and trajectory use main.cs:673,679 and clientConnection.cs:187-197, with the
/// attributes from each seat's own allocation (`docs/specs/game/player-attributes.md#budget`).
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn mixed_seats_keep_their_own_rules_through_rollback() {
    let setup = br#"{"mapId":"world_1","seed":[1,2],"settings":{"missionType":2,"turnTimeMs":15000,"playersPerClient":2,"windEnabled":true},"clients":[{"id":0,"team":1,"isAdmin":true,"botDef":"Bot02Shape","attributes":{"st":120,"dx":90,"iq":110,"ht":80},"items":["SingleCannon"]},{"id":1,"team":2,"isAdmin":false,"botDef":"Bot12Shape","attributes":{"st":100,"dx":80,"iq":120,"ht":100},"items":["SingleCannon"]}]}"#;
    let terrain = flat_terrain();
    let state = crate::ffi::Session::create_net(CONTENT.as_bytes(), &terrain, setup, 0);
    assert_eq!(state.error(), 0);
    let mut fixture = fixture();
    fixture.initial = state.state().unwrap().clone();
    for (id, expected, dx, iq) in [(0, "Bot02Shape", 0.9, 0.6), (1, "Bot12Shape", 0.8, 0.7)] {
        let bots: Vec<_> = fixture
            .initial
            .bots
            .iter()
            .filter(|b| b.client_id == id)
            .collect();
        assert_eq!(bots.len(), 2);
        assert!(bots.iter().all(|b| b.def_id == expected));
        assert!(
            (crate::damage::speed_modifier(&fixture.content, &fixture.initial, id) - dx).abs()
                < 1e-12
        );
        assert!(
            (crate::aim::max_trajectory(&fixture.content, &fixture.initial, id) - iq).abs() < 1e-12
        );
    }
    let victim = fixture.initial.clients[1].bots[1];
    let mut ctx = crate::tick::Ctx::new(&fixture.content, &fixture.world, 0);
    // 12 x seat 0's STMod (120 / 100) / seat 1's HTMod (100 / 100).
    crate::damage::apply_damage(
        &mut fixture.initial,
        &mut ctx,
        0,
        victim,
        Some(0),
        12.0,
        "SingleCannonProjectile",
        crate::damage::DamageKind::Direct,
    )
    .unwrap();
    assert!((crate::access::bot(&fixture.initial, victim).unwrap().damage - 14.4).abs() < 1e-4);
    // Exercise the scheduled same-map restart during prediction and replay.
    fixture.initial.schedules.end_mission = Some(128);
    let first_new_id = fixture.initial.next_entity_id;
    let mut wire = Wire::new(96, 32, 10);
    let run = run(&fixture, &mut wire, 300, [0, 17], true);
    assert_agree(&fixture, &run, 300);
    assert!(run.peers.iter().any(|peer| peer.stats().rollbacks > 0));
    for peer in &run.peers {
        let restarted = peer.state();
        assert_eq!(restarted.bots.len(), 4);
        for bot in &restarted.bots {
            assert!(bot.id >= first_new_id);
            assert_eq!(
                bot.def_id,
                restarted.clients[usize::from(bot.client_id)].bot_def
            );
        }
    }
}

/// All seats independently predict and reconcile inputs from the rest of the team room.
#[test]
fn four_and_six_peer_rooms_confirm_identical_histories() {
    for count in [4, 6] {
        let fixture = team_fixture(count);
        let mut sessions: Vec<_> = (0..count)
            .map(|id| NetSession::new(&fixture.initial, id, TICK_MS).unwrap())
            .collect();
        for tick in 1..=96 {
            let mut packets = Vec::new();
            for session in &mut sessions {
                let local = session.local();
                let input = sample(local, session.state(), tick % 8 == 2);
                assert_eq!(
                    session.step(&fixture.env(), tick * TICK_MS, input).unwrap(),
                    StepOutcome::Advanced
                );
                for peer in (0..count).filter(|id| *id != local) {
                    if let Some(message) = session.outgoing_to(peer, tick * TICK_MS) {
                        packets.push((local, peer, message));
                    }
                }
            }
            for (sender, receiver, packet) in packets.into_iter().rev() {
                sessions[usize::from(receiver)]
                    .receive_from(&fixture.env(), sender, tick * TICK_MS, &packet)
                    .unwrap();
            }
        }
        for session in &sessions {
            assert_eq!(session.confirmed_tick(), 96);
            assert_eq!(session.hashes(), sessions[0].hashes());
            assert!(session.desync().is_none());
        }
    }
}

/// A sender's packet must not confirm the sample of another seat.
#[test]
fn team_session_rejects_input_for_another_seat() {
    let fixture = team_fixture(4);
    let env = fixture.env();
    let mut receiver = NetSession::new(&fixture.initial, 0, TICK_MS).unwrap();
    let before = receiver.desired(1);
    let mut sender = NetSession::new(&fixture.initial, 1, TICK_MS).unwrap();
    let input = sample(1, sender.state(), true);
    assert_eq!(
        sender.step(&env, TICK_MS, input).unwrap(),
        StepOutcome::Advanced
    );
    let message = sender.outgoing_to(0, TICK_MS).unwrap();

    receiver.receive_from(&env, 2, TICK_MS, &message).unwrap();
    assert_eq!(receiver.stats().rejected, 1);
    assert_eq!(receiver.desired(1), before);

    receiver.receive_from(&env, 1, TICK_MS, &message).unwrap();
    assert_eq!(receiver.desired(1)[1], input);
}

/// A setup document for two clients whose first carries `attributes` (a JSON object, or empty for none).
fn attributes_setup(attributes: &str) -> Vec<u8> {
    let field = if attributes.is_empty() {
        String::new()
    } else {
        format!(r#""attributes":{attributes},"#)
    };

    format!(
        r#"{{"mapId":"world_1","seed":[1,2],"settings":{{"missionType":2,"turnTimeMs":15000,"playersPerClient":1,"windEnabled":true}},"clients":[{{"id":0,"team":1,"isAdmin":true,"botDef":"Bot02Shape",{field}"items":["SingleCannon"]}},{{"id":1,"team":2,"isAdmin":false,"botDef":"Bot12Shape","items":["SingleCannon"]}}]}}"#
    )
    .into_bytes()
}

/// A setup document with an invalid attribute allocation is refused and the match does not start; one without the
/// field starts every client at the default.
// spec: docs/specs/game/player-attributes.md#validation
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn a_setup_with_an_invalid_attribute_allocation_is_refused() {
    let terrain = flat_terrain();

    for bad in [
        r#"{"st":400,"dx":0,"iq":0,"ht":0}"#,
        r#"{"st":101,"dx":100,"iq":100,"ht":100}"#,
        r#"{"st":201,"dx":99,"iq":50,"ht":50}"#,
        r#"{"st":49,"dx":151,"iq":100,"ht":100}"#,
    ] {
        let session =
            crate::ffi::Session::create(CONTENT.as_bytes(), &terrain, &attributes_setup(bad));

        assert_eq!(session.error(), 18, "{bad}");
        assert!(session.state().is_none(), "{bad}");
    }
    let valid = crate::ffi::Session::create(
        CONTENT.as_bytes(),
        &terrain,
        &attributes_setup(r#"{"st":120,"dx":90,"iq":110,"ht":80}"#),
    );

    assert_eq!(valid.error(), 0);
    let absent = crate::ffi::Session::create(CONTENT.as_bytes(), &terrain, &attributes_setup(""));

    assert_eq!(absent.error(), 0);
    for client in &absent.state().unwrap().clients {
        assert_eq!(client.base_attributes, Attributes::DEFAULT);
    }
}
