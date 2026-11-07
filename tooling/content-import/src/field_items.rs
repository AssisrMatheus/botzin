//! Field items: `respawnItems` and `getItemSpawnPoint` of `base/server/game.cs`, the `ItemData` datablocks and
//! pickup functions of `base/server/item.cs`, and the object box of the shape (T-145).

use std::collections::BTreeMap;

use botzin_game_schema::content::{
    BoobyTrapRules, FieldItemDef, FieldItemEffect, FieldItemOdds, FieldItemPhysics, FieldItems,
};

use crate::Importer;
use crate::block::{Datablocks, parse};
use crate::convert::{int, to_f32};
use crate::error::ImportError;

/// `base/server/game.cs`.
const GAME: &str = "base/server/game.cs";
/// `base/server/item.cs`.
const ITEM: &str = "base/server/item.cs";
/// `base/server/player.cs`.
const PLAYER: &str = "base/server/player.cs";

/// The items `respawnItems` can create, with the engine call each one's `onPickup` makes.
const KINDS: [(&str, FieldItemEffect); 3] = [
    ("BoobyTrap", FieldItemEffect::BoobyTrap),
    ("DoubleDamage", FieldItemEffect::DoubleDamage),
    ("HealthPack", FieldItemEffect::HealthPack),
];

/// `Item::mGravity`, `ItemData::drag`, `sAtRestVelocity` and `csmAtRestTimer` of stock `item.cc` (`vendor/tge14`).
const PHYSICS_WHY: &str = "HYPOTHESIS (T-145): stock Item constants (item.cc:32 mGravity -20, ItemData ctor drag 0.5, item.cc:25 sAtRestVelocity 0.15, item.cc:40 csmAtRestTimer 64); the shipped engine's Item::updatePos is not decompiled";
/// How the object box is read.
const BOX_WHY: &str = "the TSShape bounds of the item shape: words 29..=34 of the DTS v24 file itempack_g2.dts (work/assets/data/shapes/scene), the box ShapeBase::onAdd gives the Item";

/// Offset of the bounds (`min`, then `max`) in the 32-bit words of a DTS version 24 file: after the three file
/// header words, the 21 count words, the radius, the tube radius and the centre.
const BOUNDS_WORD: usize = 29;

/// The DTS bounding box (`min`, `max`) of `bytes`.
fn dts_bounds(bytes: &[u8]) -> Result<([f32; 3], [f32; 3]), ImportError> {
    let bad = |what: &str| ImportError::Inconsistent(format!("itempack_g2.dts: {what}"));
    let word = |index: usize| -> Result<u32, ImportError> {
        let at = index * 4;
        let chunk: [u8; 4] = bytes
            .get(at..at + 4)
            .and_then(|slice| slice.try_into().ok())
            .ok_or_else(|| bad("too short"))?;
        Ok(u32::from_le_bytes(chunk))
    };
    if word(0)? != 24 {
        return Err(bad("not DTS version 24"));
    }
    let float = |index: usize| -> Result<f32, ImportError> { Ok(f32::from_bits(word(index)?)) };
    let min = [
        float(BOUNDS_WORD)?,
        float(BOUNDS_WORD + 1)?,
        float(BOUNDS_WORD + 2)?,
    ];
    let max = [
        float(BOUNDS_WORD + 3)?,
        float(BOUNDS_WORD + 4)?,
        float(BOUNDS_WORD + 5)?,
    ];
    if !min.iter().zip(&max).all(|(low, high)| low < high) {
        return Err(bad("bounds are not a box"));
    }
    Ok((min, max))
}

