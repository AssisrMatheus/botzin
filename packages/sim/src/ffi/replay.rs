//! C-ABI exports of the replay recorder and the ranked match integrity (T-526; ADR 0020, Decision 3 and 4,
//! follow-ups E and F; INV-NET-007, INV-NET-009).
//!
//! The shell supplies the randomness and moves the bytes; the module derives, signs, verifies and records. A ranked
//! match on a rollback session ([`super::botzin_net_create`]) runs:
//!
//! 1. Before launch, per human seat: draw a 32-byte secret and a 32-byte nonce (`crypto.getRandomValues`); publish
//!    [`botzin_seat_public_key`] of the secret and [`botzin_seed_commitment`] of the nonce; once every commitment is
//!    known, reveal the nonce; [`botzin_seed_reveal`] checks every reveal and gives the seed the setup must carry.
//! 2. After [`super::botzin_net_create`] and before the first tick: [`botzin_net_start_replay`] with the header
//!    document (below), then [`botzin_net_replay_signer`] with the local seat's secret.
//! 3. During the match: after each step, for every whole chunk the session confirmed, read the local signature
//!    with [`botzin_net_replay_signature`] and send it to every other seat; pass each one received to
//!    [`botzin_net_replay_add_signature`] (21 "not confirmed yet" means offer it again after the next step; 23
//!    "forged" means the ranked match is disputed).
//! 4. At the end: [`botzin_net_replay_sign_end`], exchange the tail signatures the same way, then
//!    [`botzin_net_export_replay`] and read the bytes at [`super::botzin_net_outgoing_ptr`] and
//!    [`super::botzin_net_outgoing_len`].
//!
//! The header document is JSON: `{ "simBuild", "content", "terrain", "shapes", "versions": { "sim", "client",
//! "assets" }, "setup", "seed": [a, b], "seats": [ { "key", "account" | null, "level", "commit", "reveal" } ] }`,
//! where `key`, `commit` and `reveal` are 64 lowercase hex characters and `seats` lists the human seats in ascending
//! client id (empty or absent for an unsigned replay). The tick length is the session's own.

use core::ffi::c_void;

use serde::Deserialize;

use super::{
    NET_MESSAGE, NET_SETUP, NO_SESSION, Session, WRONG_KIND, input, output, session, warn,
};
use crate::net::NetSession;
use crate::net::integrity::{
    NONCE_BYTES, SECRET_BYTES, SIGNATURE_BYTES, commitment, public_key, seed_from_reveals,
};
use crate::net::replay::{
    Recorder, ReplayHeader, ReplayLimits, ReplaySeat, ReplayVersions, SignatureError,
};

/// Error code: the replay names no seats, so it carries no signatures.
pub(super) const REPLAY_UNSIGNED: u32 = 19;
/// Error code: the client is not a seat of the replay.
pub(super) const REPLAY_UNKNOWN_SEAT: u32 = 20;
/// Error code: this peer has not confirmed that checkpoint yet; offer the signature again later.
const REPLAY_NOT_CONFIRMED: u32 = 21;
/// Error code: no checkpoint (or no signature) at that tick.
pub(super) const REPLAY_NO_CHUNK: u32 = 22;
/// Error code: the signature does not verify against the seat's key and the inputs this peer confirmed: the
/// ranked match is disputed (ADR 0020, Decision 3.3).
pub(super) const REPLAY_FORGED: u32 = 23;

/// The code of a [`SignatureError`].
const fn signature_code(error: SignatureError) -> u32 {
    match error {
        SignatureError::Unsigned => REPLAY_UNSIGNED,
        SignatureError::UnknownSeat => REPLAY_UNKNOWN_SEAT,
        SignatureError::NotConfirmed => REPLAY_NOT_CONFIRMED,
        SignatureError::NoChunk => REPLAY_NO_CHUNK,
        SignatureError::Forged => REPLAY_FORGED,
    }
}

