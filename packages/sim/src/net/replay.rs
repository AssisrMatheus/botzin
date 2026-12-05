//! The replay recorder (T-134; ADR 0020, Decision 4): what a ranked match must carry so a validator can
//! re-simulate it without the peers.
//!
//! The session feeds the recorder the *confirmed* ticks, in order, once each: every input in them is real and
//! final, so both peers record the same bytes whatever rollbacks and delays they went through. The recorder keeps
//!
//! - **input change runs**, per client: `(tick, input)` written only when the input differs from the previous
//!   confirmed tick's (a held button or a still stick costs nothing);
//! - **chunks**, one per [`CHUNK_TICKS`] confirmed ticks, and a final one at the last tick when it is not a multiple: the tick, the state hash, and each client's running
//!   `SHA-256` over every input confirmed so far, in a fixed encoding ([`digest_input`]);
//! - **chunk signatures** (T-526, ADR 0020 follow-up E, INV-NET-007), when the header names the seats: each human
//!   seat's Ed25519 signature of its own digest at every checkpoint ([`super::integrity::chunk_message`]). The local
//!   seat signs as it records ([`Recorder::set_signer`]); every other seat's signature arrives over the network and is
//!   verified before it is kept ([`Recorder::add_signature`]). CPU seats are not replay clients and sign nothing
//!   (ADR 0061).
//!
//! Recording is allocation-free after [`Recorder::new`]: both buffers are reserved up front from [`ReplayLimits`],
//! and a match that outgrows them stops recording (see [`Recorder::capped_at`]) instead of growing. Export
//! ([`Recorder::export`]) runs once, off the tick, and writes odinlite `MessagePack` through `botzin-codec-rs`
//! (INV-NET-001/004):
//!
//! ```text
//! { format, version,
//!   header: { build: { sim, content, terrain, shapes },
//!             versions: { sim, client, assets },   // opaque release ids (versions.md, "Carrying the versions")
//!             start: { setup, seed: [a, b], tickMs, clients: [id, id],
//!                      seats: [ { key, account | nil, level, commit, reveal } ... ] },  // [] when unsigned
//!             end: { tick, reason, capped,
//!                    departures: [ [client, last] ... ] } },   // ascending client; [] when nobody left
//!   signatures: { scheme: "ed25519", matchId } | nil,   // nil when the header names no seats
//!   inputs: [ [run ...], [run ...] ],   // per client, ascending id; run = [tick, x, y, z, yaw, pitch, flags, equip | nil]
//!   chunks: [ [tick, hash, [digest, digest], [signature | nil, ...] | nil] ... ] }  // signatures in client order
//! ```
//!
//! `flags` is `fire | jump << 1`. A client's input before its first run is neutral. `key`, `commit`, `reveal`,
//! `matchId` and the digests are binary (32 bytes), a signature 64 bytes; `account` is the seat's account id (a
//! guest has none) and `level` its committed level (1 to 3) at launch (ADR 0062, Decision 2).
//!
//! Version 5 (T-555, `docs/research/replay-format.md#ranked-recovery-t-555`) adds one root key, `recovery`, written only when a seat was
//! absent ([`super::recovery`]): per client, `[]` for a seat that never was, else its signing epochs
//! `[epoch, start, end, key, receipt | nil]`. The gaps between them (and after the last one, up to the seat's end) are
//! its absences, during which its inputs are neutral. A match without an absence still writes version 4, byte for byte.
//!
//! `departures` (T-528) lists the seats that left on purpose before the end, as the session agreed them
//! ([`super::NetSession::departures`]): client `client` played its real inputs through tick `last`, neutral ones after,
//! and the sim ran `respawn::leave_client` for it right after tick `last + 1`, after that tick's inputs. A validator
//! applies the leave at the same point, so its re-simulated state (and the seat's `dropped`) is the peers' one. Only
//! departures that land inside the replay (`last + 1 <= end`) are written. They are attested by the checkpoints:
//! every state hash after `last + 1` reflects the leave, and the remaining seats sign it.

use botzin_codec_rs::{Value, encode};
use botzin_game_schema::input::ClientInput;
use rmpv::Value as Wire;
use sha2::{Digest, Sha256};

use super::error::NetError;
use super::integrity::{
    KEY_BYTES, NONCE_BYTES, SIGNATURE_BYTES, SeatSigner, chunk_message, start_digest, verify,
};
use super::recovery::{DEPARTURE_GRACE, Proof, Receipt, ReceiptBook, ReceiptError, ReceiptStatus};
use super::session::HASH_EVERY;

/// The replay format name.
pub const FORMAT: &str = "botzin-replay";
/// The replay format version. Version 2 added `header.versions`; version 3 added `header.start.seats`, the root
/// `signatures` and the chunk signatures (T-526); version 4 added `header.end.departures` (T-528). Older replays are
/// refused, never read with a default (versions.md, "Carrying the versions").
// spec: docs/specs/release/versions.md#carrying-the-versions
pub const VERSION: u32 = 4;
/// The replay format version of a replay that carries the `recovery` section (T-555). Version 4 stays the one written
/// when no seat was absent, so a match without an absence exports the same bytes as before.
pub const RECOVERY_VERSION: u32 = 5;
/// The signature scheme a signed replay names in its root `signatures`.
pub const SIGNATURE_SCHEME: &str = "ed25519";
/// Confirmed ticks per chunk (the checkpoint interval of ADR 0006).
pub const CHUNK_TICKS: u32 = HASH_EVERY;

