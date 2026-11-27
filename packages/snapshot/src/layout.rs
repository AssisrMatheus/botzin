//! The byte layout of ADR 0011, "Byte layout v1", extended to v2, v3, v4, v5 and v6.
//!
//! All integers and floats are little-endian. The snapshot is a memory layout the shell reads in place, not a
//! network message (ADR 0009 Decision 1).
//!
//! # Header (48 bytes)
//!
//! | Offset | Type  | Field |
//! | -----: | ----- | ----- |
//! |      0 | `u32` | magic [`MAGIC`] (`BZSN`) |
//! |      4 | `u16` | `schemaVersion` ([`VERSION`]) |
//! |      6 | `u16` | entity count |
//! |      8 | `u32` | `tick` |
//! |     12 | `u32` | `simMs` |
//! |     16 | `f32` | `alpha` |
//! |     20 | `u32` | `confirmedTick` |
//! |     24 | `u32` | entity table offset |
//! |     28 | `u32` | entity stride ([`ENTITY_STRIDE`]) |
//! |     32 | `u32` | tail offset |
//! |     36 | `u32` | tail length (0: unchanged since the previous snapshot) |
//! |     40 | `i32` | `camera.follow` (-1 for none) |
//! |     44 | `u32` | **v4** offset of the name pool (the bytes just after the entity table) |
//!
//! # Entity record (88 bytes)
//!
//! | Offset | Type      | Field |
//! | -----: | --------- | ----- |
//! |      0 | `u32`     | `id` |
//! |      4 | `u8`      | `kind` (0 bot, 1 projectile, 2 field item) |
//! |      5 | `u8`      | `life` (0 alive, 1 dead, 2 destroyed, 3 parked) |
//! |      6 | `u8`      | flags (bit 0 `corrected`) |
//! |      7 | `u8`      | `team` (0 none) |
//! |      8 | `u16`     | content index: position of `defId` in the sorted keys of `bots`, `weapons` or `fieldItems.defs` |
//! |     10 | `u8`      | **v2** mounted weapon: position in the sorted `weapons` keys, [`NONE`] for none |
//! |     11 | `u8`      | **v2** image state ([`IMAGE_STATES`] position), [`NONE`] for none |
//! |     12 | `f32`     | `opacity` |
//! |     16 | `f32` x 5 | `prev`: position x, y, z, yaw, pitch |
//! |     36 | `f32` x 5 | `curr`: position x, y, z, yaw, pitch |
//! |     56 | `f32`     | **v3** `health`: remaining health of a bot (`maxDamage - damage`), 0 for a projectile |
//! |     60 | `f32`     | **v3** `maxHealth`: the bot definition's `maxDamage`, 0 for a projectile |
//! |     64 | `u32`     | **v4** `nameOffset`: byte offset of the entity's name inside the name pool |
//! |     68 | `u32`     | **v4** `nameLength`: its length in bytes (0: no name, a projectile) |
//! |     72 | `u16`     | **v5** `bodySequence`: the shape sequence of the bot's action thread, [`NO_SEQUENCE`] for none |
//! |     74 | `u8`      | drone mask (bit 0 repair, bit 1 shield); older frames write 0 |
//! |     75 | `u8`      | reserved, 0 |
//! |     76 | `f32`     | **v5** `bodyPosition`: the thread's position, 0 to 1 |
//! |     80 | `f32`     | **v5** `bodyTimeScale`: the thread's signed time scale |
//! |     84 | `f32`     | **v5** `bodyBlend`: transition progress, 1 when none runs |
//!
//! v1 left the `u16` at offset 10 reserved; v2 splits it into two bytes so the record keeps its 56 bytes and
//! every v1 field keeps its offset. A `u8` weapon position limits the content to 255 weapons, far above the
//! original's (`research/game-rules.md`); the writer rejects more.
//!
//! v3 appends the two health floats at the end of the record: no v1 or v2 offset moves, both `f32` stay
//! 4-byte aligned, and the stride grows from 56 to 64 (a table of a few dozen entities is still a few KB read once
//! per frame). Health is discrete per tick like the other per-entity codes, so the renderer reads it from `curr`.
//!
//! v4 appends the shape name (T-114, the text of the nameplate): an `(offset, length)` pair at the end of the
//! record into a **name pool**, the UTF-8 bytes of every name back to back, which sits between the entity table and
//! the tail (header offset 44 holds its start, the tail offset follows its end). No earlier offset moves, the
//! stride grows from 64 to 72, and the name does not live in the tail because the tail may be skipped as unchanged
//! while the entity list changes (a respawned bot keeps its name, a new bot brings its own).
//!
//! v5 appends the body action thread (T-149): sequence, position, time scale and blend, 16 bytes, so the stride grows from
//! 72 to 88; the name pool moves with the end of the table.
//!
//! v6 changes no byte of the header or the entity table (T-213): the tail's `hud` gains `tray`, the controlled bot's weapon tray
//! (`{mounted, item, ammo}` per tray, in slot order), so the version moves and a v5 reader refuses a v6 snapshot.
//!
//! # Tail
//!
//! The `MessagePack` encoding (`botzin-codec-rs`) of `{hud, events, cancelledEvents}` with the JSON form's field
//! names, at the tail offset. A length of 0 means "unchanged since the previous snapshot".

use botzin_game_schema::snapshot::EntityKind;
use botzin_game_schema::state::{ImageStateName, Life};

/// First four bytes: `B Z S N`, read as a little-endian `u32`.
pub const MAGIC: u32 = 0x4E53_5A42;
/// Layout and schema version this crate writes and reads.
pub const VERSION: u16 = 6;
/// Header length in bytes.
pub const HEADER_LEN: usize = 48;
/// Entity record length in bytes.
pub const ENTITY_STRIDE: usize = 88;
/// "No value" for the `u8` mounted-weapon and image-state fields.
pub const NONE: u8 = 0xFF;
/// "No value" for the `u16` body sequence.
pub const NO_SEQUENCE: u16 = 0xFFFF;
/// Entity flag: a rollback moved this entity this frame.
pub const FLAG_CORRECTED: u8 = 1;

/// Entity kinds in code order.
pub const KINDS: [EntityKind; 4] = [
    EntityKind::Bot,
    EntityKind::Projectile,
    EntityKind::Item,
    EntityKind::StaticShape,
];
/// Life states in code order.
pub const LIVES: [Life; 4] = [Life::Alive, Life::Dead, Life::Destroyed, Life::Parked];
/// Image states in code order (the declaration order of [`ImageStateName`]).
pub const IMAGE_STATES: [ImageStateName; 10] = [
    ImageStateName::Preactivate,
    ImageStateName::Activate,
    ImageStateName::Ready,
    ImageStateName::Power,
    ImageStateName::StartFire,
    ImageStateName::Fire,
    ImageStateName::Reload,
    ImageStateName::NoAmmo,
    ImageStateName::DryFire,
    ImageStateName::Moving,
];

/// Position of `value` in `table` as a byte code.
pub fn code_of<T: PartialEq>(table: &[T], value: &T) -> Option<u8> {
    table
        .iter()
        .position(|entry| entry == value)
        .and_then(|at| u8::try_from(at).ok())
}
