//! Ranked recovery (T-555; see the match-report specification): input-prefix receipts that keep a ranked
//! match ranked through a seat's absence and return.
//!
//! - A **receipt** ([`Receipt`], [`super::integrity::receipt_message`]) is a seat's signature of the digest of its own
//!   authored inputs over one segment, from its epoch's first tick through the receipt's tick. Epoch 0 starts at tick
//!   1, so its digest is the running digest the chunk signatures sign. A seat that comes back after an absence opens
//!   the next epoch at the first tick it stamps itself, and its digest restarts there: it never signs the neutral
//!   inputs the other seat confirmed for it, nor any input a hand-over taught it.
//! - The **signer** ([`EpochSigner`]) digests the local seat's stamps as the session makes them and signs any of its
//!   last [`SIGNER_RING`] stamped ticks.
//! - The **book** ([`ReceiptBook`]) is the recorder's side: it digests each seat's confirmed inputs per epoch, checks
//!   every receipt against them (now, or once its tick is confirmed), tracks the absences (the cut, the neutral
//!   filler, the next epoch) and gives the export its `recovery` section (replay format 5).
//!
//! Everything here is allocation-free after construction: rings and lists are reserved up front.

use botzin_codec_rs::{Value, decode, encode};
use botzin_game_schema::input::ClientInput;
use rmpv::Value as Wire;
use sha2::{Digest, Sha256};

use super::delay::{D_MAX, WINDOW};
use super::error::NetError;
use super::integrity::{KEY_BYTES, SIGNATURE_BYTES, SeatSigner, receipt_message, verify};
use super::replay::{CHUNK_TICKS, digest_input, neutral};

/// Bytes of a receipt on the wire between peers: `epoch u32 LE | start u32 LE | tick u32 LE | signature [64]`.
pub const RECEIPT_RECORD_BYTES: usize = 12 + SIGNATURE_BYTES;
/// Stamped ticks whose digests the signer keeps, so it can sign any of them.
pub const SIGNER_RING: usize = 256;
/// Confirmed ticks whose epoch digests the book keeps per seat, so a receipt that arrives after its tick was confirmed
/// still verifies.
pub const VERIFY_RING: usize = 256;
/// Receipts the book holds per seat while their ticks are not confirmed yet.
pub const PENDING_RECEIPTS: usize = 32;
/// Verified receipts at checkpoint ticks the book keeps per seat for the open epoch, so an export that ends on a
/// recent checkpoint finds the receipt there.
pub const CHECKPOINT_RECEIPTS: usize = 64;
/// The most signing epochs a seat may have in one match (its absences plus one).
pub const MAX_EPOCHS: usize = 16;
/// How long the directory keeps an absent seat (the grace, owner rule T-555).
pub const ABSENCE_GRACE_MS: u32 = 150_000;
/// How long a lost link may take to become a lapsed directory presence, on top of the grace.
pub const ABSENCE_DETECTION_MS: u32 = 10_000;
/// How many ticks before its last stamped tick a departed seat may stop signing (T-528): its confirmed tick trails its
/// stamps by at most the input delay and the rollback window, and one more chunk covers the signature that was still
/// on its way when it left. A seat that went absent may stop signing chunks as early before its absence (T-555).
// INV-NET-007
pub const DEPARTURE_GRACE: u32 = WINDOW + D_MAX as u32 + CHUNK_TICKS;

/// The most ticks one absence may last at `tick_ms` per tick: the grace plus the detection time, rounded up.
#[must_use]
pub const fn max_absence_ticks(tick_ms: u32) -> u32 {
    let tick_ms = if tick_ms == 0 { 1 } else { tick_ms };

    (ABSENCE_GRACE_MS + ABSENCE_DETECTION_MS).div_ceil(tick_ms)
}

/// One input-prefix receipt (without its client, which the transport authenticates).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Receipt {
    /// The signing epoch (0 from launch, one more after every return).
    pub epoch: u32,
    /// The epoch's first tick.
    pub start: u32,
    /// The last tick the digest covers.
    pub tick: u32,
    /// The seat's signature of [`receipt_message`].
    pub signature: [u8; SIGNATURE_BYTES],
}

impl Receipt {
    /// The wire record ([`RECEIPT_RECORD_BYTES`]).
    #[must_use]
    pub fn encode(&self) -> [u8; RECEIPT_RECORD_BYTES] {
        let mut out = [0; RECEIPT_RECORD_BYTES];
        let words = [self.epoch, self.start, self.tick];

        for (slot, word) in out.as_chunks_mut::<4>().0.iter_mut().zip(words) {
            *slot = word.to_le_bytes();
        }
        if let Some(slot) = out.get_mut(12..) {
            slot.copy_from_slice(&self.signature);
        }
        out
    }

