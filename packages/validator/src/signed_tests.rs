//! Oracle tests for T-526 (ADR 0020 follow-ups E and F; INV-NET-007, INV-NET-009; ADR 0062 Decision 2): two
//! rollback peers play a signed ranked match through the sim's session API, exchanging their chunk signatures as
//! they confirm them; the replay either exports validates on the linked sim and reports each seat's values; and
//! each kind of tampering fails with its own reason.

use botzin_codec_rs::{Value, decode, encode};
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::TurnPhase;
use botzin_input_codec::encode_tick_inputs;
use botzin_sim::ffi::Session;
use botzin_sim::net::integrity::{
    SeatSigner, chunk_message, commitment, public_key, seed_from_reveals,
};
use botzin_sim::net::replay::{CHUNK_TICKS, neutral};
use botzin_sim::tick::active_client;
use rmpv::Value as Wire;

use crate::docs::{Documents, Entry, HeldDocuments, Manifest, sha256_hex};
use crate::engine::NativeEngine;
use crate::validate::{ResumeError, Validation, validate, validate_ranked};
use crate::verdict::{Outcome, Reason, Verdict};

/// The MVP content document.
pub(crate) const CONTENT: &[u8] = include_bytes!("../../game-schema/fixtures/content.mvp.json");
/// The sim build the header names; the engine is built with the same id.
pub(crate) const BUILD: &str = "test-build";
/// Ticks the match runs.
pub(crate) const TICKS: u32 = 2_000;
/// The seats' per-match secrets (the shell draws them at random).
pub(crate) const SECRETS: [[u8; 32]; 2] = [[0x11; 32], [0x22; 32]];
/// The seats' commit-reveal nonces.
pub(crate) const NONCES: [[u8; 32]; 2] = [[0x33; 32], [0x44; 32]];

/// A flat `.ter` v3 file: every height 0, one material (as `botzin-terrain`'s tests).
pub(crate) fn flat_terrain() -> Vec<u8> {
    let cells = 256 * 256;
    let mut bytes = vec![3];

    bytes.extend(std::iter::repeat_n(0_u8, cells * 2));
    bytes.extend(std::iter::repeat_n(0x80, cells));
    bytes.extend_from_slice(&[3, b'r', b'o', b'c', 0, 0, 0, 0, 0, 0, 0]);
    bytes.extend(std::iter::repeat_n(255, cells));
    bytes.extend_from_slice(&[0; 8]);
    bytes
}

/// Two clients on opposite teams, one bot each, the default 15 s clock, with `seed`.
pub(crate) fn setup(seed: [u32; 2]) -> String {
    format!(
        r#"{{"mapId":"world_1","seed":[{},{}],"settings":{{"turnTimeMs":15000,"playersPerClient":1,"windEnabled":true}},"clients":[{{"id":0,"team":1,"isAdmin":true,"botDef":"Bot01Shape","items":["SingleCannon"]}},{{"id":1,"team":2,"isAdmin":false,"botDef":"Bot01Shape","items":["SingleCannon"]}}]}}"#,
        seed[0], seed[1]
    )
}

/// 64 lower-case hex characters.
pub(crate) fn hex(bytes: &[u8; 32]) -> String {
    bytes.iter().fold(String::new(), |mut out, byte| {
        use core::fmt::Write as _;

        let _ = write!(out, "{byte:02x}");
        out
    })
}

