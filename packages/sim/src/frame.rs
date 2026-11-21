//! The frame: what the shell reads each drawn frame, in one fixed binary layout it reads in place (T-165, ADR 0024).
//!
//! The layout-v5 snapshot (`botzin-snapshot`) carries the entity table in fixed records but the HUD, the events and the
//! cancellations as a `MessagePack` tail, which the shell decodes into fresh objects once per tick. The frame keeps the
//! v5 header and entity table as they are and replaces that tail with fixed records, so the shell's reader
//! (`apps/game/src/scenes/match/sim/frame-reader.ts`) needs no decoder and allocates nothing per tick. The values are the same
//! [`RenderSnapshot`] the v5 writer gets: nothing here computes a game value.
//!
//! All integers and floats are little-endian.
//!
//! # Header ([`HEADER_LEN`] bytes)
//!
//! | Offset | Type  | Field |
//! | -----: | ----- | ----- |
//! |      0 | `u32` | magic [`MAGIC`] (`BZFR`) |
//! |      4 | `u16` | layout version ([`VERSION`]) |
//! |      6 | `u16` | flags: bit 0 ([`FLAG_TAIL`]) the tail is present; without it the HUD, events and cancellations are the previous frame's |
//! |      8 | `u32` | offset of the v5 snapshot (its tail length is always 0) |
//! |     12 | `u32` | length of the v5 snapshot |
//! |     16 | `u32` | offset of the tail |
//! |     20 | `u32` | length of the tail (0 without [`FLAG_TAIL`]) |
//! |     24 | `u32` | reserved, 0 |
//! |     28 | `u32` | reserved, 0 |
//!
//! # Tail
//!
//! The HUD block ([`HUD_LEN`] bytes), then the client records ([`CLIENT_STRIDE`] each), then the tray records
//! ([`TRAY_STRIDE`] each, **v2**), then the event records
//! ([`EVENT_STRIDE`] each), then the cancelled event ids (`u32` each), then the string pool (UTF-8, back to back).
//! String fields are `(offset, length)` pairs into the pool.
//!
//! HUD block:
//!
//! | Offset | Type      | Field |
//! | -----: | --------- | ----- |
//! |      0 | `u8`      | `phase` ([`phase_code`]) |
//! |      1 | `u8`      | `turnClient`, [`NONE_U8`] for none |
//! |      2 | `u8`      | `windSpeed` |
//! |      3 | `u8`      | `winnerTeam`, [`NONE_U8`] for none |
//! |      4 | `u32`     | `turnNum` |
//! |      8 | `u32`     | `roundNum` |
//! |     12 | `u32`     | `roundLimit` |
//! |     16 | `i32`     | `scoreLimit` |
//! |     20 | `u32`     | `clockRemainingMs`, [`NONE_U32`] for none |
//! |     24 | `f32` x 3 | `windDirection` |
//! |     36 | `f32`     | `power` |
//! |     40 | `f32`     | `maxTrajectory` |
//! |     44 | `u32`     | `ammo`, [`NONE_U32`] for none |
//! |     48 | `i32` x 2 | `teamScores` |
//! |     56 | `u16`     | client count |
//! |     58 | `u16`     | event count |
//! |     60 | `u16`     | cancelled count |
//! |     62 | `u16`     | **v2** tray count |
//!
//! Client record:
//!
//! | Offset | Type  | Field |
//! | -----: | ----- | ----- |
//! |      0 | `u8`  | `id` |
//! |      1 | `u8`  | `team` |
//! |      2 | `u8`  | `numPlayers` |
//! |      3 | `u8`  | flags: bit 0 `isAdmin`, bit 1 `connected` |
//! |      4 | `i32` | `score` |
//! |      8 | `u32` | `kills` |
//! |     12 | `i32` | `order` |
//! |     16 | `u32` | name offset in the pool |
//! |     20 | `u32` | name length |
//!
//! Tray record (**v2**, T-213: the active bot's weapon tray in slot order, `script:base/server/player.cs:1460-1495`):
//!
//! | Offset | Type  | Field |
//! | -----: | ----- | ----- |
//! |      0 | `u8`  | `mounted` (0 or 1) |
//! |      1 | `u8`  | reserved, 0 |
//! |      2 | `u16` | `ammo` |
//! |      4 | `u32` | `item` offset in the pool |
//! |      8 | `u32` | `item` length |
//!
//! Event record (the fields a kind does not have are 0):
//!
//! | Offset | Type      | Field |
//! | -----: | --------- | ----- |
//! |      0 | `u32`     | `id` |
//! |      4 | `u32`     | `tick` |
//! |      8 | `u8`      | kind ([`event_code`]) |
//! |      9 | `u8`      | `confirmed` (0 or 1) |
//! |     10 | `u8`      | `clientId` (turnStarted), `killerClient` (killed, [`NONE_U8`] for none), `speed` (windChanged), `winnerTeam` (gameOver), `feedback` (combatFeedback: 0 damage, 1 heal, 2 trap, 3 double damage, 4 health pack) |
//! |     11 | `u8`      | `kind` (damaged: 0 direct, 1 radius, 2 impact, 3 environment), `victimClient` (killed, [`NONE_U8`] for none), else 0 (T-180) |
//! |     12 | `u32`     | `botId`, `itemId` (boobyTrapExploded), or `turnNum` (turnStarted) |
//! |     16 | `u32`     | `turnTimeMs` (turnStarted), `amount` (combatFeedback) |
//! |     20 | `f32`     | `amount` (damaged) |
//! |     24 | `f32` x 3 | `position` |
//! |     36 | `f32` x 3 | `normal` (explosion) |
//! |     48 | `u32`     | string offset in the pool: `weaponId`, or `damageType` (damaged) |
//! |     52 | `u32`     | string length |

