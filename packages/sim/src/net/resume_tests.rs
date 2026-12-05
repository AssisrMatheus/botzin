//! Oracle tests for the resume hand-over ([`super::resume`]): a peer whose page reloads mid-match starts a fresh
//! session, takes the surviving peer's hand-over and goes on with the same match. The two peers must confirm the
//! same ticks with the same hashes as if nothing had happened, and as the straight replay of the confirmed inputs.

use botzin_game_schema::input::{ClientInput, DebugCommand};
use botzin_game_schema::state::{MatchState, TurnPhase};

use super::message::{decode_message, encode_message};
use super::resume::{Resume, decode_resume, encode_resume};
use super::tests::{Fixture, TICK_MS, Wire, fixture};
use super::{NetError, NetSession, Stall, StepOutcome};
use crate::access::turn_client_id;
use crate::hash::state_hash;
use crate::tests::tick_with_compat as tick_with;

/// The local input: fire on part of the own active turn, and move on a pattern, so the inputs change often.
fn sample(client: u8, state: &MatchState, generation: u32) -> ClientInput {
    let mine = turn_client_id(state) == Some(client) && state.turn.phase == TurnPhase::Active;
    let next = state.tick + 1;

    ClientInput {
        client_id: client,
        axes: [
            f32::from(u8::try_from((next + u32::from(client)) / 5 % 3).unwrap()) - 1.0,
            if generation % 2 == 1 { 1.0 } else { -1.0 },
            0.0,
        ],
        yaw: 0.0,
        pitch: 0.0,
        fire: mine && next % 40 < 10,
        jump: false,
        first_person: false,
        free_look: false,
        equip_slot: None,
    }
}

/// Runs both peers over `wire` from `*now` until `until` ms or until both confirmed `target`.
fn drive(
    fixture: &Fixture,
    peers: &mut [NetSession; 2],
    wire: &mut Wire,
    now: &mut u32,
    until: u32,
    target: u32,
    generation: [u32; 2],
) {
    let env = fixture.env();

    while *now < until {
        for (to, bytes) in wire.due(*now) {
            let message = decode_message(&bytes).unwrap();

            peers[to].receive(&env, *now, &message).unwrap();
        }
        if now.is_multiple_of(TICK_MS) {
            // Peer 0 hitches before each reload, so peer 1 runs ahead and peer 0 holds peer 1's inputs past the
            // confirmed tick: the hand-over must give them back.
            let hitched = until != u32::MAX && *now + 400 >= until;

            for (peer, generation) in peers.iter_mut().zip(generation).skip(usize::from(hitched)) {
                let input = sample(peer.local(), peer.state(), generation);

                match peer.step(&env, *now, input).unwrap() {
                    StepOutcome::Advanced | StepOutcome::Stalled(Stall::Limit | Stall::Window) => {}
                }
            }
        }
        for (index, peer) in peers.iter_mut().enumerate() {
            if let Some(message) = peer.outgoing(*now) {
                wire.send(*now, 1 - index, encode_message(&message).unwrap());
            }
        }
        *now += 1;
        if peers.iter().all(|peer| peer.confirmed_tick() >= target) {
            break;
        }
    }
}

/// The hash of every tick of `inputs` run straight through the plain tick function.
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
                &super::tests::FLIGHT,
            )
            .unwrap();

            (inputs.tick, state_hash(&state))
        })
        .collect()
}

/// Both peers confirmed `target` with the same hashes and inputs, equal to the straight replay.
fn assert_agree(fixture: &Fixture, peers: &[NetSession; 2], target: u32) {
    let [a, b] = peers;

    assert_eq!(a.confirmed_tick(), target);
    assert_eq!(b.confirmed_tick(), target);
    assert_eq!(a.desync(), None);
    assert_eq!(b.desync(), None);
    assert_eq!(
        a.hashes(),
        b.hashes(),
        "the peers confirmed different hashes"
    );
    assert_eq!(
        a.hashes(),
        reference(fixture, a).as_slice(),
        "peer 0 differs from the straight replay"
    );
    assert_eq!(
        b.confirmed_log, a.confirmed_log,
        "the peers confirmed different inputs"
    );
}

/// Two sessions on the fixture with the tick limit `target`.
fn pair(fixture: &Fixture, target: u32) -> [NetSession; 2] {
    let mut peers = [
        NetSession::new(&fixture.initial, 0, TICK_MS).unwrap(),
        NetSession::new(&fixture.initial, 1, TICK_MS).unwrap(),
    ];

    for peer in &mut peers {
        peer.set_limit(Some(target));
    }
    peers
}