/// The header document the shell passes to `botzin_net_start_replay`.
pub(crate) fn header_document(setup: &str, seed: [u32; 2], terrain: &[u8]) -> String {
    let seat = |index: usize, account: &str, level: u8| {
        format!(
            r#"{{"key":"{}","account":{account},"level":{level},"commit":"{}","reveal":"{}"}}"#,
            hex(&public_key(&SECRETS[index])),
            hex(&commitment(&NONCES[index])),
            hex(&NONCES[index]),
        )
    };

    format!(
        r#"{{"simBuild":"{BUILD}","content":"{}","terrain":"{}","shapes":"{}","versions":{{"sim":"dev","client":"dev","assets":"dev"}},"setup":{},"seed":[{},{}],"seats":[{},{}]}}"#,
        sha256_hex(CONTENT),
        sha256_hex(terrain),
        sha256_hex(&[]),
        serde_json::to_string(setup).unwrap(),
        seed[0],
        seed[1],
        seat(0, "null", 1),
        seat(1, r#""acc-1""#, 2),
    )
}

/// What each seat's script does: on its own aiming turn, it equips its cannon (tray slot 0) and holds fire for ten
/// ticks a little over a second in.
pub(crate) struct Script {
    /// The seat.
    pub(crate) local: u8,
    /// Ticks into the current own turn, `None` off turn.
    pub(crate) into: Option<u32>,
}

impl Script {
    /// The input for the next tick.
    pub(crate) fn next(&mut self, session: &Session) -> ClientInput {
        let mut input = neutral(self.local);
        let state = session.state().unwrap();

        if state.turn.phase != TurnPhase::Active || active_client(state) != Some(self.local) {
            self.into = None;
            return input;
        }
        let k = self.into.map_or(0, |k| k + 1);

        self.into = Some(k);
        input.fire = (40..50).contains(&k);
        input.equip_slot = (k == 2).then_some(0);
        input
    }
}

/// The confirmed tick of a rollback session.
pub(crate) fn confirmed(session: &Session) -> u32 {
    session.net().unwrap().confirmed_tick()
}

/// The played match: both peers' replays and the peers, for the per-seat values.
struct Played {
    /// Each peer's exported replay.
    replays: [Vec<u8>; 2],
    /// The two sessions at the end.
    peers: [Session; 2],
}

/// Plays a signed match of [`TICKS`] ticks between two in-process peers over a perfect link, passing each chunk
/// signature to the other peer as soon as it is signed (offering it again while the receiver has not confirmed the
/// chunk), then the tail signatures, and exports both replays.
fn play() -> Played {
    let terrain = flat_terrain();
    let seed = seed_from_reveals(&NONCES);
    let setup = setup(seed);
    let document = header_document(&setup, seed, &terrain);
    let mut peers = [0_u8, 1].map(|id| {
        let mut peer = Session::create_net(CONTENT, &terrain, setup.as_bytes(), id);

        assert_eq!(peer.error(), 0);
        assert_eq!(peer.net_set_limit(TICKS), 0);
        assert_eq!(
            peer.net_start_replay_document(
                document.as_bytes(),
                botzin_sim::net::replay::ReplayLimits {
                    max_ticks: TICKS,
                    max_runs: 4_000,
                },
            ),
            0
        );
        assert_eq!(peer.net_replay_signer(&SECRETS[usize::from(id)]), 0);
        peer
    });
    let mut scripts = [0, 1].map(|local| Script { local, into: None });
    let mut sent = [0_u32; 2];
    let mut pending: Vec<(usize, u8, u32, [u8; 64])> = Vec::new();
    let mut now = 0;

    while peers.iter().any(|peer| confirmed(peer) < TICKS) {
        now += 32;
        assert!(now < TICKS * 32 * 4, "the match is not progressing");
        for index in 0..2 {
            let peer = &mut peers[index];

            if peer.net_ready() {
                let tick = peer.state().unwrap().tick + 1;
                let input = scripts[index].next(peer);
                let encoded = encode_tick_inputs(&TickInputs {
                    tick,
                    inputs: vec![input],
                })
                .unwrap();
                let code = peer.net_step(now, &encoded);

                assert!(code == 0 || code == 10, "net_step {code}");
            }
            assert_eq!(peer.net_outgoing(now), 0);
            let bytes = peer.outgoing_bytes().to_vec();

            if !bytes.is_empty() {
                assert_eq!(peers[1 - index].net_receive(now, &bytes), 0);
            }
            // The local seat's newly signed chunks go to the other seat.
            let peer = &peers[index];
            let client = u8::try_from(index).unwrap();
            let whole = confirmed(peer) / CHUNK_TICKS * CHUNK_TICKS;

            while sent[index] + CHUNK_TICKS <= whole {
                sent[index] += CHUNK_TICKS;
                let signature = peer
                    .net()
                    .and_then(|net| net.recorder())
                    .and_then(|recorder| recorder.signature(client, sent[index]))
                    .unwrap();

                pending.push((1 - index, client, sent[index], signature));
            }
        }
        pending.retain(|(to, client, tick, signature)| {
            match peers[*to].net_replay_add_signature(*client, *tick, signature) {
                0 => false,
                21 => true,
                code => panic!("signature of seat {client} at {tick} refused: {code}"),
            }
        });
    }
    assert_eq!(pending, []);
    for peer in &mut peers {
        assert_eq!(peer.net_replay_sign_end(), 0);
    }
    for index in 0..2 {
        let client = u8::try_from(index).unwrap();
        let tail = peers[index]
            .net()
            .and_then(|net| net.recorder())
            .and_then(|recorder| recorder.signature(client, TICKS))
            .unwrap();

        assert_eq!(
            peers[1 - index].net_replay_add_signature(client, TICKS, &tail),
            0
        );
    }
    let replays = [0, 1].map(|index| {
        assert_eq!(peers[index].net_export_replay_outgoing(TICKS, "limit"), 0);
        peers[index].outgoing_bytes().to_vec()
    });

    Played { replays, peers }
}

/// The documents and manifest the validator holds for [`play`]'s match.
pub(crate) fn holdings(terrain: &[u8]) -> Manifest {
    let entry = |bytes: &[u8]| Entry {
        source_sha256: sha256_hex(bytes),
        sha256: sha256_hex(bytes),
    };

    Manifest::new(entry(CONTENT), entry(terrain), entry(&[]))
}

/// Validates `replay` (ranked or not) against [`play`]'s documents on a fresh linked engine.
fn check(replay: &[u8], ranked: bool) -> Verdict {
    let terrain = flat_terrain();
    let manifest = holdings(&terrain);
    let docs = Documents {
        content: CONTENT,
        terrain: &terrain,
        shapes: &[],
    };
    let mut engine = NativeEngine::new(BUILD);

    if ranked {
        validate_ranked(&mut engine, &manifest, &docs, replay, &[], None)
    } else {
        validate(&mut engine, &manifest, &docs, replay)
    }
}

/// The value at `path` (object keys, or array indexes written as numbers) of a decoded replay.
pub(crate) fn walk<'a>(root: &'a mut Value, path: &[&str]) -> &'a mut Value {
    path.iter().fold(root, |value, step| match value {
        Value::Object(entries) => entries
            .iter_mut()
            .find(|(key, _)| *key == Value::Plain(Wire::from(*step)))
            .map(|(_, entry)| entry)
            .unwrap(),
        Value::Array(list) => &mut list[step.parse::<usize>().unwrap()],
        _ => panic!("{step}: not a container"),
    })
}