/// The `ItemData` datablocks of the three kinds, with each one's `onPickup` function and the shared shape box.
fn defs(imp: &mut Importer<'_>) -> Result<BTreeMap<String, FieldItemDef>, ImportError> {
    let blocks = Datablocks::new(parse(ITEM, imp.sources.text(ITEM)?)?);
    let (box_min, box_max) = dts_bounds(&imp.sources.item_shape)?;
    let mut defs = BTreeMap::new();
    for (name, effect) in KINDS {
        let block = blocks.find("ItemData", name)?;
        let base = format!("/fieldItems/defs/{name}");
        let shape = block.text("shapeFile")?;
        if !shape.value.ends_with("/itempack_g2.dts") {
            return Err(ImportError::Inconsistent(format!(
                "{name} uses {}, not the shape whose box was read",
                shape.value
            )));
        }
        let elasticity = block.number("elasticity")?;
        let friction = block.number("friction")?;
        imp.record(&format!("{base}/shapePath"), &shape);
        imp.record(&format!("{base}/elasticity"), &elasticity);
        imp.record(&format!("{base}/friction"), &friction);
        let function = imp.function(ITEM, &format!("{name}::onPickup"))?;
        imp.record_line(&format!("{base}/effect"), ITEM, function.line());
        imp.record_constant(&format!("{base}/boxMin"), BOX_WHY);
        imp.record_constant(&format!("{base}/boxMax"), BOX_WHY);
        let _previous = defs.insert(
            name.to_owned(),
            FieldItemDef {
                effect,
                shape_path: shape.value,
                elasticity: to_f32(elasticity.value),
                friction: to_f32(friction.value),
                box_min,
                box_max,
            },
        );
    }
    Ok(defs)
}

/// Reads the field items.
///
/// # Errors
///
/// If a value is not where the original keeps it.
pub fn field_items(imp: &mut Importer<'_>) -> Result<FieldItems, ImportError> {
    let max_items = imp.number(
        "/fieldItems/maxItems",
        imp.file(GAME)?.after("\n$Game::MaxItems = ")?,
    )?;
    let point = imp.function(GAME, "getItemSpawnPoint")?;
    let retries = imp.number("/fieldItems/spawnRetries", point.after("%retries < ")?)?;
    let offset = imp.number(
        "/fieldItems/spawnOffset",
        point.after("getTerrainLevel(%spawn.position, %spawn.Radius, \"")?,
    )?;
    let respawn = imp.function(GAME, "respawnItems")?;
    let mut odds = Vec::new();
    for index in 0..KINDS.len() {
        let name = imp.quoted(
            &format!("/fieldItems/odds/{index}/item"),
            respawn.after(&format!("%itemTypes[\"{index}\"] = "))?,
        )?;
        let probability = imp.number(
            &format!("/fieldItems/odds/{index}/probability"),
            respawn.after(&format!("%itemProb[\"{index}\"] = "))?,
        )?;
        odds.push(FieldItemOdds {
            item: name.value,
            probability: to_f32(probability.value),
        });
    }
    let pack = imp.function(ITEM, "HealthPack::onPickup")?;
    let repair = imp.number(
        "/fieldItems/healthPackRepair",
        pack.after("%user.applyRepair(\"")?,
    )?;
    let booby = imp.function(ITEM, "BoobyTrap::onPickup")?;
    let call = booby.after("radiusDamage(%obj, %obj.getTransform(), \"")?;
    let radius = imp.number("/fieldItems/boobyTrap/radius", call)?;
    let damage = imp.number("/fieldItems/boobyTrap/damage", call.after("\", \"")?)?;
    let impulse = imp.number(
        "/fieldItems/boobyTrap/impulse",
        call.after("\"BoobyTrap\" TAB \"Radius\", ")?,
    )?;
    let delete = imp.number(
        "/fieldItems/boobyTrap/deleteAfterMs",
        booby.after("%obj.schedule(\"")?,
    )?;
    let double_max = imp.number(
        "/fieldItems/doubleDamageMax",
        imp.file(PLAYER)?.after("maxInv[DoubleDamage] = ")?,
    )?;
    imp.record_constant("/fieldItems/physics", PHYSICS_WHY);

    let defs = defs(imp)?;
    Ok(FieldItems {
        max_items: int(&max_items)?,
        spawn_retries: int(&retries)?,
        spawn_offset: to_f32(offset.value),
        odds,
        physics: FieldItemPhysics {
            gravity: -20.0,
            drag: 0.5,
            at_rest_velocity: 0.15,
            at_rest_ticks: 64,
        },
        health_pack_repair: to_f32(repair.value),
        booby_trap: BoobyTrapRules {
            radius: to_f32(radius.value),
            damage: to_f32(damage.value),
            impulse: to_f32(impulse.value),
            delete_after_ms: int(&delete)?,
        },
        double_damage_max: int(&double_max)?,
        defs,
    })
}