    /// Reads a wire record; `None` when it is not [`RECEIPT_RECORD_BYTES`] long or names an impossible range.
    #[must_use]
    pub fn decode(bytes: &[u8]) -> Option<Self> {
        let record: &[u8; RECEIPT_RECORD_BYTES] = bytes.try_into().ok()?;
        let (words, signature) = record.split_at(12);
        let word = |at: usize| {
            let four: [u8; 4] = words.get(at..at + 4)?.try_into().ok()?;

            Some(u32::from_le_bytes(four))
        };
        let receipt = Self {
            epoch: word(0)?,
            start: word(4)?,
            tick: word(8)?,
            signature: signature.try_into().ok()?,
        };

        (receipt.start >= 1
            && receipt.tick >= receipt.start
            && (receipt.epoch != 0 || receipt.start == 1))
            .then_some(receipt)
    }
}

/// The local seat's receipt signer for one epoch: it digests the inputs the session stamps, from the epoch's first
/// tick on, and signs a receipt at any of its last [`SIGNER_RING`] stamped ticks. The secret is wiped on drop.
pub struct EpochSigner {
    /// The seat's key for this epoch.
    signer: SeatSigner,
    /// The match id the receipts sign.
    match_id: [u8; 32],
    /// The local client id.
    client: u8,
    /// The epoch.
    epoch: u32,
    /// The epoch's first tick.
    start: u32,
    /// The running digest from `start`.
    digest: Sha256,
    /// The last tick digested (`start - 1` before the first).
    through: u32,
    /// The digest after each recent tick, at `tick % SIGNER_RING`.
    ring: Box<[[u8; 32]; SIGNER_RING]>,
    /// Set when the session learned a local input it did not stamp itself (a hand-over) or skipped a tick: the signer
    /// signs nothing more, so it never attests history another peer rebuilt.
    poisoned: bool,
    /// The last receipt signed, so asking twice for one tick signs once.
    last: Option<Receipt>,
}

impl core::fmt::Debug for EpochSigner {
    /// The epoch and its range; never the secret.
    fn fmt(&self, out: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        out.debug_struct("EpochSigner")
            .field("client", &self.client)
            .field("epoch", &self.epoch)
            .field("start", &self.start)
            .field("through", &self.through)
            .field("poisoned", &self.poisoned)
            .finish_non_exhaustive()
    }
}

impl EpochSigner {
    /// A signer of `client`'s epoch `epoch` starting at tick `start` (at least 1; 1 for epoch 0), under `match_id`.
    #[must_use]
    pub fn new(secret: &[u8; 32], match_id: [u8; 32], client: u8, epoch: u32, start: u32) -> Self {
        let start = start.max(1);

        Self {
            signer: SeatSigner::new(secret),
            match_id,
            client,
            epoch,
            start,
            digest: Sha256::new(),
            through: start - 1,
            ring: Box::new([[0; 32]; SIGNER_RING]),
            poisoned: epoch == 0 && start != 1,
            last: None,
        }
    }

    /// The signer's public key.
    #[must_use]
    pub fn public_key(&self) -> [u8; KEY_BYTES] {
        self.signer.public_key()
    }

    /// The epoch.
    #[must_use]
    pub const fn epoch(&self) -> u32 {
        self.epoch
    }

    /// The epoch's first tick.
    #[must_use]
    pub const fn start(&self) -> u32 {
        self.start
    }

    /// The last tick digested.
    #[must_use]
    pub const fn through(&self) -> u32 {
        self.through
    }

    /// Whether it stopped signing.
    #[must_use]
    pub const fn poisoned(&self) -> bool {
        self.poisoned
    }

    /// Stops signing for good: the session learned a local input it did not author.
    pub const fn poison(&mut self) {
        self.poisoned = true;
    }

    /// Digests the local input the session stamped for `tick`. Ticks before the epoch are ignored; a tick that is not
    /// the next one poisons the signer (the receipts would skip an input).
    pub fn absorb(&mut self, tick: u32, input: &ClientInput) {
        if self.poisoned || tick < self.start {
            return;
        }
        if tick != self.through + 1 {
            self.poisoned = true;
            return;
        }
        digest_input(&mut self.digest, tick, input);
        self.through = tick;
        if let Some(slot) = self.ring.get_mut(ring_index(tick, SIGNER_RING)) {
            *slot = self.digest.clone().finalize().into();
        }
    }

    /// The receipt at `tick` (0: the last stamped tick), when it is inside the epoch, stamped, still in the ring and
    /// the signer is not poisoned.
    pub fn sign(&mut self, tick: u32) -> Option<Receipt> {
        let tick = if tick == 0 { self.through } else { tick };

        if self.poisoned
            || tick < self.start
            || tick > self.through
            || self.through - tick >= ring_len(SIGNER_RING)
        {
            return None;
        }
        if let Some(last) = self.last.filter(|last| last.tick == tick) {
            return Some(last);
        }
        let digest = self.ring.get(ring_index(tick, SIGNER_RING))?;
        let message = receipt_message(
            &self.match_id,
            self.client,
            self.epoch,
            self.start,
            tick,
            digest,
        );
        let receipt = Receipt {
            epoch: self.epoch,
            start: self.start,
            tick,
            signature: self.signer.sign(&message),
        };

        self.last = Some(receipt);
        Some(receipt)
    }
}

