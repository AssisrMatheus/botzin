//! The input block: one tick's inputs as fixed little-endian records in module memory (ADR 0029, layout version 2).
//!
//! The shell writes records straight into the block of a session (`botzin_sim_inputs_ptr`) and calls
//! `botzin_sim_step_inputs` or `botzin_net_step_inputs`; [`decode`] turns the first `count` records into
//! [`ClientInput`]s without allocating once its output has its capacity. The block never leaves the module and is not
//! a network message: peers still exchange `botzin-input-codec` `MessagePack` (INV-NET-004). The decoder is as strict as
//! `decode_tick_inputs`, and turns `-0.0` into `+0.0` as the `MessagePack` path does, so a local peer and the remote
//! peer that decodes the wire copy simulate the same input.
//!
//! Record layout (32 bytes): `clientId` u32 at 0, `equipSlot` u32 at 4 ([`NO_SLOT`] for none), flags u32 at 8
//! ([`FLAG_FIRE`], [`FLAG_JUMP`], [`FLAG_FIRST_PERSON`], [`FLAG_FREE_LOOK`]), then `axes[0..3]`, `yaw` and `pitch` as f32 at 12, 16, 20, 24 and 28.

use botzin_game_schema::input::ClientInput;
pub use botzin_input_codec::MAX_CLIENTS;

/// The layout version `botzin_sim_inputs_layout` returns; a field added to [`ClientInput`] bumps it.
pub const LAYOUT_VERSION: u32 = 2;
/// Bytes of one record.
pub const RECORD_BYTES: usize = 32;
/// Bytes of a session's block: [`MAX_CLIENTS`] records.
pub const BLOCK_BYTES: usize = MAX_CLIENTS * RECORD_BYTES;
/// The `equipSlot` word that means no equip this tick.
pub const NO_SLOT: u32 = 0xFFFF_FFFF;
/// Flag bit 0: fire held.
pub const FLAG_FIRE: u32 = 1;
/// Flag bit 1: jump held.
pub const FLAG_JUMP: u32 = 2;
/// The original move's first-person button.
pub const FLAG_FIRST_PERSON: u32 = 4;
/// The original move's free-look button.
pub const FLAG_FREE_LOOK: u32 = 8;

/// Why a block does not decode (every case is return code 6 at the export).
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum InputBlockError {
    /// `count` is above the capacity.
    #[error("{0} records exceed the block")]
    TooMany(usize),
    /// A record is shorter than 32 bytes (the block is smaller than `count` records).
    #[error("record is truncated")]
    Truncated,
    /// A `clientId` is above 255.
    #[error("clientId {0} is not a u8")]
    ClientId(u32),
    /// A present `equipSlot` is above 255.
    #[error("equipSlot {0} is not a u8")]
    Slot(u32),
    /// A flag bit other than fire and jump is set.
    #[error("flags {0:#x} carry an unknown bit")]
    Flags(u32),
    /// An f32 is NaN or infinite.
    #[error("a float is not finite")]
    NotFinite,
}

/// Reads the next little-endian word of `rest` and advances it.
fn word(rest: &mut &[u8]) -> Result<u32, InputBlockError> {
    let (head, tail) = rest
        .split_first_chunk::<4>()
        .ok_or(InputBlockError::Truncated)?;

    *rest = tail;
    Ok(u32::from_le_bytes(*head))
}

/// Reads the next word as a finite f32, `-0.0` turned into `+0.0`.
fn float(rest: &mut &[u8]) -> Result<f32, InputBlockError> {
    let value = f32::from_bits(word(rest)?);

    if value.is_finite() {
        // `-0.0 + 0.0` is `+0.0` in round-to-nearest: the `MessagePack` codecs write `-0` as `0`.
        Ok(value + 0.0)
    } else {
        Err(InputBlockError::NotFinite)
    }
}

/// One record as a [`ClientInput`].
fn record(mut rest: &[u8]) -> Result<ClientInput, InputBlockError> {
    let id = word(&mut rest)?;
    let slot = word(&mut rest)?;
    let flags = word(&mut rest)?;

    if flags & !(FLAG_FIRE | FLAG_JUMP | FLAG_FIRST_PERSON | FLAG_FREE_LOOK) != 0 {
        return Err(InputBlockError::Flags(flags));
    }
    let equip_slot = if slot == NO_SLOT {
        None
    } else {
        Some(u8::try_from(slot).map_err(|_| InputBlockError::Slot(slot))?)
    };
    let client_id = u8::try_from(id).map_err(|_| InputBlockError::ClientId(id))?;
    let axes = [float(&mut rest)?, float(&mut rest)?, float(&mut rest)?];
    let yaw = float(&mut rest)?;
    let pitch = float(&mut rest)?;

    Ok(ClientInput {
        client_id,
        axes,
        yaw,
        pitch,
        fire: flags & FLAG_FIRE != 0,
        jump: flags & FLAG_JUMP != 0,
        first_person: flags & FLAG_FIRST_PERSON != 0,
        free_look: flags & FLAG_FREE_LOOK != 0,
        equip_slot,
    })
}

/// Decodes the first `count` records of `block` into `out` (cleared first; it allocates only if `out` is smaller than
/// `count`).
///
/// # Errors
/// [`InputBlockError`] for a count over the capacity, a short block, an id or slot above 255, an unknown flag bit or a
/// non-finite float. `out` is then unspecified.
pub fn decode(
    block: &[u8],
    count: usize,
    out: &mut Vec<ClientInput>,
) -> Result<(), InputBlockError> {
    out.clear();
    if count > MAX_CLIENTS {
        return Err(InputBlockError::TooMany(count));
    }
    let bytes = count
        .checked_mul(RECORD_BYTES)
        .and_then(|len| block.get(..len))
        .ok_or(InputBlockError::Truncated)?;

    for chunk in bytes.as_chunks::<RECORD_BYTES>().0 {
        out.push(record(chunk)?);
    }
    Ok(())
}
