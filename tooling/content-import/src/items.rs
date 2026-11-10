//! Bots and weapons: the `registerItem` rows of `base/main.cs` and the datablocks they name.
//!
//! An item's id, name, payload, attributes and generation are positional arguments of `registerItem`; its
//! numbers come from the `PlayerData` datablock (a bot) or from the `ShapeBaseImageData`, `ProjectileData`
//! and ammo definitions of its weapon script (a weapon). Fields a datablock does not set take the default
//! the engine gives them (`disableEndTurn` false, `endTurnTime` none).

use botzin_game_schema::common::Attributes;
use botzin_game_schema::content::{AmmoDef, ArmorDef, BotDef, ImageDef, ProjectileDef, WeaponDef};

use crate::Importer;
use crate::block::{Block, Datablocks, inherited, parse};
use crate::convert::{flag, int, seconds_to_ms, to_f32};
use crate::error::ImportError;
use crate::script::Found;

/// `base/main.cs`: the item table.
const MAIN: &str = "base/main.cs";
/// `base/server/player.cs`: the bot datablocks and the inventory limits.
const PLAYER: &str = "base/server/player.cs";

/// One `registerItem(...)` call: its arguments and where it is.
struct ItemRow {
    /// The arguments, unquoted.
    args: Vec<String>,
    /// 1-based line of the call.
    line: usize,
}

impl ItemRow {
    /// Argument `index` as text.
    fn arg(&self, index: usize) -> Result<&str, ImportError> {
        self.args
            .get(index)
            .map(String::as_str)
            .ok_or_else(|| ImportError::BadValue {
                path: MAIN.to_owned(),
                line: self.line,
                expected: format!("registerItem argument {index}"),
            })
    }

    /// Argument `index` as a number at the call's line.
    fn number(&self, index: usize) -> Result<Found<f64>, ImportError> {
        let value = self
            .arg(index)?
            .parse()
            .map_err(|_| ImportError::BadValue {
                path: MAIN.to_owned(),
                line: self.line,
                expected: format!("registerItem argument {index} to be a number"),
            })?;
        Ok(Found {
            value,
            path: MAIN.to_owned(),
            line: self.line,
        })
    }

    /// Argument `index` as text at the call's line.
    fn text(&self, index: usize) -> Result<Found<String>, ImportError> {
        Ok(Found {
            value: self.arg(index)?.to_owned(),
            path: MAIN.to_owned(),
            line: self.line,
        })
    }
}

/// Splits a call's argument text on commas outside quotes and unquotes each argument.
fn split_args(text: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut in_quote = false;
    for c in text.chars() {
        match c {
            '"' => in_quote = !in_quote,
            ',' if !in_quote => args.push(std::mem::take(&mut current).trim().to_owned()),
            other => current.push(other),
        }
    }
    args.push(current.trim().to_owned());
    args
}

/// The `registerItem` call whose class name is `class` (argument 2).
fn register_item(imp: &Importer<'_>, class: &str) -> Result<ItemRow, ImportError> {
    let scan = imp.function(MAIN, "scanItems")?;
    let first = scan.line();
    for (offset, line) in scan.window().lines().enumerate() {
        let Some(call) = line.trim().strip_prefix("registerItem(") else {
            continue;
        };
        let args = split_args(call.trim_end_matches(';').trim_end_matches(')'));
        if args.get(2).map(String::as_str) == Some(class) {
            return Ok(ItemRow {
                args,
                line: first + offset,
            });
        }
    }
    Err(ImportError::Inconsistent(format!(
        "no registerItem call for {class} in {MAIN}"
    )))
}

/// The datablocks of one script file.
fn datablocks(imp: &Importer<'_>, path: &'static str) -> Result<Datablocks, ImportError> {
    Ok(Datablocks::new(parse(path, imp.sources.text(path)?)?))
}