/// `tick`'s slot in a ring of `len` entries.
fn ring_index(tick: u32, len: usize) -> usize {
    usize::try_from(tick).unwrap_or(0) % len
}

/// A ring length as a tick count.
fn ring_len(len: usize) -> u32 {
    u32::try_from(len).unwrap_or(u32::MAX)
}

/// What [`ReceiptBook::add`] did with a receipt.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReceiptStatus {
    /// It verified against the confirmed inputs and is kept.
    Kept,
    /// Its tick is not confirmed yet: the book keeps it and checks it when the tick is recorded.
    Pending,
    /// It belongs to a closed epoch, or its tick is too old to check: ignored, harmless.
    Stale,
}

/// Why [`ReceiptBook::add`] refused a receipt.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReceiptError {
    /// The client is not a signing seat.
    UnknownSeat,
    /// The epoch is out of order, or its start does not follow the absence the book holds.
    NoEpoch,
    /// It does not verify against the seat's key and the inputs this peer confirmed for it: the ranked match is
    /// disputed.
    Forged,
}

/// Where a seat stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    /// The last segment is open: its inputs are the seat's own.
    Open,
    /// The seat is absent from tick `from` on.
    Absent {
        /// The first neutral tick.
        from: u32,
    },
}

/// One signing epoch of a seat.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Segment {
    /// The epoch.
    pub epoch: u32,
    /// Its first tick.
    pub start: u32,
    /// Its last tick, once the seat went absent.
    pub end: Option<u32>,
    /// The key its receipts verify under.
    pub key: [u8; KEY_BYTES],
    /// The verified receipt at `end`, once known.
    pub receipt: Option<[u8; SIGNATURE_BYTES]>,
}

/// One seat's receipts and absences, on the recorder's side.
#[derive(Debug)]
struct SeatBook {
    /// The client id.
    client: u8,
    /// The header key (epoch 0, and any later epoch without a registered key).
    header_key: [u8; KEY_BYTES],
    /// Keys registered for later epochs.
    keys: Vec<(u32, [u8; KEY_BYTES])>,
    /// The segments, in epoch order.
    segments: Vec<Segment>,
    /// The open or absent phase.
    phase: Phase,
    /// The next epoch's first tick once its first receipt arrived while the seat was absent.
    next_start: Option<u32>,
    /// The open epoch's running digest.
    digest: Sha256,
    /// `(tick, digest after it)` of recent recorded ticks of the open epoch.
    ring: Box<[(u32, [u8; 32]); VERIFY_RING]>,
    /// Receipts of the open (or next) epoch whose ticks are not recorded yet.
    pending: Vec<Receipt>,
    /// The newest verified receipt of the open epoch.
    latest: Option<Receipt>,
    /// Verified receipts at checkpoint ticks of the open epoch, oldest replaced first.
    checkpoints: Vec<Receipt>,
    /// The first tick inside the current absence that carried a non-neutral input (it must be the next epoch's).
    active_in_gap: Option<u32>,
    /// Later epochs imported from a survivor's proof (recorder migration), opened and closed as their ticks are
    /// recorded.
    plan: Vec<Segment>,
    /// A receipt failed after it was kept pending, or a gap held a non-neutral input: no complete evidence.
    broken: bool,
    /// A receipt failed verification.
    forged: bool,
}

impl SeatBook {
    /// The book of `client` with header key `key`.
    fn new(client: u8, key: [u8; KEY_BYTES]) -> Self {
        let mut segments = Vec::with_capacity(MAX_EPOCHS);

        segments.push(Segment {
            epoch: 0,
            start: 1,
            end: None,
            key,
            receipt: None,
        });
        Self {
            client,
            header_key: key,
            keys: Vec::with_capacity(MAX_EPOCHS),
            segments,
            phase: Phase::Open,
            next_start: None,
            digest: Sha256::new(),
            ring: Box::new([(0, [0; 32]); VERIFY_RING]),
            pending: Vec::with_capacity(PENDING_RECEIPTS),
            latest: None,
            checkpoints: Vec::with_capacity(CHECKPOINT_RECEIPTS),
            active_in_gap: None,
            plan: Vec::with_capacity(MAX_EPOCHS),
            broken: false,
            forged: false,
        }
    }

    /// The open epoch, or the last closed one while absent.
    fn epoch(&self) -> u32 {
        self.segments.last().map_or(0, |segment| segment.epoch)
    }