use botzin_game_schema::snapshot::{EventView, GameEvent, HudView, RenderSnapshot};
use botzin_game_schema::state::{DamageKind, TurnPhase};

/// First four bytes: `B Z F R`, read as a little-endian `u32`.
pub const MAGIC: u32 = u32::from_le_bytes(*b"BZFR");
/// The layout version this module writes.
pub const VERSION: u16 = 2;
/// Header length in bytes.
pub const HEADER_LEN: usize = 32;
/// HUD block length in bytes.
pub const HUD_LEN: usize = 64;
/// Client record length in bytes.
pub const CLIENT_STRIDE: usize = 24;
/// Tray record length in bytes.
pub const TRAY_STRIDE: usize = 12;
/// Event record length in bytes.
pub const EVENT_STRIDE: usize = 56;
/// Header flag: the tail is present.
pub const FLAG_TAIL: u16 = 1;
/// "No value" in a `u8` field.
pub const NONE_U8: u8 = 0xFF;
/// "No value" in a `u32` field.
pub const NONE_U32: u32 = u32::MAX;

/// Why a frame could not be written.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FrameError(pub &'static str);

/// Converts a length or count to the layout's integer, naming the field when it does not fit.
fn fit<T: TryFrom<usize>>(value: usize, what: &'static str) -> Result<T, FrameError> {
    T::try_from(value).map_err(|_| FrameError(what))
}

/// The byte code of a damage kind: its declaration order.
#[must_use]
pub const fn damage_kind_code(kind: DamageKind) -> u8 {
    match kind {
        DamageKind::Direct => 0,
        DamageKind::Radius => 1,
        DamageKind::Impact => 2,
        DamageKind::Environment => 3,
    }
}

/// The byte code of a turn phase: its declaration order, the order of the shell's `TURN_PHASES`.
#[must_use]
pub const fn phase_code(phase: TurnPhase) -> u8 {
    match phase {
        TurnPhase::Pending => 0,
        TurnPhase::Starting => 1,
        TurnPhase::Active => 2,
        TurnPhase::Releasing => 3,
        TurnPhase::Flying => 4,
        TurnPhase::Ending => 5,
        TurnPhase::Over => 6,
    }
}