/// Reads a bot: its `registerItem` row and its `PlayerData` datablock with inherited fields.
///
/// # Errors
///
/// If the item or its datablock is missing a value.
pub fn bot(imp: &mut Importer<'_>, class: &str) -> Result<BotDef, ImportError> {
    let row = register_item(imp, class)?;
    let base = format!("/bots/{class}");
    if row.arg(1)? != "$ItemType::Bot" {
        return Err(ImportError::Inconsistent(format!(
            "{class} is not a bot item"
        )));
    }
    let item_id = row.number(0)?;
    let name = row.text(3)?;
    let payload = row.number(4)?;
    let shape_dir = row.text(17)?;
    let generation = row.number(18)?;
    let attributes = [5, 6, 7, 8].map(|i| row.number(i));
    for (pointer, found) in [
        ("itemId", &item_id),
        ("payloadCapacity", &payload),
        ("generation", &generation),
    ] {
        imp.record(&format!("{base}/{pointer}"), found);
    }
    imp.record(&format!("{base}/name"), &name);
    imp.record(&format!("{base}/shapePath"), &shape_dir);
    let [st, dx, iq, ht] = attributes;
    let (st, dx, iq, ht) = (st?, dx?, iq?, ht?);
    for (stat, found) in [("st", &st), ("dx", &dx), ("iq", &iq), ("ht", &ht)] {
        imp.record(&format!("{base}/attributes/{stat}"), found);
    }

    let blocks = datablocks(imp, PLAYER)?;
    let chain = blocks.chain("PlayerData", class)?;
    let bounding_box = inherited(&chain, "boundingBox")?.numbers("boundingBox", 3)?;
    imp.record(&format!("{base}/armor/boundingBox"), &bounding_box);
    let mut read = |key: &str| -> Result<Found<f64>, ImportError> {
        let found = inherited(&chain, key)?.number(key)?;
        imp.record(&format!("{base}/armor/{key}"), &found);
        Ok(found)
    };
    let armor = ArmorDef {
        mass: to_f32(read("mass")?.value),
        drag: to_f32(read("drag")?.value),
        run_force: to_f32(read("runForce")?.value),
        jump_force: to_f32(read("jumpForce")?.value),
        max_forward_speed: to_f32(read("maxForwardSpeed")?.value),
        max_backward_speed: to_f32(read("maxBackwardSpeed")?.value),
        max_side_speed: to_f32(read("maxSideSpeed")?.value),
        min_impact_speed: to_f32(read("minImpactSpeed")?.value),
        speed_damage_scale: to_f32(read("speedDamageScale")?.value),
        repair_rate: to_f32(read("repairRate")?.value),
        bounding_box: vec3(&bounding_box)?,
        min_look_angle: to_f32(read("minLookAngle")?.value),
        max_look_angle: to_f32(read("maxLookAngle")?.value),
        run_surface_angle: to_f32(read("runSurfaceAngle")?.value),
        jump_surface_angle: to_f32(read("jumpSurfaceAngle")?.value),
        max_step_height: to_f32(read("maxStepHeight")?.value),
        min_jump_speed: to_f32(read("minJumpSpeed")?.value),
        max_jump_speed: to_f32(read("maxJumpSpeed")?.value),
        horiz_max_speed: to_f32(read("horizMaxSpeed")?.value),
        horiz_resist_speed: to_f32(read("horizResistSpeed")?.value),
        horiz_resist_factor: to_f32(read("horizResistFactor")?.value),
        up_max_speed: to_f32(read("upMaxSpeed")?.value),
        up_resist_speed: to_f32(read("upResistSpeed")?.value),
        up_resist_factor: to_f32(read("upResistFactor")?.value),
        jump_delay: int(&read("jumpDelay")?)?,
        recover_delay: int(&read("recoverDelay")?)?,
        recover_run_force_scale: to_f32(read("recoverRunForceScale")?.value),
        density: to_f32(read("density")?.value),
        max_underwater_forward_speed: to_f32(read("maxUnderwaterForwardSpeed")?.value),
        max_underwater_backward_speed: to_f32(read("maxUnderwaterBackwardSpeed")?.value),
        max_underwater_side_speed: to_f32(read("maxUnderwaterSideSpeed")?.value),
    };
    let max_damage = inherited(&chain, "maxDamage")?.number("maxDamage")?;
    imp.record(&format!("{base}/maxDamage"), &max_damage);
    let shape = inherited(&chain, "shapeFile")?.text("shapeFile")?;
    if shape.value != format!("~/data/shapes/{}player.dts", shape_dir.value) {
        return Err(ImportError::Inconsistent(format!(
            "{class}: shapeFile `{}` is not under the registered directory `{}`",
            shape.value, shape_dir.value
        )));
    }
    Ok(BotDef {
        item_id: int(&item_id)?,
        name: name.value,
        generation: int(&generation)?,
        payload_capacity: int(&payload)?,
        attributes: Attributes {
            st: int(&st)?,
            dx: int(&dx)?,
            iq: int(&iq)?,
            ht: int(&ht)?,
        },
        max_damage: to_f32(max_damage.value),
        shape_path: shape_dir.value,
        armor,
    })
}