    /// The key of `epoch`.
    fn key_of(&self, epoch: u32) -> [u8; KEY_BYTES] {
        self.keys
            .iter()
            .find(|(at, _)| *at == epoch)
            .map_or(self.header_key, |(_, key)| *key)
    }

    /// Whether the seat had an absence.
    fn recovered(&self) -> bool {
        self.segments.len() > 1 || matches!(self.phase, Phase::Absent { .. })
    }

    /// Whether `receipt` verifies against `digest` under the open epoch's key.
    fn verifies(&self, match_id: &[u8; 32], receipt: &Receipt, digest: &[u8; 32]) -> bool {
        let Some(segment) = self.segments.last() else {
            return false;
        };
        let message = receipt_message(
            match_id,
            self.client,
            receipt.epoch,
            receipt.start,
            receipt.tick,
            digest,
        );

        receipt.epoch == segment.epoch
            && receipt.start == segment.start
            && verify(&segment.key, &message, &receipt.signature)
    }

    /// Keeps a verified receipt of the open epoch.
    fn keep(&mut self, receipt: Receipt) {
        if self.latest.is_none_or(|latest| latest.tick < receipt.tick) {
            self.latest = Some(receipt);
        }
        if receipt.tick.is_multiple_of(CHUNK_TICKS)
            && !self
                .checkpoints
                .iter()
                .any(|kept| kept.tick == receipt.tick)
        {
            if self.checkpoints.len() < CHECKPOINT_RECEIPTS {
                self.checkpoints.push(receipt);
            } else if let Some(oldest) = self.checkpoints.iter_mut().min_by_key(|kept| kept.tick) {
                *oldest = receipt;
            }
        }
        if let Some(segment) = self.segments.last_mut()
            && segment.end == Some(receipt.tick)
        {
            segment.receipt = Some(receipt.signature);
        }
    }

    /// The verified receipt of the open epoch at exactly `tick`.
    fn kept_at(&self, tick: u32) -> Option<Receipt> {
        self.latest
            .filter(|latest| latest.tick == tick)
            .or_else(|| {
                self.checkpoints
                    .iter()
                    .copied()
                    .find(|kept| kept.tick == tick)
            })
    }

    /// Opens the next epoch at `start` (the seat came back): a fresh digest, the registered key.
    fn open(&mut self, start: u32) {
        let epoch = self.epoch() + 1;

        if self.active_in_gap.is_some_and(|tick| tick < start) {
            self.broken = true;
        }
        self.segments.push(Segment {
            epoch,
            start,
            end: None,
            key: self.key_of(epoch),
            receipt: None,
        });
        self.phase = Phase::Open;
        self.next_start = None;
        self.active_in_gap = None;
        self.digest = Sha256::new();
        self.latest = None;
        self.checkpoints.clear();
        // An imported epoch that already closed: it ends where the survivor cut it, with the receipt it held there,
        // checked when that tick is recorded.
        if self
            .plan
            .first()
            .is_some_and(|planned| planned.epoch == epoch && planned.start == start)
        {
            let planned = self.plan.remove(0);

            if let Some(end) = planned.end {
                if let Some(segment) = self.segments.last_mut() {
                    segment.end = Some(end);
                }
                self.phase = Phase::Absent { from: end + 1 };
                self.next_start = self.plan.first().map(|next| next.start);
                if let Some(signature) = planned.receipt {
                    let _ = self.hold(Receipt {
                        epoch,
                        start,
                        tick: end,
                        signature,
                    });
                }
            }
        }
    }

    /// Takes a survivor's account of this seat's epochs (recorder migration), before any tick is recorded: epoch 0's
    /// cut and the receipt held there, and every later epoch with its key, applied as their ticks are recorded. Nothing
    /// is trusted: each receipt is checked against the inputs this page records.
    fn import(&mut self, segments: &[Segment]) -> Result<(), ReceiptError> {
        let Some((first, later)) = segments.split_first() else {
            return Ok(());
        };

        if first.epoch != 0 || first.start != 1 || first.key != self.header_key {
            return Err(ReceiptError::NoEpoch);
        }
        let mut end = first.end;

        for (number, segment) in (1_u32..).zip(later) {
            if segment.epoch != number
                || end.is_none_or(|end| segment.start <= end.saturating_add(1))
                || segment.end.is_some_and(|last| last < segment.start)
                || later.len() >= MAX_EPOCHS
            {
                return Err(ReceiptError::NoEpoch);
            }
            end = segment.end;
        }
        let Some(cut) = first.end else {
            return Ok(());
        };

        for segment in later {
            self.keys.push((segment.epoch, segment.key));
        }
        if let Some(signature) = first.receipt {
            let _ = self.hold(Receipt {
                epoch: 0,
                start: 1,
                tick: cut,
                signature,
            });
        }
        if let Some(segment) = self.segments.first_mut() {
            segment.end = Some(cut);
        }
        self.phase = Phase::Absent { from: cut + 1 };
        self.plan.extend_from_slice(later);
        self.next_start = self.plan.first().map(|next| next.start);
        Ok(())
    }

