//! C-ABI exports of ranked recovery (T-555; contract `docs/research/replay-format.md#ranked-recovery-t-555`, section 2): the input-prefix
//! receipts that keep a 1v1 ranked match ranked through a seat's absence and return.
//!
//! 1. Every ranked page arms its receipt signer with [`botzin_ranked_epoch_begin`] (epoch 0 before the first step; a
//!    page rebuilt from a hand-over opens the next epoch right after merging it). After every step it signs the newest
//!    stamped tick with [`botzin_ranked_receipt`] and sends the 76-byte record to the other seat, after the input
//!    frame that carries that tick.
//! 2. The recording page passes every record it receives to [`botzin_ranked_receipt_add`], registers a returning
//!    seat's directory-attested key with [`botzin_ranked_epoch_key`], and cuts a lost seat with
//!    [`botzin_ranked_peer_lost`] (instead of `botzin_net_departed`), which gives the first absent tick's predecessor.
//! 3. Before it reports, it asks [`botzin_ranked_report_ready`] whether the replay would carry every signature and
//!    receipt the validator requires.

use core::ffi::c_void;

use super::replay::{
    REPLAY_FORGED, REPLAY_NO_CHUNK, REPLAY_UNKNOWN_SEAT, REPLAY_UNSIGNED, array, header_of, write,
};
use super::{NET_MESSAGE, NET_SETUP, NO_SESSION, Session, WRONG_KIND, input, session, warn};
use crate::net::NetError;
use crate::net::integrity::{KEY_BYTES, SECRET_BYTES, key_is_valid, public_key, start_digest};
use crate::net::recovery::{RECEIPT_RECORD_BYTES, Receipt, ReceiptError, ReceiptStatus};
use crate::net::replay::Missing;

/// Code: the receipt's tick is not confirmed yet; the recorder keeps it and checks it then (nothing to resend).
pub const RANKED_PENDING: u32 = 24;
/// Code: the receipt belongs to a closed epoch or is too old to check; ignored.
pub const RANKED_STALE: u32 = 25;
/// Code: the ranked evidence is incomplete (no receipt to cut at, or a report that would not validate).
pub const RANKED_INCOMPLETE: u32 = 26;

/// The code of a [`ReceiptError`].
const fn receipt_code(error: ReceiptError) -> u32 {
    match error {
        ReceiptError::UnknownSeat => REPLAY_UNKNOWN_SEAT,
        ReceiptError::NoEpoch => REPLAY_NO_CHUNK,
        ReceiptError::Forged => REPLAY_FORGED,
    }
}

/// The code of a [`NetError`].
const fn net_code(error: &NetError) -> u32 {
    match error {
        NetError::Message(_) => NET_MESSAGE,
        NetError::Setup(_) | NetError::Sim(_) => NET_SETUP,
    }
}

impl Session {
    /// Arms the local seat's receipt signer for `epoch` from the header document (the one
    /// [`super::replay::botzin_net_start_replay`] takes) and the seat's `secret` for that epoch; the epoch's first
    /// tick, or an error code. Epoch 0's secret must be the header key's; a later epoch's key must be a valid key that
    /// is no other seat's header key (the directory binds it to the seat).
    ///
    /// # Errors
    ///
    /// 9 no session, 11 a malformed header, 12 not a rollback session, 13 refused (an unsigned header, a key that is
    /// not the seat's, an observer, or an epoch 0 armed too late).
    // INV-NET-007
    pub fn ranked_epoch_begin(
        &mut self,
        header: &[u8],
        secret: &[u8; SECRET_BYTES],
        epoch: u32,
    ) -> Result<u32, u32> {
        let tick_ms = self.tick_ms();
        let run = self.run.as_mut().ok_or(NO_SESSION)?;
        let net = run.net.as_deref_mut().ok_or(WRONG_KIND)?;
        let header = header_of(header, tick_ms).ok_or(NET_MESSAGE)?;
        let clients = net.clients();
        let local = net.local();
        let seat = clients
            .iter()
            .position(|client| *client == local)
            .filter(|_| header.seats.len() == clients.len())
            .ok_or(NET_SETUP)?;
        let key = public_key(secret);
        let own = header.seats.get(seat).map(|seat| seat.key);
        let fits = if epoch == 0 {
            own == Some(key)
        } else {
            key_is_valid(&key)
                && header
                    .seats
                    .iter()
                    .enumerate()
                    .all(|(index, other)| index == seat || other.key != key)
        };

        if !fits {
            warn(
                "receipt signer refused",
                "the key is not the seat's for that epoch",
            );
            return Err(NET_SETUP);
        }
        let match_id = start_digest(&header, clients);

        net.begin_epoch(secret, match_id, epoch).map_err(|error| {
            warn("receipt signer refused", &error.to_string());
            net_code(&error)
        })
    }

