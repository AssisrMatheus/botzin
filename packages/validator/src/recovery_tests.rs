//! Oracle tests for ranked recovery (T-555; contract `docs/research/replay-format.md#ranked-recovery-t-555`): two rollback peers play a
//! signed 1v1 match through the sim's session API; seat 1 loses its link, the survivor cuts it at its newest receipt and
//! fills neutral input, and seat 1 either comes back on a page rebuilt from the survivor's hand-over (a new signing
//! epoch) or expires. The survivor's replay validates ranked with the directory's evidence, and every kind of tampering
//! the protocol must catch fails with its own reason.

use botzin_codec_rs::{Value, decode};
use botzin_game_schema::input::TickInputs;
use botzin_input_codec::encode_tick_inputs;
use botzin_sim::ffi::Session;
use botzin_sim::net::integrity::{public_key, seed_from_reveals};
use botzin_sim::net::recovery::{DEPARTURE_GRACE, RECEIPT_RECORD_BYTES};
use botzin_sim::net::replay::{CHUNK_TICKS, RECOVERY_VERSION, VERSION, digest_input, neutral};
use rmpv::Value as Wire;
use sha2::{Digest, Sha256};

use crate::docs::{Documents, HeldDocuments};
use crate::engine::NativeEngine;
use crate::evidence::Evidence;
use crate::recovery;
use crate::replay::decode_replay;
use crate::signed_tests::{
    BUILD, CONTENT, NONCES, SECRETS, Script, TICKS, binary, confirmed, edit, failure, flat_terrain,
    header_document, holdings, setup, walk,
};
use crate::validate::{ResumeError, Validation, validate_ranked, validate_ranked_with_evidence};
use crate::verdict::{Reason, Verdict};

/// A fresh key for a returning seat's new epoch, registered with the directory.
const RETURN_SECRET: [u8; 32] = [0x55; 32];

/// How seat 1's absence ends.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Ending {
    /// It comes back on a rebuilt page, signing with its header key.
    Returns,
    /// It comes back with a new key the directory attests.
    ReturnsWithKey,
    /// It never comes back: the directory removes it at expiry.
    Expires,
}

/// A played match with an absence.
struct Recovered {
    /// The survivor's replay.
    replay: Vec<u8>,
    /// The survivor, at the end.
    survivor: Session,
    /// The cut: seat 1's last own tick before the absence (`from = cut + 1`).
    cut: u32,
    /// The returning epoch's first tick (`to = start - 1`), when it came back.
    start: Option<u32>,
    /// The agreed expiry departure tick, when it expired.
    expired: Option<u32>,
    /// The last tick seat 1 signed a chunk signature for before it was lost.
    last_signed: u32,
    /// The match id.
    match_id: [u8; 32],
}

/// The input of a seat: its script, and a jump every 50 ticks so each seat authors non-neutral input all along.
fn input_for(script: &mut Script, peer: &Session) -> botzin_game_schema::input::ClientInput {
    let tick = peer.state().unwrap().tick + 1;
    let mut input = script.next(peer);

    input.jump |= tick.is_multiple_of(50);
    input
}

