//! Checks a JSON Schema cannot express: references between content and state, and value ranges that
//! depend on other values.

use std::collections::BTreeSet;

use crate::content::ContentPack;
use crate::snapshot::{EntityKind, RenderSnapshot};
use crate::state::MatchState;

/// One failed check.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[error("{at}: {reason}")]
pub struct ValidationError {
    /// JSON pointer-like location of the value.
    pub at: String,
    /// What is wrong.
    pub reason: String,
}

/// Collects failed checks.
#[derive(Default)]
struct Checker {
    /// Failures so far.
    errors: Vec<ValidationError>,
}

impl Checker {
    /// Records a failure at `at` unless `ok`.
    fn check(&mut self, ok: bool, at: &str, reason: &str) {
        if !ok {
            self.errors.push(ValidationError {
                at: at.to_owned(),
                reason: reason.to_owned(),
            });
        }
    }

    /// Returns the failures, if any.
    fn finish(self) -> Result<(), Vec<ValidationError>> {
        if self.errors.is_empty() {
            Ok(())
        } else {
            Err(self.errors)
        }
    }
}

/// Validates a content pack on its own.
///
/// # Errors
///
/// Every failed check, with its location.
pub fn validate_content(content: &ContentPack) -> Result<(), Vec<ValidationError>> {
    let mut c = Checker::default();
    let rules = &content.ruleset;
    c.check(rules.tick_ms > 0, "/ruleset/tickMs", "must be positive");
    c.check(
        rules
            .turn_time
            .options_ms
            .contains(&rules.turn_time.default_ms),
        "/ruleset/turnTime/defaultMs",
        "must be one of optionsMs",
    );
    c.check(
        rules.players_per_client.default >= 1
            && rules.players_per_client.default <= rules.players_per_client.max,
        "/ruleset/playersPerClient",
        "default must be in 1..=max",
    );
    c.check(
        rules.limits.score_limit_by_clients.len() == 10,
        "/ruleset/limits/scoreLimitByClients",
        "needs 10 entries",
    );
    c.check(
        rules.aim.base_trajectory_by_mission_type.len() == 3,
        "/ruleset/aim",
        "needs 3 mission types",
    );
    for (i, odds) in content.field_items.odds.iter().enumerate() {
        c.check(
            content.field_items.defs.contains_key(&odds.item),
            &format!("/fieldItems/odds/{i}/item"),
            "unknown field item",
        );
    }
    c.check(
        !content.field_items.odds.is_empty(),
        "/fieldItems/odds",
        "needs at least one entry",
    );
    c.check(
        rules.wind.min_speed <= rules.wind.max_speed,
        "/ruleset/wind",
        "minSpeed above maxSpeed",
    );
    c.check(
        rules.wind.change_min_ms <= rules.wind.change_max_ms,
        "/ruleset/wind",
        "changeMinMs above changeMaxMs",
    );
    for (id, bot) in &content.bots {
        c.check(
            bot.max_damage > 0.0,
            &format!("/bots/{id}/maxDamage"),
            "must be positive",
        );
    }
    for (id, weapon) in &content.weapons {
        c.check(
            weapon.image.num_projectiles >= 1
                || weapon.engineering == Some(crate::content::Engineering::Decoy),
            &format!("/weapons/{id}/image/numProjectiles"),
            "must be at least 1",
        );
        c.check(
            weapon.image.power_rate >= 0.0,
            &format!("/weapons/{id}/image/powerRate"),
            "must be nonnegative (zero skips charging)",
        );
    }
    for (id, map) in &content.maps {
        c.check(
            content.environments.contains_key(id),
            &format!("/environments/{id}"),
            "every map needs its environment",
        );
        for (i, spawn) in map.spawns.iter().enumerate() {
            c.check(
                spawn.team >= 1 && spawn.team <= rules.teams.count,
                &format!("/maps/{id}/spawns/{i}/team"),
                "team out of range",
            );
        }
        validate_map(&mut c, id, map);
    }
    c.finish()
}