/// The byte code of an event kind: the declaration order of [`GameEvent`], the order of the shell's `EVENT_KINDS`.
#[must_use]
pub const fn event_code(event: &GameEvent) -> u8 {
    match event {
        GameEvent::TurnStarted { .. } => 0,
        GameEvent::ClockWarning => 1,
        GameEvent::ShotFired { .. } => 2,
        GameEvent::Explosion { .. } => 3,
        GameEvent::BoobyTrapExploded { .. } => 4,
        GameEvent::WeaponEquipped { .. } => 5,
        GameEvent::Damaged { .. } => 6,
        GameEvent::Killed { .. } => 7,
        GameEvent::Spawned { .. } => 8,
        GameEvent::WindChanged { .. } => 9,
        GameEvent::GameOver { .. } => 10,
        GameEvent::GestureStarted { .. } => 11,
        GameEvent::Destroyed { .. } => 12,
        GameEvent::CombatFeedback { .. } => 13,
        GameEvent::TeleportEffect { .. } => 14,
    }
}

/// Appends a little-endian `u16`.
fn put_u16(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// Appends a little-endian `u32`.
fn put_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// Appends a little-endian `i32`.
fn put_i32(out: &mut Vec<u8>, value: i32) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// Appends a little-endian `f32`.
fn put_f32(out: &mut Vec<u8>, value: f32) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// Appends three `f32`.
fn put_vec3(out: &mut Vec<u8>, value: [f32; 3]) {
    for component in value {
        put_f32(out, component);
    }
}

/// Adds `text` to the pool and appends its `(offset, length)` pair.
fn put_text(out: &mut Vec<u8>, pool: &mut Vec<u8>, text: &str) -> Result<(), FrameError> {
    put_u32(out, fit(pool.len(), "string offset")?);
    put_u32(out, fit(text.len(), "string length")?);
    pool.extend_from_slice(text.as_bytes());

    Ok(())
}

/// Appends the HUD block.
fn put_hud(
    out: &mut Vec<u8>,
    hud: &HudView,
    events: usize,
    cancelled: usize,
) -> Result<(), FrameError> {
    out.extend_from_slice(&[
        phase_code(hud.phase),
        hud.turn_client.unwrap_or(NONE_U8),
        hud.wind_speed,
        hud.winner_team.unwrap_or(NONE_U8),
    ]);
    put_u32(out, hud.turn_num);
    put_u32(out, hud.round_num);
    put_u32(out, hud.round_limit);
    put_i32(out, hud.score_limit);
    put_u32(out, hud.clock_remaining_ms.unwrap_or(NONE_U32));
    put_vec3(out, hud.wind_direction);
    put_f32(out, hud.power);
    put_f32(out, hud.max_trajectory);
    put_u32(out, hud.ammo.map_or(NONE_U32, u32::from));
    put_i32(out, hud.team_scores[0]);
    put_i32(out, hud.team_scores[1]);
    put_u16(out, fit(hud.clients.len(), "client count")?);
    put_u16(out, fit(events, "event count")?);
    put_u16(out, fit(cancelled, "cancelled count")?);
    put_u16(out, fit(hud.tray.len(), "tray count")?);

    Ok(())
}

/// Appends one event record.
pub(crate) fn put_event(
    out: &mut Vec<u8>,
    pool: &mut Vec<u8>,
    view: &EventView,
) -> Result<(), FrameError> {
    let mut small = 0_u8;
    let mut first = 0_u32;
    let mut second = 0_u32;
    let mut amount = 0.0_f32;
    let mut position = [0.0_f32; 3];
    let mut normal = [0.0_f32; 3];
    let mut extra = 0_u8;
    let mut text = "";

    match &view.event {
        GameEvent::TurnStarted {
            turn_num,
            turn_time_ms,
            client_id,
        } => {
            small = *client_id;
            first = *turn_num;
            second = *turn_time_ms;
        }
        GameEvent::TeleportEffect { position: at } => position = *at,
        GameEvent::ClockWarning => {}
        GameEvent::ShotFired { bot_id, weapon_id }
        | GameEvent::WeaponEquipped { bot_id, weapon_id } => {
            first = *bot_id;
            text = weapon_id;
        }
        GameEvent::Explosion {
            normal: hit_normal,
            position: at,
            weapon_id,
        } => {
            normal = *hit_normal;
            position = *at;
            text = weapon_id;
        }
        GameEvent::BoobyTrapExploded {
            item_id,
            position: at,
        } => {
            first = *item_id;
            position = *at;
        }
        GameEvent::Damaged {
            bot_id,
            amount: applied,
            damage_type,
            damage_kind,
        } => {
            first = *bot_id;
            amount = *applied;
            text = damage_type;
            extra = damage_kind_code(*damage_kind);
        }
        GameEvent::Killed {
            bot_id,
            killer_client,
            victim_client,
        } => {
            first = *bot_id;
            small = killer_client.unwrap_or(NONE_U8);
            extra = victim_client.unwrap_or(NONE_U8);
        }
        GameEvent::Spawned {
            bot_id,
            position: at,
        }
        | GameEvent::Destroyed {
            bot_id,
            position: at,
        } => {
            first = *bot_id;
            position = *at;
        }
        GameEvent::CombatFeedback {
            bot_id,
            position: at,
            feedback,
            amount: displayed,
        } => (first, second, position, small) = (*bot_id, *displayed, *at, *feedback as u8),
        GameEvent::WindChanged { speed } => small = *speed,
        GameEvent::GameOver { winner_team } => small = *winner_team,
        GameEvent::GestureStarted { bot_id, number } => {
            first = *bot_id;
            small = *number;
        }
    }

    put_u32(out, view.id);
    put_u32(out, view.tick);
    out.extend_from_slice(&[
        event_code(&view.event),
        u8::from(view.confirmed),
        small,
        extra,
    ]);
    put_u32(out, first);
    put_u32(out, second);
    put_f32(out, amount);
    put_vec3(out, position);
    put_vec3(out, normal);
    put_text(out, pool, text)
}

/// Rewrites `out` as the frame of `snapshot`: the header, the v5 bytes `head` (written with a skipped tail), and, when
/// `with_tail`, the tail of `snapshot`'s HUD, events and cancellations. `out` and `pool` keep their capacity, so after
/// the first frames the bytes stay at one address and nothing is allocated.
///
/// # Errors
/// A count or length that does not fit its field.
pub fn write_frame(
    out: &mut Vec<u8>,
    pool: &mut Vec<u8>,
    head: &[u8],
    snapshot: &RenderSnapshot,
    with_tail: bool,
) -> Result<(), FrameError> {
    out.clear();
    pool.clear();

    let tail_offset = HEADER_LEN + head.len();

    put_u32(out, MAGIC);
    put_u16(out, VERSION);
    put_u16(out, if with_tail { FLAG_TAIL } else { 0 });
    put_u32(out, fit(HEADER_LEN, "snapshot offset")?);
    put_u32(out, fit(head.len(), "snapshot length")?);
    put_u32(out, fit(tail_offset, "tail offset")?);
    // The tail length, patched below once it is known.
    put_u32(out, 0);
    put_u32(out, 0);
    put_u32(out, 0);
    out.extend_from_slice(head);

    if !with_tail {
        return Ok(());
    }

    let hud = &snapshot.hud;

    put_hud(
        out,
        hud,
        snapshot.events.len(),
        snapshot.cancelled_events.len(),
    )?;

    for client in &hud.clients {
        out.extend_from_slice(&[
            client.id,
            client.team,
            client.num_players,
            u8::from(client.is_admin) | (u8::from(client.connected) << 1),
        ]);
        put_i32(out, client.score);
        put_u32(out, client.kills);
        put_i32(out, client.order);
        put_text(out, pool, &client.name)?;
    }

    for tray in &hud.tray {
        out.extend_from_slice(&[u8::from(tray.mounted), 0]);
        put_u16(out, tray.ammo);
        put_text(out, pool, &tray.item)?;
    }

    for event in &snapshot.events {
        put_event(out, pool, event)?;
    }

    for id in &snapshot.cancelled_events {
        put_u32(out, *id);
    }

    out.extend_from_slice(pool);

    let length: u32 = fit(out.len() - tail_offset, "tail length")?;

    if let Some(slot) = out.get_mut(20..24) {
        slot.copy_from_slice(&length.to_le_bytes());
    }

    Ok(())
}