/// The sim release, client and assets versions the match ran on (versions.md, "The three versions"). Opaque strings:
/// they are carried and compared for equality, never parsed, so their form can change without a format change.
// spec: docs/specs/release/versions.md#carrying-the-versions
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReplayVersions {
    /// The sim release id the match was played on.
    pub sim_release: String,
    /// The client version every peer ran.
    pub client: String,
    /// The assets version that client pins.
    pub assets: String,
}

impl ReplayVersions {
    /// Whether all three versions are named: a replay that names no sim, client or assets cannot be opened with its
    /// own sim and client (versions.md, "Carrying the versions").
    #[must_use]
    pub const fn complete(&self) -> bool {
        !self.sim_release.is_empty() && !self.client.is_empty() && !self.assets.is_empty()
    }
}

/// One human seat of a ranked match's start record (ADR 0020 Decision 3.1, ADR 0062 Decision 2), in client order.
// INV-NET-007, INV-NET-009, ADR 0062
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReplaySeat {
    /// The seat's per-match Ed25519 public key.
    pub key: [u8; KEY_BYTES],
    /// The seat's account id; `None` for a guest. Binding it to the key is the room's seat ticket (T-527).
    pub account: Option<String>,
    /// The seat's committed level (1 to 3) when the match launched.
    pub level: u8,
    /// The seat's commitment, `SHA-256(reveal)`, exchanged before launch.
    pub commitment: [u8; 32],
    /// The seat's nonce, revealed once every commitment was known.
    pub reveal: [u8; NONCE_BYTES],
}

/// The facts about the match a validator needs and the session cannot know: which build and documents played it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReplayHeader {
    /// Hash of the sim build (`.wasm`) that played the match.
    pub sim_build: String,
    /// `SHA-256` of the content document.
    pub content_sha256: String,
    /// `SHA-256` of the terrain document.
    pub terrain_sha256: String,
    /// `SHA-256` of the shape blob.
    pub shapes_sha256: String,
    /// The versions the match ran on.
    pub versions: ReplayVersions,
    /// The match setup document, as the peers started it.
    pub setup: String,
    /// The match seed, which is also inside `setup`.
    pub seed: [u32; 2],
    /// Milliseconds per tick.
    pub tick_ms: u32,
    /// The human seats, in client order, with their keys and commit-reveal; empty for an unsigned (casual) replay.
    pub seats: Vec<ReplaySeat>,
}

/// Why a seat's chunk signature was not kept ([`Recorder::add_signature`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SignatureError {
    /// The replay names no seats, so it carries no signatures.
    Unsigned,
    /// The client is not a seat of the replay.
    UnknownSeat,
    /// This peer has not confirmed that checkpoint yet: keep the signature and offer it again later.
    NotConfirmed,
    /// No checkpoint is at that tick (it is neither a whole chunk nor the last recorded tick), or recording stopped.
    NoChunk,
    /// The signature does not verify against the seat's key and the inputs this peer confirmed for it: a forger
    /// changed a frame, or the seat sent inputs it did not sign (ADR 0020 Decision 3.3). A ranked match stops as
    /// disputed.
    Forged,
}

/// The size the recorder reserves; a match that needs more stops recording.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ReplayLimits {
    /// The most ticks recorded.
    pub max_ticks: u32,
    /// The most input runs recorded per client.
    pub max_runs: usize,
}

/// One input change.
#[derive(Clone, Copy, Debug)]
struct Run {
    /// The first tick the input applies to.
    tick: u32,
    /// The input from then on.
    input: ClientInput,
}

/// One checkpoint.
#[derive(Clone, Copy, Debug)]
struct Chunk {
    /// The confirmed tick.
    tick: u32,
    /// The state hash after it.
    hash: u64,
    /// Each client's running input digest, in client order.
    digests: [[u8; 32]; super::session::MAX_ROOM_CLIENTS],
}

/// A float with `-0` folded into `0`, because `MessagePack` writes both as the integer `0`.
const fn plain(number: f32) -> f32 {
    if number == 0.0 { 0.0 } else { number }
}

/// Feeds one confirmed input into a running digest: tick, client, axes, yaw, pitch, flags and equip slot, as
/// fixed-size little-endian fields (27 bytes), so a validator can recompute it from a replay's runs. Any SHA-256
/// context takes it: the validator's resumable one exports its state between steps (T-530).
pub fn digest_input<D: sha2::digest::Update>(digest: &mut D, tick: u32, input: &ClientInput) {
    digest.update(&tick.to_le_bytes());
    digest.update(&[input.client_id]);
    for axis in input.axes {
        digest.update(&plain(axis).to_le_bytes());
    }
    digest.update(&plain(input.yaw).to_le_bytes());
    digest.update(&plain(input.pitch).to_le_bytes());
    digest.update(&[
        u8::from(input.fire)
            | u8::from(input.jump) << 1
            | u8::from(input.equip_slot.is_some()) << 2
            | u8::from(input.first_person) << 3
            | u8::from(input.free_look) << 4,
        input.equip_slot.unwrap_or(0),
    ]);
}

/// The input of `client` at `tick` from its input change runs (neutral before the first).
fn run_input(runs: &[Run], client: u8, tick: u32) -> ClientInput {
    let index = runs.partition_point(|run| run.tick <= tick);

    index
        .checked_sub(1)
        .and_then(|last| runs.get(last))
        .map_or_else(|| neutral(client), |run| run.input)
}

/// A neutral input for `client_id`: what a client has before its first run.
#[must_use]
pub const fn neutral(client_id: u8) -> ClientInput {
    ClientInput {
        client_id,
        axes: [0.0; 3],
        yaw: 0.0,
        pitch: 0.0,
        fire: false,
        jump: false,
        first_person: false,
        free_look: false,
        equip_slot: None,
    }
}