    /// This seat's epochs as a survivor hands them on: each closed one with the receipt held at its end (verified, or
    /// still held), the open one without.
    fn proof_segments(&self) -> Vec<Segment> {
        self.segments
            .iter()
            .chain(&self.plan)
            .map(|segment| {
                let mut segment = *segment;

                if let Some(end) = segment.end
                    && segment.receipt.is_none()
                {
                    segment.receipt = self
                        .pending
                        .iter()
                        .find(|held| held.epoch == segment.epoch && held.tick == end)
                        .map(|held| held.signature);
                }
                if segment.end.is_none() {
                    segment.receipt = None;
                }
                segment
            })
            .collect()
    }

    /// Digests a recorded input of the open epoch and checks the pending receipts of its tick.
    fn absorb(&mut self, match_id: &[u8; 32], tick: u32, input: &ClientInput) {
        digest_input(&mut self.digest, tick, input);
        let digest: [u8; 32] = self.digest.clone().finalize().into();

        if let Some(slot) = self.ring.get_mut(ring_index(tick, VERIFY_RING)) {
            *slot = (tick, digest);
        }
        let mut index = 0;

        while let Some(receipt) = self.pending.get(index).copied() {
            if receipt.tick != tick {
                index += 1;
                continue;
            }
            let _ = self.pending.swap_remove(index);
            if self.verifies(match_id, &receipt, &digest) {
                self.keep(receipt);
            } else {
                self.forged = true;
                self.broken = true;
            }
        }
    }

    /// Records the seat's confirmed input of `tick`. Ticks up to a cut still belong to the closed epoch (the cut is at
    /// or after the confirmed tick), so its last receipt verifies when they are recorded.
    fn record(&mut self, match_id: &[u8; 32], tick: u32, input: &ClientInput) {
        if let Phase::Absent { from } = self.phase
            && tick >= from
        {
            if self.next_start == Some(tick) {
                self.open(tick);
            } else {
                if *input != neutral(self.client) && self.active_in_gap.is_none() {
                    self.active_in_gap = Some(tick);
                }
                return;
            }
        }
        self.absorb(match_id, tick, input);
    }

    /// Keeps a receipt pending, replacing the oldest one when full.
    fn hold(&mut self, receipt: Receipt) -> ReceiptStatus {
        if self.pending.contains(&receipt) {
            return ReceiptStatus::Pending;
        }
        if self.pending.len() < PENDING_RECEIPTS {
            self.pending.push(receipt);
        } else if let Some(oldest) = self.pending.iter_mut().min_by_key(|held| held.tick) {
            *oldest = receipt;
        }
        ReceiptStatus::Pending
    }

    /// Checks or holds a receipt of the open epoch, `recorded` being the last recorded tick.
    fn add_open(
        &mut self,
        match_id: &[u8; 32],
        receipt: Receipt,
        recorded: u32,
    ) -> Result<ReceiptStatus, ReceiptError> {
        let Some(segment) = self.segments.last().copied() else {
            return Err(ReceiptError::NoEpoch);
        };

        if receipt.start != segment.start {
            return Err(ReceiptError::NoEpoch);
        }
        if receipt.tick > recorded {
            return Ok(self.hold(receipt));
        }
        let Some((at, digest)) = self
            .ring
            .get(ring_index(receipt.tick, VERIFY_RING))
            .copied()
        else {
            return Ok(ReceiptStatus::Stale);
        };

        if at != receipt.tick || recorded - receipt.tick >= ring_len(VERIFY_RING) {
            return Ok(ReceiptStatus::Stale);
        }
        if !self.verifies(match_id, &receipt, &digest) {
            self.forged = true;
            return Err(ReceiptError::Forged);
        }
        self.keep(receipt);
        Ok(ReceiptStatus::Kept)
    }
}

/// The recorder's receipts and absences of every signing seat (T-555).
#[derive(Debug)]
pub struct ReceiptBook {
    /// The match id the receipts sign.
    match_id: [u8; 32],
    /// One book per signing seat, in client order; empty for an unsigned replay.
    seats: Vec<SeatBook>,
}

impl ReceiptBook {
    /// The book of the signing seats `(client, header key)` in client order, under `match_id`.
    #[must_use]
    pub fn new(match_id: [u8; 32], seats: impl IntoIterator<Item = (u8, [u8; KEY_BYTES])>) -> Self {
        Self {
            match_id,
            seats: seats
                .into_iter()
                .map(|(client, key)| SeatBook::new(client, key))
                .collect(),
        }
    }

    /// The book of `client`.
    fn seat(&self, client: u8) -> Option<&SeatBook> {
        self.seats.iter().find(|seat| seat.client == client)
    }

    /// The book of `client`, mutably.
    fn seat_mut(&mut self, client: u8) -> Option<&mut SeatBook> {
        self.seats.iter_mut().find(|seat| seat.client == client)
    }

