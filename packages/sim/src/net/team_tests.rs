//! Rooms of two to ten seats over a lossy, jittery mesh (every message through the real encoders): every peer stamps
//! its own inputs and talks to every other one. The oracles: every live peer confirms the same hashes; the straight
//! replay of the confirmed inputs (with the agreed departures applied after their tick) hashes the same; a page that
//! reloads from its checkpoint, every page reloading at once, and seats leaving on purpose (told directly, forwarded,
//! or learned from the directory without bytes) all end on that same history.
// spec: docs/specs/game/scenes/match.md#reconnecting

use botzin_game_schema::input::DebugCommand;
use botzin_game_schema::state::MatchState;

use super::message::{decode_message, encode_message};
use super::resume::{decode_departure, decode_resume};
use super::session::FAREWELL_MAX_BYTES;
use super::tests::{FLIGHT, Fixture, TICK_MS, sample, team_fixture};
use super::{NetSession, StepOutcome};
use crate::hash::state_hash;
use crate::tests::tick_with_compat as tick_with;
use crate::tick::TickBuffers;

/// A mesh of directed links with one latency, jitter and loss profile, from a fixed seed.
struct Mesh {
    /// `(deliver at, from, to, bytes)`.
    queue: Vec<(u32, u8, u8, Vec<u8>)>,
    /// A xorshift state.
    rng: u64,
    /// One-way base latency, ms.
    base: u32,
    /// Extra uniform jitter, ms.
    jitter: u32,
    /// Loss per thousand.
    loss: u32,
}

impl Mesh {
    /// A mesh with the given profile.
    const fn new(base: u32, jitter: u32, loss: u32) -> Self {
        Self {
            queue: Vec::new(),
            rng: 0x2545_f491_4f6c_dd1d,
            base,
            jitter,
            loss,
        }
    }

    /// The next pseudo-random number.
    const fn next(&mut self) -> u64 {
        self.rng ^= self.rng << 13;
        self.rng ^= self.rng >> 7;
        self.rng ^= self.rng << 17;
        self.rng
    }

    /// Puts `bytes` on the link `from -> to`.
    fn send(&mut self, now: u32, from: u8, to: u8, bytes: Vec<u8>) {
        if u32::try_from(self.next() % 1000).unwrap() < self.loss {
            return;
        }
        let extra = u32::try_from(self.next() % u64::from(self.jitter + 1)).unwrap();

        self.queue.push((now + self.base + extra, from, to, bytes));
    }

    /// Takes what is due at `now`, oldest arrival first.
    fn due(&mut self, now: u32) -> Vec<(u8, u8, Vec<u8>)> {
        let (mut ready, rest): (Vec<_>, Vec<_>) =
            self.queue.drain(..).partition(|(at, ..)| *at <= now);

        self.queue = rest;
        ready.sort_by_key(|(at, ..)| *at);
        ready
            .into_iter()
            .map(|(_, from, to, bytes)| (from, to, bytes))
            .collect()
    }

    /// Drops everything in flight to or from `id` (its connection closed).
    fn cut(&mut self, id: u8) {
        self.queue
            .retain(|(_, from, to, _)| *from != id && *to != id);
    }
}

/// A room: one session per seat (`None` while that page is gone), the mesh and the clock.
struct Room {
    /// The match.
    fixture: Fixture,
    /// The sessions by client id.
    peers: Vec<Option<NetSession>>,
    /// The links.
    mesh: Mesh,
    /// The clock, ms.
    now: u32,
    /// Whether the match is a sandbox.
    sandbox: bool,
    /// Commands each seat queues at a given local tick: `(seat, tick, command)`.
    script: Vec<(u8, u32, DebugCommand)>,
}

impl Room {
    /// A room of `count` seats.
    fn new(count: u8, sandbox: bool, mesh: Mesh) -> Self {
        let fixture = team_fixture(count);
        let peers = (0..count)
            .map(|id| Some(Self::fresh(&fixture, id, sandbox)))
            .collect();

        Self {
            fixture,
            peers,
            mesh,
            now: 0,
            sandbox,
            script: Vec::new(),
        }
    }

