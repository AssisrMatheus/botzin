//! Bots and weapons: the `registerItem` rows of `base/main.cs` and the datablocks they name.
//!
//! An item's id, name, payload, attributes and generation are positional arguments of `registerItem`; its
//! numbers come from the `PlayerData` datablock (a bot) or from the `ShapeBaseImageData`, `ProjectileData`
//! and ammo definitions of its weapon script (a weapon). Fields a datablock does not set take the default
//! the engine gives them (`disableEndTurn` false, `endTurnTime` none).

use botzin_game_schema::common::Attributes;
use botzin_game_schema::content::{
    AmmoDef, ArmorDef, BotDef, DroneMount, Engineering, ImageDef, ProjectileDef, ProjectileKind,
    WeaponDef,
};

use std::collections::BTreeSet;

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
pub(crate) struct ItemRow {
    /// The arguments, unquoted.
    args: Vec<String>,
    /// Shipped main script or the owner-authorized port item table.
    source: &'static str,
    /// 1-based line of the call.
    line: usize,
}

impl ItemRow {
    /// 1-based line of the call in `base/main.cs`.
    pub(crate) const fn line(&self) -> usize {
        self.line
    }

    /// Argument `index` as text.
    pub(crate) fn arg(&self, index: usize) -> Result<&str, ImportError> {
        self.args
            .get(index)
            .map(String::as_str)
            .ok_or_else(|| ImportError::BadValue {
                path: self.source.to_owned(),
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
                path: self.source.to_owned(),
                line: self.line,
                expected: format!("registerItem argument {index} to be a number"),
            })?;
        Ok(Found {
            value,
            path: self.source.to_owned(),
            line: self.line,
        })
    }

