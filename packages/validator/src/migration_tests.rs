//! Acceptance test of recorder migration (T-555; contract `work/ranked-recovery-protocol.md`, section 7): seat 1
//! drops and comes back on a page rebuilt from seat 0's hand-over and proof; later seat 0 drops and comes back the same
//! way from seat 1's rebuilt page. The match never stops, neither rebuilt page signs a chunk, and the rebuilt pages'
//! replays validate ranked with the directory's evidence of both absences.

use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_input_codec::encode_tick_inputs;
use botzin_sim::ffi::Session;
use botzin_sim::net::integrity::seed_from_reveals;
use botzin_sim::net::recovery::RECEIPT_RECORD_BYTES;
use botzin_sim::net::replay::{CHUNK_TICKS, ReplayLimits, neutral};

use crate::docs::Documents;
use crate::engine::NativeEngine;
use crate::evidence::Evidence;
use crate::replay::decode_replay;
use crate::signed_tests::{
    BUILD, CONTENT, NONCES, SECRETS, Script, TICKS, confirmed, failure, flat_terrain,
    header_document, holdings, setup,
};
use crate::validate::validate_ranked_with_evidence;
use crate::verdict::{Reason, Verdict};

/// The replay limits every page records with.
const LIMITS: ReplayLimits = ReplayLimits {
    max_ticks: TICKS,
    max_runs: 4_000,
};

/// One seat's absence: the cut (its last own tick) and its next epoch's first tick.
#[derive(Clone, Copy, Debug, Default)]
struct Absence {
    /// The survivor's cut.
    cut: u32,
    /// The returning epoch's first tick.
    start: u32,
}

/// The match: both final pages and both absences.
struct Alternated {
    /// The final page of each seat (both rebuilt).
    pages: [Session; 2],
    /// Each seat's absence, in client order.
    absences: [Absence; 2],
    /// The match id.
    match_id: [u8; 32],
}

/// The input of a seat: its script, and a jump every 50 ticks so it authors non-neutral input all along.
fn input_for(script: &mut Script, peer: &Session) -> ClientInput {
    let tick = peer.state().unwrap().tick + 1;
    let mut input = script.next(peer);

    input.jump |= tick.is_multiple_of(50);
    input
}

/// A page rebuilt for seat `seat` from `survivor`'s hand-over and proof (contract section 7): it records with no seat
/// signer, imports the proof, merges the hand-over and opens epoch 1. Returns the page and the epoch's first tick.
fn rebuild(survivor: &mut Session, seat: u8, document: &str, setup: &str) -> (Session, u32) {
    let terrain = flat_terrain();
    let mut page = Session::create_net(CONTENT, &terrain, setup.as_bytes(), seat);

    assert_eq!(page.net_set_limit(TICKS), 0);
    assert_eq!(
        page.net_start_replay_document(document.as_bytes(), LIMITS),
        0
    );
    assert_eq!(survivor.net_export_resume_to(Some(seat)), 0);
    let handover = survivor.outgoing_bytes().to_vec();

    assert_eq!(survivor.ranked_proof_export(), 0);
    let proof = survivor.outgoing_bytes().to_vec();

    assert_eq!(page.ranked_proof_import(&proof), 0);
    assert_eq!(page.net_resume(&handover), 0);
    let start = page
        .ranked_epoch_begin(document.as_bytes(), &SECRETS[usize::from(seat)], 1)
        .unwrap();

    (page, start)
}