    /// The local seat's receipt record at `tick` (0: the newest stamped tick).
    ///
    /// # Errors
    ///
    /// 9, 12, 13 no signer armed or a poisoned one, 22 a tick not stamped yet or older than the signer's ring.
    pub fn ranked_receipt(&mut self, tick: u32) -> Result<[u8; RECEIPT_RECORD_BYTES], u32> {
        let net = self.net_session_mut()?;
        let armed = net
            .receipt_signer()
            .is_some_and(|signer| !signer.poisoned());

        if !armed {
            return Err(NET_SETUP);
        }
        net.sign_receipt(tick)
            .map(|receipt| receipt.encode())
            .ok_or(REPLAY_NO_CHUNK)
    }

    /// Checks or keeps seat `client`'s receipt record; 0 kept, [`RANKED_PENDING`], [`RANKED_STALE`], or an error code
    /// (11 a malformed record, 13 not recording, 19 unsigned, 20 not a seat, 22 an epoch out of order, 23 forged).
    // INV-NET-007
    pub fn ranked_receipt_add(&mut self, client: u8, record: &[u8]) -> u32 {
        let Some(receipt) = Receipt::decode(record) else {
            return NET_MESSAGE;
        };
        let recorder = match self.net_session_mut() {
            Ok(net) => match net.recorder_mut() {
                Some(recorder) => recorder,
                None => return NET_SETUP,
            },
            Err(code) => return code,
        };

        if recorder.receipts_unsigned() {
            return REPLAY_UNSIGNED;
        }
        match recorder.add_receipt(client, receipt) {
            Ok(ReceiptStatus::Kept) => 0,
            Ok(ReceiptStatus::Pending) => RANKED_PENDING,
            Ok(ReceiptStatus::Stale) => RANKED_STALE,
            Err(error) => receipt_code(error),
        }
    }

    /// Registers the directory-attested key of seat `client`'s `epoch` (at least 1); 0 or an error code (13 not
    /// recording or an invalid key, 20 not a seat, 22 epoch 0 or one already open).
    pub fn ranked_epoch_key(&mut self, client: u8, epoch: u32, key: [u8; KEY_BYTES]) -> u32 {
        if !key_is_valid(&key) {
            return NET_SETUP;
        }
        match self
            .net_session_mut()
            .and_then(|net| net.recorder_mut().ok_or(NET_SETUP))
        {
            Ok(recorder) => match recorder.set_epoch_key(client, epoch, key) {
                Ok(()) => 0,
                Err(error) => receipt_code(error),
            },
            Err(code) => code,
        }
    }

    /// Cuts lost seat `peer` at its newest held receipt (see [`crate::net::NetSession::lose_ranked_peer`]): the cut
    /// tick, or `Err((code, cut))` with [`RANKED_INCOMPLETE`] when no receipt reached the confirmed tick (the seat
    /// was cut at its contiguous tick), or another error code with cut 0.
    ///
    /// # Errors
    ///
    /// As above.
    pub fn ranked_peer_lost(&mut self, peer: u8) -> Result<u32, (u32, u32)> {
        let mut cut = None;
        let code = self.with_net_env(|net, env| {
            let boundary = net.lose_ranked_peer(env, peer)?;

            cut = Some(boundary.ok_or_else(|| net.peer_contiguous(peer)));
            Ok(())
        });

        match (code, cut) {
            (0, Some(Ok(boundary))) => Ok(boundary),
            (0, Some(Err(contiguous))) => Err((RANKED_INCOMPLETE, contiguous)),
            (code, _) => Err((code, 0)),
        }
    }

    /// Whether a ranked report of the replay ending at `end_tick` would carry every signature and receipt the
    /// validator requires ([`crate::net::replay::Recorder::missing_evidence`]).
    ///
    /// # Errors
    ///
    /// `(code, what)`: [`RANKED_INCOMPLETE`] with the first missing piece, or 9, 12, 13 (not recording) with `None`.
    pub fn ranked_report_ready(&mut self, end_tick: u32) -> Result<(), (u32, Option<Missing>)> {
        let net = self.net_session_mut().map_err(|code| (code, None))?;
        let departures = net.departures();
        let recorder = net.recorder().ok_or((NET_SETUP, None))?;

        match recorder.missing_evidence(end_tick, &departures) {
            None => Ok(()),
            Some(missing) => Err((RANKED_INCOMPLETE, Some(missing))),
        }
    }
}