    /// Records confirmed tick `tick`'s inputs (client order, one per signing seat).
    pub fn record(&mut self, tick: u32, used: &[ClientInput]) {
        let match_id = self.match_id;

        for (seat, input) in self.seats.iter_mut().zip(used) {
            seat.record(&match_id, tick, input);
        }
    }

    /// Registers the key the directory attests for `client`'s `epoch` (at least 1). Refused once that epoch is open.
    ///
    /// # Errors
    ///
    /// [`ReceiptError::UnknownSeat`], or [`ReceiptError::NoEpoch`] for epoch 0, an epoch already open, or too many.
    pub fn set_key(
        &mut self,
        client: u8,
        epoch: u32,
        key: [u8; KEY_BYTES],
    ) -> Result<(), ReceiptError> {
        let seat = self.seat_mut(client).ok_or(ReceiptError::UnknownSeat)?;

        if epoch == 0 || epoch <= seat.epoch() && seat.phase == Phase::Open {
            return Err(ReceiptError::NoEpoch);
        }
        if let Some(entry) = seat.keys.iter_mut().find(|(at, _)| *at == epoch) {
            entry.1 = key;
        } else if seat.keys.len() < MAX_EPOCHS {
            seat.keys.push((epoch, key));
        } else {
            return Err(ReceiptError::NoEpoch);
        }
        Ok(())
    }

    /// Checks `client`'s receipt against the inputs recorded for it (`recorded` the last recorded tick; `input_of`
    /// gives that client's recorded input of a tick, read only for an epoch whose first receipt arrives after its first
    /// tick was recorded), or holds it until its tick is recorded.
    ///
    /// # Errors
    ///
    /// The [`ReceiptError`]; [`ReceiptError::Forged`] means the ranked match is disputed.
    // spec: docs/specs/networking/match-validator.md#absence-and-recovery
    // INV-NET-007
    pub fn add(
        &mut self,
        client: u8,
        receipt: Receipt,
        recorded: u32,
        input_of: impl Fn(u32) -> ClientInput,
    ) -> Result<ReceiptStatus, ReceiptError> {
        let match_id = self.match_id;
        let seat = self.seat_mut(client).ok_or(ReceiptError::UnknownSeat)?;
        let epoch = seat.epoch();

        match seat.phase {
            Phase::Open if receipt.epoch < epoch => Ok(ReceiptStatus::Stale),
            Phase::Open if receipt.epoch == epoch => seat.add_open(&match_id, receipt, recorded),
            // The receipt at the cut itself, arriving after the cut: it still closes the epoch.
            Phase::Absent { .. }
                if receipt.epoch == epoch
                    && seat.segments.last().and_then(|segment| segment.end)
                        == Some(receipt.tick) =>
            {
                seat.add_open(&match_id, receipt, recorded)
            }
            Phase::Absent { .. } if receipt.epoch <= epoch => Ok(ReceiptStatus::Stale),
            Phase::Absent { from } if receipt.epoch == epoch + 1 => {
                if receipt.start <= from || seat.segments.len() >= MAX_EPOCHS {
                    return Err(ReceiptError::NoEpoch);
                }
                if seat.next_start.is_some_and(|start| start != receipt.start) {
                    return Err(ReceiptError::NoEpoch);
                }
                if receipt.start > recorded {
                    seat.next_start = Some(receipt.start);
                    return Ok(seat.hold(receipt));
                }
                // The epoch began among ticks already recorded: open it there and digest them again from the runs.
                seat.open(receipt.start);
                for tick in receipt.start..=recorded {
                    seat.absorb(&match_id, tick, &input_of(tick));
                }
                seat.add_open(&match_id, receipt, recorded)
            }
            Phase::Open | Phase::Absent { .. } => Err(ReceiptError::NoEpoch),
        }
    }

    /// The tick a lost seat is cut at: the newest receipt of its open epoch, verified or held, inside
    /// `confirmed ..= contiguous` (the ticks the cut may keep).
    #[must_use]
    pub fn boundary(&self, client: u8, confirmed: u32, contiguous: u32) -> Option<u32> {
        let seat = self.seat(client)?;

        if seat.phase != Phase::Open {
            return None;
        }
        let start = seat.segments.last().map_or(1, |segment| segment.start);

        seat.latest
            .iter()
            .chain(&seat.pending)
            .map(|receipt| receipt.tick)
            .filter(|tick| (confirmed..=contiguous).contains(tick) && *tick >= start)
            .max()
    }

