//! Oracle tests for T-134 (ADR 0020, Decision 7, row B): two rollback peers over a bad link each export a
//! replay, the input and hash sections are byte-equal, a re-simulation from the exported runs alone reproduces
//! every chunk hash and digest, and recording allocates nothing per tick.

use botzin_codec_rs::{Value, decode};
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::{MatchState, TurnPhase};
use rmpv::Value as Wire;
use sha2::{Digest, Sha256};

use super::replay::{CHUNK_TICKS, ReplayHeader, ReplayVersions, digest_input, neutral};
use super::tests::{
    FLIGHT, Fixture, TICK_MS, Wire as Link, fixture, run_with, run_with_setup, sample,
};
use crate::hash::state_hash;
use crate::tests::tick_with_compat as tick_with;
use crate::tick::active_client;

/// A header like the shell's (the documents are not hashed in these tests).
pub(super) fn header() -> ReplayHeader {
    ReplayHeader {
        sim_build: "test-build".to_owned(),
        content_sha256: "c".repeat(64),
        terrain_sha256: "t".repeat(64),
        shapes_sha256: "s".repeat(64),
        versions: ReplayVersions {
            sim_release: "sim-rel".to_owned(),
            client: "client-1".to_owned(),
            assets: "assets-1".to_owned(),
        },
        setup: "{}".to_owned(),
        seed: [2, 3],
        tick_ms: TICK_MS,
        seats: Vec::new(),
    }
}

/// The field `name` of an odinlite object.
fn field<'a>(value: &'a Value, name: &str) -> &'a Value {
    let Value::Object(entries) = value else {
        panic!("not an object");
    };

    entries
        .iter()
        .find(|(key, _)| matches!(key, Value::Plain(Wire::String(text)) if text.as_str() == Some(name)))
        .map_or_else(|| panic!("no field {name}"), |(_, value)| value)
}

/// The items of an array value.
fn items(value: &Value) -> &[Value] {
    let Value::Array(list) = value else {
        panic!("not an array");
    };

    list
}

/// An unsigned integer value.
fn uint(value: &Value) -> u64 {
    let Value::Plain(wire) = value else {
        panic!("not plain");
    };

    wire.as_u64().unwrap()
}

/// A number written as a float or as the integer the codec shrinks it to.
fn number(value: &Value) -> f32 {
    let Value::Plain(wire) = value else {
        panic!("not plain");
    };
    let value_f64 = wire
        .as_f64()
        .or_else(|| {
            wire.as_i64()
                .map(|integer| f64::from(i32::try_from(integer).unwrap()))
        })
        .unwrap();

    #[expect(clippy::cast_possible_truncation, reason = "the runs hold f32 values")]
    let narrow = value_f64 as f32;

    narrow
}

/// The inputs of client `index` for ticks `1..=end`, rebuilt from its runs alone.
fn expand(runs: &Value, id: u8, end: u32) -> Vec<ClientInput> {
    let mut runs = items(runs).iter().peekable();
    let mut current = neutral(id);
    let mut all = Vec::new();

    for tick in 1..=end {
        if let Some(run) = runs.next_if(|run| uint(&items(run)[0]) == u64::from(tick)) {
            let run = items(run);
            let flags = uint(&run[6]);

            current = ClientInput {
                client_id: id,
                axes: [number(&run[1]), number(&run[2]), number(&run[3])],
                yaw: number(&run[4]),
                pitch: number(&run[5]),
                fire: flags & 1 != 0,
                jump: flags & 2 != 0,
                first_person: flags & 4 != 0,
                free_look: flags & 8 != 0,
                equip_slot: match &run[7] {
                    Value::Plain(Wire::Nil) => None,
                    other => Some(u8::try_from(uint(other)).unwrap()),
                },
            };
        }
        all.push(current);
    }

    all
}

/// The scripted player of the T-127 spike, after `createFireScript`: leaves its first own turn to the clock, then
/// on each own turn aims, walks on every third turn, and holds the trigger for ten ticks.
struct Script {
    /// The client.
    local: u8,
    /// Own turns seen.
    episodes: u32,
    /// Inside an own turn.
    in_active: bool,
    /// Ticks into the turn.
    k: u32,
    /// Shots fired.
    fired: u32,
}

impl Script {
    /// A script for `local`.
    const fn new(local: u8) -> Self {
        Self {
            local,
            episodes: 0,
            in_active: false,
            k: 0,
            fired: 0,
        }
    }

