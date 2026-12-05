//! Unit tests of ranked recovery (T-555, `docs/research/replay-format.md#ranked-recovery-t-555`): the receipt record, the epoch signer and
//! the recorder's receipt book, driven tick by tick without a match.

use botzin_codec_rs::{Value, decode};
use botzin_game_schema::input::ClientInput;
use rmpv::Value as Wire;

use super::integrity::public_key;
use super::recovery::{EpochSigner, Receipt, ReceiptError, ReceiptStatus, SIGNER_RING};
use super::replay::{
    Missing, RECOVERY_VERSION, Recorder, ReplayHeader, ReplayLimits, ReplaySeat, ReplayVersions,
    VERSION, neutral,
};

/// The two seats' secrets.
const SECRETS: [[u8; 32]; 2] = [[7; 32], [9; 32]];

/// A recorder of clients 0 and 1 with both seats' keys, seat 0 signing its own checkpoints.
fn recorder() -> Recorder {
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

    recorder.set_signer(0, &SECRETS[0]).unwrap();
    recorder
}

/// Seat `client`'s own input at `tick`: it jumps every third tick and turns slowly, so it is rarely neutral.
fn played(client: u8, tick: u32) -> ClientInput {
    let mut input = neutral(client);

    input.jump = tick.is_multiple_of(3);
    #[expect(clippy::cast_precision_loss, reason = "small test ticks")]
    let yaw = (tick % 17) as f32 * 0.25;

    input.yaw = yaw;
    input
}

/// Records `ticks` with seat 0 playing and seat 1 given by `seat1`, the signer absorbing what seat 1 authored.
fn record(
    recorder: &mut Recorder,
    ticks: core::ops::RangeInclusive<u32>,
    seat1: impl Fn(u32) -> ClientInput,
) {
    for tick in ticks {
        recorder.record(tick, u64::from(tick), &[played(0, tick), seat1(tick)]);
    }
}

/// Seat 1's signer of `epoch` from `start`, having stamped its own inputs through `through`.
fn signer(epoch: u32, start: u32, through: u32, match_id: [u8; 32]) -> EpochSigner {
    let mut signer = EpochSigner::new(&SECRETS[1], match_id, 1, epoch, start);

    for tick in start..=through {
        signer.absorb(tick, &played(1, tick));
    }
    signer
}

#[test]
/// The wire record round-trips; a record of the wrong size or an impossible range is refused.
fn a_receipt_record_round_trips_and_refuses_impossible_ranges() {
    let receipt = Receipt {
        epoch: 2,
        start: 700,
        tick: 950,
        signature: [5; 64],
    };
    let bytes = receipt.encode();

    assert_eq!(Receipt::decode(&bytes), Some(receipt));
    assert_eq!(Receipt::decode(&bytes[..75]), None);
    for (epoch, start, tick) in [(0, 2, 5), (1, 0, 5), (1, 10, 9)] {
        let bad = Receipt {
            epoch,
            start,
            tick,
            signature: [0; 64],
        };

        assert_eq!(
            Receipt::decode(&bad.encode()),
            None,
            "{epoch} {start} {tick}"
        );
    }
}

#[test]
/// The signer signs only ticks it digested, inside its ring, and never again after a skipped stamp or a poison.
fn the_signer_signs_only_its_own_recent_stamps() {
    let mut signer = signer(1, 100, 400, [3; 32]);

    assert_eq!(signer.sign(0).map(|receipt| receipt.tick), Some(400));
    assert_eq!(signer.sign(99), None, "before the epoch");
    assert_eq!(signer.sign(401), None, "not stamped yet");
    assert_eq!(
        signer.sign(400 - u32::try_from(SIGNER_RING).unwrap()),
        None,
        "out of the ring"
    );
    assert!(
        signer
            .sign(400 - u32::try_from(SIGNER_RING).unwrap() + 1)
            .is_some()
    );
    signer.absorb(402, &played(1, 402));
    assert!(signer.poisoned(), "a skipped stamp");
    assert_eq!(signer.sign(400), None);

    let mut fresh = self::signer(0, 1, 10, [3; 32]);

    fresh.poison();
    assert_eq!(fresh.sign(10), None);
}

