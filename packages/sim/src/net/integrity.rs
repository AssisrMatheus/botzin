//! Ranked match integrity: per-match Ed25519 seat keys, chunk signatures and the commit-reveal seed (T-526;
//! ADR 0020, Decision 3.1 and 3.3, follow-ups E and F).
//!
//! Every function here is pure: the shell supplies the randomness (a seat's 32-byte secret, a seat's 32-byte nonce)
//! and moves the bytes; the sim derives keys, signs, verifies and hashes. The same functions serve the recorder
//! ([`super::replay::Recorder`]), the live session and the validator, so all three agree byte for byte.
//!
//! - **Seat keys** (INV-NET-007): each human seat holds an Ed25519 key pair for one match. Its public key is in the
//!   replay header's start record; CPU seats have none and sign nothing (ADR 0061), because the sim computes their
//!   inputs from the signed ones.
//! - **Chunk signatures** (ADR 0020, Decision 3.3): at every checkpoint a seat signs [`chunk_message`]: the match id
//!   ([`start_digest`]), the checkpoint tick, its client id, its running inputs digest and the state hash. The running
//!   digest covers every input the seat confirmed since tick 1, so it chains each chunk to all earlier ones
//!   (Decision 3.3's `prevDigest` is folded into it).
//! - **Seed** (INV-NET-009, ADR 0020 Decision 3.1): each human seat commits `SHA-256(nonce)` before launch and
//!   reveals the nonce after every commitment is known; the seed is the first 8 bytes of `SHA-256` over the revealed
//!   nonces in seat order (ascending client id), read as two little-endian words.
//!
//! Library: `ed25519-dalek` 3 (RustCrypto/dalek, maintained, `no_std`, builds for `wasm32-unknown-unknown` without
//! `getrandom` because the shell supplies the secret). ADR 0020's amendment records the choice over `WebCrypto`.

use ed25519_dalek::{Signature, Signer as _, SigningKey, VerifyingKey};
use sha2::{Digest, Sha256};

use super::replay::{ReplayHeader, ReplaySeat};

/// Bytes of a seat's secret (the Ed25519 seed the shell draws at random).
pub const SECRET_BYTES: usize = 32;
/// Bytes of a seat's public key.
pub const KEY_BYTES: usize = 32;
/// Bytes of a chunk signature.
pub const SIGNATURE_BYTES: usize = 64;
/// Bytes of a commit-reveal nonce.
pub const NONCE_BYTES: usize = 32;
/// Bytes of [`chunk_message`].
pub const CHUNK_MESSAGE_BYTES: usize = CHUNK_DOMAIN.len() + 32 + 4 + 1 + 32 + 8;

/// Domain tag of the start record digest, so it can never be confused with another hash.
const START_DOMAIN: &[u8] = b"botzin-start/1";
/// Domain tag of a chunk signature message.
const CHUNK_DOMAIN: &[u8] = b"botzin-chunk/1";
/// Domain tag of an input-prefix receipt message (T-555).
const RECEIPT_DOMAIN: &[u8] = b"botzin-receipt/1";
/// Bytes of [`receipt_message`].
pub const RECEIPT_MESSAGE_BYTES: usize = RECEIPT_DOMAIN.len() + 32 + 1 + 4 + 4 + 4 + 32;

/// The public key of a seat's secret.
// INV-NET-007
#[must_use]
pub fn public_key(secret: &[u8; SECRET_BYTES]) -> [u8; KEY_BYTES] {
    SigningKey::from_bytes(secret).verifying_key().to_bytes()
}

/// A seat's commitment to its nonce: `SHA-256(nonce)` (ADR 0020, Decision 3.1).
// INV-NET-009
#[must_use]
pub fn commitment(nonce: &[u8; NONCE_BYTES]) -> [u8; 32] {
    Sha256::digest(nonce).into()
}

/// The seed of the revealed nonces, in seat order: the first 8 bytes of `SHA-256(r_0 ‖ r_1 ‖ …)` as two
/// little-endian words.
// INV-NET-009
#[must_use]
pub fn seed_from_reveals<'a>(reveals: impl IntoIterator<Item = &'a [u8; NONCE_BYTES]>) -> [u32; 2] {
    let mut hash = Sha256::new();

    for reveal in reveals {
        hash.update(reveal);
    }
    let bytes: [u8; 32] = hash.finalize().into();
    let word = |at: usize| {
        let mut four = [0; 4];

        four.copy_from_slice(bytes.get(at..at + 4).unwrap_or(&[0; 4]));
        u32::from_le_bytes(four)
    };

    [word(0), word(4)]
}

/// Why a start record's commit-reveal does not hold.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SeedError {
    /// The seat at this index (seat order) revealed a nonce its commitment does not hash to.
    Reveal(usize),
    /// Every reveal matches, but the seed named is not the one they give.
    Seed,
}

/// Checks a start record's commit-reveal: every reveal hashes to its commitment, and `seed` is
/// [`seed_from_reveals`] of the reveals in seat order.
///
/// # Errors
///
/// The first [`SeedError`].
// INV-NET-009
pub fn check_seed(seats: &[ReplaySeat], seed: [u32; 2]) -> Result<(), SeedError> {
    if let Some(index) = seats
        .iter()
        .position(|seat| commitment(&seat.reveal) != seat.commitment)
    {
        return Err(SeedError::Reveal(index));
    }
    if seed_from_reveals(seats.iter().map(|seat| &seat.reveal)) != seed {
        return Err(SeedError::Seed);
    }
    Ok(())
}

/// Feeds a length-prefixed byte string into `hash`.
fn field(hash: &mut Sha256, bytes: &[u8]) {
    hash.update(u32::try_from(bytes.len()).unwrap_or(u32::MAX).to_le_bytes());
    hash.update(bytes);
}

