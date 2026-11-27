//! Oracle tests for T-050 (native and WebAssembly): the writer and the reference reader round-trip
//! `fixtures/snapshot.mvp.json`, the bytes match the pinned layout, and bad input is rejected.

use botzin_game_schema::snapshot::RenderSnapshot;
use botzin_game_schema::state::ImageStateName;

use crate::ffi;
use crate::layout::{ENTITY_STRIDE, HEADER_LEN, IMAGE_STATES, MAGIC, NONE, VERSION};
use crate::{ContentIndex, ReadError, TailMode, WriteError, read, write};

/// MVP content fixture (only its `bots` and `weapons` keys matter here).
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");
/// MVP snapshot fixture.
const SNAPSHOT: &str = include_str!("../../game-schema/fixtures/snapshot.mvp.json");

/// The fixture's content index.
fn index() -> ContentIndex {
    ContentIndex::from_content_json(CONTENT).unwrap()
}

/// The fixture snapshot.
fn snapshot() -> RenderSnapshot {
    serde_json::from_str(SNAPSHOT).unwrap()
}

/// `u32` at `at`.
fn u32_at(bytes: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap())
}

/// The fixture survives write then read: every field equal, floats exactly as `f32`.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn fixture_round_trips() {
    let original = snapshot();
    let bytes = write(&original, &index(), TailMode::Include).unwrap();
    assert_eq!(read(&bytes, &index(), None), Ok(original));
}