#[test]
/// An epoch-0 receipt is the chunk digest's signature: it verifies against the confirmed inputs at once, or is held
/// and verified when its tick is recorded; one over other inputs is a forgery.
fn receipts_verify_now_or_when_confirmed() {
    let mut recorder = recorder();
    let id = *recorder.match_id();
    let mut seat1 = signer(0, 1, 90, id);

    record(&mut recorder, 1..=60, |tick| played(1, tick));
    let now = seat1.sign(45).unwrap();
    let later = seat1.sign(90).unwrap();

    assert_eq!(recorder.add_receipt(1, now), Ok(ReceiptStatus::Kept));
    assert_eq!(recorder.add_receipt(1, later), Ok(ReceiptStatus::Pending));
    assert_eq!(recorder.receipt_boundary(1, 60, 95), Some(90));
    assert_eq!(
        recorder.receipt_boundary(1, 60, 80),
        None,
        "beyond what arrived"
    );
    record(&mut recorder, 61..=90, |tick| played(1, tick));
    assert!(!recorder.receipts().forged(1));

    // Seat 1 signed inputs the survivor did not confirm for it.
    let mut other = EpochSigner::new(&SECRETS[1], id, 1, 0, 1);

    for tick in 1..=90 {
        other.absorb(tick, &neutral(1));
    }
    assert_eq!(
        recorder.add_receipt(1, other.sign(90).unwrap()),
        Err(ReceiptError::Forged)
    );
    // Another seat's key over the right digest.
    let mut wrong = EpochSigner::new(&SECRETS[0], id, 1, 0, 1);

    for tick in 1..=90 {
        wrong.absorb(tick, &played(1, tick));
    }
    assert_eq!(
        recorder.add_receipt(1, wrong.sign(80).unwrap()),
        Err(ReceiptError::Forged)
    );
    // An epoch the seat never opened.
    let jumped = Receipt {
        epoch: 1,
        ..seat1.sign(90).unwrap()
    };

    assert_eq!(recorder.add_receipt(1, jumped), Err(ReceiptError::NoEpoch));
}

#[test]
/// A held receipt that fails when its tick is recorded marks the seat's evidence broken.
fn a_held_forgery_breaks_the_evidence() {
    let mut recorder = recorder();
    let id = *recorder.match_id();
    let mut other = EpochSigner::new(&SECRETS[1], id, 1, 0, 1);

    for tick in 1..=40 {
        other.absorb(tick, &neutral(1));
    }
    assert_eq!(
        recorder.add_receipt(1, other.sign(40).unwrap()),
        Ok(ReceiptStatus::Pending)
    );
    record(&mut recorder, 1..=40, |tick| played(1, tick));
    assert!(recorder.receipts().forged(1));
}

/// A recorder in which seat 1 played through `cut`, was absent (neutral) until `start - 1`, came back at `start` and
/// played on to `end`, sending its receipts as a peer would: each epoch's newest tick, the cut's receipt before the cut.
fn absence(cut: u32, start: u32, end: u32) -> (Recorder, EpochSigner) {
    let mut recorder = recorder();
    let id = *recorder.match_id();
    let mut first = signer(0, 1, cut, id);

    record(&mut recorder, 1..=cut - 5, |tick| played(1, tick));
    assert_eq!(
        recorder.add_receipt(1, first.sign(cut).unwrap()),
        Ok(ReceiptStatus::Pending)
    );
    assert_eq!(recorder.receipt_boundary(1, cut - 5, cut), Some(cut));
    recorder.close_epoch(1, cut).unwrap();
    let seat1 = move |tick: u32| {
        if tick <= cut || tick >= start {
            played(1, tick)
        } else {
            neutral(1)
        }
    };

    record(&mut recorder, cut - 4..=start - 3, seat1);
    // The returning page's first receipt arrives just before its epoch is confirmed.
    let mut second = signer(1, start, start + 10, id);

    assert_eq!(
        recorder.add_receipt(1, second.sign(0).unwrap()),
        Ok(ReceiptStatus::Pending)
    );
    // A late receipt of the closed epoch is harmless.
    assert_eq!(
        recorder.add_receipt(1, first.sign(cut - 9).unwrap()),
        Ok(ReceiptStatus::Stale)
    );
    record(&mut recorder, start - 2..=end, seat1);
    for tick in start + 11..=end {
        second.absorb(tick, &played(1, tick));
    }
    assert_eq!(
        recorder.add_receipt(1, second.sign(end).unwrap()),
        Ok(ReceiptStatus::Kept)
    );
    (recorder, second)
}

/// One exported signing epoch: `(epoch, start, end, has receipt)`.
type Exported = (u64, u64, u64, bool);

/// The format version and the decoded `recovery` lists of an export.
fn recovery_of(bytes: &[u8]) -> (u64, Vec<Vec<Exported>>) {
    let root = decode(bytes).unwrap();
    let Value::Object(entries) = root else {
        panic!("root")
    };
    let get = |name: &str| {
        entries
            .iter()
            .find(|(key, _)| *key == Value::Plain(Wire::from(name)))
            .map(|(_, value)| value)
    };
    let number = |value: &Value| match value {
        Value::Plain(Wire::Integer(number)) => number.as_u64().unwrap(),
        _ => panic!("number"),
    };
    let version = number(get("version").unwrap());
    let lists = match get("recovery") {
        None => Vec::new(),
        Some(Value::Array(lists)) => lists
            .iter()
            .map(|list| match list {
                Value::Array(segments) => segments
                    .iter()
                    .map(|segment| match segment {
                        Value::Array(fields) => (
                            number(&fields[0]),
                            number(&fields[1]),
                            number(&fields[2]),
                            matches!(fields[4], Value::ArrayBuffer(_)),
                        ),
                        _ => panic!("segment"),
                    })
                    .collect(),
                _ => panic!("list"),
            })
            .collect(),
        Some(_) => panic!("recovery"),
    };

    (version, lists)
}