    /// A fresh session of seat `id`.
    fn fresh(fixture: &Fixture, id: u8, sandbox: bool) -> NetSession {
        if sandbox {
            NetSession::new_sandbox(&fixture.initial, id, TICK_MS).unwrap()
        } else {
            NetSession::new(&fixture.initial, id, TICK_MS).unwrap()
        }
    }

    /// The seats with a live page.
    fn live(&self) -> Vec<u8> {
        self.peers
            .iter()
            .enumerate()
            .filter(|(_, peer)| peer.is_some())
            .map(|(id, _)| u8::try_from(id).unwrap())
            .collect()
    }

    /// The session of seat `id`.
    fn peer(&mut self, id: u8) -> &mut NetSession {
        self.peers[usize::from(id)].as_mut().unwrap()
    }

    /// One frame of `TICK_MS`: every live page steps (unless `paused`), sends to every other live page, then takes
    /// what arrived.
    fn frame(&mut self, paused: bool) {
        let env = self.fixture.env();
        let live = self.live();

        for &id in &live {
            let peer = self.peers[usize::from(id)].as_mut().unwrap();

            if !paused && peer.stall().is_none() {
                let next = peer.state().tick + 1;

                for (_, _, command) in self
                    .script
                    .iter()
                    .filter(|(seat, at, _)| *seat == id && *at == next)
                {
                    peer.queue_command(command).unwrap();
                }
                let input = sample(id, peer.state(), true);

                assert_eq!(
                    peer.step(&env, self.now, input).unwrap(),
                    StepOutcome::Advanced
                );
            }
            for &to in live.iter().filter(|to| **to != id) {
                if let Some(message) = peer.outgoing_to(to, self.now) {
                    self.mesh
                        .send(self.now, id, to, encode_message(&message).unwrap());
                }
            }
        }
        for (from, to, bytes) in self.mesh.due(self.now) {
            if let Some(peer) = self.peers[usize::from(to)].as_mut() {
                peer.receive_from(&env, from, self.now, &decode_message(&bytes).unwrap())
                    .unwrap();
            }
        }
        self.now += TICK_MS;
    }

    /// Runs frames until every live page has confirmed `target` (simulating no further), and clears the limit.
    fn settle(&mut self, target: u32) {
        for id in self.live() {
            self.peer(id).set_limit(Some(target));
        }
        for _ in 0..20_000 {
            let live = self.live();

            if live.iter().all(|id| {
                self.peers[usize::from(*id)]
                    .as_ref()
                    .unwrap()
                    .confirmed_tick()
                    >= target
            }) {
                for id in live {
                    self.peer(id).set_limit(None);
                }
                return;
            }
            self.frame(false);
        }
        let confirmed: Vec<_> = self
            .live()
            .iter()
            .map(|id| {
                (
                    *id,
                    self.peers[usize::from(*id)]
                        .as_ref()
                        .unwrap()
                        .confirmed_tick(),
                )
            })
            .collect();

        panic!("the room never settled on {target}: {confirmed:?}");
    }

    /// Runs `frames` frames with every page stepping.
    fn run(&mut self, frames: u32) {
        for _ in 0..frames {
            self.frame(false);
        }
    }

    /// Seat `id`'s page goes away (a crash, a reload): its session is dropped and its links close.
    fn drop_page(&mut self, id: u8) {
        self.peers[usize::from(id)] = None;
        self.mesh.cut(id);
    }