    /// Argument `index` as text at the call's line.
    fn text(&self, index: usize) -> Result<Found<String>, ImportError> {
        Ok(Found {
            value: self.arg(index)?.to_owned(),
            path: self.source.to_owned(),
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

/// Port-only shop data, shared with the release asset scanner.
pub(crate) const EXTRA_BOTS: &str = "tooling/content-import/data/extra-bots.cs";

/// Parse a shop table, retaining the source of each item field.
fn table_rows<'a>(
    text: &'a str,
    source: &'static str,
    first_line: usize,
) -> impl Iterator<Item = ItemRow> + 'a {
    text.lines().enumerate().filter_map(move |(offset, line)| {
        let call = line.trim().strip_prefix("registerItem(")?;
        Some(ItemRow {
            args: split_args(call.trim_end_matches(';').trim_end_matches(')')),
            source,
            line: first_line + offset,
        })
    })
}

/// The shipped shop rows followed by playable port extensions missing from the source.
pub(crate) fn shop_rows(main: &str) -> Result<Vec<ItemRow>, ImportError> {
    let scan = crate::script::Cursor::function(MAIN, main, "scanItems")?;
    let mut rows: Vec<_> = table_rows(scan.window(), MAIN, scan.line()).collect();
    for extra in table_rows(include_str!("../data/extra-bots.cs"), EXTRA_BOTS, 1) {
        let class = extra.arg(2)?;
        if rows
            .iter()
            .any(|r| r.arg(2).is_ok_and(|c| c.eq_ignore_ascii_case(class)))
        {
            continue;
        }
        let id = extra.arg(0)?;
        if rows.iter().any(|r| r.arg(0).is_ok_and(|value| value == id)) {
            return Err(ImportError::Inconsistent(format!(
                "port item {class} conflicts with shipped item ID {id}"
            )));
        }
        rows.push(extra);
    }
    Ok(rows)
}

/// The shop row for the named class.
fn register_item(imp: &Importer<'_>, class: &str) -> Result<ItemRow, ImportError> {
    shop_rows(imp.sources.text(MAIN)?)?
        .into_iter()
        .find(|row| row.args.get(2).is_some_and(|name| name == class))
        .ok_or_else(|| {
            ImportError::Inconsistent(format!("no registerItem call for {class} in {MAIN}"))
        })
}

/// Classes of the requested item types, in the original shop's registration order.
pub(crate) fn registered_classes(main: &str, kinds: &[&str]) -> Result<Vec<String>, ImportError> {
    shop_rows(main)?
        .iter()
        .filter(|row| {
            row.args
                .get(1)
                .is_some_and(|kind| kinds.contains(&kind.as_str()))
        })
        .map(|row| row.arg(2).map(str::to_owned))
        .collect()
}

/// Weapon script linked by the registered item class.
pub(crate) fn weapon_path(class: &str) -> String {
    format!("base/server/weapons/{}.cs", class.to_ascii_lowercase())
}

/// The datablocks of one script file.
fn datablocks(imp: &Importer<'_>, path: &str) -> Result<Datablocks, ImportError> {
    Ok(Datablocks::new(parse(path, imp.sources.text(path)?)?))
}

/// The effective movement and collision fields on a bot's `PlayerData` inheritance chain.
fn armor(imp: &mut Importer<'_>, base: &str, chain: &[&Block]) -> Result<ArmorDef, ImportError> {
    let bounding_box = inherited(chain, "boundingBox")?.numbers("boundingBox", 3)?;
    imp.record(&format!("{base}/armor/boundingBox"), &bounding_box);
    let mut read = |key: &str| -> Result<Found<f64>, ImportError> {
        let found = inherited(chain, key)?.number(key)?;
        imp.record(&format!("{base}/armor/{key}"), &found);
        Ok(found)
    };
    Ok(ArmorDef {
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
    })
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
    let armor = armor(imp, &base, &chain)?;
    let max_damage = inherited(&chain, "maxDamage")?.number("maxDamage")?;
    imp.record(&format!("{base}/maxDamage"), &max_damage);
    let shape = inherited(&chain, "shapeFile")?.text("shapeFile")?;
    if shape.value != format!("~/data/shapes/{}player.dts", shape_dir.value) {
        return Err(ImportError::Inconsistent(format!(
            "{class}: shapeFile `{}` is not under the registered directory `{}`",
            shape.value, shape_dir.value
        )));
    }
    imp.facts.push(crate::Fact {
        pointer: format!("{base}/rig"),
        origin: crate::Origin::Shape(format!(
            "{}player.dts and constructor DSQs",
            shape_dir.value
        )),
    });
    let explosion = inherited(&chain, "Explosion")?.text("Explosion")?;
    imp.record(&format!("{base}/explosion"), &explosion);
    let debris = chain
        .iter()
        .find(|block| block.field("debrisShapeName").is_some())
        .map(|block| block.text("debrisShapeName"))
        .transpose()?;
    if let Some(shape) = &debris {
        imp.record(&format!("{base}/debrisShape"), shape);
    }
    let drone_mounts = drone_mounts(imp, &base, &chain)?;
    Ok(BotDef {
        drone_mounts,
        explosion: Some(explosion.value),
        debris_shape: debris.map(|shape| shape.value),
        rig: Some(
            imp.sources
                .player_rigs
                .get(class)
                .ok_or_else(|| ImportError::MissingSource(format!("player rig for {class}")))?
                .clone(),
        ),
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

/// Every drone slot a bot's `PlayerData` ends up with: `droneShapeName[n]` with its `droneOffset[n]`, each taken from the
/// nearest datablock of the inheritance chain that sets it (`script:base/server/player.cs:737-740`, `830-831`,
/// `860-861`).
fn drone_mounts(
    imp: &mut Importer<'_>,
    base: &str,
    chain: &[&Block],
) -> Result<Vec<DroneMount>, ImportError> {
    let mut slots = BTreeSet::new();
    for block in chain {
        for field in &block.fields {
            if let Some(slot) = field
                .key
                .strip_prefix("droneShapeName[\"")
                .and_then(|rest| rest.strip_suffix("\"]"))
                .and_then(|slot| slot.parse::<u8>().ok())
            {
                let _ = slots.insert(slot);
            }
        }
    }
    let mut mounts = Vec::new();
    for slot in slots {
        let shape_key = format!("droneShapeName[\"{slot}\"]");
        let offset_key = format!("droneOffset[\"{slot}\"]");
        let shape = inherited(chain, &shape_key)?.text(&shape_key)?;
        let offset = inherited(chain, &offset_key)?.numbers(&offset_key, 3)?;
        imp.record(&format!("{base}/droneMounts/{slot}/slot"), &shape);
        imp.record(&format!("{base}/droneMounts/{slot}/shape"), &shape);
        imp.record(&format!("{base}/droneMounts/{slot}/offset"), &offset);
        mounts.push(DroneMount {
            slot,
            shape: shape.value,
            offset: vec3(&offset)?,
        });
    }
    Ok(mounts)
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
    if !matches!(row.arg(1)?, "$ItemType::Weapon" | "$ItemType::Engineering") {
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
    let script = weapon_path(class);
    let path = script.as_str();
    let blocks = datablocks(imp, path)?;
    let image = blocks.find_by_field("ShapeBaseImageData", "Item", class)?;
    let engineering = if row.arg(1)? == "$ItemType::Engineering" {
        Some(engineering_callback(imp, &base, path)?)
    } else {
        None
    };
    let deployed_shape = if engineering == Some(Engineering::Wall) {
        let shape = blocks
            .find("StaticShapeData", "EnergyWall")?
            .text("shapeFile")?;
        imp.record(&format!("{base}/deployedShape"), &shape);
        Some(shape.value)
    } else {
        None
    };
    let deployed_faces = if let Some(shape) = &deployed_shape {
        imp.facts.push(crate::Fact {
            pointer: format!("{base}/deployedFaces"),
            origin: crate::Origin::Shape(shape.clone()),
        });
        imp.sources
            .deployed_faces
            .get(shape)
            .ok_or_else(|| ImportError::MissingSource(shape.clone()))?
            .clone()
    } else {
        Vec::new()
    };
    let projectile = if engineering == Some(Engineering::Decoy) {
        None
    } else {
        let class = format!("{}Data", image.text("projectileType")?.value);
        Some(blocks.find(&class, &image.text("Projectile")?.value)?)
    };
    let ammo_name = image.text("ammo")?;

    let disable_end_turn = image
        .field("disableEndTurn")
        .map(|_| image.number("disableEndTurn"))
        .transpose()?;
    if let Some(found) = &disable_end_turn {
        imp.record(&format!("{base}/disableEndTurn"), found);
    }
    let end_turn_time = projectile
        .filter(|block| block.field("endTurnTime").is_some())
        .map(|block| block.number("endTurnTime"))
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
        engineering,
        deployed_shape,
        deployed_faces,
        projectile: projectile
            .map(|block| projectile_def(imp, &format!("{base}/projectile"), block))
            .transpose()?
            .unwrap_or_default(),
        sub_projectile: projectile
            .map(|block| sub_projectile(imp, &base, path, &blocks, block))
            .transpose()?
            .flatten(),

        image: image_def(imp, &base, image)?,
        ammo: ammo_def(imp, &base, class, path, &ammo_name.value)?,
    })
}

/// Distinguishes the collision and direct-fire callbacks by their script calls.
fn engineering_callback(
    imp: &mut Importer<'_>,
    base: &str,
    path: &str,
) -> Result<Engineering, ImportError> {
    let text = imp.sources.text(path)?;
    // The decoy also spawns teleport effects, so its creation call takes precedence.
    for (anchor, kind) in [
        ("createDecoy(", Engineering::Decoy),
        ("spawnTeleportEffect(", Engineering::Teleport),
        ("dataBlock = EnergyWall;", Engineering::Wall),
    ] {
        if let Some(line) = text.lines().position(|line| line.contains(anchor)) {
            imp.record_line(&format!("{base}/engineering"), path, line + 1);
            return Ok(kind);
        }
    }
    Err(ImportError::Inconsistent(format!(
        "unknown engineering callback in {path}"
    )))
}

/// Reads the projectile created by a scripted onExplode callback when one is present.
fn sub_projectile(
    imp: &mut Importer<'_>,
    base: &str,
    path: &str,
    blocks: &Datablocks,
    projectile: &Block,
) -> Result<Option<ProjectileDef>, ImportError> {
    let function = format!("{}::onExplode", projectile.label());
    let text = imp.sources.text(path)?;
    if !text.contains(&format!("function {function}(")) {
        return Ok(None);
    }
    let callback = crate::script::Cursor::function(path, text, &function)?;
    let Some((_, initializer)) = callback
        .window()
        .split_once("new Projectile() { dataBlock = ")
    else {
        return Ok(None);
    };
    let (name, _) = initializer.split_once(';').ok_or_else(|| {
        ImportError::Inconsistent(format!("missing projectile datablock in {function}"))
    })?;
    projectile_def(
        imp,
        &format!("{base}/subProjectile"),
        blocks.find("ProjectileData", name.trim())?,
    )
    .map(Some)
}

/// The `ProjectileData` fields.
fn projectile_def(
    imp: &mut Importer<'_>,
    base: &str,
    block: &Block,
) -> Result<ProjectileDef, ImportError> {
    let mut number = |key: &str, pointer: &str| -> Result<Found<f64>, ImportError> {
        let found = block.number(key)?;
        imp.record(&format!("{base}/{pointer}"), &found);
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
    let wind = if block.field("windMod").is_some() {
        number("windMod", "windMod")?.value
    } else {
        // ProjectileData constructor: fldz at bin:0x4b453b, store to +0x358 at bin:0x4b4543.
        imp.record_binary(&format!("{base}/windMod"), 0x004b_4543);
        0.0
    };
    let damage_type = block.text("damageType")?;
    imp.record(&format!("{base}/damageType"), &damage_type);
    for field in ["name", "kind", "isControllable", "triggerExplosion"] {
        let line = block.field(field).map_or(block.line, |field| field.line);
        imp.record_line(&format!("{base}/{field}"), &block.path, line);
    }
    let script_flag = |field| {
        block
            .field(field)
            .map(|_| block.number(field))
            .transpose()
            .map(|value| value.is_some_and(|found| flag(found.value)))
    };
    Ok(ProjectileDef {
        name: block.label(),
        is_controllable: script_flag("isControllable")?,
        trigger_explosion: script_flag("triggerExplosion")?,
        kind: if block.class == "GuidedProjectileData" {
            ProjectileKind::Guided
        } else {
            ProjectileKind::Standard
        },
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
        wind_mod: to_f32(wind),
    })
}

/// The index of the state named `name` in an image datablock (`stateName["3"] = "Power"`).
pub(crate) fn state_index(image: &Block, name: &str) -> Result<String, ImportError> {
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

/// Reads the original lateral offset callback of a volley; a direct image does not shoot a volley.
fn muzzle_mod(imp: &Importer<'_>, image: &Block, direct: bool) -> Result<Found<f64>, ImportError> {
    let callback = if direct {
        Found {
            value: "0".to_owned(),
            path: image.path.clone(),
            line: image.line,
        }
    } else {
        image.text("muzzleModFunction")?
    };
    if callback.value == "0" {
        Ok(callback.map(|_| 0.0))
    } else {
        crate::script::Cursor::function(
            &image.path,
            imp.sources.text(&image.path)?,
            &callback.value,
        )?
        .after_all(&[
            "%dir = %shotNum % 2 ? 1.0 : -1.0;",
            "VectorScale(%right, %dir * ",
        ])?
        .number()
    }
}

/// Stores distinct held socket values at Torque's F32 precision.
fn distinct_socket_value(first: [f64; 3], next: [f64; 3]) -> Option<[f64; 3]> {
    let bits = |value| to_f32(value).to_bits();
    (first.map(bits) != next.map(bits)).then_some(next)
}

/// Records which socket fields the registered image contributes to the content pack.
fn record_sockets(imp: &mut Importer<'_>, base: &str, shape: &str, point: bool, forward: bool) {
    for (key, present) in [
        ("muzzlePoint", true),
        ("muzzleForward", true),
        ("reloadMuzzlePoint", point),
        ("reloadMuzzleForward", forward),
    ] {
        if present {
            imp.facts.push(crate::Fact {
                pointer: format!("{base}/image/{key}"),
                origin: crate::Origin::Shape(shape.to_owned()),
            });
        }
    }
}

/// The `ShapeBaseImageData` fields the turn and charge read.
fn image_def(imp: &mut Importer<'_>, base: &str, image: &Block) -> Result<ImageDef, ImportError> {
    let item_type = image.text("itemType")?;
    imp.record(&format!("{base}/image/itemType"), &item_type);
    // A direct Fire callback has no volley fields (decoyproducer.cs).
    let direct = image.field("Projectile").is_none();
    let shot_number = |key| {
        if direct {
            Ok(Found {
                value: 0.0,
                path: image.path.clone(),
                line: image.line,
            })
        } else {
            image.number(key)
        }
    };
    let projectiles = shot_number("numProjectiles")?;
    imp.record(&format!("{base}/image/numProjectiles"), &projectiles);
    let interval = shot_number("shotInterval")?;
    imp.record(&format!("{base}/image/shotIntervalMs"), &interval);
    let ready = state_index(image, "Ready")?;
    let trigger = image.text(&format!("stateTransitionOnTriggerDown[{ready}]"))?;
    let power = if matches!(trigger.value.as_str(), "StartFire" | "Fire") {
        trigger.map(|_| 0.0)
    } else {
        image.number(&format!("statePowerRate[{}]", state_index(image, "Power")?))?
    };
    imp.record(&format!("{base}/image/powerRate"), &power);
    let shape = image.text("shapeFile")?;
    let muzzles = imp
        .sources
        .image_muzzles
        .get(&image.text("Item")?.value)
        .copied()
        .ok_or_else(|| ImportError::MissingSource(shape.value.clone()))?;
    let reload_muzzle_point = distinct_socket_value(muzzles.deployed.point, muzzles.reloaded.point);
    let reload_muzzle_forward =
        distinct_socket_value(muzzles.deployed.forward, muzzles.reloaded.forward);
    record_sockets(
        imp,
        base,
        &shape.value,
        reload_muzzle_point.is_some(),
        reload_muzzle_forward.is_some(),
    );
    let correct = image.number("correctMuzzleVector")?;
    imp.record(&format!("{base}/image/correctMuzzleVector"), &correct);
    let mount_point = image.number("mountPoint")?;
    imp.record(&format!("{base}/image/mountPoint"), &mount_point);
    let spread_pitch = shot_number("spreadPitch")?;
    let spread_yaw = shot_number("spreadYaw")?;
    let muzzle_offset = muzzle_mod(imp, image, direct)?;
    for (key, found) in [
        ("spreadPitch", &spread_pitch),
        ("spreadYaw", &spread_yaw),
        ("muzzleOffset", &muzzle_offset),
    ] {
        imp.record(&format!("{base}/image/{key}"), found);
    }
    if direct {
        imp.record_line(
            &format!("{base}/image/startFireMs"),
            &image.path,
            image.line,
        );
    }
    let mut timeout = |state: &str, pointer: &str| -> Result<u32, ImportError> {
        let found = image.number(&format!(
            "stateTimeoutValue[{}]",
            state_index(image, state)?
        ))?;
        imp.record(&format!("{base}/image/{pointer}"), &found);
        seconds_to_ms(&found)
    };
    Ok(ImageDef {
        correct_muzzle_vector: flag(correct.value),
        item_type: item_type.value,
        num_projectiles: int(&projectiles)?,
        shot_interval_ms: int(&interval)?,
        power_rate: to_f32(power.value),
        mount_point: int(&mount_point)?,
        muzzle_point: Some(muzzles.deployed.point),
        muzzle_forward: Some(muzzles.deployed.forward),
        reload_muzzle_forward,
        reload_muzzle_point,
        spread_pitch: to_f32(spread_pitch.value),
        spread_yaw: to_f32(spread_yaw.value),
        muzzle_offset: to_f32(muzzle_offset.value),
        activate_ms: timeout("Activate", "activateMs")?,
        start_fire_ms: if direct {
            0
        } else {
            timeout("StartFire", "startFireMs")?
        },
        fire_ms: timeout("Fire", "fireMs")?,
        reload_ms: timeout("Reload", "reloadMs")?,
        dry_fire_ms: timeout("DryFire", "dryFireMs")?,
    })
}

/// Ammunition: the count `equipPlayer` gives and the inventory cap.
fn ammo_def(
    imp: &mut Importer<'_>,
    base: &str,
    class: &str,
    path: &str,
    ammo: &str,
) -> Result<AmmoDef, ImportError> {
    let initial = imp.number(
        &format!("{base}/ammo/initial"),
        crate::script::Cursor::function(
            path,
            imp.sources.text(path)?,
            &format!("{class}::equipPlayer"),
        )?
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