/// Records the confirmed ticks of a two-client match.
#[derive(Debug)]
pub struct Recorder {
    /// What to write in the header.
    header: ReplayHeader,
    /// The two client ids, ascending.
    ids: Vec<u8>,
    /// The limits the buffers were reserved for.
    limits: ReplayLimits,
    /// Input change runs per client.
    runs: Vec<Vec<Run>>,
    /// The previous confirmed input per client.
    last: Vec<ClientInput>,
    /// Running digest per client.
    digests: Vec<Sha256>,
    /// One entry per chunk.
    chunks: Vec<Chunk>,
    /// The last tick recorded.
    recorded: u32,
    /// The state hash after the last tick recorded.
    last_hash: u64,
    /// The tick that did not fit, once recording stopped.
    capped: Option<u32>,
    /// The match id every chunk signature signs ([`start_digest`]).
    match_id: [u8; 32],
    /// The number of seats that sign: the clients when the header names them all, else 0.
    signing: usize,
    /// The local seat's index and signer, once set.
    signer: Option<(usize, SeatSigner)>,
    /// Each whole chunk's signatures, `chunk * signing + seat`, reserved up front.
    signatures: Vec<Option<[u8; SIGNATURE_BYTES]>>,
    /// The tick of the tail checkpoint the `tail` signatures sign.
    tail_tick: u32,
    /// The tail checkpoint's signatures, one per seat.
    tail: Vec<Option<[u8; SIGNATURE_BYTES]>>,
    /// The input-prefix receipts and absences of the signing seats (T-555).
    book: ReceiptBook,
    /// Chunk signatures imported from a survivor's proof (recorder migration), `(tick, seat, signature)` ascending,
    /// each checked against this page's own checkpoint when it is recorded and kept only if it verifies.
    imported: Vec<(u32, usize, [u8; SIGNATURE_BYTES])>,
    /// The next imported signature to check.
    import_next: usize,
}

/// What a ranked report still lacks ([`Recorder::missing_evidence`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Missing {
    /// The seat's chunk signature at this checkpoint is required and not held.
    Signature {
        /// The seat.
        client: u8,
        /// The checkpoint.
        tick: u32,
    },
    /// The seat's receipt at the end of one of its signing epochs is not held.
    Receipt {
        /// The seat.
        client: u8,
        /// The epoch's last tick in the replay.
        tick: u32,
    },
    /// The seat's evidence cannot be complete: a receipt failed, or a non-neutral input landed in its absence.
    Broken {
        /// The seat.
        client: u8,
    },
}

impl Recorder {
    /// A recorder for clients `ids`, with every buffer reserved for `limits`.
    #[must_use]
    pub fn new(header: ReplayHeader, ids: impl AsRef<[u8]>, limits: ReplayLimits) -> Self {
        let chunks = usize::try_from(limits.max_ticks / CHUNK_TICKS).unwrap_or(0) + 1;
        let ids = ids.as_ref();
        let signing = if header.seats.len() == ids.len() {
            header.seats.len()
        } else {
            0
        };

        let match_id = start_digest(&header, ids);
        let book = ReceiptBook::new(
            match_id,
            ids.iter()
                .copied()
                .zip(header.seats.iter().map(|seat| seat.key))
                .take(signing),
        );

        Self {
            book,
            imported: Vec::new(),
            import_next: 0,
            match_id,
            signing,
            signer: None,
            signatures: vec![None; chunks * signing],
            tail_tick: 0,
            tail: vec![None; signing],
            header,
            ids: ids.to_vec(),
            limits,
            runs: ids
                .iter()
                .map(|_| Vec::with_capacity(limits.max_runs))
                .collect(),
            last: ids.iter().copied().map(neutral).collect(),
            digests: ids.iter().map(|_| Sha256::new()).collect(),
            chunks: Vec::with_capacity(chunks),
            recorded: 0,
            last_hash: 0,
            capped: None,
        }
    }

    /// The last tick recorded.
    #[must_use]
    pub const fn recorded_tick(&self) -> u32 {
        self.recorded
    }

    /// Refreshes state hashes after the directory's expiry arrives late. All inputs stay identical, so the
    /// existing input receipts and per-seat digests remain valid. Only this device can sign corrected checkpoints.
    /// Returns false if the replay's recorded history exceeds the hashes available from re-simulation.
    // spec: docs/specs/networking/match-report.md#absence-and-recovery
    pub(super) fn correct_expiry_hashes(&mut self, last: u32, corrected: &[(u32, u64)]) -> bool {
        if self.recorded <= last {
            return true;
        }
        let hash_at = |tick| {
            corrected
                .binary_search_by_key(&tick, |(at, _)| *at)
                .ok()
                .and_then(|index| corrected.get(index))
                .map(|(_, hash)| *hash)
        };
        let Some(final_hash) = hash_at(self.recorded) else {
            return false;
        };
        for index in self.chunks.partition_point(|chunk| chunk.tick <= last)..self.chunks.len() {
            let Some(chunk) = self.chunks.get_mut(index) else {
                return false;
            };
            let Some(hash) = hash_at(chunk.tick) else {
                return false;
            };
            if chunk.hash == hash {
                continue;
            }
            chunk.hash = hash;
            let corrected_chunk = *chunk;
            let start = index * self.signing;
            if let Some(signatures) = self.signatures.get_mut(start..start + self.signing) {
                signatures.fill(None);
            }
            if let Some(signature) = self.sign_own(&corrected_chunk)
                && let Some((seat, _)) = &self.signer
                && let Some(slot) = self.signatures.get_mut(start + seat)
            {
                *slot = Some(signature);
            }
        }
        self.last_hash = final_hash;
        if self.tail_tick > last {
            self.tail.fill(None);
            self.tail_tick = 0;
        }
        true
    }