/// `replay` with `change` applied to its decoded value.
pub(crate) fn edit(replay: &[u8], change: impl FnOnce(&mut Value)) -> Vec<u8> {
    let mut root = decode(replay).unwrap();

    change(&mut root);
    encode(&root).unwrap()
}

/// A binary value's bytes.
pub(crate) fn binary(value: &mut Value) -> &mut Vec<u8> {
    match value {
        Value::ArrayBuffer(bytes) => bytes,
        _ => panic!("not binary"),
    }
}

/// The invalid verdict's tick and reason.
pub(crate) fn failure(verdict: Verdict) -> (u32, Reason) {
    match verdict {
        Verdict::Invalid { tick, reason } => (tick, reason),
        Verdict::Valid(outcome) => panic!("valid: {outcome:?}"),
    }
}

#[test]
#[expect(
    clippy::print_stdout,
    reason = "the test reports the verdict line with the seat facts"
)]
/// A fully signed replay validates, ranked, and reports each human seat's values from the validator's own final
/// state (equal to the peers' own end-of-match report) with the account and committed level of the signed header;
/// both peers export the same bytes.
// INV-NET-006, INV-NET-007, INV-NET-009, ADR 0062
fn a_fully_signed_replay_validates_and_reports_the_seat_facts() {
    let played = play();
    let [first, second] = &played.replays;

    assert_eq!(first, second);
    let Verdict::Valid(outcome) = check(first, true) else {
        panic!("{}", check(first, true));
    };
    let state = played.peers[0].state().unwrap();
    let reports = botzin_sim::report::end_report(state);

    println!("{}", Verdict::Valid(outcome.clone()));
    assert!(outcome.signed);
    assert_eq!(outcome.ticks, TICKS);
    assert_eq!(outcome.round, state.turn.round_num);
    assert!(
        outcome.round >= 2,
        "the match reached round {}",
        outcome.round
    );
    assert_eq!(outcome.bots_per_client, 1);
    assert_eq!(outcome.seats.len(), 2);
    for (seat, report) in outcome.seats.iter().zip(&reports) {
        assert_eq!(seat.client, report.client);
        assert_eq!(seat.team, report.team);
        assert_eq!(seat.kills, report.kills);
        assert_eq!(seat.alive, report.alive);
        assert_eq!(seat.dropped, report.dropped);
        assert_eq!(seat.won, report.won);
        assert!(seat.fired, "seat {} fired", seat.client);
    }
    assert_eq!(
        outcome
            .seats
            .iter()
            .map(|seat| (seat.account.clone(), seat.level))
            .collect::<Vec<_>>(),
        [(None, 1), (Some("acc-1".to_owned()), 2)]
    );
    // The same replay with its seats and signatures removed is valid but unsigned: a ranked validation refuses it.
    let unsigned = edit(first, |root| {
        *walk(root, &["header", "start", "seats"]) = Value::Array(Vec::new());
        *walk(root, &["signatures"]) = Value::Plain(Wire::Nil);
        let Value::Array(chunks) = walk(root, &["chunks"]) else {
            panic!("chunks");
        };
        for chunk in chunks {
            *walk(chunk, &["3"]) = Value::Plain(Wire::Nil);
        }
    });

    assert!(matches!(
        check(&unsigned, false),
        Verdict::Valid(Outcome { signed: false, .. })
    ));
    assert_eq!(failure(check(&unsigned, true)), (0, Reason::Unsigned));
}