/// A fresh session of `client` (a reloaded page), with the tick limit `target`.
fn reloaded(fixture: &Fixture, client: u8, target: u32) -> NetSession {
    let mut fresh = NetSession::new(&fixture.initial, client, TICK_MS).unwrap();

    fresh.set_limit(Some(target));
    fresh
}

/// The rejoin handshake: each peer writes its hand-over, then each merges the other's.
fn exchange(fixture: &Fixture, peers: &mut [NetSession; 2]) {
    let env = fixture.env();
    let first = peers[0].export_resume(&env).unwrap();
    let second = peers[1].export_resume(&env).unwrap();

    peers[0].merge_resume(&env, &second).unwrap();
    peers[1].merge_resume(&env, &first).unwrap();
}

#[test]
// spec: docs/specs/game/scenes/match.md#reconnecting
/// Peer 1 reloads four times in a lossy, jittery match, each time while peer 0 hitched behind it; each time it
/// comes back with a fresh session through the rejoin handshake, and both confirm every tick with the hashes of the
/// straight replay.
fn a_reloaded_peer_resumes_the_same_match() {
    let fixture = fixture();
    let target = 1_200;
    let mut wire = Wire::new(40, 30, 200);
    let mut peers = pair(&fixture, target);
    let mut now = 0;
    // A reloaded page samples other inputs than it did before (its player moves on), so a tick it stamps anew
    // differs from what it stamped before the reload.
    let mut generation = [0, 0];

    for reload_at in [6_000, 11_000, 16_000, 21_000] {
        drive(
            &fixture, &mut peers, &mut wire, &mut now, reload_at, target, generation,
        );
        assert!(
            peers[0].confirmed_tick() > 100,
            "too few ticks before the reload"
        );

        // The page reloads: its session and everything in flight are gone; a while later it is back.
        let _ = wire.due(u32::MAX);
        now += 3_000;
        peers[1] = reloaded(&fixture, 1, target);
        exchange(&fixture, &mut peers);
        assert_eq!(peers[1].confirmed_tick(), peers[0].confirmed_tick());
        assert_eq!(
            peers[1].hashes().last(),
            peers[0].hashes().last(),
            "the resumed state differs"
        );
        generation[1] += 1;
    }
    drive(
        &fixture, &mut peers, &mut wire, &mut now, 600_000, target, generation,
    );
    assert_agree(&fixture, &peers, target);
}

#[test]
// spec: docs/specs/game/scenes/match.md#reconnecting
/// Both pages reload at once (offline first, then refreshed), each from its own durable checkpoint taken at a
/// different moment; the rejoin handshake joins what each knew, and the match goes on as one.
fn both_peers_resume_from_their_checkpoints() {
    let fixture = fixture();
    let env = fixture.env();
    let target = 1_400;
    let mut wire = Wire::new(40, 30, 200);
    let mut peers = pair(&fixture, target);
    let mut now = 0;
    let mut generation = [0, 0];

    for (reload_at, lag) in [(7_000, 900), (15_000, 0), (24_000, 300)] {
        // Peer 0 checkpoints `lag` ms before peer 1, which checkpoints right before the network goes away.
        drive(
            &fixture,
            &mut peers,
            &mut wire,
            &mut now,
            reload_at - lag,
            target,
            generation,
        );
        let first = peers[0].checkpoint().unwrap();
        drive(
            &fixture, &mut peers, &mut wire, &mut now, reload_at, target, generation,
        );
        let second = peers[1].checkpoint().unwrap();
        let _ = wire.due(u32::MAX);
        now += 5_000;
        peers = [reloaded(&fixture, 0, target), reloaded(&fixture, 1, target)];
        peers[0].merge_resume(&env, &first).unwrap();
        peers[1].merge_resume(&env, &second).unwrap();
        exchange(&fixture, &mut peers);
        generation = [generation[0] + 1, generation[1] + 1];
    }
    drive(
        &fixture, &mut peers, &mut wire, &mut now, 900_000, target, generation,
    );
    assert_agree(&fixture, &peers, target);
}

#[test]
// spec: docs/specs/game/scenes/match.md#reconnecting
/// A transient loss with both sessions alive: the rejoin handshake changes nothing either side knew.
fn a_handshake_between_live_sessions_changes_nothing() {
    let fixture = fixture();
    let target = 600;
    let mut wire = Wire::new(30, 10, 100);
    let mut peers = pair(&fixture, target);
    let mut now = 0;

    drive(
        &fixture,
        &mut peers,
        &mut wire,
        &mut now,
        8_000,
        target,
        [0, 0],
    );
    let before = [peers[0].confirmed_tick(), peers[1].confirmed_tick()];
    let _ = wire.due(u32::MAX);
    exchange(&fixture, &mut peers);
    assert!(peers[0].confirmed_tick() >= before[0] && peers[1].confirmed_tick() >= before[1]);
    drive(
        &fixture,
        &mut peers,
        &mut wire,
        &mut now,
        600_000,
        target,
        [0, 0],
    );
    assert_agree(&fixture, &peers, target);
}