/// The bytes follow ADR 0011's header and entity table, with the v2 weapon and image-state bytes, the v3 health floats the v4 name pool the v5 body action thread and the v6 tray in the tail.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn layout_is_pinned() {
    let bytes = write(&snapshot(), &index(), TailMode::Include).unwrap();
    assert_eq!(&bytes[0..4], b"BZSN");
    assert_eq!(u32_at(&bytes, 0), MAGIC);
    assert_eq!(u16::from_le_bytes([bytes[4], bytes[5]]), VERSION);
    assert_eq!(u16::from_le_bytes([bytes[6], bytes[7]]), 3, "entity count");
    assert_eq!(u32_at(&bytes, 8), 1500, "tick");
    assert_eq!(u32_at(&bytes, 12), 48000, "simMs");
    assert_eq!(f32::from_le_bytes(bytes[16..20].try_into().unwrap()), 0.4);
    assert_eq!(u32_at(&bytes, 20), 1497, "confirmedTick");
    assert_eq!(u32_at(&bytes, 24), 48, "table offset");
    assert_eq!(u32_at(&bytes, 28), 88, "stride");
    let names = "Player (1)".len() + "Player.1 (1)".len();
    assert_eq!(
        u32_at(&bytes, 32) as usize,
        48 + 3 * 88 + names,
        "tail offset follows the name pool"
    );
    assert_eq!(
        u32_at(&bytes, 36) as usize,
        bytes.len() - (HEADER_LEN + 3 * ENTITY_STRIDE + names),
        "tail runs to the end"
    );
    assert_eq!(u32_at(&bytes, 40), 3, "camera.follow");
    assert_eq!(
        u32_at(&bytes, 44) as usize,
        HEADER_LEN + 3 * ENTITY_STRIDE,
        "name pool offset"
    );
    // Entity 1: a bot (kind 0), alive (0), not corrected, team 1, Bot01Shape (index 0),
    // mounted SingleCannon (index 22 in the full sorted registry with flak children), image `reload`.
    let bot = &bytes[HEADER_LEN..HEADER_LEN + ENTITY_STRIDE];
    assert_eq!(u32_at(bot, 0), 1);
    assert_eq!(bot[4..8], [0, 0, 0, 1]);
    assert_eq!(u16::from_le_bytes([bot[8], bot[9]]), 0);
    assert_eq!(bot[10], 22, "mounted weapon");
    assert_eq!(
        usize::from(bot[11]),
        IMAGE_STATES
            .iter()
            .position(|s| *s == ImageStateName::Reload)
            .unwrap()
    );
    assert_eq!(
        f32::from_le_bytes(bot[12..16].try_into().unwrap()),
        1.0,
        "opacity"
    );
    assert_eq!(
        f32::from_le_bytes(bot[16..20].try_into().unwrap()),
        -46.2,
        "prev x"
    );
    assert_eq!(
        f32::from_le_bytes(bot[56..60].try_into().unwrap()),
        60.0,
        "health"
    );
    assert_eq!(
        f32::from_le_bytes(bot[60..64].try_into().unwrap()),
        100.0,
        "maxHealth"
    );
    assert_eq!(bot[74], 3, "repair and shield drone slots");
    // v5: the bot's body action thread: sequence 2, position 0.25, time scale 1, blend 0.5.
    assert_eq!(u16::from_le_bytes([bot[72], bot[73]]), 2, "bodySequence");
    assert_eq!(f32::from_le_bytes(bot[76..80].try_into().unwrap()), 0.25);
    assert_eq!(f32::from_le_bytes(bot[80..84].try_into().unwrap()), 1.0);
    assert_eq!(f32::from_le_bytes(bot[84..88].try_into().unwrap()), 0.5);
    // Entity 3: a projectile (kind 1), corrected (flag bit 0), no team, no mounted weapon, no image state.
    let shot = &bytes[HEADER_LEN + 2 * ENTITY_STRIDE..HEADER_LEN + 3 * ENTITY_STRIDE];
    assert_eq!(shot[4..8], [1, 0, 1, 0]);
    assert_eq!(u16::from_le_bytes([shot[8], shot[9]]), 22, "SingleCannon");
    assert_eq!(shot[10..12], [NONE, NONE]);
    assert_eq!(shot[56..64], [0; 8], "a projectile has no health");
    assert_eq!(u32_at(shot, 68), 0, "a projectile has no name");
    assert_eq!(
        shot[72..74],
        [0xFF, 0xFF],
        "a projectile has no body sequence"
    );
    // v4: the bots' names are (offset, length) pairs into the pool, which holds the UTF-8 bytes back to back.
    let pool = u32_at(&bytes, 44) as usize;
    assert_eq!(u32_at(bot, 64), 0, "first name at the pool start");
    assert_eq!(u32_at(bot, 68), 10, "`Player (1)` is 10 bytes");
    let second = &bytes[HEADER_LEN + ENTITY_STRIDE..HEADER_LEN + 2 * ENTITY_STRIDE];
    assert_eq!(u32_at(second, 64), 10, "second name after the first");
    assert_eq!(u32_at(second, 68), 12, "`Player.1 (1)` is 12 bytes");
    assert_eq!(&bytes[pool..pool + 22], b"Player (1)Player.1 (1)");
}

/// A skipped tail has length 0; the reader takes the HUD, events and cancellations from the previous snapshot.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn skipped_tail_reuses_the_previous_snapshot() {
    let original = snapshot();
    let bytes = write(&original, &index(), TailMode::Skip).unwrap();
    assert_eq!(u32_at(&bytes, 36), 0, "tail length");
    assert_eq!(bytes.len(), HEADER_LEN + 3 * ENTITY_STRIDE + 22);
    assert_eq!(read(&bytes, &index(), None), Err(ReadError::NoPrevious));
    assert_eq!(read(&bytes, &index(), Some(&original)), Ok(original));
}

/// Rollback fixtures: no camera target and an unarmed bot with no image state survive the round trip.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn optional_fields_round_trip() {
    let mut changed = snapshot();
    changed.camera.follow = None;
    changed.entities.truncate(2);
    changed.entities[0].mounted_weapon = None;
    changed.entities[0].image_state = None;
    changed.entities[1].image_state = Some(ImageStateName::DryFire);
    changed.cancelled_events.clear();
    changed.events.clear();
    let bytes = write(&changed, &index(), TailMode::Include).unwrap();
    assert_eq!(read(&bytes, &index(), None), Ok(changed));
}