/// The header document the shell passes to [`botzin_net_start_replay`].
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct HeaderDoc {
    /// Hash of the sim build.
    sim_build: String,
    /// `SHA-256` of the content document.
    content: String,
    /// `SHA-256` of the terrain document.
    terrain: String,
    /// `SHA-256` of the shape blob.
    shapes: String,
    /// The three versions.
    versions: VersionsDoc,
    /// The setup document.
    setup: String,
    /// The seed.
    seed: [u32; 2],
    /// The human seats, ascending client id.
    #[serde(default)]
    seats: Vec<SeatDoc>,
}

/// The versions of a [`HeaderDoc`].
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct VersionsDoc {
    /// The sim release.
    sim: String,
    /// The client version.
    client: String,
    /// The assets version.
    assets: String,
}

/// One seat of a [`HeaderDoc`].
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SeatDoc {
    /// Public key, hex.
    key: String,
    /// Account id, `null` for a guest.
    account: Option<String>,
    /// Committed level.
    level: u8,
    /// Commitment, hex.
    commit: String,
    /// Revealed nonce, hex.
    reveal: String,
}

/// 32 bytes from 64 hex characters.
fn hex32(text: &str) -> Option<[u8; 32]> {
    let bytes = text.as_bytes();
    let mut out = [0; 32];

    if bytes.len() != 64 {
        return None;
    }
    for (slot, pair) in out.iter_mut().zip(bytes.as_chunks::<2>().0) {
        let digit = |byte: u8| char::from(byte).to_digit(16);
        let [high, low] = *pair;
        let (high, low) = (digit(high)?, digit(low)?);

        *slot = u8::try_from(high << 4 | low).ok()?;
    }
    Some(out)
}

/// The [`ReplayHeader`] of a header document, with the session's tick length.
pub(super) fn header_of(bytes: &[u8], tick_ms: u32) -> Option<ReplayHeader> {
    let doc: HeaderDoc = serde_json::from_slice(bytes).ok()?;
    let seats = doc
        .seats
        .into_iter()
        .map(|seat| {
            Some(ReplaySeat {
                key: hex32(&seat.key)?,
                account: seat.account,
                level: seat.level,
                commitment: hex32(&seat.commit)?,
                reveal: hex32(&seat.reveal)?,
            })
        })
        .collect::<Option<Vec<_>>>()?;

    Some(ReplayHeader {
        sim_build: doc.sim_build,
        content_sha256: doc.content,
        terrain_sha256: doc.terrain,
        shapes_sha256: doc.shapes,
        versions: ReplayVersions {
            sim_release: doc.versions.sim,
            client: doc.versions.client,
            assets: doc.versions.assets,
        },
        setup: doc.setup,
        seed: doc.seed,
        tick_ms,
        seats,
    })
}

impl Session {
    /// The rollback session, mutably.
    pub(super) fn net_session_mut(&mut self) -> Result<&mut NetSession, u32> {
        let run = self.run.as_mut().ok_or(NO_SESSION)?;

        run.net.as_deref_mut().ok_or(WRONG_KIND)
    }

    /// The recorder of the rollback session, mutably.
    fn recorder_mut(&mut self) -> Result<&mut Recorder, u32> {
        self.net_session_mut()?.recorder_mut().ok_or(NET_SETUP)
    }

    /// Starts recording from a header document (see the module docs); 0 or an error code.
    pub fn net_start_replay_document(&mut self, document: &[u8], limits: ReplayLimits) -> u32 {
        let tick_ms = self.tick_ms();

        match header_of(document, tick_ms) {
            Some(header) => self.net_start_replay(header, limits),
            None => NET_MESSAGE,
        }
    }

    /// Sets the local seat's signer ([`Recorder::set_signer`]); 0 or an error code.
    // INV-NET-007
    pub fn net_replay_signer(&mut self, secret: &[u8; SECRET_BYTES]) -> u32 {
        let local = match self.net_session_mut() {
            Ok(net) => net.local(),
            Err(code) => return code,
        };

        match self
            .recorder_mut()
            .map(|recorder| recorder.set_signer(local, secret))
        {
            Ok(Ok(())) => 0,
            Ok(Err(error)) => {
                warn("replay signer refused", &error.to_string());
                NET_SETUP
            }
            Err(code) => code,
        }
    }