    /// Closes `client`'s open epoch at `end`: the seat is absent from `end + 1` on. The receipt at `end` is the
    /// segment's, now or once that tick is recorded.
    ///
    /// # Errors
    ///
    /// [`ReceiptError::UnknownSeat`], or [`ReceiptError::NoEpoch`] when the seat is already absent or `end` is before
    /// its epoch.
    pub fn close(&mut self, client: u8, end: u32) -> Result<(), ReceiptError> {
        let seat = self.seat_mut(client).ok_or(ReceiptError::UnknownSeat)?;
        let kept = seat.kept_at(end);
        let Some(segment) = seat.segments.last_mut() else {
            return Err(ReceiptError::NoEpoch);
        };

        if seat.phase != Phase::Open || end < segment.start {
            return Err(ReceiptError::NoEpoch);
        }
        segment.end = Some(end);
        segment.receipt = kept.map(|receipt| receipt.signature);
        seat.phase = Phase::Absent { from: end + 1 };
        seat.pending.retain(|receipt| receipt.tick == end);
        seat.active_in_gap = None;
        Ok(())
    }

    /// Takes a survivor's account of `client`'s epochs before any tick is recorded (recorder migration, contract
    /// section 7).
    ///
    /// # Errors
    ///
    /// [`ReceiptError::UnknownSeat`], or [`ReceiptError::NoEpoch`] for epochs that are not well formed.
    pub fn import(&mut self, client: u8, segments: &[Segment]) -> Result<(), ReceiptError> {
        self.seat_mut(client)
            .ok_or(ReceiptError::UnknownSeat)?
            .import(segments)
    }

    /// Every seat's epochs as a survivor hands them on (recorder migration), in client order.
    #[must_use]
    pub fn proof_seats(&self) -> Vec<(u8, Vec<Segment>)> {
        self.seats
            .iter()
            .map(|seat| (seat.client, seat.proof_segments()))
            .collect()
    }

    /// Whether any seat had an absence (the export then writes format 5).
    #[must_use]
    pub fn any_recovered(&self) -> bool {
        self.seats.iter().any(SeatBook::recovered)
    }

    /// Whether a receipt of `client` failed verification.
    #[must_use]
    pub fn forged(&self, client: u8) -> bool {
        self.seat(client).is_some_and(|seat| seat.forged)
    }

    /// The first tick `client` was absent (the first gap's start), when it had an absence.
    #[must_use]
    pub fn first_absence(&self, client: u8) -> Option<u32> {
        let seat = self.seat(client)?;

        seat.segments
            .first()
            .and_then(|segment| segment.end)
            .map(|end| end + 1)
    }

    /// `client`'s segments for a replay ending at `seat_end` (its departure, else the replay's end): `[]` for a seat
    /// that was never absent; else each epoch that started by `seat_end`, the open one ending there with the kept
    /// receipt at that tick, if any. `None` (and `broken`) when the evidence cannot be complete: a non-neutral input
    /// inside a gap, or a receipt that failed after it was held.
    #[must_use]
    pub fn segments(&self, client: u8, seat_end: u32) -> (Vec<Segment>, bool) {
        let Some(seat) = self.seat(client) else {
            return (Vec::new(), false);
        };

        if !seat.recovered() {
            return (Vec::new(), seat.broken);
        }
        let mut out = Vec::with_capacity(seat.segments.len());

        for segment in seat
            .segments
            .iter()
            .filter(|segment| segment.start <= seat_end)
        {
            let mut segment = *segment;

            match segment.end {
                Some(end) if end <= seat_end => {}
                // Closed after the replay's end, or still open: it ends with the replay.
                _ => {
                    segment.end = Some(seat_end);
                    segment.receipt = seat
                        .kept_at(seat_end)
                        .filter(|receipt| receipt.epoch == segment.epoch)
                        .map(|receipt| receipt.signature);
                    if seat
                        .segments
                        .last()
                        .is_some_and(|last| last.epoch != segment.epoch)
                    {
                        // A closed epoch cut after the replay's end: its kept receipts are gone.
                        segment.receipt = None;
                    }
                }
            }
            out.push(segment);
        }
        let broken = seat.broken
            || seat
                .active_in_gap
                .is_some_and(|tick| tick <= seat_end && matches!(seat.phase, Phase::Absent { .. }));

        (out, broken)
    }
}

/// The proof's format name.
pub const PROOF_FORMAT: &str = "botzin-ranked-proof";
/// The proof's format version.
pub const PROOF_VERSION: u32 = 1;

/// What a recording survivor hands a returning page beside the hand-over, so that page can record and report the
/// match (recorder migration, contract section 7): the chunk signatures it holds and each seat's epochs. The returning
/// page records every tick itself from the hand-over's inputs and checks each piece against them, so nothing here is
/// trusted.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Proof {
    /// The match id.
    pub match_id: [u8; 32],
    /// Every whole-chunk signature held: `(tick, client, signature)`.
    pub signatures: Vec<(u32, u8, [u8; SIGNATURE_BYTES])>,
    /// Each seat's epochs, in client order.
    pub seats: Vec<(u8, Vec<Segment>)>,
}