#[test]
/// One changed input byte fails with its own reason: an input run edited (the re-simulated digest differs from the
/// one the seat signed), or a signed digest edited (the signature no longer verifies).
// INV-NET-007
fn one_changed_input_byte_fails() {
    let played = play();
    let replay = &played.replays[0];
    let root = decode(replay).unwrap();
    let Value::Array(runs) = &root_get(&root, "inputs")[0] else {
        panic!("runs");
    };
    let Value::Array(first) = &runs[0] else {
        panic!("run");
    };
    let Value::Plain(Wire::Integer(at)) = &first[0] else {
        panic!("run tick");
    };
    let at = u32::try_from(at.as_u64().unwrap()).unwrap();
    let forged_input = edit(replay, |root| {
        let flags = walk(root, &["inputs", "0", "0", "6"]);
        let Value::Plain(Wire::Integer(bits)) = flags else {
            panic!("flags");
        };
        *flags = Value::Plain(Wire::from(bits.as_u64().unwrap() ^ 2));
    });

    assert_eq!(
        failure(check(&forged_input, true)),
        (
            at.div_ceil(CHUNK_TICKS) * CHUNK_TICKS,
            Reason::DigestMismatch { client: 0 }
        )
    );
    let forged_digest = edit(replay, |root| {
        binary(walk(root, &["chunks", "2", "2", "1"]))[5] ^= 0x01;
    });

    assert_eq!(
        failure(check(&forged_digest, true)),
        (3 * CHUNK_TICKS, Reason::BadSignature { client: 1 })
    );
}

/// The value of key `name` of the root object.
fn root_get<'a>(root: &'a Value, name: &str) -> &'a [Value] {
    let Value::Object(entries) = root else {
        panic!("root");
    };
    let Some((_, Value::Array(list))) = entries
        .iter()
        .find(|(key, _)| *key == Value::Plain(Wire::from(name)))
    else {
        panic!("{name}");
    };
    list
}

#[test]
/// A chunk signed by another seat's key fails as such: seat 1's own signature moved into seat 0's slot, and seat
/// 1's key signing seat 0's message; a missing signature fails as missing.
// INV-NET-007
fn a_chunk_signed_by_another_seat_fails() {
    let played = play();
    let replay = &played.replays[0];
    let moved = edit(replay, |root| {
        let theirs = walk(root, &["chunks", "4", "3", "1"]).clone();
        *walk(root, &["chunks", "4", "3", "0"]) = theirs;
    });

    assert_eq!(
        failure(check(&moved, true)),
        (
            5 * CHUNK_TICKS,
            Reason::WrongSigner {
                client: 0,
                signer: 1
            }
        )
    );
    let impostor = edit(replay, |root| {
        let match_id: [u8; 32] = binary(walk(root, &["signatures", "matchId"]))
            .as_slice()
            .try_into()
            .unwrap();
        let digest: [u8; 32] = binary(walk(root, &["chunks", "0", "2", "0"]))
            .as_slice()
            .try_into()
            .unwrap();
        let Value::Plain(Wire::Integer(hash)) = walk(root, &["chunks", "0", "1"]) else {
            panic!("hash");
        };
        let message = chunk_message(&match_id, CHUNK_TICKS, 0, &digest, hash.as_u64().unwrap());
        let signature = SeatSigner::new(&SECRETS[1]).sign(&message);

        *walk(root, &["chunks", "0", "3", "0"]) = Value::ArrayBuffer(signature.to_vec());
    });

    assert_eq!(
        failure(check(&impostor, true)),
        (
            CHUNK_TICKS,
            Reason::WrongSigner {
                client: 0,
                signer: 1
            }
        )
    );
    let missing = edit(replay, |root| {
        *walk(root, &["chunks", "1", "3", "1"]) = Value::Plain(Wire::Nil);
    });

    assert_eq!(
        failure(check(&missing, true)),
        (2 * CHUNK_TICKS, Reason::MissingSignature { client: 1 })
    );
}

#[test]
/// A seed that does not match the commitments fails with its own reason: a changed reveal (it no longer hashes to
/// its commitment), a new nonce with its own commitment (the seed is not theirs), and another seed in both the
/// header and the setup. An edited level or match id breaks the start record the seats signed.
// INV-NET-009
fn a_seed_not_matching_the_commitments_fails() {
    let played = play();
    let replay = &played.replays[0];
    let changed_reveal = edit(replay, |root| {
        binary(walk(root, &["header", "start", "seats", "1", "reveal"]))[0] ^= 0x01;
    });

    assert_eq!(
        failure(check(&changed_reveal, true)),
        (0, Reason::CommitmentMismatch { client: 1 })
    );
    let regrind = edit(replay, |root| {
        let nonce = [0x99; 32];

        *walk(root, &["header", "start", "seats", "0", "reveal"]) =
            Value::ArrayBuffer(nonce.to_vec());
        *walk(root, &["header", "start", "seats", "0", "commit"]) =
            Value::ArrayBuffer(commitment(&nonce).to_vec());
    });

    assert_eq!(failure(check(&regrind, true)), (0, Reason::SeedMismatch));
    let other_seed = edit(replay, |root| {
        let seed = [9_u32, 9];

        *walk(root, &["header", "start", "seed"]) = Value::Array(
            seed.iter()
                .map(|word| Value::Plain(Wire::from(u64::from(*word))))
                .collect(),
        );
        *walk(root, &["header", "start", "setup"]) = Value::Plain(Wire::from(setup(seed)));
    });

    assert_eq!(failure(check(&other_seed, true)), (0, Reason::SeedMismatch));
    let level = edit(replay, |root| {
        *walk(root, &["header", "start", "seats", "0", "level"]) = Value::Plain(Wire::from(3_u64));
    });

    assert_eq!(
        failure(check(&level, true)),
        (0, Reason::HeaderMismatch("match id"))
    );
    let match_id = edit(replay, |root| {
        binary(walk(root, &["signatures", "matchId"]))[0] ^= 0x01;
    });

    assert_eq!(
        failure(check(&match_id, true)),
        (0, Reason::HeaderMismatch("match id"))
    );
}