    /// The first tick that did not fit the limits, if recording stopped.
    #[must_use]
    pub const fn capped_at(&self) -> Option<u32> {
        self.capped
    }

    /// Records confirmed tick `tick` (one more than the last), its state hash and its inputs in client order.
    /// Allocates nothing; a tick that does not fit stops recording for good.
    pub fn record(&mut self, tick: u32, hash: u64, used: &[ClientInput]) {
        if self.capped.is_some() {
            return;
        }
        let inputs_ok = used.len() == self.ids.len()
            && used
                .iter()
                .zip(self.ids.iter().copied())
                .all(|(input, id)| input.client_id == id);
        let runs_fit = self
            .runs
            .iter()
            .zip(used.iter().zip(&self.last))
            .all(|(runs, (input, last))| input == last || runs.len() < self.limits.max_runs);
        let chunk_fits =
            !tick.is_multiple_of(CHUNK_TICKS) || self.chunks.len() < self.chunks.capacity();

        if !inputs_ok
            || tick != self.recorded + 1
            || tick > self.limits.max_ticks
            || !runs_fit
            || !chunk_fits
        {
            self.capped = Some(tick);
            return;
        }
        for (((runs, last), digest), input) in self
            .runs
            .iter_mut()
            .zip(&mut self.last)
            .zip(&mut self.digests)
            .zip(used)
        {
            if input != last {
                runs.push(Run {
                    tick,
                    input: *input,
                });
                *last = *input;
            }
            digest_input(digest, tick, input);
        }
        if tick.is_multiple_of(CHUNK_TICKS) {
            let chunk = self.checkpoint(tick, hash);
            let index = self.chunks.len();

            self.chunks.push(chunk);
            // The local seat signs its own digest as the checkpoint is confirmed (INV-NET-007): once per chunk, on
            // the confirmed path only, never during a rollback.
            if let Some(signature) = self.sign_own(&chunk)
                && let Some((seat, _)) = &self.signer
                && let Some(slot) = self.signatures.get_mut(index * self.signing + seat)
            {
                *slot = Some(signature);
            }
            self.check_imported(index, &chunk);
        }
        if self.signing != 0 {
            self.book.record(tick, used);
        }
        self.recorded = tick;
        self.last_hash = hash;
    }

    /// Keeps each imported signature of checkpoint `chunk` (whole chunk `index`) that verifies against this page's own
    /// digests and state hash; drops one that does not, so the report then finds it missing (fail closed).
    fn check_imported(&mut self, index: usize, chunk: &Chunk) {
        while let Some((tick, seat, signature)) = self.imported.get(self.import_next).copied() {
            if tick > chunk.tick {
                break;
            }
            self.import_next += 1;
            if tick != chunk.tick {
                continue;
            }
            let key = self.header.seats.get(seat).map(|seat| seat.key);
            let client = self.ids.get(seat).copied();
            let digest = chunk.digests.get(seat);
            let verified = match (key, client, digest) {
                (Some(key), Some(client), Some(digest)) => verify(
                    &key,
                    &chunk_message(&self.match_id, tick, client, digest, chunk.hash),
                    &signature,
                ),
                _ => false,
            };

            if verified
                && let Some(slot) = self.signatures.get_mut(index * self.signing + seat)
                && slot.is_none()
            {
                *slot = Some(signature);
            }
        }
    }

    /// The proof a recording survivor hands a returning page beside the hand-over (recorder migration, T-555 contract
    /// section 7): every whole-chunk signature it holds and each seat's signing epochs.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] for an unsigned replay or a recording stopped at a cap; [`NetError::Message`] when it does
    /// not encode.
    pub fn export_proof(&self) -> Result<Vec<u8>, NetError> {
        if self.signing == 0 || self.capped.is_some() {
            return Err(NetError::Setup("only a whole signed recording has a proof"));
        }
        let mut signatures = Vec::with_capacity(self.chunks.len() * self.signing);

        for (index, chunk) in self.chunks.iter().enumerate() {
            for (seat, client) in self.ids.iter().enumerate() {
                if let Some(Some(signature)) = self.signatures.get(index * self.signing + seat) {
                    signatures.push((chunk.tick, *client, *signature));
                }
            }
        }
        Proof {
            match_id: self.match_id,
            signatures,
            seats: self.book.proof_seats(),
        }
        .encode()
    }

    /// Takes a survivor's proof on a page rebuilt from its hand-over, before the hand-over is merged (recorder
    /// migration, T-555 contract section 7). This page then records every tick itself; each imported signature and
    /// receipt is kept only if it verifies against what it records.
    ///
    /// # Errors
    ///
    /// [`NetError::Message`] for bytes that are not a proof; [`NetError::Setup`] for an unsigned replay, a tick
    /// already recorded, a proof of another match, an unknown seat or epochs that are not well formed.
    pub fn import_proof(&mut self, bytes: &[u8]) -> Result<(), NetError> {
        let proof = Proof::decode(bytes).ok_or(NetError::Message("not a ranked proof"))?;

        if self.signing == 0 || self.recorded != 0 || !self.imported.is_empty() {
            return Err(NetError::Setup(
                "a proof is imported once, by a signed recording, before its first tick",
            ));
        }
        if proof.match_id != self.match_id {
            return Err(NetError::Setup("the proof is of another match"));
        }
        let mut imported = Vec::with_capacity(proof.signatures.len());

        for (tick, client, signature) in proof.signatures {
            let seat = self
                .ids
                .iter()
                .position(|id| *id == client)
                .ok_or(NetError::Setup("the proof names an unknown seat"))?;

            if tick.is_multiple_of(CHUNK_TICKS) && tick != 0 {
                imported.push((tick, seat, signature));
            }
        }
        imported.sort_unstable_by_key(|(tick, seat, _)| (*tick, *seat));
        for (client, segments) in &proof.seats {
            self.book
                .import(*client, segments)
                .map_err(|_| NetError::Setup("the proof's epochs are not well formed"))?;
        }
        self.imported = imported;
        self.import_next = 0;
        Ok(())
    }

