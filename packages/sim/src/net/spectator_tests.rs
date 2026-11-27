//! Oracle tests for the observer ([`NetSession::new_observer`], [`super::solo`]): a seatless session that follows a
//! match with only the data the players already exchange (a hand-over, their regular messages, their departures). The
//! oracle is the players' own confirmed hashes: the observer's state hash at every tick it reaches must equal the one both
//! players confirmed, over a lossy link that makes the players roll back, with sandbox commands and a departure.

use botzin_game_schema::input::DebugCommand;

use super::message::{NetMessage, decode_message, encode_message};
use super::tests::{
    CONTENT, Fixture, SETUP, TICK_MS, Wire, encoded_sample, fixture, flat_terrain, sample,
};
use super::{NetError, NetSession, Stall, StepOutcome};

/// The two players, their lossy link, and the observer tapped on what they send.
struct Match {
    /// The player sessions.
    peers: [NetSession; 2],
    /// The link between them.
    wire: Wire,
    /// The virtual clock, ms.
    now: u32,
    /// When each peer's next tick is due.
    due: [u32; 2],
}

impl Match {
    /// A match of two sessions; `sandbox` makes both sandbox sessions.
    fn new(fixture: &Fixture, sandbox: bool) -> Self {
        let make = |local: u8| {
            if sandbox {
                NetSession::new_sandbox(&fixture.initial, local, TICK_MS).unwrap()
            } else {
                NetSession::new(&fixture.initial, local, TICK_MS).unwrap()
            }
        };

        Self {
            peers: [make(0), make(1)],
            wire: Wire::new(40, 30, 150),
            now: 0,
            due: [0, 13],
        }
    }

    /// Plays until peer 0 has confirmed `tick`, handing every message a player sends (sender, message) to `tap`.
    /// `alone`: peer 1 left, only peer 0 plays.
    fn play_until(
        &mut self,
        fixture: &Fixture,
        tick: u32,
        alone: bool,
        tap: &mut dyn FnMut(usize, &NetMessage, u32),
    ) {
        let env = fixture.env();

        while self.peers[0].confirmed_tick() < tick {
            let now = self.now;

            for (to, bytes) in self.wire.due(now) {
                if alone && to == 1 {
                    continue;
                }
                let message = decode_message(&bytes).unwrap();

                self.peers[to].receive(&env, now, &message).unwrap();
            }
            for index in 0..if alone { 1 } else { 2 } {
                while now >= self.due[index] {
                    let local = self.peers[index].local();
                    let input = sample(local, self.peers[index].state(), index == 0);

                    match self.peers[index].step(&env, now, input).unwrap() {
                        StepOutcome::Advanced => self.due[index] += TICK_MS,
                        StepOutcome::Stalled(Stall::Limit | Stall::Window) => break,
                    }
                    if let Some(message) = self.peers[index].outgoing(now) {
                        tap(index, &message, now);
                        self.wire
                            .send(now, 1 - index, encode_message(&message).unwrap());
                    }
                }
                if let Some(message) = self.peers[index].outgoing(now) {
                    tap(index, &message, now);
                    self.wire
                        .send(now, 1 - index, encode_message(&message).unwrap());
                }
            }
            self.now += 1;
            assert!(self.now < 3_000_000, "the match did not reach tick {tick}");
        }
    }
}

/// The observer's confirmed hash of every tick both it and peer 0 confirmed must equal peer 0's; returns how many it compared.
fn assert_agrees(observer: &NetSession, game: &Match, from: u32) -> usize {
    let mut compared = 0;

    for (tick, hash) in game.peers[0].hashes() {
        if *tick < from {
            continue;
        }
        let ours = observer
            .hashes()
            .iter()
            .find(|(at, _)| at == tick)
            .map(|(_, hash)| *hash);

        if let Some(ours) = ours {
            assert_eq!(
                ours, *hash,
                "the observer differs from the players at tick {tick}"
            );
            compared += 1;
        }
    }
    compared
}