/// The survivor's replay of a signed match in which seat 1 left on purpose (its farewell) once it had confirmed
/// `leave_at`, the departure `(client, last)` the survivor agreed, and the survivor (T-528).
fn play_departure(leave_at: u32) -> (Vec<u8>, (u8, u32), Session) {
    let terrain = flat_terrain();
    let seed = seed_from_reveals(&NONCES);
    let setup = setup(seed);
    let document = header_document(&setup, seed, &terrain);
    let mut peers = [0_u8, 1].map(|id| {
        let mut peer = Session::create_net(CONTENT, &terrain, setup.as_bytes(), id);

        assert_eq!(peer.error(), 0);
        assert_eq!(peer.net_set_limit(TICKS), 0);
        assert_eq!(
            peer.net_start_replay_document(
                document.as_bytes(),
                botzin_sim::net::replay::ReplayLimits {
                    max_ticks: TICKS,
                    max_runs: 4_000,
                },
            ),
            0
        );
        assert_eq!(peer.net_replay_signer(&SECRETS[usize::from(id)]), 0);
        peer
    });
    let mut scripts = [0, 1].map(|local| Script { local, into: None });
    let mut sent = [0_u32; 2];
    let mut pending: Vec<(usize, u8, u32, [u8; 64])> = Vec::new();
    let mut now = 0;
    let mut gone = false;

    while confirmed(&peers[0]) < TICKS {
        now += 32;
        assert!(now < TICKS * 32 * 4, "the match is not progressing");
        let playing = if gone { 1 } else { 2 };

        for index in 0..playing {
            let peer = &mut peers[index];

            if peer.net_ready() {
                let tick = peer.state().unwrap().tick + 1;
                let input = scripts[index].next(peer);
                let encoded = encode_tick_inputs(&TickInputs {
                    tick,
                    inputs: vec![input],
                })
                .unwrap();
                let code = peer.net_step(now, &encoded);

                assert!(code == 0 || code == 10, "net_step {code}");
            }
            assert_eq!(peer.net_outgoing(now), 0);
            let bytes = peer.outgoing_bytes().to_vec();

            if !bytes.is_empty() && !gone {
                assert_eq!(peers[1 - index].net_receive(now, &bytes), 0);
            }
            let peer = &peers[index];
            let client = u8::try_from(index).unwrap();
            let whole = confirmed(peer) / CHUNK_TICKS * CHUNK_TICKS;

            while sent[index] + CHUNK_TICKS <= whole {
                sent[index] += CHUNK_TICKS;
                let signature = peer
                    .net()
                    .and_then(|net| net.recorder())
                    .and_then(|recorder| recorder.signature(client, sent[index]))
                    .unwrap();

                if !gone {
                    pending.push((1 - index, client, sent[index], signature));
                }
            }
        }
        pending.retain(|(to, client, tick, signature)| {
            if gone && *to == 1 {
                return false;
            }
            match peers[*to].net_replay_add_signature(*client, *tick, signature) {
                0 => false,
                21 => true,
                code => panic!("signature of seat {client} at {tick} refused: {code}"),
            }
        });
        if !gone && confirmed(&peers[1]) >= leave_at {
            // Seat 1 leaves: its farewell reaches the survivor, and it plays no more.
            assert_eq!(peers[1].net_farewell(), 0);
            let farewell = peers[1].outgoing_bytes().to_vec();

            assert_eq!(peers[0].net_receive_departure(&farewell), 0);
            gone = true;
        }
    }
    let [survivor, _] = peers;
    let mut survivor = survivor;
    let departure = survivor.net().unwrap().departures()[0];

    assert_eq!(survivor.net_replay_sign_end(), 0);
    assert_eq!(survivor.net_export_replay_outgoing(TICKS, "verdict"), 0);
    (survivor.outgoing_bytes().to_vec(), departure, survivor)
}