    /// The input for the next tick.
    fn next(&mut self, state: &MatchState) -> ClientInput {
        let mut input = neutral(self.local);

        if state.turn.phase != TurnPhase::Active || active_client(state) != Some(self.local) {
            self.in_active = false;
            return input;
        }
        if !self.in_active {
            self.in_active = true;
            self.episodes += 1;
            self.k = 0;
        }
        let k = self.k;

        self.k += 1;
        if self.episodes <= 1 || self.fired >= 40 {
            return input;
        }
        let sign = if self.episodes.is_multiple_of(2) {
            1.0
        } else {
            -1.0
        };
        let (fire_from, special) = if self.episodes.is_multiple_of(3) {
            (60, true)
        } else {
            (0, false)
        };

        if special && k < 8 {
            input.yaw = 0.015 * sign;
            input.pitch = -0.01;
        } else if special && (8..20).contains(&k) {
            input.axes = [0.0, 1.0, 0.0];
        } else if (fire_from..fire_from + 10).contains(&k) {
            input.fire = true;
            input.first_person = true;
            input.free_look = true;
        } else if k == fire_from + 10 {
            self.fired += 1;
        }

        input
    }
}

/// Plays `target` ticks over a lossy 60 ms link with `scripted` players, then checks every row-B property.
/// Returns the replay size in bytes.
fn check_match(fixture: &Fixture, target: u32, scripted: bool, equip: bool) -> usize {
    let mut link = Link::new(60, 20, 20);
    let mut scripts = [Script::new(0), Script::new(1)];
    let run = run_with(
        fixture,
        &mut link,
        target,
        [0, 7],
        &mut |index, client, state| {
            if scripted {
                scripts[index].next(state)
            } else {
                let next = state.tick + 1;
                let mine =
                    active_client(state) == Some(client) && state.turn.phase == TurnPhase::Active;

                ClientInput {
                    axes: [
                        f32::from(u8::try_from(next / 7 % 3).unwrap()) - 1.0,
                        0.0,
                        0.0,
                    ],
                    fire: mine && next % 40 < 10,
                    equip_slot: (equip && next.is_multiple_of(53)).then_some(1),
                    ..neutral(client)
                }
            }
        },
    );
    let [a, b] = &run.peers;

    assert_eq!(a.confirmed_tick(), target);
    assert_eq!(b.confirmed_tick(), target);
    assert!(
        a.stats().rollbacks + b.stats().rollbacks > 0,
        "no rollback happened"
    );
    let bytes_a = a.export_replay(target, "limit").unwrap();
    let bytes_b = b.export_replay(target, "limit").unwrap();
    let (root_a, root_b) = (decode(&bytes_a).unwrap(), decode(&bytes_b).unwrap());

    // The input and hash sections are equal, and so is the whole file.
    assert_eq!(field(&root_a, "inputs"), field(&root_b, "inputs"));
    assert_eq!(field(&root_a, "chunks"), field(&root_b, "chunks"));
    assert_eq!(bytes_a, bytes_b, "the two peers exported different bytes");

    // The replay alone is enough to re-simulate: rebuild the inputs from the runs, run the plain tick, and
    // reproduce every chunk hash and every input digest.
    let runs = items(field(&root_a, "inputs"));
    let per_client = [expand(&runs[0], 0, target), expand(&runs[1], 1, target)];
    let mut state = fixture.initial.clone();
    let mut digests = [Sha256::new(), Sha256::new()];
    let mut hashes = Vec::new();
    let mut chunk_hashes = Vec::new();

    for tick in 1..=target {
        let index = usize::try_from(tick - 1).unwrap();
        let inputs: Vec<ClientInput> = per_client.iter().map(|list| list[index]).collect();

        for (digest, input) in digests.iter_mut().zip(&inputs) {
            digest_input(digest, tick, input);
        }
        let _ = tick_with(
            &fixture.content,
            &mut state,
            &TickInputs { tick, inputs },
            &fixture.world,
            &FLIGHT,
        )
        .unwrap();
        hashes.push((tick, state_hash(&state)));
        if tick % CHUNK_TICKS == 0 {
            let digest = |sha: &Sha256| Value::ArrayBuffer(sha.clone().finalize().to_vec());

            chunk_hashes.push(Value::Array(vec![
                Value::Plain(Wire::from(u64::from(tick))),
                Value::Plain(Wire::from(state_hash(&state))),
                Value::Array(vec![digest(&digests[0]), digest(&digests[1])]),
                Value::Plain(Wire::Nil),
            ]));
        }
    }
    assert_eq!(a.hashes(), hashes.as_slice());
    assert_eq!(field(&root_a, "chunks"), &Value::Array(chunk_hashes));
    assert_eq!(
        items(field(&root_a, "chunks")).len(),
        usize::try_from(target / CHUNK_TICKS).unwrap()
    );
    assert_eq!(*field(&root_a, "signatures"), Value::Plain(Wire::Nil));
    bytes_a.len()
}