impl Session {
    /// Writes the recorder's proof for a returning page into the outgoing buffer (recorder migration, contract
    /// section 7); 0, or 9, 12, 13 not recording (or unsigned, or capped).
    pub fn ranked_proof_export(&mut self) -> u32 {
        let bytes = match self
            .net_session_mut()
            .and_then(|net| net.recorder().ok_or(NET_SETUP))
        {
            Ok(recorder) => match recorder.export_proof() {
                Ok(bytes) => bytes,
                Err(error) => {
                    warn("ranked proof refused", &error.to_string());
                    return net_code(&error);
                }
            },
            Err(code) => return code,
        };

        match self.run.as_mut() {
            Some(run) => {
                run.outgoing = bytes;
                0
            }
            None => NO_SESSION,
        }
    }

    /// Takes a survivor's proof on a rebuilt page, after `botzin_net_start_replay` and before the hand-over is merged
    /// (recorder migration, contract section 7); 0, or 9, 11 not a proof, 12, 13 refused.
    pub fn ranked_proof_import(&mut self, bytes: &[u8]) -> u32 {
        match self
            .net_session_mut()
            .and_then(|net| net.recorder_mut().ok_or(NET_SETUP))
        {
            Ok(recorder) => match recorder.import_proof(bytes) {
                Ok(()) => 0,
                Err(error) => {
                    warn("ranked proof refused", &error.to_string());
                    net_code(&error)
                }
            },
            Err(code) => code,
        }
    }
}

/// The 6-byte description of a missing piece: `client u8, tick u32 LE, what u8` (1 chunk signature, 2 receipt,
/// 3 broken evidence with tick 0).
fn missing_bytes(missing: Missing) -> [u8; 6] {
    let (client, tick, what) = match missing {
        Missing::Signature { client, tick } => (client, tick, 1),
        Missing::Receipt { client, tick } => (client, tick, 2),
        Missing::Broken { client } => (client, 0, 3),
    };
    let mut out = [0; 6];
    let [a, b, c, d] = tick.to_le_bytes();

    out.copy_from_slice(&[client, a, b, c, d, what]);
    out
}

/// Arms the local seat's receipt signer for signing epoch `epoch` and writes the epoch's first tick (u32 LE) at
/// `out_start_ptr` (contract section 2). `header_ptr` is the header document of [`super::replay::botzin_net_start_replay`],
/// `secret_ptr` the seat's 32-byte secret for that epoch. Returns 0, or 9, 11, 12, 13 (see [`Session::ranked_epoch_begin`]).
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`]; `header_ptr` must address `header_len`
/// readable bytes, `secret_ptr` 32 readable bytes and `out_start_ptr` 4 writable bytes.
// INV-NET-007
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_ranked_epoch_begin(
    handle: *mut c_void,
    header_ptr: *const u8,
    header_len: usize,
    secret_ptr: *const u8,
    epoch: u32,
    out_start_ptr: *mut u8,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let header = unsafe { input(header_ptr, header_len) };
    // SAFETY: forwarded from this function's contract.
    let Some(secret) = (unsafe { array::<SECRET_BYTES>(secret_ptr) }) else {
        return NET_MESSAGE;
    };
    // SAFETY: forwarded from this function's contract.
    let Some(found) = (unsafe { session(handle) }) else {
        return NO_SESSION;
    };

    match found.ranked_epoch_begin(header, &secret, epoch) {
        // SAFETY: forwarded from this function's contract.
        Ok(start) if unsafe { write(out_start_ptr, &start.to_le_bytes()) } => 0,
        Ok(_) => NET_MESSAGE,
        Err(code) => code,
    }
}

/// Writes the local seat's 76-byte receipt record at `tick` (0: the newest stamped tick) to `out_ptr`:
/// `epoch u32 LE | start u32 LE | tick u32 LE | signature [64]`. Returns 0, or 9, 11 a null pointer, 12, 13 no signer
/// (or a poisoned one), 22 a tick not stamped yet or older than the signer's last 256.
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`]; `out_ptr` must address 76 writable bytes.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_ranked_receipt(
    handle: *mut c_void,
    tick: u32,
    out_ptr: *mut u8,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(found) = (unsafe { session(handle) }) else {
        return NO_SESSION;
    };

    match found.ranked_receipt(tick) {
        // SAFETY: forwarded from this function's contract.
        Ok(record) if unsafe { write(out_ptr, &record) } => 0,
        Ok(_) => NET_MESSAGE,
        Err(code) => code,
    }
}