#[test]
/// A signed match in which a seat left on purpose validates, ranked: the validator re-simulates the agreed departure
/// (`leave_client` after tick `last + 1`), ends on the survivor's own state, and reports that seat dropped, as the
/// survivor's own end-of-match report says (T-528, ADR 0062 "dropped"). The leaver signed every checkpoint before the
/// grace.
// INV-NET-006, INV-NET-007, ADR 0062
fn a_signed_replay_with_a_departure_validates_and_reports_dropped() {
    let (replay, (client, last), survivor) = play_departure(1_200);

    assert_eq!(client, 1);
    let Verdict::Valid(outcome) = check(&replay, true) else {
        panic!("{}", check(&replay, true));
    };
    let reports = botzin_sim::report::end_report(survivor.state().unwrap());

    assert!(outcome.signed);
    assert_eq!(outcome.ticks, TICKS);
    assert_eq!(outcome.seats.len(), 2);
    for (seat, report) in outcome.seats.iter().zip(&reports) {
        assert_eq!(
            (seat.client, seat.kills, seat.alive, seat.dropped, seat.won),
            (
                report.client,
                report.kills,
                report.alive,
                report.dropped,
                report.won
            )
        );
    }
    assert!(outcome.seats[1].dropped, "the leaver is dropped");
    assert!(!outcome.seats[0].dropped);
    assert_eq!(outcome.final_hash, survivor.state_hash());

    // The leaver's signatures stop within the grace of its last tick, never earlier: one stripped before the grace
    // fails like any missing signature.
    let early = (last - crate::validate::DEPARTURE_GRACE - 1) / CHUNK_TICKS - 1;
    let early_index = usize::try_from(early).unwrap();
    let stripped = edit(&replay, |root| {
        *walk(root, &["chunks", &early_index.to_string(), "3", "1"]) = Value::Plain(Wire::Nil);
    });
    let (tick, reason) = failure(check(&stripped, true));

    assert_eq!(reason, Reason::MissingSignature { client: 1 });
    assert_eq!(tick, (early + 1) * CHUNK_TICKS);

    // Without its departure the leaver's missing signatures are no longer excused.
    let silent = edit(&replay, |root| {
        *walk(root, &["header", "end", "departures"]) = Value::Array(Vec::new());
    });
    let (tick, reason) = failure(check(&silent, true));

    assert_eq!(reason, Reason::MissingSignature { client: 1 });
    assert!(tick > last - crate::validate::DEPARTURE_GRACE, "{tick}");

    // A departure moved a few ticks later no longer reproduces the survivor's checkpoints.
    let late = edit(&replay, |root| {
        *walk(root, &["header", "end", "departures", "0", "1"]) =
            Value::Plain(Wire::from(u64::from(last + 5)));
    });
    let (_, reason) = failure(check(&late, true));

    assert!(matches!(reason, Reason::HashMismatch { .. }), "{reason:?}");

    // A departure before the leaver's last input is malformed: a departed client plays nothing.
    let moved = edit(&replay, |root| {
        *walk(root, &["header", "end", "departures", "0", "1"]) =
            Value::Plain(Wire::from(u64::from(CHUNK_TICKS)));
    });
    let (_, reason) = failure(check(&moved, true));

    assert_eq!(reason, Reason::Malformed("a departed client still plays"));
}

/// Validates `replay` stepped, at most `budget` ticks per [`Validation::step`], on a fresh linked engine, and counts
/// the steps.
fn check_stepped(replay: &[u8], ranked: bool, budget: u32) -> (Verdict, u32) {
    let terrain = flat_terrain();
    let manifest = holdings(&terrain);
    let docs = Documents {
        content: CONTENT,
        terrain: &terrain,
        shapes: &[],
    };
    let mut engine = NativeEngine::new(BUILD);
    let mut validation =
        match Validation::begin(&mut engine, &manifest, &docs, replay, &[], None, ranked) {
            Ok(validation) => validation,
            Err(verdict) => return (verdict, 0),
        };
    let mut steps = 0;

    loop {
        steps += 1;
        let before = validation.tick();

        if let Some(verdict) = validation.step(&mut engine, budget) {
            // A verdict repeats without stepping on.
            assert_eq!(
                validation.step(&mut engine, budget).as_ref(),
                Some(&verdict)
            );
            return (verdict, steps);
        }
        assert_eq!(
            validation.tick(),
            before + budget,
            "a step simulates its whole budget"
        );
    }
}