/// A key of an odinlite object.
fn name(text: &str) -> Value {
    Value::Plain(Wire::from(text))
}

/// An unsigned integer.
fn number(value: u64) -> Value {
    Value::Plain(Wire::from(value))
}

/// Bytes, or nil.
fn bytes_or_nil(bytes: Option<&[u8]>) -> Value {
    bytes.map_or(Value::Plain(Wire::Nil), |bytes| {
        Value::ArrayBuffer(bytes.to_vec())
    })
}

/// The unsigned integer of a value.
fn read_number<T: TryFrom<u64>>(value: &Value) -> Option<T> {
    match value {
        Value::Plain(Wire::Integer(number)) => T::try_from(number.as_u64()?).ok(),
        _ => None,
    }
}

/// `N` bytes of a binary value.
fn read_bytes<const N: usize>(value: &Value) -> Option<[u8; N]> {
    match value {
        Value::ArrayBuffer(bytes) => bytes.as_slice().try_into().ok(),
        _ => None,
    }
}

/// The items of an array value.
fn read_items(value: &Value) -> Option<&[Value]> {
    match value {
        Value::Array(items) => Some(items),
        _ => None,
    }
}

/// One `[epoch, start, end | nil, key, receipt | nil]`.
fn read_segment(value: &Value) -> Option<Segment> {
    let [epoch, start, end, key, receipt] = read_items(value)? else {
        return None;
    };

    Some(Segment {
        epoch: read_number(epoch)?,
        start: read_number(start)?,
        end: match end {
            Value::Plain(Wire::Nil) => None,
            other => Some(read_number(other)?),
        },
        key: read_bytes(key)?,
        receipt: match receipt {
            Value::Plain(Wire::Nil) => None,
            other => Some(read_bytes(other)?),
        },
    })
}

impl Proof {
    /// The proof as odinlite `MessagePack`.
    ///
    /// # Errors
    ///
    /// [`NetError::Message`] when it does not encode.
    pub fn encode(&self) -> Result<Vec<u8>, NetError> {
        let signatures = self
            .signatures
            .iter()
            .map(|(tick, client, signature)| {
                Value::Array(vec![
                    number(u64::from(*tick)),
                    number(u64::from(*client)),
                    Value::ArrayBuffer(signature.to_vec()),
                ])
            })
            .collect();
        let seats = self
            .seats
            .iter()
            .map(|(client, segments)| {
                Value::Array(vec![
                    number(u64::from(*client)),
                    Value::Array(
                        segments
                            .iter()
                            .map(|segment| {
                                Value::Array(vec![
                                    number(u64::from(segment.epoch)),
                                    number(u64::from(segment.start)),
                                    segment.end.map_or(Value::Plain(Wire::Nil), |end| {
                                        number(u64::from(end))
                                    }),
                                    Value::ArrayBuffer(segment.key.to_vec()),
                                    bytes_or_nil(
                                        segment.receipt.as_ref().map(<[u8; 64]>::as_slice),
                                    ),
                                ])
                            })
                            .collect(),
                    ),
                ])
            })
            .collect();
        let root = Value::Object(vec![
            (name("format"), name(PROOF_FORMAT)),
            (name("version"), number(u64::from(PROOF_VERSION))),
            (name("matchId"), Value::ArrayBuffer(self.match_id.to_vec())),
            (name("signatures"), Value::Array(signatures)),
            (name("seats"), Value::Array(seats)),
        ]);

        encode(&root).map_err(|_| NetError::Message("the ranked proof does not encode"))
    }

    /// Reads a proof; `None` when it is not one of this format and version.
    #[must_use]
    pub fn decode(bytes: &[u8]) -> Option<Self> {
        let Value::Object(entries) = decode(bytes).ok()? else {
            return None;
        };
        let get = |key: &str| {
            entries
                .iter()
                .find(|(entry, _)| *entry == name(key))
                .map(|(_, value)| value)
        };

        if entries.len() != 5
            || get("format")? != &name(PROOF_FORMAT)
            || read_number::<u32>(get("version")?)? != PROOF_VERSION
        {
            return None;
        }
        let signatures = read_items(get("signatures")?)?
            .iter()
            .map(|entry| match read_items(entry)? {
                [tick, client, signature] => Some((
                    read_number(tick)?,
                    read_number(client)?,
                    read_bytes(signature)?,
                )),
                _ => None,
            })
            .collect::<Option<Vec<_>>>()?;
        let seats = read_items(get("seats")?)?
            .iter()
            .map(|entry| match read_items(entry)? {
                [client, segments] => Some((
                    read_number(client)?,
                    read_items(segments)?
                        .iter()
                        .map(read_segment)
                        .collect::<Option<Vec<_>>>()?,
                )),
                _ => None,
            })
            .collect::<Option<Vec<_>>>()?;

        Some(Self {
            match_id: read_bytes(get("matchId")?)?,
            signatures,
            seats,
        })
    }
}
