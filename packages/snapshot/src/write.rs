//! The writer: a [`RenderSnapshot`] to the byte layout of [`crate::layout`].

use botzin_game_schema::snapshot::{EntityKind, EntityView, Pose, RenderSnapshot};

use crate::error::WriteError;
use crate::index::ContentIndex;
use crate::layout::{
    ENTITY_STRIDE, FLAG_CORRECTED, HEADER_LEN, IMAGE_STATES, KINDS, LIVES, MAGIC, NO_SEQUENCE,
    NONE, VERSION, code_of,
};
use crate::tail::{self, TailRef};

/// Whether the snapshot carries the `MessagePack` tail.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TailMode {
    /// Write the tail.
    Include,
    /// Write a tail length of 0: the HUD, events and cancellations are unchanged since the previous snapshot.
    Skip,
}

/// Appends a little-endian `u32`.
fn put_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// Appends a little-endian `f32`.
fn put_f32(out: &mut Vec<u8>, value: f32) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// Appends a pose as five `f32`.
fn put_pose(out: &mut Vec<u8>, pose: &Pose) {
    for value in pose.position {
        put_f32(out, value);
    }
    put_f32(out, pose.yaw);
    put_f32(out, pose.pitch);
}

/// Converts a length or count to the layout's integer, naming the field when it does not fit.
fn fit<T: TryFrom<usize>>(value: usize, what: &'static str) -> Result<T, WriteError> {
    T::try_from(value).map_err(|_| WriteError::Limit(what))
}

/// Appends one 64-byte entity record.
fn put_entity(
    out: &mut Vec<u8>,
    pool: &mut Vec<u8>,
    entity: &EntityView,
    index: &ContentIndex,
) -> Result<(), WriteError> {
    let content = match entity.kind {
        EntityKind::Bot => index.bot(&entity.def_id),
        EntityKind::Projectile | EntityKind::StaticShape => index.weapon(&entity.def_id),
        EntityKind::Item => index.item(&entity.def_id),
    }
    .ok_or_else(|| WriteError::UnknownKey(entity.def_id.clone()))?;
    let weapon = match &entity.mounted_weapon {
        None => NONE,
        Some(key) => {
            let at = index
                .weapon(key)
                .ok_or_else(|| WriteError::UnknownKey(key.clone()))?;
            // 0xFF is `NONE`, so only 255 weapons are addressable.
            u8::try_from(at)
                .ok()
                .filter(|code| *code != NONE)
                .ok_or(WriteError::Limit("weapon count"))?
        }
    };
    let team = match entity.team {
        None => 0,
        Some(0) => return Err(WriteError::Team(entity.id)),
        Some(team) => team,
    };
    let start = out.len();
    put_u32(out, entity.id);
    out.push(code_of(&KINDS, &entity.kind).unwrap_or(NONE));
    out.push(code_of(&LIVES, &entity.life).unwrap_or(NONE));
    out.push(if entity.corrected { FLAG_CORRECTED } else { 0 });
    out.push(team);
    out.extend_from_slice(&fit::<u16>(content, "content index")?.to_le_bytes());
    out.push(weapon);
    out.push(
        entity
            .image_state
            .and_then(|state| code_of(&IMAGE_STATES, &state))
            .unwrap_or(NONE),
    );
    put_f32(out, entity.opacity);
    put_pose(out, &entity.prev);
    put_pose(out, &entity.curr);
    put_f32(out, entity.health);
    put_f32(out, entity.max_health);
    put_u32(out, fit(pool.len(), "name pool offset")?);
    put_u32(out, fit(entity.name.len(), "name length")?);
    pool.extend_from_slice(entity.name.as_bytes());
    let body = match entity.body_sequence {
        None => NO_SEQUENCE,
        Some(sequence) if sequence != NO_SEQUENCE => sequence,
        Some(_) => return Err(WriteError::Limit("body sequence")),
    };
    out.extend_from_slice(&body.to_le_bytes());
    out.push(entity.drone_mask);
    out.push(0);
    put_f32(out, entity.body_position);
    put_f32(out, entity.body_time_scale);
    put_f32(out, entity.body_blend);
    debug_assert_eq!(out.len() - start, ENTITY_STRIDE, "entity record size");
    Ok(())
}

/// Writes `snapshot` in the v5 byte layout.
///
/// `index` must be built from the content pack the snapshot draws. With [`TailMode::Skip`] the HUD, events and
/// cancellations are left out (tail length 0) and the reader takes them from the previous snapshot.
///
/// # Errors
///
/// [`WriteError`] when the version is not 5, a key is not in `index`, a count exceeds the layout's integer
/// fields, a team is 0, or the tail does not encode.
pub fn write(
    snapshot: &RenderSnapshot,
    index: &ContentIndex,
    tail_mode: TailMode,
) -> Result<Vec<u8>, WriteError> {
    if snapshot.schema_version != u32::from(VERSION) {
        return Err(WriteError::Version(snapshot.schema_version));
    }
    let count: u16 = fit(snapshot.entities.len(), "entity count")?;
    let follow = match snapshot.camera.follow {
        None => -1,
        Some(id) => i32::try_from(id).map_err(|_| WriteError::Limit("camera.follow"))?,
    };
    let tail = match tail_mode {
        TailMode::Skip => Vec::new(),
        TailMode::Include => tail::encode(&TailRef {
            hud: &snapshot.hud,
            events: &snapshot.events,
            cancelled_events: &snapshot.cancelled_events,
        })
        .ok_or(WriteError::Tail)?,
    };
    let table_len = snapshot.entities.len() * ENTITY_STRIDE;
    let pool_offset = HEADER_LEN + table_len;
    let mut table = Vec::with_capacity(table_len);
    let mut pool = Vec::new();

    for entity in &snapshot.entities {
        put_entity(&mut table, &mut pool, entity, index)?;
    }
    let tail_offset = pool_offset + pool.len();
    let mut out = Vec::with_capacity(tail_offset + tail.len());
    put_u32(&mut out, MAGIC);
    out.extend_from_slice(&VERSION.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    put_u32(&mut out, snapshot.tick);
    put_u32(&mut out, snapshot.sim_ms);
    put_f32(&mut out, snapshot.alpha);
    put_u32(&mut out, snapshot.confirmed_tick);
    put_u32(&mut out, fit(HEADER_LEN, "entity table offset")?);
    put_u32(&mut out, fit(ENTITY_STRIDE, "entity stride")?);
    put_u32(&mut out, fit(tail_offset, "tail offset")?);
    put_u32(&mut out, fit(tail.len(), "tail length")?);
    out.extend_from_slice(&follow.to_le_bytes());
    put_u32(&mut out, fit(pool_offset, "name pool offset")?);
    out.extend_from_slice(&table);
    out.extend_from_slice(&pool);
    out.extend_from_slice(&tail);
    Ok(out)
}