/// Plays the alternating absences: seat 1 is lost at its confirmed tick 500 for 300 ticks, then seat 0 at seat 1's
/// confirmed tick 1 200 for 250 ticks. Chunk signatures (from pages that still sign them) and receipts travel each
/// step, both ways, while both seats are online.
#[expect(clippy::too_many_lines, reason = "one scripted match, step by step")]
fn play_alternating() -> Alternated {
    let terrain = flat_terrain();
    let seed = seed_from_reveals(&NONCES);
    let setup = setup(seed);
    let document = header_document(&setup, seed, &terrain);
    let mut pages = [0_u8, 1].map(|id| {
        let mut page = Session::create_net(CONTENT, &terrain, setup.as_bytes(), id);

        assert_eq!(page.net_set_limit(TICKS), 0);
        assert_eq!(
            page.net_start_replay_document(document.as_bytes(), LIMITS),
            0
        );
        assert_eq!(page.net_replay_signer(&SECRETS[usize::from(id)]), 0);
        assert_eq!(
            page.ranked_epoch_begin(document.as_bytes(), &SECRETS[usize::from(id)], 0),
            Ok(1)
        );
        page
    });
    let match_id = *pages[0].net().unwrap().recorder().unwrap().match_id();
    let mut scripts = [0, 1].map(|local| Script { local, into: None });
    let mut sent = [0_u32; 2];
    let mut signatures: Vec<(usize, u8, u32, [u8; 64])> = Vec::new();
    let mut receipts: Vec<(usize, u8, [u8; RECEIPT_RECORD_BYTES])> = Vec::new();
    let mut online = [true; 2];
    let mut absences = [Absence::default(); 2];
    let mut stage = 0;
    let mut now = 0;

    while pages.iter().any(|page| confirmed(page) < TICKS) {
        now += 32;
        assert!(now < TICKS * 32 * 6, "the match is not progressing");
        let linked = online == [true, true];

        for index in 0..2 {
            if !online[index] {
                continue;
            }
            let page = &mut pages[index];

            if page.net_ready() {
                let tick = page.state().unwrap().tick + 1;
                let input = input_for(&mut scripts[index], page);
                let encoded = encode_tick_inputs(&TickInputs {
                    tick,
                    inputs: vec![input],
                })
                .unwrap();
                let code = page.net_step(now, &encoded);

                assert!(code == 0 || code == 10, "net_step {code}");
            }
            assert_eq!(page.net_outgoing(now), 0);
            let bytes = page.outgoing_bytes().to_vec();

            if !bytes.is_empty() && linked {
                assert_eq!(pages[1 - index].net_receive(now, &bytes), 0);
            }
            let page = &mut pages[index];
            let client = u8::try_from(index).unwrap();

            if let Ok(record) = page.ranked_receipt(0)
                && linked
            {
                receipts.push((1 - index, client, record));
            }
            let whole = confirmed(page) / CHUNK_TICKS * CHUNK_TICKS;
            let recorder = page.net().and_then(|net| net.recorder());

            while sent[index] + CHUNK_TICKS <= whole {
                sent[index] += CHUNK_TICKS;
                // A rebuilt page signs no chunk: only the launch page's signatures travel.
                if let Some(signature) =
                    recorder.and_then(|recorder| recorder.signature(client, sent[index]))
                    && linked
                {
                    signatures.push((1 - index, client, sent[index], signature));
                }
            }
        }
        signatures.retain(|(to, client, tick, signature)| {
            match pages[*to].net_replay_add_signature(*client, *tick, signature) {
                0 => false,
                21 => true,
                code => panic!("signature of seat {client} at {tick} refused: {code}"),
            }
        });
        receipts.retain(|(to, client, record)| {
            match pages[*to].ranked_receipt_add(*client, record) {
                0 | 24 | 25 => false,
                code => panic!("receipt of seat {client} refused: {code}"),
            }
        });
        // The script: seat 1 drops and returns, then seat 0 drops and returns.
        let (lost, survivor, at, away) = match stage {
            0 | 1 => (1, 0, 500, 300),
            2 | 3 => (0, 1, 1_200, 250),
            _ => continue,
        };

        if stage % 2 == 0 && confirmed(&pages[lost]) >= at {
            online[lost] = false;
            signatures.clear();
            receipts.clear();
            absences[lost].cut = pages[survivor]
                .ranked_peer_lost(u8::try_from(lost).unwrap())
                .expect("a receipt to cut at");
            stage += 1;
        } else if stage % 2 == 1 && confirmed(&pages[survivor]) >= absences[lost].cut + away {
            let (page, start) = rebuild(
                &mut pages[survivor],
                u8::try_from(lost).unwrap(),
                &document,
                &setup,
            );

            assert!(start > absences[lost].cut + 1);
            absences[lost].start = start;
            pages[lost] = page;
            scripts[lost].into = None;
            online[lost] = true;
            sent[lost] = confirmed(&pages[lost]) / CHUNK_TICKS * CHUNK_TICKS;
            stage += 1;
        }
    }
    assert_eq!(stage, 4, "both absences happened");
    // Each seat's receipt at the last tick closes its epoch, in both recorders.
    for index in 0..2 {
        let record = pages[index].ranked_receipt(TICKS).unwrap();
        let client = u8::try_from(index).unwrap();

        assert!(matches!(
            pages[1 - index].ranked_receipt_add(client, &record),
            0 | 25
        ));
    }
    Alternated {
        pages,
        absences,
        match_id,
    }
}