/// The match id the chunk signatures sign: `SHA-256` over the whole start record (build, versions, setup, seed,
/// tick length, client ids, and each seat's key, account, level, commitment and reveal), length-prefixed so no
/// two records share an encoding. Every peer computes it from the same header, so a seat's signature also attests
/// the header it played under.
// ADR 0020
#[must_use]
pub fn start_digest(header: &ReplayHeader, clients: &[u8]) -> [u8; 32] {
    let mut hash = Sha256::new();

    hash.update(START_DOMAIN);
    for text in [
        &header.sim_build,
        &header.content_sha256,
        &header.terrain_sha256,
        &header.shapes_sha256,
        &header.versions.sim_release,
        &header.versions.client,
        &header.versions.assets,
        &header.setup,
    ] {
        field(&mut hash, text.as_bytes());
    }
    for word in header.seed {
        hash.update(word.to_le_bytes());
    }
    hash.update(header.tick_ms.to_le_bytes());
    field(&mut hash, clients);
    hash.update(
        u32::try_from(header.seats.len())
            .unwrap_or(u32::MAX)
            .to_le_bytes(),
    );
    for seat in &header.seats {
        hash.update(seat.key);
        match &seat.account {
            Some(account) => {
                hash.update([1]);
                field(&mut hash, account.as_bytes());
            }
            None => hash.update([0]),
        }
        hash.update([seat.level]);
        hash.update(seat.commitment);
        hash.update(seat.reveal);
    }
    hash.finalize().into()
}

/// The bytes a seat signs at a checkpoint: domain tag, match id, tick, client id, the seat's running inputs digest
/// and the state hash (little-endian, fixed size).
// INV-NET-007, ADR 0020
#[must_use]
pub fn chunk_message(
    match_id: &[u8; 32],
    tick: u32,
    client: u8,
    digest: &[u8; 32],
    hash: u64,
) -> [u8; CHUNK_MESSAGE_BYTES] {
    let mut out = [0; CHUNK_MESSAGE_BYTES];
    let parts: [&[u8]; 6] = [
        CHUNK_DOMAIN,
        match_id,
        &tick.to_le_bytes(),
        &[client],
        digest,
        &hash.to_le_bytes(),
    ];
    let mut at = 0;

    for part in parts {
        if let Some(slot) = out.get_mut(at..at + part.len()) {
            slot.copy_from_slice(part);
        }
        at += part.len();
    }
    out
}

/// The bytes a seat signs in an input-prefix receipt (T-555; `docs/research/replay-format.md#ranked-recovery-t-555`): domain tag, match
/// id, client id, signing epoch, the epoch's first tick, the receipt's tick and the digest of the seat's own inputs
/// from `start` through `tick` ([`super::replay::digest_input`] per tick). Unlike [`chunk_message`] it names no state
/// hash, so a seat signs it as it stamps an input, before the tick is confirmed; and it restarts at every epoch, so a
/// seat that came back after an absence never signs the neutral inputs other seats confirmed for it.
// INV-NET-007
#[must_use]
pub fn receipt_message(
    match_id: &[u8; 32],
    client: u8,
    epoch: u32,
    start: u32,
    tick: u32,
    digest: &[u8; 32],
) -> [u8; RECEIPT_MESSAGE_BYTES] {
    let mut out = [0; RECEIPT_MESSAGE_BYTES];
    let parts: [&[u8]; 7] = [
        RECEIPT_DOMAIN,
        match_id,
        &[client],
        &epoch.to_le_bytes(),
        &start.to_le_bytes(),
        &tick.to_le_bytes(),
        digest,
    ];
    let mut at = 0;

    for part in parts {
        if let Some(slot) = out.get_mut(at..at + part.len()) {
            slot.copy_from_slice(part);
        }
        at += part.len();
    }
    out
}

/// A seat's signing key for one match. The secret is wiped on drop.
pub struct SeatSigner {
    /// The key.
    key: SigningKey,
}

impl core::fmt::Debug for SeatSigner {
    /// The public key only; never the secret.
    fn fmt(&self, out: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        out.debug_struct("SeatSigner")
            .field("key", &self.public_key())
            .finish()
    }
}

impl SeatSigner {
    /// The signer of `secret`.
    #[must_use]
    pub fn new(secret: &[u8; SECRET_BYTES]) -> Self {
        Self {
            key: SigningKey::from_bytes(secret),
        }
    }

    /// Its public key.
    #[must_use]
    pub fn public_key(&self) -> [u8; KEY_BYTES] {
        self.key.verifying_key().to_bytes()
    }

    /// Signs `message` (deterministic Ed25519: the same message always gives the same signature).
    #[must_use]
    pub fn sign(&self, message: &[u8]) -> [u8; SIGNATURE_BYTES] {
        self.key.sign(message).to_bytes()
    }
}

/// Whether `signature` is `key`'s signature of `message` (strict verification: no malleable or small-order forms).
// INV-NET-007
#[must_use]
pub fn verify(key: &[u8; KEY_BYTES], message: &[u8], signature: &[u8; SIGNATURE_BYTES]) -> bool {
    VerifyingKey::from_bytes(key).is_ok_and(|key| {
        key.verify_strict(message, &Signature::from_bytes(signature))
            .is_ok()
    })
}

/// Whether `key` is a usable Ed25519 public key (a valid point that is not of small order).
#[must_use]
pub fn key_is_valid(key: &[u8; KEY_BYTES]) -> bool {
    VerifyingKey::from_bytes(key).is_ok_and(|key| !key.is_weak())
}