/// Checks the map's terrain, collision placements and physical zones.
fn validate_map(c: &mut Checker, id: &str, map: &crate::content::MapDef) {
    c.check(
        map.terrain.is_some() == map.terrain_file.is_some(),
        &format!("/maps/{id}/terrain"),
        "terrain and terrainFile must both be present or both be omitted",
    );
    if let Some(terrain_file) = &map.terrain_file {
        c.check(
            !terrain_file.is_empty(),
            &format!("/maps/{id}/terrainFile"),
            "must not be empty",
        );
    }
    if let Some(terrain) = &map.terrain {
        c.check(
            terrain.square_size > 0,
            &format!("/maps/{id}/terrain/squareSize"),
            "must be positive",
        );
    } else {
        c.check(
            map.water.is_empty(),
            &format!("/maps/{id}/water"),
            "water blocks require terrain",
        );
    }
    for (i, shape) in map.statics.iter().enumerate() {
        c.check(
            !shape.shape.is_empty() && shape.scale.iter().all(|s| *s > 0.0),
            &format!("/maps/{id}/statics/{i}"),
            "needs a shape and a positive scale",
        );
    }
    for (i, interior) in map.interiors.iter().enumerate() {
        c.check(
            !interior.interior.is_empty() && interior.scale.iter().all(|s| *s > 0.0),
            &format!("/maps/{id}/interiors/{i}"),
            "needs an interior and a positive scale",
        );
    }
    for (i, zone) in map.physical_zones.iter().enumerate() {
        c.check(
            zone.scale.iter().all(|s| s.is_finite() && *s > 0.0)
                && zone.velocity_mod.is_finite()
                && zone.gravity_mod.is_finite()
                && zone.applied_force.iter().all(|f| f.is_finite()),
            &format!("/maps/{id}/physicalZones/{i}"),
            "needs a positive finite scale and finite modifiers",
        );
    }
}

/// Validates a match state against the content pack it names.
///
/// # Errors
///
/// Every failed check, with its location.
pub fn validate_state(
    content: &ContentPack,
    state: &MatchState,
) -> Result<(), Vec<ValidationError>> {
    let mut c = Checker::default();
    let rules = &content.ruleset;
    c.check(
        state.content_version == content.content_version,
        "/contentVersion",
        "does not match the content pack",
    );
    let spawns = content.maps.get(&state.map_id).map(|map| map.spawns.len());
    c.check(spawns.is_some(), "/mapId", "unknown map");
    c.check(
        rules
            .turn_time
            .options_ms
            .contains(&state.settings.turn_time_ms),
        "/settings/turnTimeMs",
        "not an option",
    );
    c.check(
        state.settings.players_per_client <= rules.players_per_client.max,
        "/settings/playersPerClient",
        "above the maximum",
    );
    c.check(
        state.wind.speed == 0
            || (rules.wind.min_speed..=rules.wind.max_speed).contains(&state.wind.speed),
        "/wind/speed",
        "out of range",
    );
    c.check(
        spawns.is_none_or(|n| state.spawn_use.len() == n),
        "/spawnUse",
        "needs one entry per spawn",
    );

    let client_ids: BTreeSet<u8> = state.clients.iter().map(|client| client.id).collect();
    let bot_ids: BTreeSet<u32> = state.bots.iter().map(|bot| bot.id).collect();
    c.check(
        client_ids.len() == state.clients.len(),
        "/clients",
        "duplicate client id",
    );
    c.check(
        bot_ids.len() == state.bots.len(),
        "/bots",
        "duplicate bot id",
    );
    for (i, client) in state.clients.iter().enumerate() {
        let at = format!("/clients/{i}");
        c.check(
            client.team >= 1 && client.team <= rules.teams.count,
            &format!("{at}/team"),
            "team out of range",
        );
        c.check(
            content.bots.contains_key(&client.bot_def),
            &format!("{at}/botDef"),
            "unknown bot",
        );
        for item in &client.items {
            c.check(
                content.weapons.contains_key(item),
                &format!("{at}/items"),
                "unknown weapon",
            );
        }
        c.check(
            spawns.is_none_or(|n| client.spawn_history.len() == n),
            &format!("{at}/spawnHistory"),
            "one per spawn",
        );
        for id in client.bots.iter().chain(&client.parked_bots) {
            c.check(
                bot_ids.contains(id),
                &format!("{at}/bots"),
                "unknown bot entity",
            );
        }
    }
    for id in &state.playing_order {
        c.check(client_ids.contains(id), "/playingOrder", "unknown client");
    }
    if let Some(client) = state.loop_turn_client {
        c.check(
            state.playing_order.contains(&client),
            "/loopTurnClient",
            "client is outside playingOrder",
        );
    }
    if let Some(index) = state.turn.turn_client {
        c.check(
            usize::from(index) < state.playing_order.len(),
            "/turn/turnClient",
            "index out of playingOrder",
        );
    }
    check_entities(content, state, &bot_ids, &client_ids, &mut c);
    c.finish()
}