#[test]
/// The hand-over survives its codec; history runs expand to every tick.
fn the_hand_over_round_trips() {
    let input = |client: u8, fire: bool| ClientInput {
        client_id: client,
        axes: [0.0; 3],
        yaw: 0.0,
        pitch: 0.0,
        fire,
        jump: false,
        first_person: false,
        free_look: false,
        equip_slot: None,
    };
    let resume = Resume {
        tick: 3,
        hash: u64::MAX - 7,
        from: 0,
        runs: vec![
            vec![(1, input(0, false)), (3, input(0, true))],
            vec![(1, input(1, false)), (2, input(1, true))],
        ],
        pending: vec![
            vec![input(0, true), input(0, false)],
            vec![input(1, false), input(1, true)],
        ],
        gone: vec![(1, 5)],
        commands: None,
    };
    let bytes = encode_resume(&resume).unwrap();
    let decoded = decode_resume(&bytes, 0, &[0, 1]).unwrap();
    let mut cursor = 0;

    assert_eq!(decoded, resume);
    assert_eq!(decoded.input_at(1, 3, &mut cursor), Some(input(1, true)));
    // Read for a match of other clients, or as damaged bytes, it is refused.
    assert!(matches!(
        decode_resume(&bytes, 0, &[0, 2]),
        Err(NetError::Message(_))
    ));
    assert!(matches!(
        decode_resume(&[0xc1], 0, &[0, 1]),
        Err(NetError::Message(_))
    ));
}

#[test]
/// A hand-over whose last hash differs, or that changes an input the session already holds, is refused.
fn a_diverging_hand_over_is_refused() {
    let fixture = fixture();
    let env = fixture.env();
    let mut wire = Wire::new(20, 0, 0);
    let mut peers = pair(&fixture, u32::MAX);
    let mut now = 0;

    drive(
        &fixture,
        &mut peers,
        &mut wire,
        &mut now,
        3_000,
        u32::MAX,
        [0, 0],
    );
    let hand_over = peers[0].export_resume(&env).unwrap();
    let decoded = decode_resume(&hand_over, 0, &[0, 1]).unwrap();
    let mut hashed = decoded.clone();

    hashed.hash ^= 1;
    assert!(matches!(
        reloaded(&fixture, 1, u32::MAX).merge_resume(&env, &encode_resume(&hashed).unwrap()),
        Err(NetError::Setup(_))
    ));

    // Peer 0 hitched, so it holds inputs of peer 1 past its confirmed tick; one of them changed is a divergence.
    let mut changed = decoded;
    let first = changed.pending[1][0];

    changed.pending[1][0] = ClientInput {
        jump: !first.jump,
        ..first
    };
    assert!(matches!(
        peers[1].merge_resume(&env, &encode_resume(&changed).unwrap()),
        Err(NetError::Setup(_))
    ));
}

/// Parses an operator command written as the shell's JSON.
fn command(json: &str) -> DebugCommand {
    serde_json::from_str(json).unwrap()
}

/// The hash of every confirmed tick replayed straight: the tick, then that tick's confirmed commands in the logged
/// (client) order.
fn sandbox_reference(fixture: &Fixture, session: &NetSession) -> Vec<(u32, u64)> {
    let mut state = fixture.initial.clone();
    let mut buffers = crate::tick::TickBuffers::new(64, 64, 64);

    session
        .confirmed_log
        .iter()
        .map(|inputs| {
            let _ = tick_with(
                &fixture.content,
                &mut state,
                inputs,
                &fixture.world,
                &super::tests::FLIGHT,
            )
            .unwrap();
            for (_, _, command) in session
                .command_log
                .iter()
                .filter(|(tick, ..)| *tick == inputs.tick)
            {
                let _ = crate::tick::apply_debug_command(
                    &fixture.content,
                    &mut state,
                    &fixture.world,
                    &mut buffers,
                    command,
                );
            }
            (inputs.tick, state_hash(&state))
        })
        .collect()
}

/// A fresh sandbox session of `client` (a reloaded page), with the tick limit `target`.
fn reloaded_sandbox(fixture: &Fixture, client: u8, target: u32) -> NetSession {
    let mut fresh = NetSession::new_sandbox(&fixture.initial, client, TICK_MS).unwrap();

    fresh.set_limit(Some(target));
    fresh
}