/// Plays a signed match in which seat 1 loses its link once it confirmed `loss_at`, stays away while the survivor
/// confirms `away` more ticks, and then ends as `ending` says. Chunk signatures and receipts travel each step, both
/// ways, while the link is up.
#[expect(clippy::too_many_lines, reason = "one scripted match, step by step")]
fn play_recovered(loss_at: u32, away: u32, ending: Ending) -> Recovered {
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
        assert_eq!(
            peer.ranked_epoch_begin(document.as_bytes(), &SECRETS[usize::from(id)], 0),
            Ok(1)
        );
        peer
    });
    let match_id = *peers[0].net().unwrap().recorder().unwrap().match_id();
    let mut scripts = [0, 1].map(|local| Script { local, into: None });
    let mut sent = [0_u32; 2];
    let mut signatures: Vec<(usize, u8, u32, [u8; 64])> = Vec::new();
    let mut receipts: Vec<(usize, u8, [u8; RECEIPT_RECORD_BYTES])> = Vec::new();
    let mut now = 0;
    let mut up = true;
    let mut gone = false;
    let mut cut = 0;
    let mut start = None;
    let mut expired = None;
    let mut last_signed = 0;

    while confirmed(&peers[0]) < TICKS {
        now += 32;
        assert!(now < TICKS * 32 * 4, "the match is not progressing");
        for index in 0..2 {
            if index == 1 && (!up || gone) {
                continue;
            }
            let peer = &mut peers[index];

            if peer.net_ready() {
                let tick = peer.state().unwrap().tick + 1;
                let input = input_for(&mut scripts[index], peer);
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
            let linked = up && !gone;

            if !bytes.is_empty() && linked {
                assert_eq!(peers[1 - index].net_receive(now, &bytes), 0);
            }
            let peer = &mut peers[index];
            let client = u8::try_from(index).unwrap();

            // The newest stamped tick's receipt follows the frame that carries it.
            if let Ok(record) = peer.ranked_receipt(0)
                && linked
            {
                receipts.push((1 - index, client, record));
            }
            let whole = confirmed(peer) / CHUNK_TICKS * CHUNK_TICKS;
            let recorder = peer.net().and_then(|net| net.recorder());

            while recorder.is_some() && sent[index] + CHUNK_TICKS <= whole {
                sent[index] += CHUNK_TICKS;
                let signature = recorder
                    .and_then(|recorder| recorder.signature(client, sent[index]))
                    .unwrap();

                if linked {
                    signatures.push((1 - index, client, sent[index], signature));
                    if index == 1 {
                        last_signed = sent[index];
                    }
                }
            }
        }
        signatures.retain(|(to, client, tick, signature)| {
            match peers[*to].net_replay_add_signature(*client, *tick, signature) {
                0 => false,
                21 => true,
                // A rebuilt page records nothing.
                13 if *to == 1 => false,
                code => panic!("signature of seat {client} at {tick} refused: {code}"),
            }
        });
        receipts.retain(|(to, client, record)| {
            match peers[*to].ranked_receipt_add(*client, record) {
                0 | 24 | 25 => false,
                13 if *to == 1 => false,
                code => panic!("receipt of seat {client} refused: {code}"),
            }
        });
        if up && !gone && start.is_none() && confirmed(&peers[1]) >= loss_at {
            // Seat 1's link drops: the survivor cuts it at its newest receipt.
            up = false;
            receipts.retain(|(to, _, _)| *to == 0);
            signatures.retain(|(to, _, _, _)| *to == 0);
            cut = peers[0].ranked_peer_lost(1).expect("a receipt to cut at");
        }
        if !up && confirmed(&peers[0]) >= cut + away {
            if ending == Ending::Expires {
                let last = confirmed(&peers[0]) + 10;

                assert_eq!(peers[0].net_depart_at(1, last), 0);
                expired = Some(last);
                gone = true;
                up = true;
                continue;
            }
            // Seat 1 comes back on a page rebuilt from the survivor's hand-over, and opens its next epoch.
            let mut page = Session::create_net(CONTENT, &terrain, setup.as_bytes(), 1);

            assert_eq!(page.net_set_limit(TICKS), 0);
            assert_eq!(peers[0].net_export_resume_to(Some(1)), 0);
            let handover = peers[0].outgoing_bytes().to_vec();

            assert_eq!(page.net_resume(&handover), 0);
            let secret = if ending == Ending::ReturnsWithKey {
                assert_eq!(
                    peers[0].ranked_epoch_key(1, 1, public_key(&RETURN_SECRET)),
                    0
                );
                RETURN_SECRET
            } else {
                SECRETS[1]
            };
            let opened = page
                .ranked_epoch_begin(document.as_bytes(), &secret, 1)
                .unwrap();

            assert!(opened > cut + 1, "the epoch starts after the absence");
            start = Some(opened);
            peers[1] = page;
            scripts[1].into = None;
            up = true;
        }
    }
    if start.is_some() {
        // The returning seat's receipt at the replay's last tick closes its epoch.
        let record = peers[1].ranked_receipt(TICKS).unwrap();

        assert!(matches!(peers[0].ranked_receipt_add(1, &record), 0 | 25));
    }
    if start.is_none() && expired.is_none() {
        // Seat 1 never left: it signs the tail like any seat.
        assert_eq!(peers[1].net_replay_sign_end(), 0);
        let tail = peers[1]
            .net()
            .and_then(|net| net.recorder())
            .and_then(|recorder| recorder.signature(1, TICKS))
            .unwrap();

        assert_eq!(peers[0].net_replay_add_signature(1, TICKS, &tail), 0);
    }
    let [mut survivor, _] = peers;

    assert_eq!(survivor.net_replay_sign_end(), 0);
    assert_eq!(survivor.ranked_report_ready(TICKS), Ok(()));
    assert_eq!(survivor.net_export_replay_outgoing(TICKS, "limit"), 0);
    Recovered {
        replay: survivor.outgoing_bytes().to_vec(),
        survivor,
        cut,
        start,
        expired,
        last_signed,
        match_id,
    }
}