#[test]
/// Row B, quick: a synthetic stick and trigger pattern with equip edges.
#[expect(clippy::print_stdout, reason = "the test reports the measured size")]
fn two_peers_export_byte_equal_replays() {
    let fixture = fixture();
    let size = check_match(&fixture, 1_500, false, true);

    println!("synthetic pattern: {size} B for 1500 ticks");
}

#[test]
/// Row B, full length: the T-127 scripted match, 600 s of play. Reports the replay size per minute.
#[expect(clippy::print_stdout, reason = "the test reports the measured size")]
fn a_ten_minute_match_reports_its_replay_size() {
    let fixture = fixture();
    let ticks = 18_750;
    let size = check_match(&fixture, ticks, true, false);
    let minutes = f64::from(ticks) * f64::from(TICK_MS) / 60_000.0;

    println!(
        "scripted match: {size} B for {ticks} ticks, {:.0} B per minute",
        f64::from(u32::try_from(size).unwrap()) / minutes
    );
    assert!(size < 200_000, "a 10-minute replay grew to {size} B");
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
/// Recording a confirmed tick makes no heap allocation, including chunk digests and the runs that change, and a
/// full recorder stops recording without allocating either.
#[expect(clippy::print_stdout, reason = "the test reports the measured size")]
fn recording_a_tick_allocates_nothing() {
    use super::replay::{Recorder, ReplayLimits};

    let ticks = 10_000_u32;
    let limits = ReplayLimits {
        max_ticks: ticks,
        max_runs: 12_000,
    };
    let mut recorder = Recorder::new(header(), [0, 1], limits);
    let mut allocations = 0;

    for tick in 1..=ticks {
        let wobble = f32::from(u8::try_from(tick % 5).unwrap());
        let inputs = [
            ClientInput {
                axes: [0.0, wobble, 0.0],
                fire: tick % 40 < 10,
                ..neutral(0)
            },
            ClientInput {
                yaw: if tick % 7 == 0 { 0.015 } else { 0.0 },
                equip_slot: (tick % 53 == 0).then_some(2),
                ..neutral(1)
            },
        ];
        let measured =
            allocation_counter::measure(|| recorder.record(tick, u64::from(tick), &inputs));

        allocations += measured.count_total;
    }
    println!("recorder: {allocations} allocations over {ticks} ticks");
    assert_eq!(recorder.recorded_tick(), ticks);
    assert_eq!(recorder.capped_at(), None);
    assert_eq!(allocations, 0);

    // A recorder that is too small stops, and stays quiet.
    let mut small = Recorder::new(
        header(),
        [0, 1],
        ReplayLimits {
            max_ticks: 100,
            max_runs: 10,
        },
    );
    let mut allocations = 0;

    for tick in 1..=100_u32 {
        let wobble = f32::from(u8::try_from(tick % 5).unwrap());
        let inputs = [
            ClientInput {
                axes: [0.0, wobble, 0.0],
                ..neutral(0)
            },
            neutral(1),
        ];
        let measured = allocation_counter::measure(|| small.record(tick, 0, &inputs));

        allocations += measured.count_total;
    }
    assert_eq!(allocations, 0);
    assert_eq!(small.capped_at(), Some(11));
    assert_eq!(small.recorded_tick(), 10);
    let root = decode(&small.export(100, "capped").unwrap()).unwrap();

    assert_eq!(
        *field(field(field(&root, "header"), "end"), "tick"),
        Value::Plain(Wire::from(10_u64))
    );
    assert_eq!(
        *field(field(field(&root, "header"), "end"), "capped"),
        Value::Plain(Wire::Boolean(true))
    );
}

/// The versions in the export header, and the format version that introduced them.
// spec: docs/specs/release/versions.md#carrying-the-versions
#[test]
fn the_header_carries_the_three_versions_as_the_caller_named_them() {
    let fixture = fixture();
    let mut link = Link::new(0, 0, 0);
    let run = run_with(&fixture, &mut link, 60, [0, 1], &mut |_, client, _| {
        neutral(client)
    });
    let root = decode(&run.peers[0].export_replay(60, "limit").unwrap()).unwrap();
    let versions = field(field(&root, "header"), "versions");
    let text = |name: &str| field(versions, name).clone();

    assert_eq!(text("sim"), Value::Plain(Wire::from("sim-rel")));
    assert_eq!(text("client"), Value::Plain(Wire::from("client-1")));
    assert_eq!(text("assets"), Value::Plain(Wire::from("assets-1")));
    // Version 2 introduced the versions; version 3 (T-526) added the seats and signatures beside them; version 4
    // (T-528) the departures.
    assert_eq!(*field(&root, "version"), Value::Plain(Wire::from(4_u64)));
    assert_eq!(super::replay::VERSION, 4);
}

/// A header that leaves any of the three versions empty is refused when recording starts.
// spec: docs/specs/release/versions.md#carrying-the-versions
#[test]
fn recording_refuses_a_header_that_names_no_version() {
    let fixture = fixture();
    let limits = super::replay::ReplayLimits {
        max_ticks: 10,
        max_runs: 10,
    };

    for blank in 0..3 {
        let mut header = header();
        let field = match blank {
            0 => &mut header.versions.sim_release,
            1 => &mut header.versions.client,
            _ => &mut header.versions.assets,
        };

        field.clear();
        let mut peer = super::session::NetSession::new(&fixture.initial, 0, TICK_MS).unwrap();

        assert!(peer.start_recording(header, limits).is_err(), "{blank}");
        assert!(peer.recorder().is_none());
    }
}

/// The per-match secrets and nonces of the two seats in the signed tests (the shell draws them at random).
const SECRETS: [[u8; 32]; 2] = [[0x11; 32], [0x22; 32]];
/// The seats' commit-reveal nonces.
const NONCES: [[u8; 32]; 2] = [[0x33; 32], [0x44; 32]];

/// A signed header: both seats with their keys, a guest at level 1 and an account at level 2, and the seed of their
/// commit-reveal (T-526).
pub(super) fn signed_header() -> ReplayHeader {
    use super::integrity::{commitment, public_key, seed_from_reveals};
    use super::replay::ReplaySeat;

    let mut header = header();

    header.seats = vec![
        ReplaySeat {
            key: public_key(&SECRETS[0]),
            account: None,
            level: 1,
            commitment: commitment(&NONCES[0]),
            reveal: NONCES[0],
        },
        ReplaySeat {
            key: public_key(&SECRETS[1]),
            account: Some("acc-1".to_owned()),
            level: 2,
            commitment: commitment(&NONCES[1]),
            reveal: NONCES[1],
        },
    ];
    header.seed = seed_from_reveals(&NONCES);
    header
}

/// Two peers over a bad link, each recording a signed replay and signing its own chunks; then each passes its
/// signatures (every whole chunk and the tail) to the other, as the shell does over the network.
fn signed_run(fixture: &Fixture, target: u32) -> super::tests::Run {
    let limits = super::replay::ReplayLimits {
        max_ticks: target,
        max_runs: usize::try_from(target).unwrap(),
    };
    let mut link = Link::new(40, 20, 2);
    let mut run = run_with_setup(
        fixture,
        &mut link,
        target,
        [0, 7],
        &mut |_, client, state| sample(client, state, true),
        &mut |index, peer| {
            peer.start_recording(signed_header(), limits).unwrap();
            peer.recorder_mut()
                .unwrap()
                .set_signer(u8::try_from(index).unwrap(), &SECRETS[index])
                .unwrap();
        },
    );

    for peer in &mut run.peers {
        let end = peer.recorder_mut().unwrap().sign_end().unwrap();

        assert_eq!(end, target);
    }
    let ticks: Vec<u32> = (1..=target)
        .filter(|tick| tick.is_multiple_of(CHUNK_TICKS) || *tick == target)
        .collect();

    for (from, to) in [(0_usize, 1_usize), (1, 0)] {
        let client = u8::try_from(from).unwrap();

        for tick in &ticks {
            let signature = run.peers[from]
                .recorder()
                .unwrap()
                .signature(client, *tick)
                .unwrap();

            run.peers[to]
                .recorder_mut()
                .unwrap()
                .add_signature(client, *tick, &signature)
                .unwrap();
        }
    }
    run
}

#[test]
/// T-526 (INV-NET-007, ADR 0020 follow-up E): both peers of a signed match export byte-equal replays whose every
/// checkpoint carries both seats' signatures; each verifies against its seat's header key over the recorded digest
/// and hash; the root names the scheme and the match id, and the header carries the seats as the caller named them.
fn signed_peers_export_byte_equal_fully_signed_replays() {
    use super::integrity::{chunk_message, start_digest, verify};

    let fixture = fixture();
    let target = 1_234;
    let run = signed_run(&fixture, target);
    let [a, b] = &run.peers;
    let bytes = a.export_replay(target, "limit").unwrap();

    assert_eq!(bytes, b.export_replay(target, "limit").unwrap());
    let root = decode(&bytes).unwrap();
    let header = signed_header();
    let match_id = start_digest(&header, &[0, 1]);
    let signatures = field(&root, "signatures");

    assert_eq!(
        *field(signatures, "scheme"),
        Value::Plain(Wire::from("ed25519"))
    );
    assert_eq!(
        *field(signatures, "matchId"),
        Value::ArrayBuffer(match_id.to_vec())
    );
    assert_eq!(a.recorder().unwrap().match_id(), &match_id);
    let seats = items(field(field(field(&root, "header"), "start"), "seats"));

    assert_eq!(seats.len(), 2);
    for (seat, expected) in seats.iter().zip(&header.seats) {
        assert_eq!(
            *field(seat, "key"),
            Value::ArrayBuffer(expected.key.to_vec())
        );
        assert_eq!(
            *field(seat, "level"),
            Value::Plain(Wire::from(u64::from(expected.level)))
        );
        assert_eq!(
            *field(seat, "reveal"),
            Value::ArrayBuffer(expected.reveal.to_vec())
        );
    }
    assert_eq!(*field(&seats[0], "account"), Value::Plain(Wire::Nil));
    assert_eq!(
        *field(&seats[1], "account"),
        Value::Plain(Wire::from("acc-1"))
    );
    let chunks = items(field(&root, "chunks"));

    assert_eq!(
        chunks.len(),
        usize::try_from(target / CHUNK_TICKS + 1).unwrap()
    );
    for chunk in chunks {
        let [tick, hash, digests, signatures] = items(chunk) else {
            panic!("a chunk has four slots");
        };
        let tick = u32::try_from(uint(tick)).unwrap();

        for (seat, (digest, signature)) in items(digests).iter().zip(items(signatures)).enumerate()
        {
            let (Value::ArrayBuffer(digest), Value::ArrayBuffer(signature)) = (digest, signature)
            else {
                panic!("chunk {tick}: seat {seat} is not signed");
            };
            let message = chunk_message(
                &match_id,
                tick,
                u8::try_from(seat).unwrap(),
                digest.as_slice().try_into().unwrap(),
                uint(hash),
            );
            let signature: [u8; 64] = signature.as_slice().try_into().unwrap();

            assert!(
                verify(&header.seats[seat].key, &message, &signature),
                "chunk {tick} seat {seat}"
            );
            assert!(
                !verify(&header.seats[1 - seat].key, &message, &signature),
                "chunk {tick} seat {seat}"
            );
        }
    }
}

#[test]
/// T-526 (INV-NET-007, ADR 0020 Decision 3.3): a peer keeps another seat's chunk signature only when it verifies
/// against that seat's key and the inputs it confirmed: one flipped byte, a signature of another chunk, the other
/// seat's own signature offered in this seat's name, and one by a key outside the match are each refused as
/// forged; a chunk not confirmed yet is reported as such, and an unsigned replay keeps no signatures.
fn a_forged_chunk_signature_is_refused() {
    use super::integrity::{SeatSigner, chunk_message};
    use super::replay::SignatureError;

    let fixture = fixture();
    let run = signed_run(&fixture, 240);
    let [a, b] = run.peers;
    let mut b = b;
    let own = a.recorder().unwrap().signature(0, 30).unwrap();
    let later = a.recorder().unwrap().signature(0, 60).unwrap();
    let theirs = b.recorder().unwrap().signature(1, 30).unwrap();
    let recorder = b.recorder_mut().unwrap();
    let mut flipped = own;

    flipped[9] ^= 0x01;
    assert_eq!(recorder.add_signature(0, 30, &own), Ok(()));
    assert_eq!(
        recorder.add_signature(0, 30, &flipped),
        Err(SignatureError::Forged)
    );
    assert_eq!(
        recorder.add_signature(0, 30, &later),
        Err(SignatureError::Forged)
    );
    assert_eq!(
        recorder.add_signature(1, 30, &own),
        Err(SignatureError::Forged)
    );
    assert_eq!(
        recorder.add_signature(0, 30, &theirs),
        Err(SignatureError::Forged)
    );
    // A stranger's key signing seat 0's exact message.
    let stranger = SeatSigner::new(&[0x55; 32]);
    let (digest, hash) = {
        let root = decode(&a.export_replay(240, "limit").unwrap()).unwrap();
        let chunk = items(&items(field(&root, "chunks"))[0]);
        let Value::ArrayBuffer(digest) = &items(&chunk[2])[0] else {
            panic!("digest");
        };

        (
            <[u8; 32]>::try_from(digest.as_slice()).unwrap(),
            uint(&chunk[1]),
        )
    };
    let message = chunk_message(recorder.match_id(), 30, 0, &digest, hash);

    assert_eq!(
        recorder.add_signature(0, 30, &stranger.sign(&message)),
        Err(SignatureError::Forged)
    );
    assert_eq!(
        recorder.add_signature(0, 270, &own),
        Err(SignatureError::NotConfirmed)
    );
    assert_eq!(
        recorder.add_signature(0, 31, &own),
        Err(SignatureError::NoChunk)
    );
    assert_eq!(
        recorder.add_signature(7, 30, &own),
        Err(SignatureError::UnknownSeat)
    );

    // An unsigned recording keeps nothing.
    let mut plain = super::replay::Recorder::new(
        header(),
        [0, 1],
        super::replay::ReplayLimits {
            max_ticks: 30,
            max_runs: 30,
        },
    );

    plain.record(1, 0, &[neutral(0), neutral(1)]);
    assert_eq!(
        plain.add_signature(0, 1, &own),
        Err(SignatureError::Unsigned)
    );
}

#[test]
/// T-526 (INV-NET-009, ADR 0020 Decision 3.1): the seed is the first 8 bytes of `SHA-256(r_0 ‖ r_1)` as two
/// little-endian words, in seat order; a commitment is `SHA-256(r)`; recording refuses a header whose seed is not
/// the seats' commit-reveal, a reveal that does not match its commitment, a shared or invalid key, a level outside
/// 1 to 3, an empty account id, or seats that are not one per client; and a signer whose key is not its seat's.
fn the_seed_is_the_commit_reveal_and_recording_checks_the_seats() {
    use super::integrity::{commitment, public_key, seed_from_reveals};

    let mut whole = Sha256::new();

    whole.update(NONCES[0]);
    whole.update(NONCES[1]);
    let bytes: [u8; 32] = whole.finalize().into();

    assert_eq!(
        seed_from_reveals(&NONCES),
        [
            u32::from_le_bytes(bytes[0..4].try_into().unwrap()),
            u32::from_le_bytes(bytes[4..8].try_into().unwrap()),
        ]
    );
    assert_ne!(
        seed_from_reveals(&NONCES),
        seed_from_reveals(&[NONCES[1], NONCES[0]])
    );
    assert_eq!(
        commitment(&NONCES[0]),
        <[u8; 32]>::from(Sha256::digest(NONCES[0]))
    );

    let fixture = fixture();
    let limits = super::replay::ReplayLimits {
        max_ticks: 10,
        max_runs: 10,
    };
    let refuse = |edit: &dyn Fn(&mut ReplayHeader), why: &str| {
        let mut header = signed_header();

        edit(&mut header);
        let mut peer = super::session::NetSession::new(&fixture.initial, 0, TICK_MS).unwrap();

        assert!(peer.start_recording(header, limits).is_err(), "{why}");
        assert!(peer.recorder().is_none(), "{why}");
    };

    refuse(&|header| header.seed[0] ^= 1, "seed");
    refuse(&|header| header.seats[1].reveal[0] ^= 1, "reveal");
    refuse(&|header| header.seats[1].commitment[0] ^= 1, "commitment");
    refuse(
        &|header| header.seats[1].key = header.seats[0].key,
        "shared key",
    );
    refuse(&|header| header.seats[1].key = [0; 32], "small-order key");
    refuse(&|header| header.seats[0].level = 0, "level 0");
    refuse(&|header| header.seats[0].level = 4, "level 4");
    refuse(
        &|header| header.seats[0].account = Some(String::new()),
        "empty account",
    );
    refuse(&|header| header.seats.truncate(1), "one seat");

    let mut peer = super::session::NetSession::new(&fixture.initial, 0, TICK_MS).unwrap();

    peer.start_recording(signed_header(), limits).unwrap();
    let recorder = peer.recorder_mut().unwrap();

    assert!(
        recorder.set_signer(0, &SECRETS[1]).is_err(),
        "seat 1's secret"
    );
    assert!(recorder.set_signer(2, &SECRETS[0]).is_err(), "not a seat");
    assert!(recorder.set_signer(0, &SECRETS[0]).is_ok());
    assert_eq!(public_key(&SECRETS[0]), signed_header().seats[0].key);
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
#[expect(
    clippy::print_stdout,
    reason = "the test reports the measured cost per chunk"
)]
/// T-526 (ADR 0020 Decision 3.5): a signed recorder still allocates nothing per tick, signing included, and the
/// cost of one sign-and-verify pair is reported.
fn signing_a_chunk_allocates_nothing() {
    use super::integrity::{chunk_message, verify};
    use super::replay::{Recorder, ReplayLimits};

    let ticks = 3_000_u32;
    let mut recorder = Recorder::new(
        signed_header(),
        [0, 1],
        ReplayLimits {
            max_ticks: ticks,
            max_runs: 4_000,
        },
    );

    recorder.set_signer(0, &SECRETS[0]).unwrap();
    let mut allocations = 0;
    let started = std::time::Instant::now();

    for tick in 1..=ticks {
        let inputs = [
            ClientInput {
                fire: tick % 40 < 10,
                ..neutral(0)
            },
            neutral(1),
        ];
        let measured =
            allocation_counter::measure(|| recorder.record(tick, u64::from(tick), &inputs));

        allocations += measured.count_total;
    }
    let elapsed = started.elapsed();

    assert_eq!(allocations, 0);
    let chunks = ticks / CHUNK_TICKS;

    for chunk in 1..=chunks {
        assert!(
            recorder.signature(0, chunk * CHUNK_TICKS).is_some(),
            "chunk {chunk}"
        );
        assert!(
            recorder.signature(1, chunk * CHUNK_TICKS).is_none(),
            "chunk {chunk}"
        );
    }
    let signature = recorder.signature(0, CHUNK_TICKS).unwrap();
    let message = chunk_message(recorder.match_id(), 1, 0, &[0; 32], 0);
    let verified = std::time::Instant::now();
    let _ = verify(&signed_header().seats[0].key, &message, &signature);

    println!(
        "signed recorder: {allocations} allocations over {ticks} ticks, {chunks} chunks signed in {elapsed:?} \
         (with recording), one verify {:?}",
        verified.elapsed()
    );
}

