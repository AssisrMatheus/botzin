//! Drones: the `$ItemType::Drone` rows of `base/main.cs` and the two scripts that read them while a client has one
//! enabled, `activateRepairDrones` (`base/server/game.cs`) and `Armor::Damage` (`base/server/player.cs`).
//!
//! A drone's effect is whatever its class's `isItemEquipped` branch does: the repair chain passes one amount to
//! `applyRepair`, the shield chain subtracts a number from `%damage`. A drone class neither chain names is refused,
//! never dropped.

use botzin_game_schema::content::{DroneDef, DroneEffect};

use crate::Importer;
use crate::convert::{int, to_f32};
use crate::error::ImportError;
use crate::items::{ItemRow, shop_rows};
use crate::script::{Cursor, Found};

/// `base/main.cs`: the item table.
const MAIN: &str = "base/main.cs";
/// `base/server/game.cs`: `activateRepairDrones`.
const GAME: &str = "base/server/game.cs";
/// `base/server/player.cs`: `Armor::Damage`.
const PLAYER: &str = "base/server/player.cs";
/// The script function that runs the repair drones at every `nextTurn`.
const REPAIR_FUNCTION: &str = "activateRepairDrones";
/// The script function that applies the shield drones to a hit.
const SHIELD_FUNCTION: &str = "Armor::Damage";
/// Why an `applyRepair` global no loaded script assigns is 0.
const UNSET_GLOBAL_WHY: &str = "activateRepairDrones passes a global no loaded script assigns (game.cs:263 $Game::RepairDroneAmount); an unset TorqueScript variable is the empty string, which dAtof reads as 0";

/// The `isItemEquipped("<class>")` anchors of one function, in script order.
fn chain(cursor: Cursor<'_>) -> Vec<(String, Cursor<'_>)> {
    let mut found = Vec::new();
    let mut at = cursor;
    while let Ok(next) = at.after("isItemEquipped(\"") {
        let name: String = next.window().chars().take_while(|c| *c != '"').collect();
        found.push((name, next));
        at = next;
    }
    found
}

/// The amount `activateRepairDrones` passes to `applyRepair`: a literal, or a global read from its assignment in a
/// loaded script, or 0 for a global none assigns.
fn repair_amount(imp: &mut Importer<'_>, pointer: &str) -> Result<f32, ImportError> {
    let call = imp
        .function(GAME, REPAIR_FUNCTION)?
        .after(".applyRepair(")?;
    let argument: String = call.window().chars().take_while(|c| *c != ')').collect();
    if !argument.starts_with('$') {
        let found = imp.number(pointer, call)?;
        return Ok(to_f32(found.value));
    }
    let assignment = format!("{argument} = ");
    let sources = imp.sources;
    for (path, text) in &sources.files {
        if text.contains(&assignment) {
            let found = Cursor::file(path, text).after(&assignment)?.number()?;
            imp.record(pointer, &found);
            return Ok(to_f32(found.value));
        }
    }
    imp.record_constant(pointer, UNSET_GLOBAL_WHY);
    Ok(0.0)
}

/// The `%damage -= N` that follows the class's `isItemEquipped` test in `Armor::Damage`.
fn shield_reduction(
    imp: &mut Importer<'_>,
    pointer: &str,
    test: Cursor<'_>,
) -> Result<f32, ImportError> {
    let found = imp.number(pointer, test.after("%damage -= ")?)?;
    Ok(to_f32(found.value))
}

/// A row's numeric argument with its place, recorded at `pointer`.
fn row_number(
    imp: &mut Importer<'_>,
    row: &ItemRow,
    index: usize,
    pointer: &str,
) -> Result<Found<f64>, ImportError> {
    let text = row.arg(index)?;
    let value = text.parse().map_err(|_| ImportError::BadValue {
        path: MAIN.to_owned(),
        line: row.line(),
        expected: format!("registerItem argument {index} to be a number"),
    })?;
    let found = Found {
        value,
        path: MAIN.to_owned(),
        line: row.line(),
    };
    imp.record(pointer, &found);
    Ok(found)
}

/// Reads every registered drone, in the shop's registration order.
///
/// # Errors
///
/// If a drone's row is missing a value, or no drone chain of `game.cs` or `player.cs` names its class.
pub fn drones(imp: &mut Importer<'_>) -> Result<Vec<(String, DroneDef)>, ImportError> {
    let rows: Vec<ItemRow> = shop_rows(imp.sources.text(MAIN)?)?
        .into_iter()
        .filter(|row| row.arg(1).is_ok_and(|kind| kind == "$ItemType::Drone"))
        .collect();
    let repairs = chain(imp.function(GAME, REPAIR_FUNCTION)?);
    let shields = chain(imp.function(PLAYER, SHIELD_FUNCTION)?);
    let mut found = Vec::with_capacity(rows.len());
    for row in &rows {
        let class = row.arg(2)?.to_owned();
        let base = format!("/drones/{class}");
        let item_id = row_number(imp, row, 0, &format!("{base}/itemId"))?;
        let payload = row_number(imp, row, 4, &format!("{base}/payload"))?;
        let generation = row_number(imp, row, 18, &format!("{base}/generation"))?;
        let (precedence, effect, path, line) = if let Some((index, (_, test))) = repairs
            .iter()
            .enumerate()
            .find(|(_, (name, _))| *name == class)
        {
            let amount = repair_amount(imp, &format!("{base}/effect/amount"))?;
            (index, DroneEffect::Repair { amount }, GAME, test.line())
        } else if let Some(index) = shields.iter().position(|(name, _)| *name == class) {
            let test = shields
                .get(index)
                .map(|(_, cursor)| *cursor)
                .ok_or_else(|| ImportError::Inconsistent(format!("{class}: shield test")))?;
            let reduction = shield_reduction(imp, &format!("{base}/effect/reduction"), test)?;
            (
                index,
                DroneEffect::Shield { reduction },
                PLAYER,
                test.line(),
            )
        } else {
            return Err(ImportError::Inconsistent(format!(
                "drone {class} is registered in {MAIN} but neither {REPAIR_FUNCTION} ({GAME}) nor \
                     {SHIELD_FUNCTION} ({PLAYER}) tests it"
            )));
        };
        imp.record_line(&format!("{base}/precedence"), path, line);
        imp.record_line(&format!("{base}/effect/kind"), path, line);
        found.push((
            class,
            DroneDef {
                item_id: int(&item_id)?,
                generation: int(&generation)?,
                payload: int(&payload)?,
                precedence: u8::try_from(precedence).map_err(|_| {
                    ImportError::Inconsistent(format!("{base}: chain position {precedence}"))
                })?,
                effect,
            },
        ));
    }
    Ok(found)
}