/// Hands the observer what a player sent, as the shell hands it to the WASM session.
fn feed(observer: &mut NetSession, fixture: &Fixture, seat: usize, message: &NetMessage, now: u32) {
    let env = fixture.env();

    observer
        .receive_from(&env, u8::try_from(seat).unwrap(), now, message)
        .unwrap();
    observer.observe(&env).unwrap();
}

/// A sandbox command of the debug console.
fn command(json: &str) -> DebugCommand {
    let value: serde_json::Value = serde_json::from_str(json).unwrap();

    serde_json::from_value(value).unwrap()
}

#[test]
/// A late joiner takes a player's hand-over mid-match, then only the players' regular messages: its hash equals the one
/// both players confirmed at every tick it reaches, though the players rolled back, and it never raised a desync against
/// the checkpoint hashes those messages carry.
fn an_observer_follows_a_rollback_match_from_a_hand_over_and_regular_messages() {
    let fixture = fixture();
    let env = fixture.env();
    let mut game = Match::new(&fixture, false);
    let mut observer = NetSession::new_observer(&fixture.initial, TICK_MS, false).unwrap();

    game.play_until(&fixture, 150, false, &mut |_, _, _| {});
    observer
        .merge_resume(&env, &game.peers[0].checkpoint().unwrap())
        .unwrap();
    observer.observe(&env).unwrap();
    assert!(observer.state().tick >= 150);
    game.play_until(&fixture, 700, false, &mut |seat, message, now| {
        feed(&mut observer, &fixture, seat, message, now);
    });
    let tick = observer.state().tick;

    assert!(tick >= 600, "the observer reached only tick {tick}");
    assert!(assert_agrees(&observer, &game, 1) >= 500);
    assert_eq!(observer.desync(), None);
    assert!(
        game.peers[1].stats().rollbacks > 0,
        "the link never made the players roll back"
    );
    // A baseline-less observer cannot step, and a player cannot observe.
    assert!(matches!(
        observer.step(&env, 0, sample(0, observer.state(), false)),
        Err(NetError::Setup(_))
    ));
    assert!(matches!(
        game.peers[0].observe(&env),
        Err(NetError::Setup(_))
    ));
}

#[test]
/// An observer that missed messages stalls at the gap instead of guessing, and a fresh hand-over (a new checkpoint of a
/// player) takes it past the gap to the players' hash.
fn an_observer_that_missed_messages_recovers_from_a_new_hand_over() {
    let fixture = fixture();
    let env = fixture.env();
    let mut game = Match::new(&fixture, false);
    let mut observer = NetSession::new_observer(&fixture.initial, TICK_MS, false).unwrap();
    let mut lost = false;

    game.play_until(&fixture, 40, false, &mut |seat, message, now| {
        feed(&mut observer, &fixture, seat, message, now);
    });
    // Seat 1's messages stop reaching the observer for a while; the players keep acknowledging each other, so the frames
    // are not repeated and the observer has a gap it cannot fill.
    game.play_until(&fixture, 160, false, &mut |seat, message, now| {
        if seat != 1 {
            feed(&mut observer, &fixture, seat, message, now);
        }
    });
    game.play_until(&fixture, 300, false, &mut |seat, message, now| {
        feed(&mut observer, &fixture, seat, message, now);
        lost = true;
    });
    let stalled = observer.state().tick;

    assert!(
        lost && stalled < 160,
        "the observer reached {stalled} across a gap"
    );
    assert!(stalled < game.peers[0].confirmed_tick());
    observer
        .merge_resume(&env, &game.peers[1].checkpoint().unwrap())
        .unwrap();
    observer.observe(&env).unwrap();
    let tick = observer.state().tick;

    assert!(tick > stalled);
    assert!(assert_agrees(&observer, &game, 1) >= 250);
}

