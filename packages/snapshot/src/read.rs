//! The reference reader: the byte layout back to a [`RenderSnapshot`]. The shipped reader is the TypeScript
//! one in `src/snapshot.ts`; this one pins the layout from the Rust side and backs the native round trip.

use botzin_game_schema::snapshot::{CameraView, EntityView, Pose, RenderSnapshot};

use crate::error::ReadError;
use crate::index::ContentIndex;
use crate::layout::{
    ENTITY_STRIDE, FLAG_CORRECTED, HEADER_LEN, IMAGE_STATES, KINDS, LIVES, MAGIC, NO_SEQUENCE,
    NONE, VERSION,
};
use crate::tail;

/// Bounds-checked little-endian reads at an offset.
struct Bytes<'a>(&'a [u8]);

impl Bytes<'_> {
    /// `N` bytes at `at`.
    fn array<const N: usize>(&self, at: usize) -> Result<[u8; N], ReadError> {
        at.checked_add(N)
            .and_then(|end| self.0.get(at..end))
            .and_then(|slice| <[u8; N]>::try_from(slice).ok())
            .ok_or(ReadError::Malformed("read past the end"))
    }

    /// `u8` at `at`.
    fn u8(&self, at: usize) -> Result<u8, ReadError> {
        Ok(u8::from_le_bytes(self.array(at)?))
    }

    /// `u16` at `at`.
    fn u16(&self, at: usize) -> Result<u16, ReadError> {
        Ok(u16::from_le_bytes(self.array(at)?))
    }

    /// `u32` at `at`.
    fn u32(&self, at: usize) -> Result<u32, ReadError> {
        Ok(u32::from_le_bytes(self.array(at)?))
    }

    /// `i32` at `at`.
    fn i32(&self, at: usize) -> Result<i32, ReadError> {
        Ok(i32::from_le_bytes(self.array(at)?))
    }

    /// `f32` at `at`.
    fn f32(&self, at: usize) -> Result<f32, ReadError> {
        Ok(f32::from_le_bytes(self.array(at)?))
    }

    /// A pose (five `f32`) at `at`.
    fn pose(&self, at: usize) -> Result<Pose, ReadError> {
        Ok(Pose {
            position: [self.f32(at)?, self.f32(at + 4)?, self.f32(at + 8)?],
            yaw: self.f32(at + 12)?,
            pitch: self.f32(at + 16)?,
        })
    }
}

/// A `u32` field as an offset or length.
fn size(value: u32) -> Result<usize, ReadError> {
    usize::try_from(value).map_err(|_| ReadError::Malformed("size does not fit"))
}

/// Reads entity record number `at` of the table.
fn entity(
    bytes: &Bytes<'_>,
    start: usize,
    pool: usize,
    index: &ContentIndex,
) -> Result<EntityView, ReadError> {
    let kind = *KINDS
        .get(usize::from(bytes.u8(start + 4)?))
        .ok_or(ReadError::Code("entity kind"))?;
    let life = *LIVES
        .get(usize::from(bytes.u8(start + 5)?))
        .ok_or(ReadError::Code("life"))?;
    let flags = bytes.u8(start + 6)?;
    let content = usize::from(bytes.u16(start + 8)?);
    let def_id = match kind {
        botzin_game_schema::snapshot::EntityKind::Bot => index.bots.get(content),
        botzin_game_schema::snapshot::EntityKind::Projectile
        | botzin_game_schema::snapshot::EntityKind::StaticShape => index.weapons.get(content),
        botzin_game_schema::snapshot::EntityKind::Item => index.items.get(content),
    }
    .ok_or(ReadError::Code("content index"))?
    .clone();
    let mounted_weapon = match bytes.u8(start + 10)? {
        NONE => None,
        code => Some(
            index
                .weapons
                .get(usize::from(code))
                .ok_or(ReadError::Code("mounted weapon"))?
                .clone(),
        ),
    };
    let image_state = match bytes.u8(start + 11)? {
        NONE => None,
        code => Some(
            *IMAGE_STATES
                .get(usize::from(code))
                .ok_or(ReadError::Code("image state"))?,
        ),
    };
    let name_at = pool
        .checked_add(size(bytes.u32(start + 64)?)?)
        .ok_or(ReadError::Malformed("name outside the bytes"))?;
    let name_len = size(bytes.u32(start + 68)?)?;
    let name = name_at
        .checked_add(name_len)
        .and_then(|end| bytes.0.get(name_at..end))
        .ok_or(ReadError::Malformed("name outside the bytes"))?;
    let name = std::str::from_utf8(name)
        .map_err(|_| ReadError::Malformed("name is not UTF-8"))?
        .to_owned();
    Ok(EntityView {
        id: bytes.u32(start)?,
        kind,
        def_id,
        prev: bytes.pose(start + 16)?,
        curr: bytes.pose(start + 36)?,
        drone_mask: bytes.u8(start + 74)?,
        corrected: flags & FLAG_CORRECTED != 0,
        life,
        opacity: bytes.f32(start + 12)?,
        team: match bytes.u8(start + 7)? {
            0 => None,
            team => Some(team),
        },
        mounted_weapon,
        image_state,
        health: bytes.f32(start + 56)?,
        max_health: bytes.f32(start + 60)?,
        name,
        body_sequence: match bytes.u16(start + 72)? {
            NO_SEQUENCE => None,
            sequence => Some(sequence),
        },
        body_position: bytes.f32(start + 76)?,
        body_time_scale: bytes.f32(start + 80)?,
        body_blend: bytes.f32(start + 84)?,
    })
}