    /// Keeps another seat's signature of the checkpoint at `tick` ([`Recorder::add_signature`]); 0 or an error code.
    // INV-NET-007
    pub fn net_replay_add_signature(
        &mut self,
        client: u8,
        tick: u32,
        signature: &[u8; SIGNATURE_BYTES],
    ) -> u32 {
        match self
            .recorder_mut()
            .map(|recorder| recorder.add_signature(client, tick, signature))
        {
            Ok(Ok(())) => 0,
            Ok(Err(error)) => signature_code(error),
            Err(code) => code,
        }
    }

    /// Signs the tail checkpoint ([`Recorder::sign_end`]); 0 or an error code.
    pub fn net_replay_sign_end(&mut self) -> u32 {
        match self.recorder_mut().map(Recorder::sign_end) {
            Ok(Ok(_)) => 0,
            Ok(Err(error)) => signature_code(error),
            Err(code) => code,
        }
    }

    /// The recorder, when this is a recording rollback session.
    fn recorder(&self) -> Option<&Recorder> {
        self.net()?.recorder()
    }

    /// Writes the replay up to `end_tick` into the outgoing buffer ([`Self::net_export_replay`]); 0 or an error code.
    pub fn net_export_replay_outgoing(&mut self, end_tick: u32, reason: &str) -> u32 {
        let Some(bytes) = self.net_export_replay(end_tick, reason) else {
            return if self.run.is_none() {
                NO_SESSION
            } else {
                NET_SETUP
            };
        };

        match self.run.as_mut() {
            Some(run) => {
                run.outgoing = bytes;
                0
            }
            None => NO_SESSION,
        }
    }
}

/// Reads exactly `N` bytes at `ptr`.
///
/// # Safety
/// `ptr` must be null or point to `N` readable bytes.
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it rebuilds an array from the shell's pointer"
)]
pub(super) unsafe fn array<const N: usize>(ptr: *const u8) -> Option<[u8; N]> {
    // SAFETY: forwarded from this function's contract.
    <[u8; N]>::try_from(unsafe { input(ptr, N) }).ok()
}

/// Writes `bytes` at `ptr`; false for a null pointer.
///
/// # Safety
/// `ptr` must be null or point to `bytes.len()` writable bytes.
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it writes into the shell's buffer"
)]
pub(super) unsafe fn write(ptr: *mut u8, bytes: &[u8]) -> bool {
    // SAFETY: forwarded from this function's contract.
    let target = unsafe { output(ptr, bytes.len()) };

    if target.len() != bytes.len() {
        return false;
    }
    target.copy_from_slice(bytes);
    true
}

/// Writes the public key (32 bytes) of a seat's 32-byte secret to `out_ptr`. Returns 0, or 11 for a null pointer.
///
/// # Safety
/// `secret_ptr` must address 32 readable bytes and `out_ptr` 32 writable bytes (or be null).
// INV-NET-007
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_seat_public_key(secret_ptr: *const u8, out_ptr: *mut u8) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(secret) = (unsafe { array::<SECRET_BYTES>(secret_ptr) }) else {
        return NET_MESSAGE;
    };

    // SAFETY: forwarded from this function's contract.
    if unsafe { write(out_ptr, &public_key(&secret)) } {
        0
    } else {
        NET_MESSAGE
    }
}

/// Writes a seat's commitment `SHA-256(nonce)` (32 bytes) of its 32-byte nonce to `out_ptr`. Returns 0, or 11 for a
/// null pointer.
///
/// # Safety
/// `nonce_ptr` must address 32 readable bytes and `out_ptr` 32 writable bytes (or be null).
// INV-NET-009
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_seed_commitment(nonce_ptr: *const u8, out_ptr: *mut u8) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(nonce) = (unsafe { array::<NONCE_BYTES>(nonce_ptr) }) else {
        return NET_MESSAGE;
    };

    // SAFETY: forwarded from this function's contract.
    if unsafe { write(out_ptr, &commitment(&nonce)) } {
        0
    } else {
        NET_MESSAGE
    }
}