/// Three numbers as the schema's vector.
fn vec3(found: &Found<Vec<f64>>) -> Result<[f32; 3], ImportError> {
    match found.value.as_slice() {
        [x, y, z] => Ok([to_f32(*x), to_f32(*y), to_f32(*z)]),
        _ => Err(ImportError::BadValue {
            path: found.path.clone(),
            line: found.line,
            expected: "three numbers".to_owned(),
        }),
    }
}

/// Reads a weapon: its `registerItem` row, image, projectile and ammunition.
///
/// # Errors
///
/// If the item or one of its datablocks is missing a value.
pub fn weapon(imp: &mut Importer<'_>, class: &str) -> Result<WeaponDef, ImportError> {
    let row = register_item(imp, class)?;
    let base = format!("/weapons/{class}");
    if row.arg(1)? != "$ItemType::Weapon" {
        return Err(ImportError::Inconsistent(format!(
            "{class} is not a weapon item"
        )));
    }
    let item_id = row.number(0)?;
    let payload = row.number(4)?;
    let generation = row.number(18)?;
    for (pointer, found) in [
        ("itemId", &item_id),
        ("payload", &payload),
        ("generation", &generation),
    ] {
        imp.record(&format!("{base}/{pointer}"), found);
    }
    let path: &'static str = script_path(class)?;
    let blocks = datablocks(imp, path)?;
    let image = blocks.find_by_field("ShapeBaseImageData", "Item", class)?;
    let projectile = blocks.find("ProjectileData", &image.text("Projectile")?.value)?;
    let ammo_name = image.text("ammo")?;

    let disable_end_turn = image
        .field("disableEndTurn")
        .map(|_| image.number("disableEndTurn"))
        .transpose()?;
    if let Some(found) = &disable_end_turn {
        imp.record(&format!("{base}/disableEndTurn"), found);
    }
    let end_turn_time = projectile
        .field("endTurnTime")
        .map(|_| projectile.number("endTurnTime"))
        .transpose()?;
    if let Some(found) = &end_turn_time {
        imp.record(&format!("{base}/endTurnTimeMs"), found);
    }
    Ok(WeaponDef {
        item_id: int(&item_id)?,
        generation: int(&generation)?,
        payload: int(&payload)?,
        disable_end_turn: disable_end_turn.is_some_and(|f| flag(f.value)),
        end_turn_time_ms: end_turn_time.map(|f| int(&f)).transpose()?,
        projectile: projectile_def(imp, &base, projectile)?,
        image: image_def(imp, &base, image)?,
        ammo: ammo_def(imp, &base, class, path, &ammo_name.value)?,
    })
}

/// The weapon script of `class`: `base/server/weapons/<lower-case name>.cs`.
fn script_path(class: &str) -> Result<&'static str, ImportError> {
    match class {
        "AssaultRifle" => Ok("base/server/weapons/assaultrifle.cs"),
        "SingleCannon" => Ok("base/server/weapons/singlecannon.cs"),
        other => Err(ImportError::Inconsistent(format!(
            "no weapon script is loaded for {other}"
        ))),
    }
}