/// A seat that leaves on purpose is recorded in the replay (T-528, ADR 0062 "dropped"): the survivor's export names
/// the departure, and the replay's inputs re-simulated with `leave_client` right after tick `last + 1` reproduce every
/// checkpoint the survivor confirmed, ending with the leaver marked dropped. A replay cut before the departure lands
/// names none.
// ADR 0062
#[test]
fn a_departure_is_recorded_and_re_simulates() {
    use super::{Stall, StepOutcome};

    let fixture = fixture();
    let env = fixture.env();
    let mut link = Link::new(0, 0, 0);
    // The recording has room past the 150 ticks both peers play together.
    let mut run = run_with_setup(
        &fixture,
        &mut link,
        150,
        [0, 0],
        &mut |_, client, _| neutral(client),
        &mut |_, peer| {
            let limits = super::replay::ReplayLimits {
                max_ticks: 1_000,
                max_runs: 1_000,
            };

            peer.start_recording(header(), limits).unwrap();
        },
    );
    let farewell = run.peers[1].farewell().unwrap();

    assert_eq!(run.peers[0].receive_departure(&env, &farewell).unwrap(), 1);
    let [(client, last)] = run.peers[0].departures()[..] else {
        panic!("one departure");
    };
    let target = (last + 2 * CHUNK_TICKS) / CHUNK_TICKS * CHUNK_TICKS + 7;
    let survivor = &mut run.peers[0];
    let mut now = 10_000;

    survivor.set_limit(Some(target));
    while survivor.confirmed_tick() < target {
        now += TICK_MS;
        match survivor.step(&env, now, neutral(0)).unwrap() {
            StepOutcome::Advanced | StepOutcome::Stalled(Stall::Window) => {}
            StepOutcome::Stalled(Stall::Limit) => break,
        }
    }
    assert_eq!(survivor.confirmed_tick(), target);
    assert_eq!(client, 1);

    let root = decode(&survivor.export_replay(target, "verdict").unwrap()).unwrap();
    let departures = field(field(field(&root, "header"), "end"), "departures");
    let uint_value = |number: u32| Value::Plain(Wire::from(u64::from(number)));

    assert_eq!(
        departures,
        &Value::Array(vec![Value::Array(vec![uint_value(1), uint_value(last)])])
    );
    // A replay that ends before the departure lands carries none.
    let early = decode(&survivor.export_replay(last, "cut").unwrap()).unwrap();

    assert_eq!(
        field(field(field(&early, "header"), "end"), "departures"),
        &Value::Array(Vec::new())
    );

    // The replay alone re-simulates: its inputs, plus the leave after tick `last + 1`.
    let runs = items(field(&root, "inputs"));
    let per_client = [expand(&runs[0], 0, target), expand(&runs[1], 1, target)];
    let mut state = fixture.initial.clone();
    let mut buffers = crate::tick::TickBuffers::new(0, 0, 0);
    let mut chunk_hashes = Vec::new();

    for tick in 1..=target {
        let index = usize::try_from(tick - 1).unwrap();
        let inputs: Vec<ClientInput> = per_client.iter().map(|list| list[index]).collect();

        if tick > last {
            assert_eq!(inputs[1], neutral(1), "the leaver plays after {last}");
        }
        let _ = tick_with(
            &fixture.content,
            &mut state,
            &TickInputs { tick, inputs },
            &fixture.world,
            &FLIGHT,
        )
        .unwrap();
        if tick == last + 1 {
            crate::tick::apply_leave_client(
                &fixture.content,
                &mut state,
                &fixture.world,
                &mut buffers,
                1,
            )
            .unwrap();
        }
        if tick % CHUNK_TICKS == 0 || tick == target {
            chunk_hashes.push((tick, state_hash(&state)));
        }
    }
    let recorded: Vec<(u32, u64)> = items(field(&root, "chunks"))
        .iter()
        .map(|chunk| {
            let chunk = items(chunk);

            (u32::try_from(uint(&chunk[0])).unwrap(), uint(&chunk[1]))
        })
        .collect();

    assert_eq!(recorded, chunk_hashes);
    assert_eq!(state_hash(&state), state_hash(survivor.state()));
    let reports = crate::report::end_report(&state);

    assert!(reports[1].dropped, "the leaver is dropped");
    assert!(!reports[0].dropped);
}