    /// The pages of `returning` come back together, each from `checkpoints` (its own, possibly stale), then trade
    /// hand-overs with every live seat as the shell does: each side's hand-over is written before it merges any
    /// other, and every side merges every hand-over it was sent before anyone steps again.
    fn come_back(&mut self, returning: &[(u8, Vec<u8>)]) {
        let env = self.fixture.env();

        for (id, checkpoint) in returning {
            let mut fresh = Self::fresh(&self.fixture, *id, self.sandbox);

            fresh.merge_resume(&env, checkpoint).unwrap();
            self.peers[usize::from(*id)] = Some(fresh);
        }
        let live = self.live();
        let mut hand_overs = Vec::new();

        // Every seat that came back trades with every seat; every other seat trades with those that came back.
        for &(back, _) in returning {
            for &other in live.iter().filter(|other| **other != back) {
                let to_other = seat(&mut self.peers, back)
                    .export_resume_to(&env, other)
                    .unwrap();
                let to_back = seat(&mut self.peers, other)
                    .export_resume_to(&env, back)
                    .unwrap();

                hand_overs.push((other, to_other));
                hand_overs.push((back, to_back));
            }
        }
        hand_overs.dedup();
        for (to, bytes) in hand_overs {
            seat(&mut self.peers, to)
                .merge_resume(&env, &bytes)
                .unwrap();
        }
    }

    /// Every live page confirmed `target` with the same hash log as `reference`, without a desync.
    fn assert_agree(&self, target: u32, departures: &[(u8, u32)]) {
        let live: Vec<_> = self.peers.iter().flatten().collect();
        let first = live[0];
        let replay = straight_replay(&self.fixture, first, departures);

        for peer in &live {
            assert!(
                peer.confirmed_tick() >= target,
                "seat {} settled at {}",
                peer.local(),
                peer.confirmed_tick()
            );
            assert_eq!(peer.desync(), None, "seat {} desynced", peer.local());
            let upto = |log: &[(u32, u64)]| -> Vec<(u32, u64)> {
                log.iter()
                    .copied()
                    .filter(|(tick, _)| *tick <= target)
                    .collect()
            };

            assert_eq!(
                upto(peer.hashes()),
                upto(first.hashes()),
                "seat {} differs from seat {}",
                peer.local(),
                first.local()
            );
            assert_eq!(upto(peer.hashes()).len(), usize::try_from(target).unwrap());
            assert_eq!(peer.departures(), first.departures());
        }
        assert_eq!(
            upto_ticks(first.hashes(), target),
            upto_ticks(&replay, target),
            "the peers differ from the straight replay"
        );
    }
}

/// The session of seat `id` among `peers`.
fn seat(peers: &mut [Option<NetSession>], id: u8) -> &mut NetSession {
    peers[usize::from(id)].as_mut().unwrap()
}

/// The `(tick, hash)` entries up to `target`.
fn upto_ticks(log: &[(u32, u64)], target: u32) -> Vec<(u32, u64)> {
    log.iter()
        .copied()
        .filter(|(tick, _)| *tick <= target)
        .collect()
}

/// The hash of every confirmed tick of `session` replayed straight: the tick, then its confirmed sandbox commands in
/// client order, then every departure `(client, last)` right after tick `last + 1`.
fn straight_replay(
    fixture: &Fixture,
    session: &NetSession,
    departures: &[(u8, u32)],
) -> Vec<(u32, u64)> {
    let mut state: MatchState = fixture.initial.clone();
    let mut buffers = TickBuffers::new(256, 256, 256);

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
            for (_, _, command) in session
                .command_log
                .iter()
                .filter(|(at, _, _)| *at == inputs.tick)
            {
                let _ = crate::tick::apply_debug_command(
                    &fixture.content,
                    &mut state,
                    &fixture.world,
                    &mut buffers,
                    command,
                );
            }
            for (client, _) in departures
                .iter()
                .filter(|(_, last)| last + 1 == inputs.tick)
            {
                crate::tick::apply_leave_client(
                    &fixture.content,
                    &mut state,
                    &fixture.world,
                    &mut buffers,
                    *client,
                )
                .unwrap();
            }
            (inputs.tick, state_hash(&state))
        })
        .collect()
}

#[test]
/// INV-NET-002: two to ten seats over a lossy mesh confirm one history, the same as the straight replay.
fn rooms_of_two_to_ten_seats_confirm_one_history() {
    for count in [2_u8, 3, 5, 8, 10] {
        let mut room = Room::new(count, false, Mesh::new(40, 40, 50));

        room.run(160);
        room.settle(150);
        room.assert_agree(150, &[]);
        assert!(
            room.peers
                .iter()
                .flatten()
                .any(|peer| peer.stats().rollbacks > 0),
            "{count} seats never rolled back"
        );
    }
}