    /// Checks seat `client`'s input-prefix receipt against the inputs this peer confirmed for it, or holds it until
    /// its tick is confirmed (T-555). Allocates nothing.
    ///
    /// # Errors
    ///
    /// [`ReceiptError`]; [`ReceiptError::Forged`] means the ranked match is disputed. An unsigned replay, or a
    /// recording that stopped at a cap, knows no seat.
    // INV-NET-007
    pub fn add_receipt(
        &mut self,
        client: u8,
        receipt: Receipt,
    ) -> Result<ReceiptStatus, ReceiptError> {
        if self.signing == 0 || self.capped.is_some() {
            return Err(ReceiptError::UnknownSeat);
        }
        let runs = self
            .ids
            .iter()
            .position(|id| *id == client)
            .and_then(|index| self.runs.get(index))
            .map_or(&[][..], Vec::as_slice);

        self.book.add(client, receipt, self.recorded, |tick| {
            run_input(runs, client, tick)
        })
    }

    /// Registers the key the directory attests for seat `client`'s signing epoch `epoch` (at least 1) (T-555).
    ///
    /// # Errors
    ///
    /// [`ReceiptError`].
    pub fn set_epoch_key(
        &mut self,
        client: u8,
        epoch: u32,
        key: [u8; KEY_BYTES],
    ) -> Result<(), ReceiptError> {
        self.book.set_key(client, epoch, key)
    }

    /// Where a lost seat may be cut: the newest receipt of its open epoch inside `confirmed ..= contiguous` (T-555).
    #[must_use]
    pub fn receipt_boundary(&self, client: u8, confirmed: u32, contiguous: u32) -> Option<u32> {
        self.book.boundary(client, confirmed, contiguous)
    }

    /// Closes seat `client`'s signing epoch at `end`: it is absent from `end + 1` on (T-555).
    ///
    /// # Errors
    ///
    /// [`ReceiptError`].
    pub fn close_epoch(&mut self, client: u8, end: u32) -> Result<(), ReceiptError> {
        self.book.close(client, end)
    }

    /// Whether the replay names no seats, so it carries no signatures and no receipts.
    #[must_use]
    pub const fn receipts_unsigned(&self) -> bool {
        self.signing == 0
    }

    /// The receipts and absences (T-555).
    #[must_use]
    pub const fn receipts(&self) -> &ReceiptBook {
        &self.book
    }

    /// The tick a replay cut at `end_tick` ends on: the last recorded tick, or the last whole chunk at or before it.
    #[must_use]
    pub const fn export_end(&self, end_tick: u32) -> u32 {
        let at = if end_tick < self.recorded {
            end_tick
        } else {
            self.recorded
        };

        if at == self.recorded {
            at
        } else {
            at - at % CHUNK_TICKS
        }
    }

    /// The first thing a ranked report of the replay ending at `end_tick` (with the session's `departures`) lacks,
    /// applying the validator's rules (T-526, T-528, T-555): every seat's chunk signature at every checkpoint, except
    /// from [`DEPARTURE_GRACE`] before its departure or its first absence; and, for a seat that was absent, the
    /// receipt at the end of each of its signing epochs. `None` when nothing is missing.
    #[must_use]
    pub fn missing_evidence(&self, end_tick: u32, departures: &[(u8, u32)]) -> Option<Missing> {
        if self.signing == 0 {
            return None;
        }
        let end = self.export_end(end_tick);
        let landed = self.landed(end, departures);
        let tail = (!end.is_multiple_of(CHUNK_TICKS)).then_some(end);
        let checkpoints = (1..=end / CHUNK_TICKS)
            .map(|chunk| chunk * CHUNK_TICKS)
            .chain(tail);

        for tick in checkpoints {
            for client in self.ids.iter().copied() {
                let excused_from = landed
                    .iter()
                    .find(|(id, _)| *id == client)
                    .map(|(_, last)| *last)
                    .into_iter()
                    .chain(self.book.first_absence(client))
                    .map(|at| at.saturating_sub(DEPARTURE_GRACE))
                    .min();

                if self.signature(client, tick).is_none()
                    && excused_from.is_none_or(|from| tick <= from)
                {
                    return Some(Missing::Signature { client, tick });
                }
            }
        }
        for client in self.ids.iter().copied() {
            let seat_end = landed
                .iter()
                .find(|(id, _)| *id == client)
                .map_or(end, |(_, last)| (*last).min(end));
            let (segments, broken) = self.book.segments(client, seat_end);

            if broken || self.book.forged(client) {
                return Some(Missing::Broken { client });
            }
            if let Some(segment) = segments.iter().find(|segment| segment.receipt.is_none()) {
                return Some(Missing::Receipt {
                    client,
                    tick: segment.end.unwrap_or(seat_end),
                });
            }
        }
        None
    }

