//! HMAC-signed seat ticket: an account's committed standing for the room directory (`ADR 0062` section 5, `T-525`).
//!
//! Format: `<payload>.<mac>`, both base64url without padding. `payload` is the JSON of [`SeatTicket`]; `mac` is
//! `HMAC-SHA256(key, <payload text>)` over the base64url payload text, with
//! `key = HMAC-SHA256(ACCOUNTS_SERVICE_SECRET, "botzin-seat-ticket-v1")`.
//! spec: docs/specs/networking/accounts.md#progression

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};

use crate::crypto::{constant_time_eq, hmac_sha256};

/// Domain-separation label of the ticket key.
const KEY_LABEL: &[u8] = b"botzin-seat-ticket-v1";

/// Ticket lifetime in seconds (about 5 minutes).
pub const SEAT_TICKET_TTL_SECS: i64 = 300;

/// What a seat ticket asserts, signed by the accounts worker.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SeatTicket {
    /// Format version, `1`.
    pub v: u8,
    /// Account id.
    pub account: String,
    /// Committed level, 1 to 3 (highest ever reached).
    pub level: u8,
    /// Patente badge, 1 to 9.
    pub patent: u8,
    /// Ranking position, `null` when the account has no committed match.
    pub rank: Option<u32>,
    /// Expiry in unix seconds.
    pub exp: i64,
}

/// Why a ticket was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TicketError {
    /// Not `<payload>.<mac>` with valid base64url and JSON.
    Malformed,
    /// The MAC does not match.
    BadSignature,
    /// `now >= exp`.
    Expired,
}

/// Derives the ticket MAC key from the service secret.
fn ticket_key(service_secret: &[u8]) -> [u8; 32] {
    hmac_sha256(service_secret, &[KEY_LABEL])
}

/// Signs a ticket.
#[must_use]
pub fn sign_seat_ticket(service_secret: &[u8], ticket: &SeatTicket) -> String {
    let payload = URL_SAFE_NO_PAD.encode(serde_json::to_vec(ticket).unwrap_or_default());
    let mac = hmac_sha256(&ticket_key(service_secret), &[payload.as_bytes()]);
    format!("{payload}.{}", URL_SAFE_NO_PAD.encode(mac))
}

/// Verifies a ticket's signature and expiry at `now` (unix seconds) and returns its claims.
///
/// # Errors
/// Returns [`TicketError`] when the ticket is malformed, forged or expired.
pub fn verify_seat_ticket(
    service_secret: &[u8],
    ticket: &str,
    now: i64,
) -> Result<SeatTicket, TicketError> {
    let (payload, mac) = ticket.split_once('.').ok_or(TicketError::Malformed)?;
    let presented = URL_SAFE_NO_PAD
        .decode(mac)
        .map_err(|_| TicketError::Malformed)?;
    let expected = hmac_sha256(&ticket_key(service_secret), &[payload.as_bytes()]);
    if !constant_time_eq(&expected, &presented) {
        return Err(TicketError::BadSignature);
    }
    let bytes = URL_SAFE_NO_PAD
        .decode(payload)
        .map_err(|_| TicketError::Malformed)?;
    let claims: SeatTicket = serde_json::from_slice(&bytes).map_err(|_| TicketError::Malformed)?;
    if now >= claims.exp {
        return Err(TicketError::Expired);
    }
    Ok(claims)
}