/// Checks `count` seats' commit-reveal (`count * 32` bytes each at `commits_ptr` and `reveals_ptr`, in ascending
/// client id) and writes the seed (two little-endian `u32` words, 8 bytes) to `out_ptr`. Returns 0; `1 + seat` for
/// the first seat whose reveal does not hash to its commitment (the match is refused before tick 0); or 11 for a
/// null pointer or no seats.
///
/// # Safety
/// `commits_ptr` and `reveals_ptr` must address `count * 32` readable bytes and `out_ptr` 8 writable bytes.
// INV-NET-009
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_seed_reveal(
    commits_ptr: *const u8,
    reveals_ptr: *const u8,
    count: u32,
    out_ptr: *mut u8,
) -> u32 {
    let len = usize::try_from(count).unwrap_or(0).saturating_mul(32);
    // SAFETY: forwarded from this function's contract.
    let commits = unsafe { input(commits_ptr, len) };
    // SAFETY: forwarded from this function's contract.
    let reveals = unsafe { input(reveals_ptr, len) };

    if len == 0 || commits.len() != len || reveals.len() != len {
        return NET_MESSAGE;
    }
    let pairs = commits
        .as_chunks::<32>()
        .0
        .iter()
        .zip(reveals.as_chunks::<32>().0);
    let mut nonces = Vec::with_capacity(usize::try_from(count).unwrap_or(0));

    for (seat, (commit, reveal)) in (1_u32..).zip(pairs) {
        if commitment(reveal) != *commit {
            return seat;
        }
        nonces.push(*reveal);
    }
    let [low, high] = seed_from_reveals(&nonces);
    let mut bytes = [0; 8];

    for (slot, byte) in bytes
        .iter_mut()
        .zip(low.to_le_bytes().into_iter().chain(high.to_le_bytes()))
    {
        *slot = byte;
    }
    // SAFETY: forwarded from this function's contract.
    if unsafe { write(out_ptr, &bytes) } {
        0
    } else {
        NET_MESSAGE
    }
}

/// Starts recording a replay on a rollback session from the header document (UTF-8 JSON, see the module docs) at
/// `ptr`, reserving room for `max_ticks` ticks and `max_runs` input runs per client. Call it before the first tick is
/// confirmed. Returns 0, or 9 no session, 11 a malformed document, 12 not a rollback session, 13 refused (a sandbox
/// match, a tick already confirmed, a missing version, seats that are not one per human client, an invalid or
/// shared key, a level outside 1 to 3, or a seed that is not the seats' commit-reveal).
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`]; `ptr` must address `len` readable bytes.
// ADR 0020, ADR 0062
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_start_replay(
    handle: *mut c_void,
    ptr: *const u8,
    len: usize,
    max_ticks: u32,
    max_runs: u32,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let document = unsafe { input(ptr, len) };
    let limits = ReplayLimits {
        max_ticks,
        max_runs: usize::try_from(max_runs).unwrap_or(0),
    };

    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |found| {
        found.net_start_replay_document(document, limits)
    })
}

/// Sets the local seat's signer from its 32-byte per-match secret at `secret_ptr`; its public key must be the
/// local seat's key in the header. Call it after [`botzin_net_start_replay`] and before the first tick. Returns 0,
/// or 9, 11 a null pointer, 12, 13 refused (not recording, unsigned replay, wrong key, a tick already recorded).
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`]; `secret_ptr` must address 32 bytes.
// INV-NET-007
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_replay_signer(
    handle: *mut c_void,
    secret_ptr: *const u8,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(secret) = (unsafe { array::<SECRET_BYTES>(secret_ptr) }) else {
        return NET_MESSAGE;
    };

    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |found| found.net_replay_signer(&secret))
}