#[test]
/// A sandbox match with operator commands from both players and a seat that leaves on purpose: the observer, sandbox
/// kind and no seat, takes the commands from the messages and the departure from the leaver's bytes, and ends on the
/// survivor's hash. A hand-over of the other match kind is refused.
fn commands_and_a_departure_reach_the_observer() {
    let fixture = fixture();
    let env = fixture.env();
    let mut game = Match::new(&fixture, true);
    let mut observer = NetSession::new_observer(&fixture.initial, TICK_MS, true).unwrap();
    let bot = fixture.initial.bots[0].id;
    let give = command(&format!(
        r#"{{"kind":"giveWeapon","botId":{bot},"weapon":"GrenadeLauncher"}}"#
    ));
    let spawn = command(r#"{"kind":"spawnItem","item":"HealthPack","position":[10.0,12.0,40.0]}"#);

    game.play_until(&fixture, 60, false, &mut |_, _, _| {});
    game.peers[0].queue_command(&give).unwrap();
    game.peers[1].queue_command(&spawn).unwrap();
    observer
        .merge_resume(&env, &game.peers[0].checkpoint().unwrap())
        .unwrap();
    observer.observe(&env).unwrap();
    game.play_until(&fixture, 200, false, &mut |seat, message, now| {
        feed(&mut observer, &fixture, seat, message, now);
    });
    assert!(observer.state().tick >= 150);
    assert!(assert_agrees(&observer, &game, 1) >= 150);

    // Peer 1 leaves on purpose; both the other player and the observer take its departure bytes.
    let farewell = game.peers[1].farewell().unwrap();

    let _ = game.peers[0].receive_departure(&env, &farewell).unwrap();
    let _ = observer.receive_departure(&env, &farewell).unwrap();
    observer.observe(&env).unwrap();
    let (client, last) = game.peers[0].departures()[0];

    // The survivor has no peer left to send to, so no regular message flows: the observer takes its hand-over again.
    for target in (last + 10..=last + 120).step_by(10) {
        game.play_until(&fixture, target, true, &mut |_, _, _| {});
        observer
            .merge_resume(&env, &game.peers[0].checkpoint().unwrap())
            .unwrap();
        observer.observe(&env).unwrap();
    }
    let tick = observer.state().tick;

    assert!(
        tick >= last + 100,
        "the observer stopped at {tick}, client {client} left at {last}"
    );
    assert_eq!(observer.departures(), vec![(client, last)]);
    assert!(assert_agrees(&observer, &game, last) >= 100);

    let mut normal = NetSession::new_observer(&fixture.initial, TICK_MS, false).unwrap();

    assert!(
        normal
            .merge_resume(&env, &game.peers[0].checkpoint().unwrap())
            .is_err()
    );
}

/// The sandbox variant of the shared setup.
fn sandbox_setup() -> String {
    SETUP.replacen(r#"{"mapId""#, r#"{"type":"sandbox","mapId""#, 1)
}

/// Hands the observer session whatever `source` writes for each seat after the observer's tick.
fn follow_local(source: &mut crate::ffi::Session, observer: &mut crate::ffi::Session, now: u32) {
    for seat in 0..2_u8 {
        let since = observer.state().unwrap().tick;

        assert_eq!(source.spectator_export_frames(seat, since), 0);
        let bytes = source.outgoing_bytes().to_vec();

        if !bytes.is_empty() {
            assert_eq!(observer.spectator_receive(seat, now, &bytes), 0);
        }
    }
}

#[test]
/// A local run is a source of the same data: its hand-over and the per-seat messages it writes take an observer
/// session of the same setup (no extra client) to the identical state, sandbox commands included, with a late
/// join in the middle. Refusals carry their codes.
fn a_local_run_feeds_an_observer_with_the_hand_over_and_seat_messages() {
    use crate::ffi::Session;

    let terrain = flat_terrain();
    let setup = sandbox_setup();
    let make = || Session::create(CONTENT.as_bytes(), &terrain, setup.as_bytes());
    let mut player = make();
    let mut observer = make();
    let step = |player: &mut Session, fire: bool| {
        let tick = player.state().unwrap().tick + 1;

        assert_eq!(player.step(&encoded_sample(0, tick, fire)), 0);
    };

    assert_eq!((player.error(), observer.error()), (0, 0));
    for tick in 0..70 {
        step(&mut player, tick % 20 < 6);
    }
    assert_eq!(player.spectator_export_resume(), 0);
    let resume = player.outgoing_bytes().to_vec();

    assert_eq!(observer.spectator_resume(&resume), 0);
    assert_eq!(observer.state_hash(), player.state_hash());
    for round in 0..5_u32 {
        for tick in 0..60 {
            step(&mut player, (tick + round) % 17 < 5);
            if tick == 20 {
                let json = format!(
                    r#"{{"kind":"spawnItem","item":"HealthPack","position":[{}.0,12.0,40.0]}}"#,
                    10 + round
                );

                assert_eq!(player.debug_command(json.as_bytes()), 0);
            }
        }
        follow_local(&mut player, &mut observer, round * 1000);
        assert_eq!(observer.state(), player.state(), "round {round}");
        assert_eq!(observer.state_hash(), player.state_hash());
    }
    // Nothing newer: the message is empty.
    let tick = observer.state().unwrap().tick;

    assert_eq!(player.spectator_export_frames(0, tick), 0);
    assert_eq!(player.outgoing_bytes().len(), 0);
    // A message that starts after a gap changes nothing until the hand-over fills it.
    for _ in 0..10 {
        step(&mut player, false);
    }
    assert_eq!(player.spectator_export_frames(0, tick + 5), 0);
    let gap = player.outgoing_bytes().to_vec();

    assert_eq!(observer.spectator_receive(0, 0, &gap), 0);
    assert_eq!(observer.state().unwrap().tick, tick);
    assert_eq!(player.spectator_export_resume(), 0);
    let fresh = player.outgoing_bytes().to_vec();

    assert_eq!(observer.spectator_resume(&fresh), 0);
    assert_eq!(observer.state_hash(), player.state_hash());

    assert_eq!(observer.spectator_receive(0, 0, &[1, 2, 3]), 11);
    assert_eq!(observer.spectator_resume(&[1, 2, 3]), 11);
    assert_eq!(observer.spectator_receive(9, 0, &gap), 13, "unknown seat");
    assert_eq!(player.spectator_export_frames(9, 0), 13);
    assert_eq!(observer.step(&[]), 12, "an observer has no seat to step");
    // A run that already ticked cannot become an observer, nor a rollback session.
    assert_eq!(player.spectator_resume(&fresh), 13);
    let mut net = Session::create_net(CONTENT.as_bytes(), &terrain, SETUP.as_bytes(), 0);

    assert_eq!(net.spectator_resume(&fresh), 12);
    assert_eq!(net.spectator_export_frames(0, 0), 12);
}

#[test]
/// A rollback session is a source through the WASM surface too: two players over a link, a local observer session with
/// the same setup takes one player's checkpoint and then every message both players send, and ends on their hash.
fn a_local_observer_follows_rollback_players_through_the_ffi() {
    use crate::ffi::Session;

    let terrain = flat_terrain();
    let mut peers = [
        Session::create_net(CONTENT.as_bytes(), &terrain, SETUP.as_bytes(), 0),
        Session::create_net(CONTENT.as_bytes(), &terrain, SETUP.as_bytes(), 1),
    ];
    let mut observer = Session::create(CONTENT.as_bytes(), &terrain, SETUP.as_bytes());
    let mut in_flight: Vec<(u32, usize, Vec<u8>)> = Vec::new();

    assert_eq!(observer.error(), 0);
    for round in 0..500_u32 {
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
                if round > 120 {
                    assert_eq!(observer.spectator_receive(local, now, &bytes), 0);
                }
                in_flight.push((now + 2 * TICK_MS, 1 - index, bytes));
            }
        }
        if round == 120 {
            assert_eq!(peers[0].spectator_export_resume(), 0);
            let resume = peers[0].outgoing_bytes().to_vec();

            assert_eq!(observer.spectator_resume(&resume), 0);
        }
    }
    let tick = observer.state().unwrap().tick;
    let confirmed = peers[0].net().unwrap().confirmed_tick();

    assert!(
        tick > 300 && confirmed > 300,
        "the observer reached only tick {tick}"
    );
    let ours = |session: &Session| {
        session
            .net()
            .unwrap()
            .hashes()
            .iter()
            .find(|(at, _)| *at == confirmed)
            .map(|(_, hash)| *hash)
    };

    assert!(tick >= confirmed);
    assert_eq!(
        ours(&observer),
        ours(&peers[0]),
        "the observer differs from the players at tick {confirmed}"
    );
    assert!(ours(&peers[0]).is_some());
}