/// The writer refuses what the layout cannot hold.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn writer_rejects_unrepresentable_snapshots() {
    let mut old = snapshot();
    old.schema_version = 1;
    assert_eq!(
        write(&old, &index(), TailMode::Include),
        Err(WriteError::Version(1))
    );
    let mut unknown = snapshot();
    unknown.entities[0].def_id = "Nope".to_owned();
    assert_eq!(
        write(&unknown, &index(), TailMode::Include),
        Err(WriteError::UnknownKey("Nope".to_owned()))
    );
    let mut weapon = snapshot();
    weapon.entities[0].mounted_weapon = Some("Nope".to_owned());
    assert_eq!(
        write(&weapon, &index(), TailMode::Include),
        Err(WriteError::UnknownKey("Nope".to_owned()))
    );
    let mut team = snapshot();
    team.entities[0].team = Some(0);
    assert_eq!(
        write(&team, &index(), TailMode::Include),
        Err(WriteError::Team(1))
    );
}

/// The reader refuses bytes that are not a v4 snapshot, however they are damaged.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn reader_rejects_damaged_bytes() {
    let good = write(&snapshot(), &index(), TailMode::Include).unwrap();
    let mut magic = good.clone();
    magic[0] ^= 1;
    assert!(matches!(
        read(&magic, &index(), None),
        Err(ReadError::Malformed(_))
    ));
    let mut version = good.clone();
    version[4] = 1;
    assert_eq!(read(&version, &index(), None), Err(ReadError::Version(1)));
    version[4] = 3;
    assert_eq!(read(&version, &index(), None), Err(ReadError::Version(3)));
    let mut code = good.clone();
    code[HEADER_LEN + 5] = 9;
    assert_eq!(read(&code, &index(), None), Err(ReadError::Code("life")));
    let mut weapon = good.clone();
    weapon[HEADER_LEN + 10] = 200;
    assert_eq!(
        read(&weapon, &index(), None),
        Err(ReadError::Code("mounted weapon"))
    );
    let mut state = good.clone();
    state[HEADER_LEN + 11] = 100;
    assert_eq!(
        read(&state, &index(), None),
        Err(ReadError::Code("image state"))
    );
    let mut huge = good.clone();
    huge[24..28].copy_from_slice(&u32::MAX.to_le_bytes());
    assert!(read(&huge, &index(), None).is_err());
    for cut in [0, 10, HEADER_LEN, HEADER_LEN + 100, good.len() - 1] {
        assert!(read(&good[..cut], &index(), None).is_err(), "cut at {cut}");
    }
    let mut tail = good;
    let last = tail.len() - 1;
    tail[last] ^= 0xC1;
    tail[last - 1] ^= 0xC1;
    assert_eq!(read(&tail, &index(), None), Err(ReadError::Tail));
}

/// The C-ABI entry point reports each failure with its code and succeeds on the fixture.
#[cfg_attr(not(target_arch = "wasm32"), test)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn json_encoder_reports_codes() {
    let ok = ffi::encode(CONTENT.as_bytes(), SNAPSHOT.as_bytes(), TailMode::Include);
    assert_eq!(ok.error, 0);
    assert_eq!(
        ok.bytes,
        write(&snapshot(), &index(), TailMode::Include).unwrap()
    );
    assert_eq!(
        ffi::encode(b"{", SNAPSHOT.as_bytes(), TailMode::Include).error,
        1
    );
    assert_eq!(
        ffi::encode(CONTENT.as_bytes(), b"{}", TailMode::Include).error,
        2
    );
    let v1 = SNAPSHOT.replace("\"schemaVersion\": 6", "\"schemaVersion\": 1");
    assert_eq!(
        ffi::encode(CONTENT.as_bytes(), v1.as_bytes(), TailMode::Include).error,
        3
    );
    let unknown = SNAPSHOT.replacen("Bot01Shape", "Nope", 1);
    assert_eq!(
        ffi::encode(CONTENT.as_bytes(), unknown.as_bytes(), TailMode::Include).error,
        4
    );
}