#[test]
/// A seat cut at its receipt, absent, then back in a new epoch exports format 5 with both epochs and their receipts,
/// and the report has every piece of evidence it needs.
fn a_cut_and_a_return_export_both_epochs_with_their_receipts() {
    let (mut recorder, _) = absence(20, 140, 300);

    let _ = recorder.sign_end().unwrap();
    assert_eq!(recorder.missing_evidence(300, &[]), None);
    let bytes = recorder.export(300, "limit").unwrap();
    let (version, lists) = recovery_of(&bytes);

    assert_eq!(version, u64::from(RECOVERY_VERSION));
    assert_eq!(lists, [vec![], vec![(0, 1, 20, true), (1, 140, 300, true)]]);
    // Cut earlier, at a checkpoint: the open epoch has no receipt there.
    let (_, lists) = recovery_of(&recorder.export(270, "cut").unwrap());

    assert_eq!(lists[1], [(0, 1, 20, true), (1, 140, 270, false)]);
    assert_eq!(
        recorder.missing_evidence(270, &[]),
        Some(Missing::Receipt {
            client: 1,
            tick: 270
        })
    );
}

#[test]
/// A next-epoch receipt that arrives after its first ticks were confirmed is checked against those ticks again.
fn a_late_first_receipt_redigests_the_recorded_ticks() {
    let mut recorder = recorder();
    let id = *recorder.match_id();
    let mut first = signer(0, 1, 20, id);

    record(&mut recorder, 1..=19, |tick| played(1, tick));
    assert_eq!(
        recorder.add_receipt(1, first.sign(20).unwrap()),
        Ok(ReceiptStatus::Pending)
    );
    recorder.close_epoch(1, 20).unwrap();
    record(&mut recorder, 20..=200, |tick| {
        if (21..100).contains(&tick) {
            neutral(1)
        } else {
            played(1, tick)
        }
    });
    let mut second = signer(1, 100, 190, id);

    assert_eq!(
        recorder.add_receipt(1, second.sign(190).unwrap()),
        Ok(ReceiptStatus::Kept)
    );
    // A receipt of the open epoch naming another start is refused.
    let mut moved = signer(1, 101, 190, id);

    assert_eq!(
        recorder.add_receipt(1, moved.sign(190).unwrap()),
        Err(ReceiptError::NoEpoch)
    );
}

#[test]
/// The next epoch must start after the absence: a start inside the closed epoch, or one that leaves no neutral tick,
/// is refused, and a non-neutral input in the absence breaks the evidence.
fn the_absence_must_be_neutral_and_precede_the_next_epoch() {
    let mut recorder = recorder();
    let id = *recorder.match_id();
    let mut first = signer(0, 1, 20, id);

    record(&mut recorder, 1..=19, |tick| played(1, tick));
    let _ = recorder.add_receipt(1, first.sign(20).unwrap());
    recorder.close_epoch(1, 20).unwrap();
    assert_eq!(
        recorder.close_epoch(1, 25),
        Err(ReceiptError::NoEpoch),
        "already absent"
    );
    for start in [15, 21] {
        let mut early = signer(1, start, start + 5, id);

        assert_eq!(
            recorder.add_receipt(1, early.sign(0).unwrap()),
            Err(ReceiptError::NoEpoch)
        );
    }
    // The survivor confirmed a non-neutral input for the absent seat.
    record(&mut recorder, 20..=60, |tick| {
        if tick == 40 {
            played(1, 3)
        } else if tick <= 20 {
            played(1, tick)
        } else {
            neutral(1)
        }
    });
    let _ = recorder.sign_end().unwrap();
    assert_eq!(
        recorder.missing_evidence(60, &[]),
        Some(Missing::Broken { client: 1 })
    );
}

#[test]
/// A match with no absence exports format 4, whatever receipts were exchanged.
fn receipts_without_an_absence_keep_the_legacy_format() {
    let mut recorder = recorder();
    let id = *recorder.match_id();
    let mut seat1 = signer(0, 1, 90, id);

    record(&mut recorder, 1..=90, |tick| played(1, tick));
    assert_eq!(
        recorder.add_receipt(1, seat1.sign(90).unwrap()),
        Ok(ReceiptStatus::Kept)
    );
    let (version, lists) = recovery_of(&recorder.export(90, "limit").unwrap());

    assert_eq!(version, u64::from(VERSION));
    assert_eq!(lists, Vec::<Vec<Exported>>::new());
    // Seat 1's chunk signatures were never added: the report says so, unexcused.
    assert_eq!(
        recorder.missing_evidence(90, &[]),
        Some(Missing::Signature {
            client: 1,
            tick: 30
        })
    );
}