#[test]
/// A hot-seat run plays two clients over one source: with seat 255 the observer infers each message's sender from its
/// frames' clients, takes a message that mixes both clients, and ignores a heartbeat without frames; the states match.
fn any_seat_infers_the_sender_from_the_frames() {
    use botzin_game_schema::input::{ClientInput, TickInputs};

    use crate::ffi::{ANY_SEAT, Session};

    let terrain = flat_terrain();
    let make = || Session::create(CONTENT.as_bytes(), &terrain, SETUP.as_bytes());
    let mut player = make();
    let mut observer = make();
    let input = |client_id: u8, tick: u32| ClientInput {
        client_id,
        axes: [
            f32::from(u8::try_from((tick + u32::from(client_id)) / 6 % 3).unwrap()) - 1.0,
            0.0,
            0.0,
        ],
        yaw: 0.0,
        pitch: 0.0,
        fire: client_id == 0 && tick % 50 < 8,
        jump: false,
        first_person: false,
        free_look: false,
        equip_slot: None,
    };
    let play = |player: &mut Session, ticks: u32| {
        for _ in 0..ticks {
            let tick = player.state().unwrap().tick + 1;
            let bytes = botzin_input_codec::encode_tick_inputs(&TickInputs {
                tick,
                inputs: vec![input(0, tick), input(1, tick)],
            })
            .unwrap();

            assert_eq!(player.step(&bytes), 0);
        }
    };

    play(&mut player, 40);
    assert_eq!(player.spectator_export_resume(), 0);
    assert_eq!(observer.spectator_resume(player.outgoing_bytes()), 0);
    play(&mut player, 90);
    for seat in 0..2_u8 {
        let since = observer.state().unwrap().tick;

        assert_eq!(player.spectator_export_frames(seat, since), 0);
        let bytes = player.outgoing_bytes().to_vec();

        assert_eq!(observer.spectator_receive(ANY_SEAT, 0, &bytes), 0);
        if seat == 0 {
            // The first seat alone leaves the second one's inputs missing: the observer waits.
            assert_eq!(observer.state().unwrap().tick, since);
        }
    }
    assert_eq!(observer.state(), player.state());

    // A message that mixes both clients' frames, and then a heartbeat.
    play(&mut player, 12);
    let since = observer.state().unwrap().tick;
    let mut mixed: NetMessage = decode_message(&{
        assert_eq!(player.spectator_export_frames(0, since), 0);
        player.outgoing_bytes().to_vec()
    })
    .unwrap();

    assert_eq!(player.spectator_export_frames(1, since), 0);
    let other = decode_message(player.outgoing_bytes()).unwrap();

    mixed.frames.extend(other.frames);
    mixed.frames.sort_by_key(|frame| frame.tick);
    assert_eq!(
        observer.spectator_receive(ANY_SEAT, 0, &encode_message(&mixed).unwrap()),
        0
    );
    assert_eq!(observer.state(), player.state());
    mixed.frames.clear();
    mixed.commands.clear();
    assert_eq!(
        observer.spectator_receive(ANY_SEAT, 0, &encode_message(&mixed).unwrap()),
        0
    );
    assert_eq!(observer.state_hash(), player.state_hash());
}