/// The `ProjectileData` fields.
fn projectile_def(
    imp: &mut Importer<'_>,
    base: &str,
    block: &Block,
) -> Result<ProjectileDef, ImportError> {
    let mut number = |key: &str, pointer: &str| -> Result<Found<f64>, ImportError> {
        let found = block.number(key)?;
        imp.record(&format!("{base}/projectile/{pointer}"), &found);
        Ok(found)
    };
    let direct = number("directDamage", "directDamage")?;
    let radius = number("radiusDamage", "radiusDamage")?;
    let area = number("damageRadius", "damageRadius")?;
    let impulse = number("radiusImpulse", "radiusImpulse")?;
    let velocity = number("muzzleVelocity", "muzzleVelocity")?;
    let inherit = number("velInheritFactor", "velInheritFactor")?;
    let arming = number("armingDelay", "armingDelayMs")?;
    let lifetime = number("lifetime", "lifetimeMs")?;
    let elasticity = number("bounceElasticity", "bounceElasticity")?;
    let friction = number("bounceFriction", "bounceFriction")?;
    let ballistic = number("isBallistic", "isBallistic")?;
    let gravity = number("gravityMod", "gravityMod")?;
    let wind = number("windMod", "windMod")?;
    let damage_type = block.text("damageType")?;
    imp.record(&format!("{base}/projectile/damageType"), &damage_type);
    Ok(ProjectileDef {
        direct_damage: to_f32(direct.value),
        radius_damage: to_f32(radius.value),
        damage_radius: to_f32(area.value),
        radius_impulse: to_f32(impulse.value),
        damage_type: damage_type.value,
        muzzle_velocity: to_f32(velocity.value),
        vel_inherit_factor: to_f32(inherit.value),
        arming_delay_ms: int(&arming)?,
        lifetime_ms: int(&lifetime)?,
        bounce_elasticity: to_f32(elasticity.value),
        bounce_friction: to_f32(friction.value),
        is_ballistic: flag(ballistic.value),
        gravity_mod: to_f32(gravity.value),
        wind_mod: to_f32(wind.value),
    })
}

/// The index of the state named `name` in an image datablock (`stateName["3"] = "Power"`).
fn state_index(image: &Block, name: &str) -> Result<String, ImportError> {
    image
        .fields
        .iter()
        .find(|f| f.key.starts_with("stateName[") && f.value == name)
        .and_then(|f| {
            f.key
                .strip_prefix("stateName[")
                .and_then(|k| k.strip_suffix(']'))
        })
        .map(str::to_owned)
        .ok_or_else(|| ImportError::Inconsistent(format!("image has no state `{name}`")))
}

/// The `ShapeBaseImageData` fields the turn and charge read.
fn image_def(imp: &mut Importer<'_>, base: &str, image: &Block) -> Result<ImageDef, ImportError> {
    let item_type = image.text("itemType")?;
    imp.record(&format!("{base}/image/itemType"), &item_type);
    let projectiles = image.number("numProjectiles")?;
    imp.record(&format!("{base}/image/numProjectiles"), &projectiles);
    let interval = image.number("shotInterval")?;
    imp.record(&format!("{base}/image/shotIntervalMs"), &interval);
    let power = image.number(&format!("statePowerRate[{}]", state_index(image, "Power")?))?;
    imp.record(&format!("{base}/image/powerRate"), &power);
    let mut timeout = |state: &str, pointer: &str| -> Result<u32, ImportError> {
        let found = image.number(&format!(
            "stateTimeoutValue[{}]",
            state_index(image, state)?
        ))?;
        imp.record(&format!("{base}/image/{pointer}"), &found);
        seconds_to_ms(&found)
    };
    Ok(ImageDef {
        item_type: item_type.value,
        num_projectiles: int(&projectiles)?,
        shot_interval_ms: int(&interval)?,
        power_rate: to_f32(power.value),
        activate_ms: timeout("Activate", "activateMs")?,
        start_fire_ms: timeout("StartFire", "startFireMs")?,
        fire_ms: timeout("Fire", "fireMs")?,
        reload_ms: timeout("Reload", "reloadMs")?,
    })
}

/// Ammunition: the count `equipPlayer` gives and the inventory cap.
fn ammo_def(
    imp: &mut Importer<'_>,
    base: &str,
    class: &str,
    path: &'static str,
    ammo: &str,
) -> Result<AmmoDef, ImportError> {
    let initial = imp.number(
        &format!("{base}/ammo/initial"),
        imp.function(path, &format!("{class}::equipPlayer"))?
            .after(&format!("setInventory({ammo}, "))?,
    )?;
    let max = imp.number(
        &format!("{base}/ammo/max"),
        imp.file(PLAYER)?.after(&format!("maxInv[{ammo}] = "))?,
    )?;
    Ok(AmmoDef {
        initial: int(&initial)?,
        max: int(&max)?,
    })
}

#[cfg(test)]
mod tests {
    //! Argument splitting.

    use super::split_args;

    /// Quoted commas stay in their argument; quotes are removed.
    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn splits_arguments_outside_quotes() {
        assert_eq!(
            split_args("\"17\", $ItemType::Bot, \"G1, BABY\", \"\""),
            ["17", "$ItemType::Bot", "G1, BABY", ""]
        );
    }
}