#[test]
/// T-528: a stepped validation gives exactly the one-shot verdict, for the valid signed replay, its unsigned form and
/// every tampered form here, at budgets of 1 tick, 1 chunk, a prime number of ticks, and the whole match; a step never
/// simulates more than its budget.
// ADR 0020, ADR 0062
fn stepped_validation_matches_one_shot_validation() {
    let played = play();
    let replay = &played.replays[0];
    let forged_input = edit(replay, |root| {
        let flags = walk(root, &["inputs", "0", "0", "6"]);
        let Value::Plain(Wire::Integer(bits)) = flags else {
            panic!("flags");
        };
        *flags = Value::Plain(Wire::from(bits.as_u64().unwrap() ^ 2));
    });
    let forged_hash = edit(replay, |root| {
        let hash = walk(root, &["chunks", "20", "1"]);
        let Value::Plain(Wire::Integer(value)) = hash else {
            panic!("hash");
        };
        *hash = Value::Plain(Wire::from(value.as_u64().unwrap() ^ 1));
    });
    let unsigned = edit(replay, |root| {
        *walk(root, &["header", "start", "seats"]) = Value::Array(Vec::new());
        *walk(root, &["signatures"]) = Value::Plain(Wire::Nil);
        let Value::Array(chunks) = walk(root, &["chunks"]) else {
            panic!("chunks");
        };
        for chunk in chunks {
            *walk(chunk, &["3"]) = Value::Plain(Wire::Nil);
        }
    });

    let (departure, _, _) = play_departure(1_200);

    for (name, bytes, ranked) in [
        ("valid", replay.as_slice(), true),
        ("valid with a departure", departure.as_slice(), true),
        ("forged input", &forged_input, true),
        ("forged hash", &forged_hash, true),
        ("unsigned, ranked", &unsigned, true),
        ("unsigned", &unsigned, false),
        ("not a replay", b"nope".as_slice(), true),
    ] {
        let one_shot = check(bytes, ranked);

        for budget in [1, CHUNK_TICKS, 97, TICKS] {
            let (stepped, steps) = check_stepped(bytes, ranked, budget);

            assert_eq!(stepped, one_shot, "{name} at {budget} ticks per step");
            if name.starts_with("valid") {
                assert_eq!(steps, TICKS.div_ceil(budget), "{name} at {budget}");
            }
        }
    }
    assert!(matches!(check(replay, true), Verdict::Valid(_)));
}

/// Validates `replay` from [`Validation::open`] in steps of at most `budget` units over `terrain`, and returns the
/// verdict and the state [`Validation::export`] wrote after every step that did not end it. With `evict`, every step
/// runs on a fresh engine and a fresh [`Validation`] resumed from the previous step's state, as a Durable Object whose
/// isolate was evicted before every step (T-530).
fn check_open(
    replay: &[u8],
    ranked: bool,
    budget: u32,
    terrain: &[u8],
    evict: bool,
) -> (Verdict, Vec<Vec<u8>>) {
    let manifest = holdings(&flat_terrain());
    let docs = HeldDocuments {
        content: CONTENT.to_vec(),
        terrain: terrain.to_vec(),
        shapes: Vec::new(),
    };
    let mut engine = NativeEngine::new(BUILD);
    let mut validation = match Validation::open(
        &engine,
        manifest.clone(),
        docs.clone(),
        replay,
        &[],
        None,
        ranked,
    ) {
        Ok(validation) => validation,
        Err(verdict) => return (verdict, Vec::new()),
    };
    let mut states = Vec::new();

    loop {
        if let Some(verdict) = validation.step(&mut engine, budget) {
            assert!(validation.export(&mut engine, &mut Vec::new()).is_err());
            return (verdict, states);
        }
        assert!(validation.spent() >= 1, "a step always makes progress");
        let mut state = Vec::new();

        validation.export(&mut engine, &mut state).unwrap();
        if evict {
            engine = NativeEngine::new(BUILD);
            validation =
                Validation::resume(&mut engine, manifest.clone(), &docs.view(), replay, &state)
                    .unwrap();
            let mut again = Vec::new();

            validation.export(&mut engine, &mut again).unwrap();
            assert_eq!(
                again, state,
                "a resumed validation writes the state it read"
            );
        }
        states.push(state);
    }
}