#[test]
/// A ten-seat room refuses an eleventh client; the limit is the original's `$MaxPlayers`.
fn a_room_holds_at_most_ten_clients() {
    let fixture = team_fixture(10);
    let mut eleven = fixture.initial.clone();
    let mut extra = eleven.clients[9].clone();

    extra.id = 10;
    eleven.clients.push(extra);
    assert!(NetSession::new(&fixture.initial, 9, TICK_MS).is_ok());
    assert!(NetSession::new(&eleven, 0, TICK_MS).is_err());
}

#[test]
/// One seat's page reloads from a stale checkpoint while the others hold inputs it stamped after it: it learns them
/// back from the others' hand-overs before it stamps again, and the room confirms one history.
fn a_reloaded_seat_resumes_a_six_seat_match_from_a_stale_checkpoint() {
    let mut room = Room::new(6, false, Mesh::new(30, 30, 40));

    room.run(120);
    let stale = room.peer(3).checkpoint().unwrap();

    room.run(60);
    room.drop_page(3);
    // The others pause (the seat is lost) but keep talking.
    for _ in 0..10 {
        room.frame(true);
    }
    room.come_back(&[(3, stale)]);
    room.run(200);
    room.settle(330);
    room.assert_agree(330, &[]);
}

#[test]
/// Every page of a ten-seat room reloads at once, each from its own checkpoint written at a different moment; the
/// hand-overs give every input any of them kept, and the match goes on to one history.
fn every_seat_of_a_ten_seat_room_reloads_at_once() {
    let mut room = Room::new(10, false, Mesh::new(30, 30, 40));
    let mut checkpoints = Vec::new();

    room.run(100);
    for id in 0..10_u8 {
        checkpoints.push((id, room.peer(id).checkpoint().unwrap()));
        room.run(3);
    }
    for id in 0..10 {
        room.drop_page(id);
    }
    room.come_back(&checkpoints);
    room.run(150);
    room.settle(260);
    room.assert_agree(260, &[]);
}

#[test]
/// Seats leave on purpose: the leaver's bytes reach two seats, a third forwards them, one seat first learns only the
/// seat and tick (the directory) and waits for the inputs, and a seat that reloads meanwhile from a checkpoint older
/// than the departure learns it from the hand-overs. Every seat removes the leaver right after its tick, the other
/// seats play on, and the straight replay with the departure applied matches.
fn a_departure_reaches_every_seat_and_the_others_play_on() {
    let mut room = Room::new(6, false, Mesh::new(30, 30, 40));
    let env_fixture = team_fixture(6);

    room.run(140);
    let old = room.peer(4).checkpoint().unwrap();

    room.run(10);
    let bytes = room.peer(2).farewell().unwrap();
    let departure = decode_departure(&bytes, &[0, 1, 2, 3, 4, 5]).unwrap();

    assert!(bytes.len() <= FAREWELL_MAX_BYTES);
    room.drop_page(2);
    room.drop_page(4);
    {
        let env = env_fixture.env();

        for id in [0, 1] {
            assert_eq!(room.peer(id).receive_departure(&env, &bytes).unwrap(), 2);
        }
        // The directory tells seat 5 the seat and tick only; seat 3 gets the bytes forwarded by seat 0.
        room.peer(5).depart_at(&env, 2, departure.tick).unwrap();
        assert_eq!(room.peer(3).receive_departure(&env, &bytes).unwrap(), 2);
    }
    room.run(20);
    {
        let env = env_fixture.env();

        // Forwarded bytes reach seat 5 later; merging the same departure again changes nothing else.
        assert_eq!(room.peer(5).receive_departure(&env, &bytes).unwrap(), 2);
        assert_eq!(room.peer(0).receive_departure(&env, &bytes).unwrap(), 2);
    }
    room.come_back(&[(4, old)]);
    room.run(200);
    room.settle(420);
    room.assert_agree(420, &[(2, departure.tick)]);
    for peer in room.peers.iter().flatten() {
        let state = peer.state();

        assert_eq!(peer.departures(), vec![(2, departure.tick)]);
        assert!(state.bots.iter().all(|bot| bot.client_id != 2));
        assert!(!state.playing_order.contains(&2));
        assert!(!state.clients[2].connected);
    }
}