    /// The match id the chunk signatures sign ([`start_digest`] of the header and clients).
    #[must_use]
    pub const fn match_id(&self) -> &[u8; 32] {
        &self.match_id
    }

    /// Sets the local seat's signer from its per-match secret. Its public key must be the header's key for `client`.
    /// Call it before the first tick is recorded; from then on every checkpoint is signed as it is recorded.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] when the replay is unsigned, `client` is not a seat, the key differs from the header's,
    /// or a tick is already recorded.
    // INV-NET-007
    pub fn set_signer(&mut self, client: u8, secret: &[u8; 32]) -> Result<(), NetError> {
        if self.recorded != 0 {
            return Err(NetError::Setup(
                "the seat signer must be set before the first tick",
            ));
        }
        let seat = self
            .seat_of(client)
            .ok_or(NetError::Setup("the signer is not a seat of the replay"))?;
        let signer = SeatSigner::new(secret);

        if self.header.seats.get(seat).map(|seat| seat.key) != Some(signer.public_key()) {
            return Err(NetError::Setup(
                "the signer's key is not the seat's key in the header",
            ));
        }
        self.signer = Some((seat, signer));
        Ok(())
    }

    /// The seat index of `client`, when the replay is signed and `client` is one of its seats.
    fn seat_of(&self, client: u8) -> Option<usize> {
        (self.signing != 0)
            .then(|| self.ids.iter().position(|id| *id == client))
            .flatten()
    }

    /// The local seat's signature of `chunk`, when a signer is set.
    fn sign_own(&self, chunk: &Chunk) -> Option<[u8; SIGNATURE_BYTES]> {
        let (seat, signer) = self.signer.as_ref()?;
        let client = *self.ids.get(*seat)?;
        let digest = chunk.digests.get(*seat)?;

        Some(signer.sign(&chunk_message(
            &self.match_id,
            chunk.tick,
            client,
            digest,
            chunk.hash,
        )))
    }

    /// The checkpoint at `tick`: a whole chunk, or the tail at the last recorded tick.
    fn chunk_at(&self, tick: u32) -> Result<Chunk, SignatureError> {
        if tick > self.recorded || tick == 0 {
            return Err(SignatureError::NotConfirmed);
        }
        if tick.is_multiple_of(CHUNK_TICKS) {
            let index = usize::try_from(tick / CHUNK_TICKS - 1).unwrap_or(usize::MAX);

            return self
                .chunks
                .get(index)
                .copied()
                .filter(|chunk| chunk.tick == tick)
                .ok_or(SignatureError::NoChunk);
        }
        if tick == self.recorded {
            return Ok(self.checkpoint(tick, self.last_hash));
        }
        Err(SignatureError::NoChunk)
    }

    /// The slot that keeps seat `seat`'s signature of the checkpoint at `tick`, making the tail slots `tick`'s.
    fn slot(&mut self, seat: usize, tick: u32) -> Option<&mut Option<[u8; SIGNATURE_BYTES]>> {
        if tick.is_multiple_of(CHUNK_TICKS) {
            let index = usize::try_from(tick / CHUNK_TICKS - 1).ok()?;

            return self.signatures.get_mut(index * self.signing + seat);
        }
        if self.tail_tick != tick {
            self.tail.fill(None);
            self.tail_tick = tick;
        }
        self.tail.get_mut(seat)
    }

    /// Signs the tail checkpoint (the last recorded tick, when it is not a whole chunk) with the local seat's key, so
    /// a replay that ends there carries the local signature; returns that tick. A whole chunk is already signed.
    /// Call it once the match has ended (the verdict tick is confirmed) and send the signature to the other seats.
    ///
    /// # Errors
    ///
    /// [`SignatureError::Unsigned`] without a signer, or [`SignatureError::NotConfirmed`] before the first tick.
    pub fn sign_end(&mut self) -> Result<u32, SignatureError> {
        let tick = self.recorded;
        let chunk = self.chunk_at(tick)?;
        let signature = self.sign_own(&chunk).ok_or(SignatureError::Unsigned)?;
        let seat = self.signer.as_ref().map_or(0, |(seat, _)| *seat);

        if let Some(slot) = self.slot(seat, tick) {
            *slot = Some(signature);
        }
        Ok(tick)
    }

    /// Seat `client`'s signature of the checkpoint at `tick`, when this recorder holds it (its own, or one
    /// [`Self::add_signature`] kept).
    #[must_use]
    pub fn signature(&self, client: u8, tick: u32) -> Option<[u8; SIGNATURE_BYTES]> {
        let seat = self.seat_of(client)?;

        if tick.is_multiple_of(CHUNK_TICKS) {
            let index = usize::try_from(tick / CHUNK_TICKS).ok()?.checked_sub(1)?;

            return self
                .signatures
                .get(index * self.signing + seat)
                .copied()
                .flatten();
        }
        (self.tail_tick == tick && tick != 0)
            .then(|| self.tail.get(seat).copied().flatten())
            .flatten()
    }