#[test]
// spec: docs/specs/game/scenes/match.md#reconnecting
/// A two-player sandbox match where both operators send commands: peer 1 reloads and resumes from peer 0's
/// hand-over, then both reload from their own checkpoints; the commands confirmed before, and those still in flight
/// past the confirmed tick, are applied once on the same tick on both sides, and the match ends equal to the straight
/// replay of its inputs and commands.
fn a_sandbox_match_resumes_with_its_operator_commands() {
    let fixture = fixture();
    let env = fixture.env();
    let target = 1_100;
    let bots: Vec<u32> = fixture.initial.bots.iter().map(|bot| bot.id).collect();
    let mut wire = Wire::new(40, 30, 150);
    let mut peers = [
        reloaded_sandbox(&fixture, 0, target),
        reloaded_sandbox(&fixture, 1, target),
    ];
    let mut now = 0;
    let mut generation = [0, 0];
    let give = command(&format!(
        r#"{{"kind":"giveWeapon","botId":{},"weapon":"GrenadeLauncher"}}"#,
        bots[0]
    ));
    let spawn = command(r#"{"kind":"spawnItem","item":"HealthPack","position":[10.0,12.0,40.0]}"#);
    let force = command(r#"{"kind":"forceTurn","clientId":1}"#);

    // Commands queued right before the hitch land on ticks peer 0 has not confirmed when peer 1 reloads.
    peers[0].queue_command(&give).unwrap();
    peers[1].queue_command(&force).unwrap();
    drive(
        &fixture, &mut peers, &mut wire, &mut now, 5_600, target, generation,
    );
    // Peer 0 steps for the first 100 ms of the next segment, then hitches: peer 1 stamps this command on a tick peer 0
    // holds but has not confirmed when peer 1 reloads.
    peers[1].queue_command(&spawn).unwrap();
    drive(
        &fixture, &mut peers, &mut wire, &mut now, 6_100, target, generation,
    );
    let _ = wire.due(u32::MAX);
    now += 3_000;
    peers[1] = reloaded_sandbox(&fixture, 1, target);
    exchange(&fixture, &mut peers);
    generation[1] += 1;

    peers[0].queue_command(&spawn).unwrap();
    drive(
        &fixture, &mut peers, &mut wire, &mut now, 14_000, target, generation,
    );
    let first = peers[0].checkpoint().unwrap();
    peers[1].queue_command(&force).unwrap();
    drive(
        &fixture, &mut peers, &mut wire, &mut now, 14_500, target, generation,
    );
    let second = peers[1].checkpoint().unwrap();
    let _ = wire.due(u32::MAX);
    now += 5_000;
    peers = [
        reloaded_sandbox(&fixture, 0, target),
        reloaded_sandbox(&fixture, 1, target),
    ];
    peers[0].merge_resume(&env, &first).unwrap();
    peers[1].merge_resume(&env, &second).unwrap();
    exchange(&fixture, &mut peers);
    generation = [generation[0] + 1, generation[1] + 1];
    drive(
        &fixture, &mut peers, &mut wire, &mut now, 900_000, target, generation,
    );

    let [a, b] = &peers;

    assert_eq!(a.confirmed_tick(), target);
    assert_eq!(b.confirmed_tick(), target);
    assert_eq!(a.desync(), None);
    assert_eq!(b.desync(), None);
    assert_eq!(
        a.hashes(),
        b.hashes(),
        "the peers confirmed different hashes"
    );
    assert_eq!(
        b.command_log, a.command_log,
        "the peers applied different commands"
    );
    assert_eq!(a.command_log.len(), 5, "{:?}", a.command_log);
    assert_eq!(
        a.hashes(),
        sandbox_reference(&fixture, a).as_slice(),
        "peer 0 differs from the straight replay"
    );
}

#[test]
/// A sandbox hand-over is refused by a normal session and the other way round.
fn a_hand_over_of_the_other_match_kind_is_refused() {
    let fixture = fixture();
    let env = fixture.env();
    let normal = NetSession::new(&fixture.initial, 0, TICK_MS).unwrap();
    let sandbox = NetSession::new_sandbox(&fixture.initial, 0, TICK_MS).unwrap();

    assert!(matches!(
        reloaded_sandbox(&fixture, 0, 10).merge_resume(&env, &normal.checkpoint().unwrap()),
        Err(NetError::Setup(_))
    ));
    assert!(matches!(
        reloaded(&fixture, 0, 10).merge_resume(&env, &sandbox.checkpoint().unwrap()),
        Err(NetError::Setup(_))
    ));
}

#[test]
// spec: docs/specs/game/scenes/match.md#reconnecting
/// A survivor confirms well beyond the prediction window with an idle remote seat. A fresh copy of that seat
/// replays the full absence, then sends real input on the same timeline with matching state hashes.
fn a_live_seat_reclaims_its_bot_after_a_long_absence() {
    let fixture = fixture();
    let env = fixture.env();
    let target = 600;
    let mut peers = pair(&fixture, target);
    let mut now = 0;
    let mut wire = Wire::new(0, 0, 0);

    drive(
        &fixture,
        &mut peers,
        &mut wire,
        &mut now,
        2000,
        target,
        [0, 0],
    );
    let _ = wire.due(u32::MAX);
    peers[0].departed(&env, 1).unwrap();
    for _ in 0..400 {
        now += TICK_MS;
        let input = sample(0, peers[0].state(), 0);
        assert_eq!(
            peers[0].step(&env, now, input).unwrap(),
            StepOutcome::Advanced
        );
    }
    assert_eq!(peers[0].confirmed_tick(), peers[0].state().tick);
    assert_eq!(peers[0].departures(), Vec::<(u8, u32)>::new());
    peers[1] = reloaded(&fixture, 1, target);
    let handover = peers[0].export_resume_to(&env, 1).unwrap();
    peers[1].merge_resume(&env, &handover).unwrap();
    drive(
        &fixture,
        &mut peers,
        &mut wire,
        &mut now,
        600_000,
        target,
        [0, 1],
    );
    assert_agree(&fixture, &peers, target);
}

#[test]
// spec: docs/specs/game/scenes/match.md#reconnecting
/// A host can announce an expired player's removal ahead of the current tick. The interval before it stays
/// neutral even though the slot has no more input packets, and every copy applies the same departure.
fn an_absent_seat_expires_on_the_agreed_tick() {
    let fixture = fixture();
    let env = fixture.env();
    let mut peer = reloaded(&fixture, 0, 180);
    peer.departed(&env, 1).unwrap();
    peer.depart_at(&env, 1, 120).unwrap();
    for tick in 1..=180 {
        assert_eq!(
            peer.step(&env, tick * TICK_MS, sample(0, peer.state(), 0))
                .unwrap(),
            StepOutcome::Advanced
        );
        assert_eq!(peer.confirmed_tick(), tick);
    }
    assert_eq!(peer.departures(), [(1, 120)]);
    assert!(peer.export_resume_to(&env, 1).is_err());
    let mut restored = reloaded(&fixture, 0, 180);
    restored
        .merge_resume(&env, &peer.checkpoint().unwrap())
        .unwrap();
    assert_eq!(restored.hashes(), peer.hashes());
    let mut delayed = reloaded(&fixture, 0, 180);
    delayed.departed(&env, 1).unwrap();
    let replay = decode_resume(&peer.checkpoint().unwrap(), 0, &[0, 1]).unwrap();
    let mut cursor = 0;
    for tick in 1..=180 {
        let input = replay.input_at(0, tick, &mut cursor).unwrap();
        assert_eq!(
            delayed.step(&env, tick * TICK_MS, input).unwrap(),
            StepOutcome::Advanced
        );
    }
    delayed.depart_at(&env, 1, 120).unwrap();
    assert_eq!(delayed.hashes(), peer.hashes());
}

#[test]
// spec: docs/specs/game/scenes/match.md#reconnecting
/// A restored receiver can request earlier, already acknowledged inputs from confirmed history.
fn resends_evicted_inputs_after_a_receiver_rewinds() {
    let fixture = fixture();
    let mut peers = pair(&fixture, 300);
    let mut wire = Wire::new(0, 0, 0);
    let mut now = 0;
    drive(
        &fixture,
        &mut peers,
        &mut wire,
        &mut now,
        u32::MAX,
        250,
        [1, 0],
    );
    let mut feedback = peers[1].outgoing(now + 1_000).unwrap();
    feedback.ack = 10;
    peers[0]
        .receive(&fixture.env(), now + 1_000, &feedback)
        .unwrap();
    let retransmission = peers[0].outgoing(now + 2_000).unwrap();
    assert_eq!(retransmission.frames.first().unwrap().tick, 11);
    for frame in retransmission.frames {
        let original = peers[0]
            .confirmed_log
            .iter()
            .find(|entry| entry.tick == frame.tick)
            .unwrap();
        assert_eq!(frame.inputs, vec![original.inputs[0]]);
    }
}