/// Verifies and keeps seat `client`'s 64-byte signature at `signature_ptr` of the checkpoint at `tick`. Returns 0,
/// or 9, 11 a null pointer, 12, 13 not recording, 19 unsigned replay, 20 not a seat, 21 not confirmed here yet
/// (offer it again after the next step), 22 no checkpoint at that tick, 23 forged (the ranked match is disputed).
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`]; `signature_ptr` must address 64 bytes.
// INV-NET-007
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_replay_add_signature(
    handle: *mut c_void,
    client: u8,
    tick: u32,
    signature_ptr: *const u8,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(signature) = (unsafe { array::<SIGNATURE_BYTES>(signature_ptr) }) else {
        return NET_MESSAGE;
    };

    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |found| {
        found.net_replay_add_signature(client, tick, &signature)
    })
}

/// Writes seat `client`'s signature (64 bytes) of the checkpoint at `tick` to `out_ptr`, when the recorder holds it:
/// the local seat's own one (signed as each whole chunk is confirmed, or by [`botzin_net_replay_sign_end`]) or one
/// kept by [`botzin_net_replay_add_signature`]. Returns 0, or 9, 11 a null pointer, 12, 13 not recording, 22 none.
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`]; `out_ptr` must address 64 bytes.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_replay_signature(
    handle: *mut c_void,
    client: u8,
    tick: u32,
    out_ptr: *mut u8,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(found) = (unsafe { session(handle) }) else {
        return NO_SESSION;
    };
    let Some(recorder) = found.recorder() else {
        return if found.net().is_some() {
            NET_SETUP
        } else {
            WRONG_KIND
        };
    };
    let Some(signature) = recorder.signature(client, tick) else {
        return REPLAY_NO_CHUNK;
    };

    // SAFETY: forwarded from this function's contract.
    if unsafe { write(out_ptr, &signature) } {
        0
    } else {
        NET_MESSAGE
    }
}

/// The last tick the recorder recorded (its newest checkpoint is the whole chunk at or below it, or the tail at
/// it), 0 when not recording.
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`].
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_replay_tick(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }
        .and_then(|found| found.recorder().map(Recorder::recorded_tick))
        .unwrap_or(0)
}

/// Writes the match id (32 bytes) every chunk signature signs, the `SHA-256` of the start record, to `out_ptr`.
/// Returns 0, or 9, 11 a null pointer, 13 not recording.
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`]; `out_ptr` must address 32 bytes.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_replay_match_id(handle: *mut c_void, out_ptr: *mut u8) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(found) = (unsafe { session(handle) }) else {
        return NO_SESSION;
    };
    let Some(recorder) = found.recorder() else {
        return NET_SETUP;
    };

    // SAFETY: forwarded from this function's contract.
    if unsafe { write(out_ptr, recorder.match_id()) } {
        0
    } else {
        NET_MESSAGE
    }
}