/// Reads a snapshot written by [`crate::write()`].
///
/// When the tail length is 0, `previous` supplies the HUD, events and cancellations.
///
/// # Errors
///
/// [`ReadError`] for a wrong magic or version, bounds that do not fit the bytes, an unknown code or key, a tail
/// that does not decode, or a skipped tail with no `previous`.
pub fn read(
    data: &[u8],
    index: &ContentIndex,
    previous: Option<&RenderSnapshot>,
) -> Result<RenderSnapshot, ReadError> {
    let bytes = Bytes(data);
    if bytes.u32(0)? != MAGIC {
        return Err(ReadError::Malformed("bad magic"));
    }
    let version = bytes.u16(4)?;
    if version != VERSION {
        return Err(ReadError::Version(version));
    }
    let count = usize::from(bytes.u16(6)?);
    let table = size(bytes.u32(24)?)?;
    let stride = size(bytes.u32(28)?)?;
    if table < HEADER_LEN || stride < ENTITY_STRIDE {
        return Err(ReadError::Malformed(
            "entity table overlaps the header or records are short",
        ));
    }
    let tail_offset = size(bytes.u32(32)?)?;
    let tail_len = size(bytes.u32(36)?)?;
    // Checked once, so no offset inside a record can overflow on a 32-bit target.
    let table_end = count
        .checked_mul(stride)
        .and_then(|len| len.checked_add(table))
        .filter(|end| *end <= data.len())
        .ok_or(ReadError::Malformed("entity table outside the bytes"))?;
    let pool = size(bytes.u32(44)?)?;
    let mut entities = Vec::with_capacity(count);
    for start in (table..table_end).step_by(stride) {
        entities.push(entity(&bytes, start, pool, index)?);
    }
    let (hud, events, cancelled_events) = if tail_len == 0 {
        let previous = previous.ok_or(ReadError::NoPrevious)?;
        (
            previous.hud.clone(),
            previous.events.clone(),
            previous.cancelled_events.clone(),
        )
    } else {
        let slice = tail_offset
            .checked_add(tail_len)
            .and_then(|end| data.get(tail_offset..end))
            .ok_or(ReadError::Malformed("tail outside the bytes"))?;
        let decoded = tail::decode(slice).ok_or(ReadError::Tail)?;
        (decoded.hud, decoded.events, decoded.cancelled_events)
    };
    let follow = bytes.i32(40)?;
    Ok(RenderSnapshot {
        schema_version: u32::from(version),
        tick: bytes.u32(8)?,
        sim_ms: bytes.u32(12)?,
        alpha: bytes.f32(16)?,
        confirmed_tick: bytes.u32(20)?,
        entities,
        camera: CameraView {
            follow: u32::try_from(follow).ok(),
        },
        hud,
        events,
        cancelled_events,
    })
}