/// The directory's evidence of both absences.
fn evidence_of(played: &Alternated) -> Evidence {
    let absence = |client: usize| {
        let Absence { cut, start } = played.absences[client];

        format!(
            r#"{{"client":{client},"from":{},"to":{},"key":null}}"#,
            cut + 1,
            start - 1
        )
    };
    let text = format!(
        r#"{{"matchId":"{}","absences":[{},{}]}}"#,
        crate::docs::hex(&played.match_id),
        absence(0),
        absence(1)
    );

    Evidence::parse(text.as_bytes()).unwrap()
}

/// Validates `replay` ranked with `evidence` on a fresh linked engine.
fn check(replay: &[u8], evidence: Option<&Evidence>) -> Verdict {
    let terrain = flat_terrain();
    let docs = Documents {
        content: CONTENT,
        terrain: &terrain,
        shapes: &[],
    };

    validate_ranked_with_evidence(
        &mut NativeEngine::new(BUILD),
        &holdings(&terrain),
        &docs,
        replay,
        &[],
        None,
        evidence,
    )
}

#[test]
/// Seat 1 drops and returns, then seat 0 drops and returns, while the match runs on. Seat 1's rebuilt page took the
/// recording over from seat 0's proof and later cut seat 0; it reports a format 5 replay with both seats' epochs that
/// validates ranked with the directory's evidence of both absences, as does seat 0's page rebuilt from it. Neither
/// rebuilt page signed a chunk: every input after a return is attested by that seat's new epoch's receipts.
// INV-NET-007
fn alternating_absences_keep_the_match_ranked_on_the_migrated_recorder() {
    let mut played = play_alternating();
    let evidence = evidence_of(&played);

    assert!(
        played.absences[1].start < played.absences[0].cut,
        "seat 1 was back before seat 0 left"
    );
    for index in [1, 0] {
        let page = &mut played.pages[index];

        assert_eq!(
            page.ranked_report_ready(TICKS),
            Ok(()),
            "page of seat {index}"
        );
        assert_eq!(page.net_export_replay_outgoing(TICKS, "limit"), 0);
        let replay = page.outgoing_bytes().to_vec();
        let decoded = decode_replay(&replay).unwrap();

        assert_eq!(decoded.end_tick, TICKS);
        for client in 0..2 {
            let Absence { cut, start } = played.absences[client];
            let segments = &decoded.recovery[client];

            assert_eq!(segments.len(), 2, "seat {client} on page {index}");
            assert_eq!((segments[0].start, segments[0].end), (1, cut));
            assert_eq!(
                (segments[1].epoch, segments[1].start, segments[1].end),
                (1, start, TICKS)
            );
            assert!(
                decoded.runs[client]
                    .iter()
                    .any(|run| run.tick >= start
                        && run.input != neutral(u8::try_from(client).unwrap())),
                "seat {client} played after it came back"
            );
        }
        let Verdict::Valid(outcome) = check(&replay, Some(&evidence)) else {
            panic!("page {index}: {}", check(&replay, Some(&evidence)));
        };

        assert!(outcome.signed);
        assert_eq!(outcome.ticks, TICKS);
        assert_eq!(outcome.final_hash, page.state_hash());
        // Without the evidence of the first absence, the reporter's replay is refused at it.
        let partial = Evidence {
            absences: evidence
                .absences
                .iter()
                .copied()
                .filter(|absence| absence.client == 0)
                .collect(),
            ..evidence.clone()
        };

        assert_eq!(
            failure(check(&replay, Some(&partial))),
            (
                played.absences[1].cut + 1,
                Reason::AbsenceUnattested { client: 1 }
            )
        );
    }
}