/// Checks bots, projectiles and the followed projectile of `state`.
fn check_entities(
    content: &ContentPack,
    state: &MatchState,
    bot_ids: &BTreeSet<u32>,
    client_ids: &BTreeSet<u8>,
    c: &mut Checker,
) {
    for (i, bot) in state.bots.iter().enumerate() {
        let at = format!("/bots/{i}");
        let def = content.bots.get(&bot.def_id);
        c.check(def.is_some(), &format!("{at}/defId"), "unknown bot");
        c.check(
            client_ids.contains(&bot.client_id),
            &format!("{at}/clientId"),
            "unknown client",
        );
        c.check(
            def.is_none_or(|def| bot.damage >= 0.0 && bot.damage <= def.max_damage),
            &format!("{at}/damage"),
            "outside 0..=maxDamage",
        );
        if let Some(weapon) = &bot.mounted_weapon {
            c.check(
                content.weapons.contains_key(weapon),
                &format!("{at}/mountedWeapon"),
                "unknown weapon",
            );
        }
        c.check(
            (0.0..=1.0).contains(&bot.image.power),
            &format!("{at}/image/power"),
            "outside 0..=1",
        );
        c.check(
            bot.id < state.next_entity_id,
            &format!("{at}/id"),
            "not below nextEntityId",
        );
    }
    for (i, projectile) in state.projectiles.iter().enumerate() {
        let at = format!("/projectiles/{i}");
        c.check(
            content.projectile(&projectile.weapon_id).is_some(),
            &format!("{at}/weaponId"),
            "unknown weapon",
        );
        c.check(
            bot_ids.contains(&projectile.owner_bot),
            &format!("{at}/ownerBot"),
            "unknown bot entity",
        );
        c.check(
            projectile.id < state.next_entity_id,
            &format!("{at}/id"),
            "not below nextEntityId",
        );
        c.check(
            !bot_ids.contains(&projectile.id),
            &format!("{at}/id"),
            "id used by a bot",
        );
    }
    for (i, item) in state.items.iter().enumerate() {
        let at = format!("/items/{i}");
        c.check(
            content.field_items.defs.contains_key(&item.item),
            &format!("{at}/item"),
            "unknown field item",
        );
        c.check(
            item.id < state.next_entity_id,
            &format!("{at}/id"),
            "not below nextEntityId",
        );
        c.check(
            !bot_ids.contains(&item.id) && !state.projectiles.iter().any(|p| p.id == item.id),
            &format!("{at}/id"),
            "id used by a bot or projectile",
        );
    }
    c.check(
        u32::try_from(state.items.len()).is_ok_and(|count| count <= content.field_items.max_items),
        "/items",
        "more than maxItems",
    );
    if let Some(followed) = state.turn.followed_projectile {
        c.check(
            state.projectiles.iter().any(|p| p.id == followed),
            "/turn/followedProjectile",
            "no such projectile",
        );
    }
}

/// Validates a render snapshot against the content pack it draws.
///
/// # Errors
///
/// Every failed check, with its location.
pub fn validate_snapshot(
    content: &ContentPack,
    snapshot: &RenderSnapshot,
) -> Result<(), Vec<ValidationError>> {
    let mut c = Checker::default();
    c.check(
        (0.0..1.0).contains(&snapshot.alpha),
        "/alpha",
        "outside 0..1",
    );
    c.check(
        snapshot.confirmed_tick <= snapshot.tick,
        "/confirmedTick",
        "ahead of tick",
    );
    for (i, entity) in snapshot.entities.iter().enumerate() {
        let known = match entity.kind {
            EntityKind::Bot => content.bots.contains_key(&entity.def_id),
            EntityKind::StaticShape => content
                .weapons
                .get(&entity.def_id)
                .is_some_and(|def| def.deployed_shape.is_some()),
            EntityKind::Projectile => content.projectile(&entity.def_id).is_some(),
            EntityKind::Item => content.field_items.defs.contains_key(&entity.def_id),
        };
        c.check(
            known,
            &format!("/entities/{i}/defId"),
            "unknown content key",
        );
        c.check(
            (0.0..=1.0).contains(&entity.opacity),
            &format!("/entities/{i}/opacity"),
            "outside 0..=1",
        );
        c.check(
            (0.0..=entity.max_health).contains(&entity.health),
            &format!("/entities/{i}/health"),
            "outside 0..=maxHealth",
        );
        if let Some(weapon) = &entity.mounted_weapon {
            c.check(
                content.weapons.contains_key(weapon),
                &format!("/entities/{i}/mountedWeapon"),
                "unknown content key",
            );
        }
    }
    for (i, tray) in snapshot.hud.tray.iter().enumerate() {
        c.check(
            content.weapons.contains_key(&tray.item),
            &format!("/hud/tray/{i}/item"),
            "unknown content key",
        );
    }
    if let Some(follow) = snapshot.camera.follow {
        c.check(
            snapshot.entities.iter().any(|e| e.id == follow),
            "/camera/follow",
            "no such entity",
        );
    }
    c.finish()
}