    /// Verifies another seat's signature of the checkpoint at `tick` against its header key and the inputs this
    /// peer confirmed for it, and keeps it for the export (ADR 0020, Decision 3.3).
    ///
    /// # Errors
    ///
    /// The [`SignatureError`]; [`SignatureError::Forged`] means the ranked match is disputed.
    // INV-NET-007
    pub fn add_signature(
        &mut self,
        client: u8,
        tick: u32,
        signature: &[u8; SIGNATURE_BYTES],
    ) -> Result<(), SignatureError> {
        if self.signing == 0 {
            return Err(SignatureError::Unsigned);
        }
        let seat = self.seat_of(client).ok_or(SignatureError::UnknownSeat)?;

        if self.capped.is_some_and(|capped| tick >= capped) {
            return Err(SignatureError::NoChunk);
        }
        let chunk = self.chunk_at(tick)?;
        let key = self
            .header
            .seats
            .get(seat)
            .map(|seat| seat.key)
            .ok_or(SignatureError::UnknownSeat)?;
        let digest = chunk.digests.get(seat).ok_or(SignatureError::UnknownSeat)?;
        let message = chunk_message(&self.match_id, tick, client, digest, chunk.hash);

        if !verify(&key, &message, signature) {
            return Err(SignatureError::Forged);
        }
        if let Some(slot) = self.slot(seat, tick) {
            *slot = Some(*signature);
        }
        Ok(())
    }

    /// Captures the running digest of each player at a confirmed tick.
    fn checkpoint(&self, tick: u32, hash: u64) -> Chunk {
        let mut digests = [[0; 32]; super::session::MAX_ROOM_CLIENTS];
        for (slot, digest) in digests.iter_mut().zip(&self.digests) {
            *slot = digest.clone().finalize().into();
        }
        Chunk {
            tick,
            hash,
            digests,
        }
    }

    /// The `header` object of the export.
    fn header_value(&self, end: u32, reason: &str, departures: &[(u8, u32)]) -> Value {
        let key = |name: &str| Value::Plain(Wire::from(name));
        let text = |value: &str| Value::Plain(Wire::from(value));
        let uint = |number: u64| Value::Plain(Wire::from(number));
        let header = &self.header;

        Value::Object(vec![
            (
                key("build"),
                Value::Object(vec![
                    (key("sim"), text(&header.sim_build)),
                    (key("content"), text(&header.content_sha256)),
                    (key("terrain"), text(&header.terrain_sha256)),
                    (key("shapes"), text(&header.shapes_sha256)),
                ]),
            ),
            (
                key("versions"),
                Value::Object(vec![
                    (key("sim"), text(&header.versions.sim_release)),
                    (key("client"), text(&header.versions.client)),
                    (key("assets"), text(&header.versions.assets)),
                ]),
            ),
            (
                key("start"),
                Value::Object(vec![
                    (key("setup"), text(&header.setup)),
                    (
                        key("seed"),
                        Value::Array(
                            header
                                .seed
                                .iter()
                                .map(|word| uint(u64::from(*word)))
                                .collect(),
                        ),
                    ),
                    (key("tickMs"), uint(u64::from(header.tick_ms))),
                    (
                        key("clients"),
                        Value::Array(self.ids.iter().map(|id| uint(u64::from(*id))).collect()),
                    ),
                    (
                        key("seats"),
                        Value::Array(
                            header
                                .seats
                                .iter()
                                .map(|seat| {
                                    Value::Object(vec![
                                        (key("key"), Value::ArrayBuffer(seat.key.to_vec())),
                                        (
                                            key("account"),
                                            seat.account
                                                .as_deref()
                                                .map_or(Value::Plain(Wire::Nil), text),
                                        ),
                                        (key("level"), uint(u64::from(seat.level))),
                                        (
                                            key("commit"),
                                            Value::ArrayBuffer(seat.commitment.to_vec()),
                                        ),
                                        (key("reveal"), Value::ArrayBuffer(seat.reveal.to_vec())),
                                    ])
                                })
                                .collect(),
                        ),
                    ),
                ]),
            ),
            (
                key("end"),
                Value::Object(vec![
                    (key("tick"), uint(u64::from(end))),
                    (key("reason"), text(reason)),
                    (
                        key("capped"),
                        Value::Plain(Wire::Boolean(self.capped.is_some())),
                    ),
                    (
                        key("departures"),
                        Value::Array(
                            departures
                                .iter()
                                .map(|(client, last)| {
                                    Value::Array(vec![
                                        uint(u64::from(*client)),
                                        uint(u64::from(*last)),
                                    ])
                                })
                                .collect(),
                        ),
                    ),
                ]),
            ),
        ])
    }

    /// The departures of recorded clients that land inside a replay ending at `end` (`last + 1 <= end`), ascending by
    /// client, one per client.
    fn landed(&self, end: u32, departures: &[(u8, u32)]) -> Vec<(u8, u32)> {
        let mut landed: Vec<(u8, u32)> = departures
            .iter()
            .copied()
            .filter(|(client, last)| {
                self.ids.contains(client) && last.checked_add(1).is_some_and(|lands| lands <= end)
            })
            .collect();

        landed.sort_unstable();
        landed.dedup_by_key(|(client, _)| *client);
        landed
    }

    /// The `inputs` of a replay ending at `end`: each client's input change runs up to it.
    ///
    /// # Errors
    ///
    /// [`NetError::Message`] when an input float is not finite.
    fn inputs_value(&self, end: u32) -> Result<Vec<Value>, NetError> {
        let uint = |number: u64| Value::Plain(Wire::from(number));
        let float = |number: f32| -> Result<Value, NetError> {
            number
                .is_finite()
                .then(|| Value::Plain(Wire::F64(f64::from(plain(number)))))
                .ok_or(NetError::Message("replay input is not finite"))
        };
        let mut inputs = Vec::with_capacity(2);

        for runs in &self.runs {
            let mut list = Vec::with_capacity(runs.len());

            for run in runs.iter().take_while(|run| run.tick <= end) {
                let input = &run.input;
                let [x, y, z] = input.axes;

                list.push(Value::Array(vec![
                    uint(u64::from(run.tick)),
                    float(x)?,
                    float(y)?,
                    float(z)?,
                    float(input.yaw)?,
                    float(input.pitch)?,
                    uint(
                        u64::from(input.fire)
                            | u64::from(input.jump) << 1
                            | u64::from(input.first_person) << 2
                            | u64::from(input.free_look) << 3,
                    ),
                    input
                        .equip_slot
                        .map_or(Value::Plain(Wire::Nil), |slot| uint(u64::from(slot))),
                ]));
            }
            inputs.push(Value::Array(list));
        }
        Ok(inputs)
    }

