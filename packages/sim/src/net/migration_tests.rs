//! Unit tests of recorder migration (T-555, `work/ranked-recovery-protocol.md` section 7): a survivor's proof lets a
//! rebuilt page record the same replay, and every imported piece is checked against what that page records itself.

use botzin_codec_rs::{Value, decode, encode};
use botzin_game_schema::input::ClientInput;

use super::integrity::public_key;
use super::recovery::{DEPARTURE_GRACE, EpochSigner, Proof, ReceiptStatus};
use super::replay::{
    CHUNK_TICKS, Missing, Recorder, ReplayHeader, ReplayLimits, ReplaySeat, ReplayVersions, neutral,
};

/// The two seats' secrets.
const SECRETS: [[u8; 32]; 2] = [[7; 32], [9; 32]];
/// Seat 1's last own tick before it was lost.
const CUT: u32 = 200;
/// The replay's end.
const END: u32 = 300;

/// A recorder of clients 0 and 1, signing for seat `signer` when given.
fn recorder(signer: Option<u8>) -> Recorder {
    let seat = |secret: &[u8; 32]| ReplaySeat {
        key: public_key(secret),
        account: None,
        level: 1,
        commitment: [1; 32],
        reveal: [2; 32],
    };
    let header = ReplayHeader {
        sim_build: "b".into(),
        content_sha256: "c".into(),
        terrain_sha256: "t".into(),
        shapes_sha256: "s".into(),
        versions: ReplayVersions {
            sim_release: "dev".into(),
            client: "dev".into(),
            assets: "dev".into(),
        },
        setup: "{}".into(),
        seed: [1, 2],
        tick_ms: 32,
        seats: SECRETS.iter().map(seat).collect(),
    };
    let mut recorder = Recorder::new(
        header,
        [0, 1],
        ReplayLimits {
            max_ticks: 2_000,
            max_runs: 2_000,
        },
    );

    if let Some(seat) = signer {
        recorder
            .set_signer(seat, &SECRETS[usize::from(seat)])
            .unwrap();
    }
    recorder
}

/// Seat `client`'s input at `tick`; seat 1 is neutral after the cut.
fn input(client: u8, tick: u32) -> ClientInput {
    let mut input = neutral(client);

    if client == 0 || tick <= CUT {
        input.jump = tick.is_multiple_of(3);
        #[expect(clippy::cast_precision_loss, reason = "small test ticks")]
        let yaw = (tick % 13) as f32 * 0.5;

        input.yaw = yaw;
    }
    input
}

/// Records `ticks` of the match into `recorder`.
fn record(recorder: &mut Recorder, ticks: core::ops::RangeInclusive<u32>) {
    for tick in ticks {
        recorder.record(tick, u64::from(tick) * 7, &[input(0, tick), input(1, tick)]);
    }
}

/// The survivor (seat 0) after seat 1 was cut at [`CUT`]: it holds every chunk signature of both seats up to the cut
/// and seat 1's receipt there, and recorded on to [`END`] with seat 1 neutral.
fn survivor() -> Recorder {
    let mut survivor = recorder(Some(0));
    let mut lost = recorder(Some(1));

    record(&mut survivor, 1..=CUT);
    record(&mut lost, 1..=CUT);
    for tick in (CHUNK_TICKS..=CUT).step_by(usize::try_from(CHUNK_TICKS).unwrap()) {
        let signature = lost.signature(1, tick).unwrap();

        survivor.add_signature(1, tick, &signature).unwrap();
    }
    let mut signer = EpochSigner::new(&SECRETS[1], *survivor.match_id(), 1, 0, 1);

    for tick in 1..=CUT {
        signer.absorb(tick, &input(1, tick));
    }
    assert_eq!(
        survivor.add_receipt(1, signer.sign(CUT).unwrap()),
        Ok(ReceiptStatus::Kept)
    );
    survivor.close_epoch(1, CUT).unwrap();
    record(&mut survivor, CUT + 1..=END);
    survivor
}

/// A rebuilt page (no seat signer) that imported `proof` and recorded the whole match from the hand-over.
fn rebuilt(proof: &[u8]) -> Recorder {
    let mut page = recorder(None);

    page.import_proof(proof).unwrap();
    record(&mut page, 1..=END);
    page
}