#[test]
/// A seat that leaves before the match starts names tick 0: every other seat starts with it removed after tick 1.
fn a_seat_that_never_played_leaves_at_tick_zero() {
    let mut room = Room::new(4, false, Mesh::new(20, 10, 0));

    room.drop_page(1);
    {
        let fixture = team_fixture(4);
        let env = fixture.env();

        for id in [0, 2, 3] {
            room.peer(id).depart_at(&env, 1, 0).unwrap();
        }
    }
    room.run(120);
    room.settle(100);
    room.assert_agree(100, &[(1, 0)]);
    assert!(
        room.peer(0)
            .state()
            .bots
            .iter()
            .all(|bot| bot.client_id != 1)
    );
}

#[test]
/// A departure that names another tick for a known one, a confirmed tick already past, or the local seat is refused;
/// a seat that left cannot come back through a hand-over.
fn departures_that_do_not_fit_are_refused() {
    let mut room = Room::new(3, false, Mesh::new(20, 0, 0));

    room.run(80);
    room.settle(60);
    let fixture = team_fixture(3);
    let env = fixture.env();
    let bytes = room.peer(2).farewell().unwrap();
    let last = decode_departure(&bytes, &[0, 1, 2]).unwrap().tick;

    assert!(
        room.peer(0).depart_at(&env, 2, 10).is_err(),
        "a confirmed tick is past it"
    );
    assert!(
        room.peer(2).depart_at(&env, 2, last).is_err(),
        "the local seat"
    );
    assert_eq!(room.peer(0).receive_departure(&env, &bytes).unwrap(), 2);
    assert!(
        room.peer(0).depart_at(&env, 2, last + 1).is_err(),
        "another tick"
    );
    // Seat 2's own page, reloaded, is told by the others' hand-overs that it left.
    let hand_over = room.peer(0).checkpoint().unwrap();

    assert_eq!(
        decode_resume(&hand_over, 0, &[0, 1, 2]).unwrap().gone,
        vec![(2, last)]
    );
    let mut back = NetSession::new(&fixture.initial, 2, TICK_MS).unwrap();

    assert!(back.merge_resume(&env, &hand_over).is_err());
}

#[test]
/// A four-seat sandbox: every seat queues commands, a seat reloads from its checkpoint and another leaves; the
/// commands apply once, on the same tick everywhere, and the straight replay with commands and departure matches.
fn a_four_seat_sandbox_shares_commands_through_a_reload_and_a_departure() {
    let mut room = Room::new(4, true, Mesh::new(30, 30, 40));
    let item = |x: f32| DebugCommand::SpawnItem {
        item: "HealthPack".to_owned(),
        position: [x, 0.0, 30.0],
    };

    room.script = vec![
        (0, 20, item(1.0)),
        (1, 20, item(2.0)),
        (2, 45, item(3.0)),
        (3, 60, item(4.0)),
        (1, 130, item(5.0)),
        (3, 170, item(6.0)),
    ];
    room.run(110);
    let checkpoint = room.peer(1).checkpoint().unwrap();

    room.drop_page(1);
    for _ in 0..5 {
        room.frame(true);
    }
    room.come_back(&[(1, checkpoint)]);
    room.run(40);
    let bytes = room.peer(3).farewell().unwrap();
    let last = decode_departure(&bytes, &[0, 1, 2, 3]).unwrap().tick;

    room.drop_page(3);
    {
        let fixture = team_fixture(4);
        let env = fixture.env();

        for id in [0, 1, 2] {
            assert_eq!(room.peer(id).receive_departure(&env, &bytes).unwrap(), 3);
        }
    }
    room.run(120);
    room.settle(280);
    room.assert_agree(280, &[(3, last)]);
    let logged: Vec<_> = room
        .peer(0)
        .command_log
        .iter()
        .map(|(_, client, _)| *client)
        .collect();

    assert!(logged.contains(&0) && logged.contains(&1) && logged.contains(&2));
}