/// 64 lowercase hex characters.
fn hex(bytes: &[u8; 32]) -> String {
    crate::docs::hex(bytes)
}

/// The directory's evidence for `played`: one absence of seat 1 from the cut, to the epoch start (or open), with
/// `key` for the next epoch.
fn evidence_of(played: &Recovered, key: Option<[u8; 32]>) -> Evidence {
    let to = played
        .start
        .map_or_else(|| "null".to_owned(), |start| (start - 1).to_string());
    let key = key.map_or_else(|| "null".to_owned(), |key| format!(r#""{}""#, hex(&key)));
    let text = format!(
        r#"{{"matchId":"{}","absences":[{{"client":1,"from":{},"to":{to},"key":{key}}}]}}"#,
        hex(&played.match_id),
        played.cut + 1,
    );

    Evidence::parse(text.as_bytes()).unwrap()
}

/// Validates `replay` ranked, with `evidence`, on a fresh linked engine.
fn check(replay: &[u8], evidence: Option<&Evidence>) -> Verdict {
    let terrain = flat_terrain();
    let manifest = holdings(&terrain);
    let docs = Documents {
        content: CONTENT,
        terrain: &terrain,
        shapes: &[],
    };
    let mut engine = NativeEngine::new(BUILD);

    validate_ranked_with_evidence(&mut engine, &manifest, &docs, replay, &[], None, evidence)
}

/// The replay's format version.
fn version(replay: &[u8]) -> u64 {
    let mut root = decode(replay).unwrap();

    match walk(&mut root, &["version"]) {
        Value::Plain(Wire::Integer(number)) => number.as_u64().unwrap(),
        _ => panic!("version"),
    }
}

/// `replay` with client index 1's input at `tick` set by `change` (a run at `tick`, and one at `tick + 1` restoring the
/// input in force, when needed), and client 1's checkpoint digests recomputed from the edited inputs: the forgery a
/// survivor could make once the other seat's chunk signatures are excused, which only the receipts catch.
fn forge_input(
    replay: &[u8],
    tick: u32,
    change: impl FnOnce(&mut botzin_game_schema::input::ClientInput),
) -> Vec<u8> {
    let decoded = decode_replay(replay).unwrap();
    let runs = &decoded.runs[1];
    let at = |t: u32| {
        let index = runs.partition_point(|run| run.tick <= t);

        index
            .checked_sub(1)
            .map_or_else(|| neutral(1), |last| runs[last].input)
    };
    let mut forged = at(tick);
    let after = at(tick + 1);

    change(&mut forged);
    let mut inputs: Vec<(u32, botzin_game_schema::input::ClientInput)> =
        runs.iter().map(|run| (run.tick, run.input)).collect();

    inputs.retain(|(t, _)| *t != tick && *t != tick + 1);
    inputs.push((tick, forged));
    if tick < decoded.end_tick {
        inputs.push((tick + 1, after));
    }
    inputs.sort_by_key(|(t, _)| *t);
    // Drop runs that repeat the input before them, as the recorder writes them.
    let mut runs_out: Vec<(u32, botzin_game_schema::input::ClientInput)> = Vec::new();

    for (t, input) in inputs {
        let previous = runs_out
            .last()
            .map_or_else(|| neutral(1), |(_, last)| *last);

        if input != previous {
            runs_out.push((t, input));
        }
    }
    let flag = |input: &botzin_game_schema::input::ClientInput| {
        u64::from(input.fire)
            | u64::from(input.jump) << 1
            | u64::from(input.first_person) << 2
            | u64::from(input.free_look) << 3
    };
    let number = |value: f32| Value::Plain(Wire::F64(f64::from(value)));
    let encoded: Vec<Value> = runs_out
        .iter()
        .map(|(t, input)| {
            Value::Array(vec![
                Value::Plain(Wire::from(u64::from(*t))),
                number(input.axes[0]),
                number(input.axes[1]),
                number(input.axes[2]),
                number(input.yaw),
                number(input.pitch),
                Value::Plain(Wire::from(flag(input))),
                input.equip_slot.map_or(Value::Plain(Wire::Nil), |slot| {
                    Value::Plain(Wire::from(u64::from(slot)))
                }),
            ])
        })
        .collect();
    // Client 1's running digest at every checkpoint, from the edited inputs.
    let mut digests = Vec::new();
    let mut hash = Sha256::new();
    let mut next = 0;
    let mut current = neutral(1);

    for t in 1..=decoded.end_tick {
        if runs_out.get(next).is_some_and(|(at, _)| *at == t) {
            current = runs_out[next].1;
            next += 1;
        }
        digest_input(&mut hash, t, &current);
        if t.is_multiple_of(CHUNK_TICKS) || t == decoded.end_tick {
            digests.push(hash.clone().finalize().to_vec());
        }
    }
    edit(replay, |root| {
        *walk(root, &["inputs", "1"]) = Value::Array(encoded);
        for (index, digest) in digests.into_iter().enumerate() {
            *walk(root, &["chunks", &index.to_string(), "2", "1"]) = Value::ArrayBuffer(digest);
        }
    })
}

#[test]
/// A seat that drops, is filled with neutral input and comes back on a rebuilt page keeps the match ranked: the
/// survivor's replay is format 5, its directory evidence attests the absence, and it validates with both seats' values.
/// Before the loss the replay was still format 4, byte for byte the legacy one. Without evidence it is refused.
// INV-NET-007
fn a_seat_that_returns_after_an_absence_keeps_the_match_ranked() {
    let played = play_recovered(700, 400, Ending::Returns);
    let start = played.start.unwrap();
    let evidence = evidence_of(&played, None);
    let decoded = decode_replay(&played.replay).unwrap();

    assert_eq!(version(&played.replay), u64::from(RECOVERY_VERSION));
    assert_eq!(decoded.recovery[0], []);
    let segments = &decoded.recovery[1];

    assert_eq!(segments.len(), 2);
    assert_eq!(
        (segments[0].epoch, segments[0].start, segments[0].end),
        (0, 1, played.cut)
    );
    assert_eq!(
        (segments[1].epoch, segments[1].start, segments[1].end),
        (1, start, TICKS)
    );
    // The returning seat authored non-neutral inputs in its new epoch, and its gap is neutral.
    assert!(
        decoded.runs[1]
            .iter()
            .any(|run| run.tick >= start && run.input != neutral(1)),
        "seat 1 played after it came back"
    );
    let Verdict::Valid(outcome) = check(&played.replay, Some(&evidence)) else {
        panic!("{}", check(&played.replay, Some(&evidence)));
    };

    assert!(outcome.signed);
    assert_eq!(outcome.ticks, TICKS);
    assert_eq!(outcome.final_hash, played.survivor.state_hash());
    assert!(!outcome.seats[1].dropped, "the seat came back");

    // The legacy calls know no evidence: the absence is unattested.
    let (tick, reason) = failure(check(&played.replay, None));

    assert_eq!(reason, Reason::AbsenceUnattested { client: 1 });
    assert_eq!(tick, played.cut + 1);
    let terrain = flat_terrain();
    let mut engine = NativeEngine::new(BUILD);
    let legacy = validate_ranked(
        &mut engine,
        &holdings(&terrain),
        &Documents {
            content: CONTENT,
            terrain: &terrain,
            shapes: &[],
        },
        &played.replay,
        &[],
        None,
    );

    assert_eq!(failure(legacy).1, Reason::AbsenceUnattested { client: 1 });
}

#[test]
/// The cut keeps a useful signed prefix: the inputs between seat 1's last chunk signature and its loss are attested by
/// its epoch-0 receipt alone, so stripping that receipt, or forging an input it covers, fails at the cut.
// INV-NET-007
fn the_receipt_at_the_cut_attests_the_unsigned_prefix() {
    let played = play_recovered(700, 400, Ending::Returns);
    let evidence = evidence_of(&played, None);

    assert!(
        played.cut > played.last_signed,
        "inputs after the last chunk signature ({}) up to the cut ({}) count",
        played.last_signed,
        played.cut
    );
    assert!(
        played.last_signed + DEPARTURE_GRACE > played.cut,
        "the grace covers them"
    );
    let stripped = edit(&played.replay, |root| {
        *walk(root, &["recovery", "1", "0", "4"]) = Value::Plain(Wire::Nil);
    });

    assert_eq!(
        failure(check(&stripped, Some(&evidence))),
        (played.cut, Reason::MissingReceipt { client: 1 })
    );
    let bent = edit(&played.replay, |root| {
        binary(walk(root, &["recovery", "1", "0", "4"]))[0] ^= 1;
    });

    assert_eq!(
        failure(check(&bent, Some(&evidence))),
        (played.cut, Reason::BadReceipt { client: 1 })
    );
    // A survivor rewrites an input seat 1 sent after its last chunk signature (and its unsigned digests).
    let forged = forge_input(&played.replay, played.cut, |input| {
        input.free_look = !input.free_look;
    });

    assert_eq!(
        failure(check(&forged, Some(&evidence))),
        (played.cut, Reason::BadReceipt { client: 1 })
    );
}

#[test]
/// A returning seat's new inputs are attested by its new epoch's receipts only: a survivor that rewrites one of them
/// (with its digests) fails; a non-neutral input injected into the absence fails before any simulation; a receipt of
/// the wrong epoch key fails.
// INV-NET-007
fn a_rejoined_seat_s_inputs_and_absence_cannot_be_rewritten() {
    let played = play_recovered(700, 400, Ending::Returns);
    let start = played.start.unwrap();
    let evidence = evidence_of(&played, None);

    let forged = forge_input(&played.replay, TICKS, |input| {
        input.free_look = !input.free_look;
    });

    assert_eq!(
        failure(check(&forged, Some(&evidence))),
        (TICKS, Reason::BadReceipt { client: 1 })
    );
    // A real input change of the returning seat changes the match too: it never validates.
    let moved = forge_input(&played.replay, start + 40, |input| input.fire = !input.fire);

    assert!(matches!(
        check(&moved, Some(&evidence)),
        Verdict::Invalid { .. }
    ));
    // An input the absent seat never sent, inside its absence.
    let injected = forge_input(&played.replay, played.cut + 20, |input| input.jump = true);

    assert_eq!(
        failure(check(&injected, Some(&evidence))),
        (played.cut + 20, Reason::AbsentInput { client: 1 })
    );
    // The epoch-1 receipt under another key (the directory attests the header key).
    let rekeyed = edit(&played.replay, |root| {
        *walk(root, &["recovery", "1", "1", "3"]) =
            Value::ArrayBuffer(public_key(&RETURN_SECRET).to_vec());
    });

    assert_eq!(
        failure(check(&rekeyed, Some(&evidence))),
        (start, Reason::EpochKey { client: 1 })
    );
    // The returning epoch's receipt is missing.
    let stripped = edit(&played.replay, |root| {
        *walk(root, &["recovery", "1", "1", "4"]) = Value::Plain(Wire::Nil);
    });

    assert_eq!(
        failure(check(&stripped, Some(&evidence))),
        (TICKS, Reason::MissingReceipt { client: 1 })
    );
}

#[test]
/// The directory's evidence is the authority on the absence: another start, another end, another match, a missing key
/// or a gap longer than the grace each fail.
fn the_absence_must_match_the_directory_evidence() {
    let played = play_recovered(700, 400, Ending::Returns);
    let start = played.start.unwrap();
    let id = hex(&played.match_id);
    let check_text = |text: String| {
        check(
            &played.replay,
            Some(&Evidence::parse(text.as_bytes()).unwrap()),
        )
    };
    let from = played.cut + 1;

    for (from, to) in [
        (from - 1, start - 1),
        (from + 1, start - 1),
        (from, start),
        (from, start - 2),
    ] {
        let text =
            format!(r#"{{"matchId":"{id}","absences":[{{"client":1,"from":{from},"to":{to}}}]}}"#);

        assert_eq!(
            failure(check_text(text)).1,
            Reason::AbsenceUnattested { client: 1 }
        );
    }
    let other = format!(
        r#"{{"matchId":"{}","absences":[{{"client":1,"from":{from},"to":{}}}]}}"#,
        "00".repeat(32),
        start - 1
    );

    assert_eq!(failure(check_text(other)), (0, Reason::EvidenceMismatch));
    // The evidence names a new key, the replay's epoch uses the header key.
    let keyed = format!(
        r#"{{"matchId":"{id}","absences":[{{"client":1,"from":{from},"to":{},"key":"{}"}}]}}"#,
        start - 1,
        hex(&public_key(&RETURN_SECRET))
    );

    assert_eq!(
        failure(check_text(keyed)),
        (start, Reason::EpochKey { client: 1 })
    );
    // Evidence for another seat, or an absence the replay lacks, attests nothing; extra evidence is ignored.
    let unrelated = format!(
        r#"{{"matchId":"{id}","absences":[{{"client":0,"from":{from},"to":{}}},{{"client":1,"from":{from},"to":{}}}]}}"#,
        start - 1,
        start - 1
    );

    assert!(matches!(check_text(unrelated), Verdict::Valid(_)));
    // At a tick length where the grace is one tick long, shorter than this absence.
    let mut decoded = decode_replay(&played.replay).unwrap();
    let evidence = evidence_of(&played, None);

    assert!(start - from > 1);
    decoded.tick_ms = 160_000;
    assert_eq!(
        recovery::check(&decoded, &played.match_id, Some(&evidence)),
        Err(Verdict::Invalid {
            tick: from,
            reason: Reason::AbsenceTooLong { client: 1 }
        })
    );
}

#[test]
/// A returning seat may sign its new epoch with a fresh key the directory attests; the survivor registers it.
// INV-NET-007
fn a_returning_seat_signs_with_its_directory_attested_key() {
    let played = play_recovered(650, 300, Ending::ReturnsWithKey);
    let key = public_key(&RETURN_SECRET);

    assert!(matches!(
        check(&played.replay, Some(&evidence_of(&played, Some(key)))),
        Verdict::Valid(_)
    ));
    // Without the directory's key, the header key is expected.
    assert_eq!(
        failure(check(&played.replay, Some(&evidence_of(&played, None)))),
        (played.start.unwrap(), Reason::EpochKey { client: 1 })
    );
}

#[test]
/// A seat that never comes back is removed at the agreed expiry: its trailing absence runs to its departure, the
/// directory attests it as open, and the match stays ranked with the seat dropped.
// INV-NET-006, INV-NET-007
fn a_seat_that_expires_keeps_the_match_ranked_and_is_dropped() {
    let played = play_recovered(700, 500, Ending::Expires);
    let last = played.expired.unwrap();
    let decoded = decode_replay(&played.replay).unwrap();

    assert_eq!(decoded.departures, [(1, last)]);
    assert_eq!(decoded.recovery[1].len(), 1);
    let Verdict::Valid(outcome) = check(&played.replay, Some(&evidence_of(&played, None))) else {
        panic!(
            "{}",
            check(&played.replay, Some(&evidence_of(&played, None)))
        );
    };

    assert!(outcome.seats[1].dropped);
    assert_eq!(outcome.final_hash, played.survivor.state_hash());
    // The directory saw the seat come back at a tick inside the replay: the open absence is not that.
    let early = format!(
        r#"{{"matchId":"{}","absences":[{{"client":1,"from":{},"to":{}}}]}}"#,
        hex(&played.match_id),
        played.cut + 1,
        last - 1
    );

    assert_eq!(
        failure(check(
            &played.replay,
            Some(&Evidence::parse(early.as_bytes()).unwrap())
        ))
        .1,
        Reason::AbsenceUnattested { client: 1 }
    );
}

#[test]
/// A stepped validation with evidence, in small steps and resumed on fresh engines after each, reaches the one-shot
/// verdict; a state resumed with other evidence, or none, is refused.
fn stepped_recovery_validation_binds_its_evidence() {
    let played = play_recovered(700, 400, Ending::Returns);
    let evidence = evidence_of(&played, None);
    let terrain = flat_terrain();
    let manifest = holdings(&terrain);
    let docs = Documents {
        content: CONTENT,
        terrain: &terrain,
        shapes: &[],
    };
    let mut engine = NativeEngine::new(BUILD);
    let mut validation = Validation::open_with_evidence(
        &engine,
        manifest.clone(),
        HeldDocuments::copy(&docs),
        &played.replay,
        &[],
        None,
        true,
        Some(evidence.clone()),
    )
    .unwrap();
    let mut state = Vec::new();
    let mut steps = 0;
    let verdict = loop {
        steps += 1;
        if let Some(verdict) = validation.step(&mut engine, 97) {
            break verdict;
        }
        validation.export(&mut engine, &mut state).unwrap();
        if steps == 3 {
            let other = Evidence::parse(
                format!(r#"{{"matchId":"{}","absences":[]}}"#, hex(&played.match_id)).as_bytes(),
            )
            .unwrap();

            for wrong in [None, Some(other)] {
                assert!(matches!(
                    Validation::resume_with_evidence(
                        &mut NativeEngine::new(BUILD),
                        manifest.clone(),
                        &docs,
                        &played.replay,
                        &state,
                        wrong,
                    ),
                    Err(ResumeError::State(_))
                ));
            }
        }
        engine = NativeEngine::new(BUILD);
        validation = Validation::resume_with_evidence(
            &mut engine,
            manifest.clone(),
            &docs,
            &played.replay,
            &state,
            Some(evidence.clone()),
        )
        .unwrap();
    };

    assert!(steps > 10);
    assert_eq!(verdict, check(&played.replay, Some(&evidence)));
    assert!(matches!(verdict, Verdict::Valid(_)));
}

#[test]
/// A match without an absence still writes format 4 with no `recovery` key, and the receipts change nothing in it.
fn a_match_without_absence_writes_the_legacy_format() {
    let played = play_recovered(TICKS + 1, 0, Ending::Returns);

    assert_eq!(played.start, None);
    assert_eq!(version(&played.replay), u64::from(VERSION));
    assert!(matches!(check(&played.replay, None), Verdict::Valid(_)));
}

#[test]
/// The receipt signer arms only with the seat's own key (epoch 0) or a key that is no other seat's (a later epoch), and
/// a hand-over merged into an armed page stops it: it never signs history another peer rebuilt.
// INV-NET-007
fn the_receipt_signer_arms_with_the_seat_key_and_stops_after_a_hand_over() {
    let terrain = flat_terrain();
    let seed = seed_from_reveals(&NONCES);
    let setup = setup(seed);
    let document = header_document(&setup, seed, &terrain);
    let mut page = Session::create_net(CONTENT, &terrain, setup.as_bytes(), 1);
    let mut host = Session::create_net(CONTENT, &terrain, setup.as_bytes(), 0);

    assert_eq!(
        page.ranked_epoch_begin(document.as_bytes(), &SECRETS[0], 0),
        Err(13)
    );
    assert_eq!(
        page.ranked_epoch_begin(document.as_bytes(), &RETURN_SECRET, 0),
        Err(13)
    );
    assert_eq!(
        page.ranked_epoch_begin(document.as_bytes(), &SECRETS[0], 1),
        Err(13)
    );
    assert_eq!(page.ranked_epoch_begin(b"{}", &SECRETS[1], 0), Err(11));
    assert_eq!(
        page.ranked_epoch_begin(document.as_bytes(), &SECRETS[1], 0),
        Ok(1)
    );
    assert_eq!(page.ranked_receipt(0), Err(22), "nothing stamped yet");
    assert_eq!(host.net_export_resume_to(Some(1)), 0);
    let handover = host.outgoing_bytes().to_vec();

    assert_eq!(page.net_resume(&handover), 0);
    assert_eq!(page.ranked_receipt(0), Err(13), "poisoned by the hand-over");
    // A new epoch after the hand-over signs again, from the next tick the page stamps.
    let start = page
        .ranked_epoch_begin(document.as_bytes(), &RETURN_SECRET, 1)
        .unwrap();

    assert!(start >= 1);
    // Receipts need a recording page on the other side.
    assert_eq!(page.ranked_receipt_add(0, &[0; RECEIPT_RECORD_BYTES]), 11);
}