/// Checks seat `client`'s 76-byte receipt record at `record_ptr` against the inputs this page confirmed for it, or
/// keeps it until its tick is confirmed. Returns 0 verified and kept, 24 pending (kept; nothing to resend), 25 stale
/// (ignored), or 9, 11 a malformed record, 12, 13 not recording, 19 unsigned, 20 not a seat, 22 an epoch out of order,
/// 23 forged (the ranked match is disputed).
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`]; `record_ptr` must address 76 bytes.
// INV-NET-007
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_ranked_receipt_add(
    handle: *mut c_void,
    client: u8,
    record_ptr: *const u8,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(record) = (unsafe { array::<RECEIPT_RECORD_BYTES>(record_ptr) }) else {
        return NET_MESSAGE;
    };

    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |found| {
        found.ranked_receipt_add(client, &record)
    })
}

/// Registers the 32-byte public key at `key_ptr` the directory attests for seat `client`'s signing `epoch` (at least
/// 1). Call it before that epoch's receipts. Returns 0, or 9, 11, 12, 13 not recording or an invalid key, 20 not a
/// seat, 22 epoch 0 or an epoch already open.
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`]; `key_ptr` must address 32 bytes.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_ranked_epoch_key(
    handle: *mut c_void,
    client: u8,
    epoch: u32,
    key_ptr: *const u8,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(key) = (unsafe { array::<KEY_BYTES>(key_ptr) }) else {
        return NET_MESSAGE;
    };

    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |found| {
        found.ranked_epoch_key(client, epoch, key)
    })
}

/// Cuts lost seat `peer` of a ranked match (instead of `botzin_net_departed`) at `B`, the newest receipt of its open
/// epoch inside the confirmed and contiguous ticks, and writes `B` (u32 LE) at `out_boundary_ptr`: the seat is absent
/// from `B + 1` (report that tick to the directory as `from`). Returns 0; 26 when no receipt reached the confirmed
/// tick (the seat was cut at its contiguous tick, written instead, and its evidence is incomplete); or 9, 11, 12, 13
/// (an unknown or absent seat).
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`]; `out_boundary_ptr` must address 4
/// writable bytes.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_ranked_peer_lost(
    handle: *mut c_void,
    peer: u8,
    out_boundary_ptr: *mut u8,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(found) = (unsafe { session(handle) }) else {
        return NO_SESSION;
    };
    let (code, cut) = match found.ranked_peer_lost(peer) {
        Ok(cut) => (0, cut),
        Err(failure) => failure,
    };

    if code != 0 && code != RANKED_INCOMPLETE {
        return code;
    }
    // SAFETY: forwarded from this function's contract.
    if !unsafe { write(out_boundary_ptr, &cut.to_le_bytes()) } {
        return NET_MESSAGE;
    }
    code
}

/// Whether a ranked report of the replay ending at `end_tick` would carry every chunk signature and receipt the
/// validator requires. Returns 0 ready; 26 incomplete, with `client u8, tick u32 LE, what u8` (1 chunk signature,
/// 2 receipt, 3 broken evidence) written at `out_ptr`; or 9, 11, 12, 13 not recording.
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`]; `out_ptr` must address 6 writable bytes.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_ranked_report_ready(
    handle: *mut c_void,
    end_tick: u32,
    out_ptr: *mut u8,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(found) = (unsafe { session(handle) }) else {
        return NO_SESSION;
    };

    match found.ranked_report_ready(end_tick) {
        Ok(()) => 0,
        Err((code, Some(missing))) => {
            // SAFETY: forwarded from this function's contract.
            if unsafe { write(out_ptr, &missing_bytes(missing)) } {
                code
            } else {
                NET_MESSAGE
            }
        }
        Err((code, None)) => code,
    }
}

/// Writes the recorder's proof for a seat that comes back (recorder migration, contract section 7) into the outgoing
/// buffer, read through `botzin_net_outgoing_ptr` and `botzin_net_outgoing_len`: every whole-chunk signature held and
/// each seat's signing epochs. Call it right after `botzin_net_export_resume_to` and send it beside the hand-over.
/// Returns 0, or 9, 12, 13 not recording (or an unsigned or capped recording).
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`].
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_ranked_proof_export(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, Session::ranked_proof_export)
}

/// Takes a survivor's proof (`len` bytes at `ptr`) on a page rebuilt from its hand-over (recorder migration, contract
/// section 7): after `botzin_net_start_replay` (with no seat signer) and before `botzin_net_resume`. The page then
/// records the match itself and keeps each imported signature and receipt only if it verifies against what it records.
/// Returns 0, or 9, 11 not a proof, 12, 13 refused (not recording, a tick already recorded, another match, epochs that
/// are not well formed).
///
/// # Safety
/// `handle` must be null or a live handle from [`super::botzin_net_create`]; `ptr` must address `len` readable bytes.
// INV-NET-007
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_ranked_proof_import(
    handle: *mut c_void,
    ptr: *const u8,
    len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };

    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |found| found.ranked_proof_import(bytes))
}