    /// The `recovery` section of a replay ending at `end` with the `landed` departures (T-555): per client, its
    /// signing epochs `[epoch, start, end, key, receipt | nil]`, `[]` for a seat that was never absent.
    fn recovery_value(&self, end: u32, landed: &[(u8, u32)]) -> Value {
        let uint = |number: u64| Value::Plain(Wire::from(number));

        Value::Array(
            self.ids
                .iter()
                .map(|client| {
                    let seat_end = landed
                        .iter()
                        .find(|(id, _)| id == client)
                        .map_or(end, |(_, last)| (*last).min(end));
                    let (segments, _) = self.book.segments(*client, seat_end);

                    Value::Array(
                        segments
                            .iter()
                            .map(|segment| {
                                Value::Array(vec![
                                    uint(u64::from(segment.epoch)),
                                    uint(u64::from(segment.start)),
                                    uint(u64::from(segment.end.unwrap_or(seat_end))),
                                    Value::ArrayBuffer(segment.key.to_vec()),
                                    segment
                                        .receipt
                                        .map_or(Value::Plain(Wire::Nil), |signature| {
                                            Value::ArrayBuffer(signature.to_vec())
                                        }),
                                ])
                            })
                            .collect(),
                    )
                })
                .collect(),
        )
    }

    /// Writes the replay up to `end_tick` (clamped to the last recorded tick) as odinlite `MessagePack`, with no
    /// departure ([`Self::export_with`]).
    ///
    /// # Errors
    ///
    /// [`NetError::Message`] when an input float is not finite or the value does not encode.
    pub fn export(&self, end_tick: u32, reason: &str) -> Result<Vec<u8>, NetError> {
        self.export_with(end_tick, reason, &[])
    }

    /// Writes the replay up to `end_tick` (clamped to the last recorded tick) as odinlite `MessagePack`, with the
    /// agreed `departures` `(client, last tick)` of the session: those of a recorded client that land inside the
    /// replay (`last + 1 <= end`) are written, ascending by client (see the module docs).
    ///
    /// # Errors
    ///
    /// [`NetError::Message`] when an input float is not finite or the value does not encode.
    // ADR 0062
    pub fn export_with(
        &self,
        end_tick: u32,
        reason: &str,
        departures: &[(u8, u32)],
    ) -> Result<Vec<u8>, NetError> {
        if !self.header.seats.is_empty() && self.signing == 0 {
            return Err(NetError::Message("replay seats do not match its clients"));
        }
        // A checkpoint attests inputs and state, so a replay ends on one: at the last recorded tick (a final
        // checkpoint is written for the partial chunk) or, when cut earlier, at the last whole chunk.
        let end = self.export_end(end_tick);
        let landed = self.landed(end, departures);
        let key = |name: &str| Value::Plain(Wire::from(name));
        let text = |value: &str| Value::Plain(Wire::from(value));
        let uint = |number: u64| Value::Plain(Wire::from(number));
        let inputs = self.inputs_value(end)?;
        let digest = |bytes: [u8; 32]| Value::ArrayBuffer(bytes.to_vec());
        let tail = (end == self.recorded && !end.is_multiple_of(CHUNK_TICKS))
            .then(|| self.checkpoint(end, self.last_hash));
        let chunks = self
            .chunks
            .iter()
            .take_while(|chunk| chunk.tick <= end)
            .chain(tail.as_ref())
            .map(|chunk| {
                let signatures = if self.signing == 0 {
                    Value::Plain(Wire::Nil)
                } else {
                    Value::Array(
                        self.ids
                            .iter()
                            .map(|client| {
                                self.signature(*client, chunk.tick)
                                    .map_or(Value::Plain(Wire::Nil), |signature| {
                                        Value::ArrayBuffer(signature.to_vec())
                                    })
                            })
                            .collect(),
                    )
                };

                Value::Array(vec![
                    uint(u64::from(chunk.tick)),
                    uint(chunk.hash),
                    Value::Array(
                        chunk
                            .digests
                            .iter()
                            .take(self.ids.len())
                            .copied()
                            .map(digest)
                            .collect(),
                    ),
                    signatures,
                ])
            })
            .collect();
        let signatures = if self.signing == 0 {
            Value::Plain(Wire::Nil)
        } else {
            Value::Object(vec![
                (key("scheme"), text(SIGNATURE_SCHEME)),
                (key("matchId"), Value::ArrayBuffer(self.match_id.to_vec())),
            ])
        };
        let recovered = self.signing != 0 && self.book.any_recovered();
        let mut entries = vec![
            (key("format"), text(FORMAT)),
            (
                key("version"),
                uint(u64::from(if recovered {
                    RECOVERY_VERSION
                } else {
                    VERSION
                })),
            ),
            (key("header"), self.header_value(end, reason, &landed)),
            (key("signatures"), signatures),
            (key("inputs"), Value::Array(inputs)),
            (key("chunks"), Value::Array(chunks)),
        ];

        if recovered {
            entries.push((key("recovery"), self.recovery_value(end, &landed)));
        }
        let root = Value::Object(entries);

        encode(&root).map_err(|_| NetError::Message("replay does not encode"))
    }
}