/// `proof` with `change` applied to its decoded value.
fn edit(proof: &[u8], change: impl FnOnce(&mut Proof)) -> Vec<u8> {
    let mut decoded = Proof::decode(proof).unwrap();

    change(&mut decoded);
    decoded.encode().unwrap()
}

#[test]
/// The rebuilt page records the survivor's replay byte for byte: the same chunk signatures (each checked against its own
/// checkpoints) and the same epochs, with seat 1's receipt at the cut checked when that tick is recorded.
fn a_rebuilt_page_records_the_survivor_s_replay() {
    let survivor = survivor();
    let proof = survivor.export_proof().unwrap();
    let page = rebuilt(&proof);

    assert_eq!(survivor.missing_evidence(END, &[]), None);
    assert_eq!(page.missing_evidence(END, &[]), None);
    assert_eq!(
        page.export(END, "limit").unwrap(),
        survivor.export(END, "limit").unwrap()
    );
    const {
        assert!(
            CUT + 1 > DEPARTURE_GRACE + CHUNK_TICKS,
            "seat 1's early chunks are required"
        );
    };
}

#[test]
/// A forged imported signature is dropped, so the page reports the checkpoint as missing; a forged imported receipt
/// breaks the seat's evidence. Neither is ever kept.
fn forged_proof_pieces_are_dropped_and_fail_closed() {
    let proof = survivor().export_proof().unwrap();
    let bent = edit(&proof, |proof| {
        let first = proof
            .signatures
            .iter_mut()
            .find(|(tick, client, _)| *tick == CHUNK_TICKS && *client == 1)
            .unwrap();

        first.2[0] ^= 1;
    });

    assert_eq!(
        rebuilt(&bent).missing_evidence(END, &[]),
        Some(Missing::Signature {
            client: 1,
            tick: CHUNK_TICKS
        })
    );
    let receipt = edit(&proof, |proof| {
        let (_, segments) = proof
            .seats
            .iter_mut()
            .find(|(client, _)| *client == 1)
            .unwrap();

        segments[0].receipt.as_mut().unwrap()[5] ^= 1;
    });
    let page = rebuilt(&receipt);

    assert!(page.receipts().forged(1));
    assert_eq!(
        page.missing_evidence(END, &[]),
        Some(Missing::Broken { client: 1 })
    );
    // A cut moved earlier no longer matches the receipt seat 1 signed at its real cut.
    let moved = edit(&proof, |proof| {
        let (_, segments) = proof
            .seats
            .iter_mut()
            .find(|(client, _)| *client == 1)
            .unwrap();

        segments[0].end = Some(CUT - 10);
    });

    assert_eq!(
        rebuilt(&moved).missing_evidence(END, &[]),
        Some(Missing::Broken { client: 1 })
    );
}

#[test]
/// A proof is taken once, before the first tick, from the same match, and must be a proof.
fn a_proof_is_imported_once_before_recording_from_the_same_match() {
    let survivor = survivor();
    let proof = survivor.export_proof().unwrap();
    let mut late = recorder(None);

    record(&mut late, 1..=1);
    assert!(
        late.import_proof(&proof).is_err(),
        "a tick already recorded"
    );
    let mut twice = recorder(None);

    twice.import_proof(&proof).unwrap();
    assert!(twice.import_proof(&proof).is_err(), "imported twice");
    let other = edit(&proof, |proof| proof.match_id = [0; 32]);

    assert!(
        recorder(None).import_proof(&other).is_err(),
        "another match"
    );
    assert!(recorder(None).import_proof(b"\x90").is_err(), "not a proof");
    // A proof whose format name is changed is not read.
    let mut value = decode(&proof).unwrap();

    if let Value::Object(entries) = &mut value {
        entries.retain(|(key, _)| *key != Value::Plain(rmpv::Value::from("format")));
    }
    assert!(
        recorder(None)
            .import_proof(&encode(&value).unwrap())
            .is_err()
    );
    // Epochs that are not well formed.
    let glued = edit(&proof, |proof| {
        let (_, segments) = proof
            .seats
            .iter_mut()
            .find(|(client, _)| *client == 1)
            .unwrap();
        let mut next = segments[0];

        next.epoch = 1;
        next.start = CUT + 1;
        next.end = None;
        segments.push(next);
    });

    assert!(
        recorder(None).import_proof(&glued).is_err(),
        "no absence before epoch 1"
    );
}