/// Signs the tail checkpoint (the last recorded tick, when it is not a whole chunk) with the local seat's key; read
/// it with [`botzin_net_replay_signature`] at [`botzin_net_replay_tick`]. Call it once the verdict tick is
/// confirmed. Returns 0, or 9, 12, 13 not recording, 19 no signer, 21 nothing recorded yet.
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`].
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_replay_sign_end(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, Session::net_replay_sign_end)
}

/// Writes the replay up to `end_tick` (clamped to the last recorded tick) with the end reason at `reason_ptr`
/// (UTF-8) into the outgoing buffer, read through [`super::botzin_net_outgoing_ptr`] and
/// [`super::botzin_net_outgoing_len`]. Returns 0, or 9 no session, 11 a reason that is not UTF-8, 13 not recording
/// (or the replay does not encode).
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`]; `reason_ptr` must address `reason_len`
/// readable bytes.
// ADR 0020
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_export_replay(
    handle: *mut c_void,
    end_tick: u32,
    reason_ptr: *const u8,
    reason_len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Ok(reason) = core::str::from_utf8(unsafe { input(reason_ptr, reason_len) }) else {
        return NET_MESSAGE;
    };

    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |found| {
        found.net_export_replay_outgoing(end_tick, reason)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::integrity::{SeatSigner, check_seed};

    /// The MVP content document.
    const CONTENT: &[u8] = include_bytes!("../../../game-schema/fixtures/content.mvp.json");

    /// A flat `.ter` v3 file (as `botzin-terrain`'s tests).
    fn flat_terrain() -> Vec<u8> {
        let cells = botzin_terrain::CELLS;
        let mut bytes = vec![3];

        bytes.extend(std::iter::repeat_n(0_u8, cells * 2));
        bytes.extend(std::iter::repeat_n(0x80, cells));
        bytes.extend_from_slice(&[3, b'r', b'o', b'c', 0, 0, 0, 0, 0, 0, 0]);
        bytes.extend(std::iter::repeat_n(255, cells));
        bytes.extend_from_slice(&[0; 8]);
        bytes
    }

    /// 64 lower-case hex characters.
    fn hex(bytes: &[u8; 32]) -> String {
        bytes.iter().fold(String::new(), |mut out, byte| {
            use core::fmt::Write as _;

            let _ = write!(out, "{byte:02x}");
            out
        })
    }

    /// The secrets and nonces of the two seats.
    const SECRETS: [[u8; 32]; 2] = [[1; 32], [2; 32]];
    /// The seats' nonces.
    const NONCES: [[u8; 32]; 2] = [[3; 32], [4; 32]];

    #[test]
    #[expect(
        unsafe_code,
        reason = "the test drives the unsafe C ABI the way the shell does"
    )]
    /// T-526: the pure exports derive the public key, the commitment and the seed as the integrity module does, and
    /// refuse a reveal that does not match its commitment by seat.
    fn the_seat_and_seed_exports_match_the_integrity_module() {
        let mut key = [0; 32];
        // SAFETY: both buffers are 32 bytes.
        let code = unsafe { botzin_seat_public_key(SECRETS[0].as_ptr(), key.as_mut_ptr()) };

        assert_eq!(code, 0);
        assert_eq!(key, SeatSigner::new(&SECRETS[0]).public_key());
        let mut commits = [0_u8; 64];

        for (nonce, out) in NONCES.iter().zip(commits.as_chunks_mut::<32>().0) {
            // SAFETY: both buffers are 32 bytes.
            let code = unsafe { botzin_seed_commitment(nonce.as_ptr(), out.as_mut_ptr()) };

            assert_eq!(code, 0);
            assert_eq!(*out, commitment(nonce));
        }
        let reveals = NONCES.concat();
        let mut seed = [0_u8; 8];
        let words = seed_from_reveals(&NONCES);
        // SAFETY: two seats of 32 bytes each, and an 8-byte output.
        let code =
            unsafe { botzin_seed_reveal(commits.as_ptr(), reveals.as_ptr(), 2, seed.as_mut_ptr()) };

        assert_eq!(code, 0);
        assert_eq!(seed[..4], words[0].to_le_bytes());
        assert_eq!(seed[4..], words[1].to_le_bytes());
        let mut bad = reveals.clone();

        bad[40] ^= 1;
        // SAFETY: as above.
        let code =
            unsafe { botzin_seed_reveal(commits.as_ptr(), bad.as_ptr(), 2, seed.as_mut_ptr()) };

        assert_eq!(code, 2, "seat 1's reveal");
        let null = core::ptr::null_mut();
        // SAFETY: no seats, so nothing is read or written.
        let code = unsafe { botzin_seed_reveal(commits.as_ptr(), reveals.as_ptr(), 0, null) };

        assert_eq!(code, NET_MESSAGE);
    }

    /// The header document of a signed two-seat match, with seat 1 at `level`.
    fn document(setup: &str, level: u8) -> String {
        let words = seed_from_reveals(&NONCES);
        let seat = |index: usize, level: u8| {
            format!(
                r#"{{"key":"{}","account":null,"level":{level},"commit":"{}","reveal":"{}"}}"#,
                hex(&public_key(&SECRETS[index])),
                hex(&commitment(&NONCES[index])),
                hex(&NONCES[index]),
            )
        };

        format!(
            r#"{{"simBuild":"b","content":"c","terrain":"t","shapes":"s","versions":{{"sim":"dev","client":"dev","assets":"dev"}},"setup":{},"seed":[{},{}],"seats":[{},{}]}}"#,
            serde_json::to_string(setup).unwrap(),
            words[0],
            words[1],
            seat(0, 1),
            seat(1, level),
        )
    }

    #[test]
    #[expect(
        unsafe_code,
        reason = "the test drives the unsafe C ABI the way the shell does"
    )]
    /// T-526: a rollback session records through `botzin_net_start_replay`, signs with `botzin_net_replay_signer`,
    /// and exports a signed replay through the outgoing buffer; a refused header, a malformed one and a wrong secret
    /// return their codes.
    fn the_replay_exports_record_sign_and_export() {
        let words = seed_from_reveals(&NONCES);
        let setup = format!(
            r#"{{"mapId":"world_1","seed":[{},{}],"settings":{{"turnTimeMs":15000,"playersPerClient":1,"windEnabled":true}},"clients":[{{"id":0,"team":1,"isAdmin":true,"botDef":"Bot01Shape","items":["SingleCannon"]}},{{"id":1,"team":2,"isAdmin":false,"botDef":"Bot01Shape","items":["SingleCannon"]}}]}}"#,
            words[0], words[1]
        );
        let mut session = Session::create_net(CONTENT, &flat_terrain(), setup.as_bytes(), 0);
        let handle: *mut c_void = (&raw mut session).cast();
        let start = |bytes: &[u8]| {
            // SAFETY: `handle` is the live session above; the document is `len` readable bytes.
            unsafe { botzin_net_start_replay(handle, bytes.as_ptr(), bytes.len(), 60, 60) }
        };

        assert_eq!(start(document(&setup, 9).as_bytes()), NET_SETUP);
        assert_eq!(start(b"{"), NET_MESSAGE);
        let right = document(&setup, 2);

        assert_eq!(start(right.as_bytes()), 0);
        let signer = |secret: &[u8; 32]| {
            // SAFETY: `handle` is live; the secret is 32 bytes.
            unsafe { botzin_net_replay_signer(handle, secret.as_ptr()) }
        };

        assert_eq!(signer(&SECRETS[1]), NET_SETUP);
        assert_eq!(signer(&SECRETS[0]), 0);
        let mut match_id = [0_u8; 32];
        // SAFETY: `handle` is live; the output is 32 bytes.
        let code = unsafe { botzin_net_replay_match_id(handle, match_id.as_mut_ptr()) };

        assert_eq!(code, 0);
        // SAFETY: `handle` is live.
        let tick = unsafe { botzin_net_replay_tick(handle) };

        assert_eq!(tick, 0);
        let signature = [0_u8; 64];
        // SAFETY: `handle` is live; the signature is 64 bytes.
        let code = unsafe { botzin_net_replay_add_signature(handle, 1, 30, signature.as_ptr()) };

        assert_eq!(code, REPLAY_NOT_CONFIRMED);
        let reason = b"limit";
        // SAFETY: `handle` is live; the reason is `len` readable bytes.
        let code = unsafe { botzin_net_export_replay(handle, 0, reason.as_ptr(), reason.len()) };

        assert_eq!(code, 0);
        let root = botzin_codec_rs::decode(session.outgoing_bytes()).unwrap();
        let botzin_codec_rs::Value::Object(entries) = root else {
            panic!("root");
        };
        let name = botzin_codec_rs::Value::Plain(rmpv::Value::from("signatures"));

        assert!(
            entries
                .iter()
                .any(|(key, value)| *key == name
                    && matches!(value, botzin_codec_rs::Value::Object(_)))
        );
        let recorder = session.net().and_then(NetSession::recorder).unwrap();

        assert_eq!(*recorder.match_id(), match_id);
        let header = header_of(right.as_bytes(), 32).unwrap();

        assert_eq!(check_seed(&header.seats, header.seed), Ok(()));
        assert_eq!(header.seats[1].level, 2);
        // SAFETY: a null handle is allowed.
        let code = unsafe { botzin_net_replay_sign_end(core::ptr::null_mut()) };

        assert_eq!(code, NO_SESSION);
    }
}