#[test]
/// A farewell holding more than a directory request takes (large sandbox commands, and a seat that acknowledges 90
/// ticks late, so many stamps are kept) stays within `FAREWELL_MAX_BYTES`, keeps its newest inputs up to its tick,
/// and keeps only commands of the inputs it carries.
fn a_farewell_is_bounded_and_keeps_its_newest_inputs() {
    let fixture = team_fixture(2);
    let env = fixture.env();
    let mut peers = [
        NetSession::new_sandbox(&fixture.initial, 0, TICK_MS).unwrap(),
        NetSession::new_sandbox(&fixture.initial, 1, TICK_MS).unwrap(),
    ];
    let big = DebugCommand::GiveWeapon {
        bot_id: 1,
        weapon: "w".repeat(400),
    };

    for tick in 1..=300 {
        let now = tick * TICK_MS;

        if tick % 5 == 0 {
            peers[0].queue_command(&big).unwrap();
        }
        for (index, peer) in peers.iter_mut().enumerate() {
            let input = sample(u8::try_from(index).unwrap(), peer.state(), true);

            assert_eq!(peer.step(&env, now, input).unwrap(), StepOutcome::Advanced);
        }
        let to_one = peers[0].outgoing_to(1, now);
        let to_zero = peers[1].outgoing_to(0, now);

        if let Some(message) = to_one {
            peers[1].receive_from(&env, 0, now, &message).unwrap();
        }
        if let Some(mut message) = to_zero {
            // Seat 1 acknowledges 90 ticks late, so seat 0 keeps that many stamps and their commands.
            message.ack = message.ack.saturating_sub(90);
            peers[0].receive_from(&env, 1, now, &message).unwrap();
        }
    }
    let bytes = peers[0].farewell().unwrap();
    let departure = decode_departure(&bytes, &[0, 1]).unwrap();
    let first = departure.inputs.first().map_or(u32::MAX, |(tick, _)| *tick);

    assert!(bytes.len() <= FAREWELL_MAX_BYTES, "{} bytes", bytes.len());
    assert!(departure.tick - first < 90, "nothing was left out");
    assert_eq!(
        departure.inputs.last().map(|(tick, _)| *tick),
        Some(departure.tick)
    );
    assert!(
        departure
            .commands
            .unwrap()
            .iter()
            .all(|(tick, _)| *tick >= first)
    );
}

#[test]
/// The stale-checkpoint Escape: a page that reloads from a checkpoint older than the stamps its peers confirmed names a
/// tick they are past, so they refuse it (no confirmed tick rolls back). The same page, once it merged every seat's
/// hand-over (the pending exit's release point), names its true last tick: every seat takes it and plays on.
fn a_reloaded_seat_offers_a_safe_farewell_only_after_it_caught_up() {
    let mut room = Room::new(4, false, Mesh::new(20, 10, 0));

    room.run(80);
    let stale = room.peer(2).checkpoint().unwrap();

    room.run(60);
    room.drop_page(2);
    let fixture = team_fixture(4);
    let env = fixture.env();
    let mut reloaded = NetSession::new(&fixture.initial, 2, TICK_MS).unwrap();

    reloaded.merge_resume(&env, &stale).unwrap();
    let early = reloaded.farewell().unwrap();
    let early_tick = decode_departure(&early, &[0, 1, 2, 3]).unwrap().tick;

    assert!(early_tick < room.peer(0).confirmed_tick());
    assert!(room.peer(0).receive_departure(&env, &early).is_err());
    room.come_back(&[(2, stale)]);
    let safe = room.peer(2).farewell().unwrap();
    let last = decode_departure(&safe, &[0, 1, 2, 3]).unwrap().tick;

    assert!(last >= room.peer(0).confirmed_tick());
    room.drop_page(2);
    for id in [0, 1, 3] {
        assert_eq!(room.peer(id).receive_departure(&env, &safe).unwrap(), 2);
    }
    room.run(150);
    room.settle(260);
    room.assert_agree(260, &[(2, last)]);
}