#[test]
/// T-530: a validation whose instance is evicted before every step, and resumed from the state the previous step
/// persisted, gives exactly the one-shot verdict for the valid signed replay, a departure, every tampered form here
/// and a corrupt document, at several budgets; the state it persists after each step is byte for byte the state of a
/// validation that was never evicted; and a resume refuses a state of another replay or damaged bytes.
// ADR 0062, INV-NET-006
fn resumed_validation_matches_one_shot_validation() {
    let played = play();
    let replay = &played.replays[0];
    let forged_input = edit(replay, |root| {
        let flags = walk(root, &["inputs", "0", "0", "6"]);
        let Value::Plain(Wire::Integer(bits)) = flags else {
            panic!("flags");
        };
        *flags = Value::Plain(Wire::from(bits.as_u64().unwrap() ^ 2));
    });
    let forged_hash = edit(replay, |root| {
        let hash = walk(root, &["chunks", "40", "1"]);
        let Value::Plain(Wire::Integer(value)) = hash else {
            panic!("hash");
        };
        *hash = Value::Plain(Wire::from(value.as_u64().unwrap() ^ 1));
    });
    let forged_signature = edit(replay, |root| {
        let Value::ArrayBuffer(signature) = walk(root, &["chunks", "50", "3", "1"]) else {
            panic!("signature");
        };
        signature[0] ^= 1;
    });
    let (departure, _, _) = play_departure(1_200);
    let terrain = flat_terrain();
    let mut corrupt = terrain.clone();

    corrupt[100] ^= 1;
    for (name, bytes, ranked, docs) in [
        ("valid", replay.as_slice(), true, &terrain),
        (
            "valid with a departure",
            departure.as_slice(),
            true,
            &terrain,
        ),
        ("forged input", &forged_input, true, &terrain),
        ("forged hash", &forged_hash, true, &terrain),
        ("forged signature", &forged_signature, true, &terrain),
        ("corrupt terrain", replay.as_slice(), true, &corrupt),
        ("not a replay", b"nope".as_slice(), true, &terrain),
    ] {
        let (one_shot, _) = check_open(bytes, ranked, u32::MAX, docs, false);

        assert_eq!(
            one_shot,
            if docs == &terrain {
                check(bytes, ranked)
            } else {
                corrupt_terrain()
            },
            "{name}: open and step to the end is one-shot validation"
        );
        for budget in [97, 1_000, 3_000] {
            let (stepped, kept) = check_open(bytes, ranked, budget, docs, false);
            let (resumed, persisted) = check_open(bytes, ranked, budget, docs, true);

            assert_eq!(stepped, one_shot, "{name} at {budget} units per step");
            assert_eq!(
                resumed, one_shot,
                "{name} evicted at {budget} units per step"
            );
            assert_eq!(kept, persisted, "{name}: equal states at {budget}");
        }
    }
    assert!(matches!(check(replay, true), Verdict::Valid(_)));

    // A state names its replay and its format; damaged bytes are refused, never stepped on.
    let (_, states) = check_open(replay, true, 1_000, &terrain, false);
    let state = states.last().unwrap();
    let manifest = holdings(&terrain);
    let docs = HeldDocuments {
        content: CONTENT.to_vec(),
        terrain: terrain.clone(),
        shapes: Vec::new(),
    };
    let resume = |replay: &[u8], state: &[u8]| {
        Validation::resume(
            &mut NativeEngine::new(BUILD),
            manifest.clone(),
            &docs.view(),
            replay,
            state,
        )
        .map(|_| ())
    };

    assert_eq!(resume(replay, state), Ok(()));
    assert!(matches!(
        resume(&departure, state),
        Err(ResumeError::State(_))
    ));
    assert!(matches!(
        resume(replay, &state[..state.len() - 1]),
        Err(ResumeError::Engine(_))
    ));
    assert!(matches!(
        resume(replay, &state[1..]),
        Err(ResumeError::State(_))
    ));
    let mut flipped = state.clone();
    let last = flipped.len() - 1;

    flipped[last] ^= 0x01;
    assert!(resume(replay, &flipped).is_err());
}

/// The verdict of a replay whose terrain does not hash to the manifest's entry.
const fn corrupt_terrain() -> Verdict {
    Verdict::Invalid {
        tick: 0,
        reason: Reason::CorruptDocument(crate::verdict::DocKind::Terrain),
    }
}

#[test]
/// T-530: in the re-simulation a step spends exactly its budget in ticks (no waiting, no pacing: the work is bounded
/// by the budget only), the checks spend at most theirs, and on a budget below its cost creating the match is a step
/// of its own.
// spec: docs/specs/networking/match-validator.md#re-simulation
fn a_step_spends_its_whole_budget() {
    let played = play();
    let replay = &played.replays[0];
    let terrain = flat_terrain();
    let mut engine = NativeEngine::new(BUILD);
    let mut validation = Validation::open(
        &engine,
        holdings(&terrain),
        HeldDocuments {
            content: CONTENT.to_vec(),
            terrain,
            shapes: Vec::new(),
        },
        replay,
        &[],
        None,
        true,
    )
    .unwrap();
    let budget = 250;

    while !validation.simulating() {
        assert!(validation.step(&mut engine, budget).is_none());
        assert!(validation.spent() <= budget || validation.simulating());
    }
    assert_eq!(
        validation.tick(),
        0,
        "the step that created the match simulated nothing"
    );
    while validation.tick() + budget < validation.end_tick() {
        let before = validation.tick();

        assert!(validation.step(&mut engine, budget).is_none());
        assert_eq!(validation.tick(), before + budget);
        assert_eq!(validation.spent(), budget);
    }
    assert!(matches!(
        validation.step(&mut engine, budget),
        Some(Verdict::Valid(_))
    ));
}