/// The leaver's own replay never names its own departure (T-528, ADR 0062 "dropped"; the `HYPOTHESIS` of attempt 3,
/// confirmed): a session lists only the other seats' departures ([`super::NetSession::departures`]), and the leaver
/// confirms no tick past its last stamped one, so whatever it exports ends before its departure lands (`last + 1`) and
/// reads "not dropped" for itself. The validator must take such a replay as silent on that seat, never as a
/// disagreement with the survivor's (`apps/match-validator`, the dropped rule).
// ADR 0062
#[test]
fn a_leavers_own_replay_ends_before_its_departure_lands() {
    let fixture = fixture();
    let env = fixture.env();
    let mut link = Link::new(0, 0, 0);
    let run = run_with_setup(
        &fixture,
        &mut link,
        150,
        [0, 0],
        &mut |_, client, _| neutral(client),
        &mut |_, peer| {
            let limits = super::replay::ReplayLimits {
                max_ticks: 1_000,
                max_runs: 1_000,
            };

            peer.start_recording(header(), limits).unwrap();
        },
    );
    let mut peers = run.peers;
    let farewell = peers[1].farewell().unwrap();

    assert_eq!(peers[0].receive_departure(&env, &farewell).unwrap(), 1);
    let [(1, last)] = peers[0].departures()[..] else {
        panic!("the survivor records the departure");
    };
    let leaver = &peers[1];

    assert!(
        leaver.departures().is_empty(),
        "a seat never lists its own departure"
    );
    assert!(leaver.confirmed_tick() <= last);

    let root = decode(&leaver.export_replay(u32::MAX, "left").unwrap()).unwrap();
    let end = field(field(&root, "header"), "end");

    assert_eq!(field(end, "departures"), &Value::Array(Vec::new()));
    assert!(
        uint(field(end, "tick")) < u64::from(last) + 1,
        "the leaver's replay ends before its departure lands"
    );
}
