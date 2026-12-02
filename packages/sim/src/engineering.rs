//! Server-side engineering callbacks from base/server/weapons/{wallpistol,teleportgun,guidedteleport,decoyproducer}.cs.
use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::{ContentPack, Engineering, WeaponDef};
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{
    ActionPose, ClientState, DeployedWall, EngineeringFade, InventoryEntry, Life, MatchState,
    ProjectileState,
};

use crate::access::{alloc_entity_id, bot, bot_mut, client_mut};
use crate::collide::{Plane, box_planes};
use crate::damage_model::WorldBox;
use crate::error::SimError;
use crate::events::TickEventKind;
use crate::fmath::{add, add_scaled, dot, sub};
use crate::tick::Ctx;
use crate::world::{CollisionFace, WorldHit, WorldQuery};

/// Visits collision triangles of the deployed DTS instances in world coordinates.
pub(crate) fn wall_faces(
    state: &MatchState,
    content: &ContentPack,
    mut visit: impl FnMut(CollisionFace<'_>),
) {
    for wall in &state.walls {
        let Some(def) = content
            .weapons
            .values()
            .find(|def| def.item_id == wall.item_id)
        else {
            continue;
        };
        let (sin, cos) = crate::dmath::sin_cosf(wall.yaw);
        for face in &def.deployed_faces {
            let points =
                face.map(|[x, y, z]| add(wall.position, [x * cos - y * sin, x * sin + y * cos, z]));
            let plane = Plane::through(points[0], points[1], points[2]);
            visit(CollisionFace {
                vertices: &points,
                normal: plane.n,
                d: plane.d,
                is_static: true,
            });
        }
    }
}

/// Closest intersection with a deployed shape's collision triangles.
pub(crate) fn wall_ray(
    state: &MatchState,
    content: &ContentPack,
    from: Vec3,
    to: Vec3,
) -> Option<WorldHit> {
    let mut closest: Option<WorldHit> = None;
    let direction = sub(to, from);
    wall_faces(state, content, |face| {
        let denom = dot(direction, face.normal);
        if denom >= 0.0 {
            return;
        }
        let t = -(dot(from, face.normal) + face.d) / denom;
        if !(0.0..=1.0).contains(&t) || closest.is_some_and(|old| old.t <= t) {
            return;
        }
        let point = add_scaled(from, direction, t);
        let [first, second, third] = face.vertices else {
            return;
        };
        let inside = [(*first, *second), (*second, *third), (*third, *first)]
            .iter()
            .all(|(start, end)| {
                let [edge_x, edge_y, edge_z] = sub(*end, *start);
                let [dx, dy, dz] = sub(point, *start);
                dot(
                    [
                        edge_y * dz - edge_z * dy,
                        edge_z * dx - edge_x * dz,
                        edge_x * dy - edge_y * dx,
                    ],
                    face.normal,
                ) <= 0.0
            });
        if inside {
            closest = Some(WorldHit {
                point,
                t,
                normal: face.normal,
            });
        }
    });
    closest
}

/// Script player radius and box searches test the world bounds of players in the scene.
fn player_boxes<'a>(
    state: &'a MatchState,
    content: &'a ContentPack,
) -> impl Iterator<Item = WorldBox> + 'a {
    state
        .bots
        .iter()
        .filter(|player| player.life != Life::Parked)
        .filter_map(|player| {
            Some(WorldBox::player_yawed(
                player.position,
                content.bots.get(&player.def_id)?.armor.bounding_box,
                player.yaw,
            ))
        })
}

/// `containerBoxEmpty`(mask, center, "0.9"), checking the shape faces and optionally the mission's terrain and interiors.
/// Stock comparison: engine/sim/sceneObject.cc, `containerBoxEmpty`.
fn box_empty(state: &MatchState, ctx: &mut Ctx<'_>, position: Vec3, mission: bool) -> bool {
    let min = sub(position, [0.9; 3]);
    let max = add(position, [0.9; 3]);
    let search = WorldBox { min, max };
    let item_blocks = state
        .items
        .iter()
        .filter_map(|item| crate::field_items::item_box(&ctx.content.field_items, item))
        .any(|(low, high)| crate::field_items::overlaps(&search, low, high));
    if item_blocks
        || player_boxes(state, ctx.content)
            .any(|p| crate::field_items::overlaps(&search, p.min, p.max))
    {
        return false;
    }
    let mut scratch = ctx.take_collision();
    let planes = box_planes(min, max);
    let mut blocked = false;
    let mut test = |face: CollisionFace<'_>| {
        blocked |= scratch.clip_face(face, &planes);
    };
    wall_faces(state, ctx.content, &mut test);
    if mission {
        let modeled = ctx.world.visit_collision_faces(min, max, &mut test);
        if modeled.is_none() {
            blocked |= ctx
                .world
                .ground_height(position[0], position[1])
                .is_some_and(|z| min[2] <= z && max[2] >= z);
        }
    }
    ctx.return_collision(scratch);
    !blocked
}

/// First empty placement along the impact normal, shared by the projectile callback and CPU landing check.
/// script:base/server/weapons/teleportgun.cs
pub(crate) fn teleport_destination(
    state: &MatchState,
    ctx: &mut Ctx<'_>,
    point: Vec3,
    normal: Vec3,
) -> Option<Vec3> {
    (0..=8_u8).find_map(|step| {
        let offset = f32::from(step) * 0.4;
        box_empty(state, ctx, add_scaled(point, normal, offset + 1.0), true)
            .then(|| add_scaled(point, normal, offset + 0.1))
    })
}

/// `TeleportGunProjectile` and `GuidedTeleportProjectile` share their collision script; `WallPistol` places a static.
/// All three override `onExplode` with an empty callback.
pub(crate) fn impact(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: u32,
    shot: &ProjectileState,
    normal: Vec3,
    wall_hit: bool,
    weapon: &WeaponDef,
) {
    if wall_hit {
        return;
    }
    let Some(owner) = bot(state, shot.owner_bot) else {
        return;
    };
    match weapon.engineering {
        Some(Engineering::Wall) => {
            let yaw = owner.yaw;
            if player_boxes(state, ctx.content)
                .any(|box_| box_.within_search_radius(shot.position, 2.5))
            {
                return;
            }
            let id = alloc_entity_id(state);
            state.walls.push(DeployedWall {
                id,
                item_id: weapon.item_id,
                position: shot.position,
                yaw,
            });
        }
        Some(Engineering::Teleport) => {
            if let Some(destination) = teleport_destination(state, ctx, shot.position, normal) {
                if let Some(owner) = bot_mut(state, shot.owner_bot) {
                    owner.engineering_fade = Some(fade(now, Some(destination), None, false));
                }
                effect(ctx, now, shot.position);
                return;
            }
            if let Some(ammo) = bot_mut(state, shot.owner_bot).and_then(|bot| {
                bot.inventory
                    .iter_mut()
                    .find(|e| e.item.strip_suffix("Ammo") == Some(&shot.weapon_id))
            }) {
                ammo.count = ammo.count.saturating_add(1).min(weapon.ammo.max);
            }
        }
        _ => {}
    }
}

/// `spawnTeleportEffect`, script:base/server/fxdata.cs:2064.
fn effect(ctx: &mut Ctx<'_>, now: u32, position: Vec3) {
    ctx.emit(
        now,
        TickEventKind::Game(GameEvent::TeleportEffect { position }),
    );
}

/// Start of the scripted two-phase fade.
const fn fade(
    now: u32,
    destination: Option<Vec3>,
    yaw: Option<f32>,
    hidden: bool,
) -> EngineeringFade {
    EngineeringFade {
        start_ms: now,
        destination,
        yaw,
        hidden,
        delete: false,
    }
}

/// Render opacity through the outgoing fade, invisible delay, and incoming fade.
pub(crate) fn opacity(fade: EngineeringFade, now: u32) -> f32 {
    let elapsed = u16::try_from(now.saturating_sub(fade.start_ms)).unwrap_or(u16::MAX);
    if elapsed < 500 && !fade.hidden {
        1.0 - f32::from(elapsed) / 500.0
    } else if fade.delete {
        0.0
    } else {
        f32::from(elapsed.saturating_sub(600).min(500)) / 500.0
    }
}

/// Delivers the object schedules for transform and fade on their first due tick.
pub(crate) fn step(state: &mut MatchState, now: u32) {
    state.bots.retain_mut(|bot| {
        let Some(fade) = &mut bot.engineering_fade else {
            return true;
        };
        let elapsed = now.saturating_sub(fade.start_ms);
        if elapsed >= 500 {
            if fade.delete {
                return false;
            }
            if let Some(pos) = fade.destination.take() {
                bot.position = pos;
            }
            if let Some(yaw) = fade.yaw.take() {
                bot.yaw = yaw;
            }
        }
        if elapsed >= 1100 {
            bot.engineering_fade = None;
        }
        true
    });
}

/// A client's `numPlayers` excludes its decoys even though they occupy selectable player slots (game.cs:727).
pub(crate) fn num_players(state: &MatchState, client: &ClientState) -> usize {
    client
        .bots
        .iter()
        .filter(|id| bot(state, **id).is_some_and(|p| p.decoy_source.is_none()))
        .count()
}

/// Probes first along the actual image muzzle and then five units down; the placement query excludes the shooter.
fn decoy_point(
    state: &MatchState,
    ctx: &mut Ctx<'_>,
    id: u32,
    image: &botzin_game_schema::content::ImageDef,
) -> Option<Vec3> {
    let player = bot(state, id)?;
    let mut action = player.action;
    let mut playback = player.action_playback;
    let rig = ctx.content.player_rig(&player.def_id);
    crate::action::advance_for_bot(&player.def_id, rig, &mut action, &mut playback);
    let shot = crate::muzzle_aim::sample(ctx.content, state, ctx.world, player, image, &playback);
    let base = shot.point;
    let front = shot.vector;
    let point = add_scaled(base, front, 2.5);
    let cast = crate::flight::ProjectileWorld {
        world: ctx.world,
        state,
        content: ctx.content,
        owner: Some(player.id),
        hit: std::cell::Cell::new(None),
        wall_hit: std::cell::Cell::new(false),
    };
    let hit = cast
        .cast_hit(base, point)
        .or_else(|| cast.cast_hit(point, add(point, [0.0, 0.0, -5.0])))?;
    let spawn = add(hit.point, hit.normal);
    if !box_empty(state, ctx, spawn, false) {
        return None;
    }
    Some(spawn)
}

/// `DecoyProducerImage::onFire`, decompiled/base/server/weapons/decoyproducer.cs:210–284.
pub(crate) fn create_decoy(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    id: u32,
    weapon_key: &str,
    now: u32,
) -> Result<(), SimError> {
    let Some(player) = bot(state, id) else {
        return Ok(());
    };
    let weapon = ctx
        .content
        .weapons
        .get(weapon_key)
        .ok_or_else(|| SimError::UnknownWeapon(weapon_key.to_owned()))?;
    let client_id = player.client_id;
    if !crate::turn::is_client_turn(state, client_id) {
        return Ok(());
    }
    let source_id = player.decoy_source.unwrap_or(id);
    let player_pose = (player.position, player.yaw);
    let weapon_id = ctx.copy_text(weapon_key);
    ctx.emit(
        now,
        TickEventKind::Game(GameEvent::ShotFired {
            bot_id: id,
            weapon_id,
        }),
    );
    let Some(spawn) = decoy_point(state, ctx, id, &weapon.image) else {
        return Ok(());
    };
    let Some(slot) = crate::respawn::free_slot(state, client_id) else {
        return Ok(());
    };
    let Some(source) = bot(state, source_id) else {
        return Ok(());
    };
    let damage = source.damage;
    let name = source.name.clone();
    let def = source.def_id.clone();
    let Some(shooter) = bot_mut(state, id) else {
        return Ok(());
    };
    let Some(ammo) = shooter
        .inventory
        .iter_mut()
        .find(|e| e.item.strip_suffix("Ammo") == Some(weapon_key))
    else {
        return Ok(());
    };
    if ammo.count == 0 {
        return Ok(());
    }
    ammo.count -= 1;
    let transfer = ammo.count > 1;
    if transfer {
        ammo.count -= 1;
    }
    shooter.mounted_weapon = None;
    crate::action::set_root(
        &mut shooter.action,
        &mut shooter.action_playback,
        ActionPose::Root,
    );
    let decoy_id = crate::respawn::create_bot(state, ctx, client_id, slot)?;
    let new_pose = (spawn, player_pose.1 + 3.146);
    let swap = crate::rng::range(&mut state.rng, crate::rng::Stream::Items, 0, 1) != 0;
    let (player_pose, decoy_pose) = if swap {
        (new_pose, player_pose)
    } else {
        (player_pose, new_pose)
    };
    if let Some(decoy) = bot_mut(state, decoy_id) {
        decoy.decoy_source = Some(source_id);
        decoy.damage = damage;
        decoy.name = name;
        decoy.def_id = def;
        decoy.inventory.clear();
        if transfer {
            decoy.inventory.push(InventoryEntry {
                item: ctx.copy_text(weapon_key),
                count: 1,
            });
            decoy.inventory.push(InventoryEntry {
                item: crate::image::ammo_item(weapon_key),
                count: 1,
            });
        }
        decoy.position = decoy_pose.0;
        decoy.yaw = decoy_pose.1;
        decoy.engineering_fade = Some(fade(now, None, None, true));
    }
    if let Some(shooter) = bot_mut(state, id) {
        shooter.engineering_fade = Some(fade(now, Some(player_pose.0), Some(player_pose.1), false));
    }
    let control = crate::rng::range(&mut state.rng, crate::rng::Stream::Items, 0, 1) != 0;
    if let Some(owner) = client_mut(state, client_id) {
        owner.bots.push(decoy_id);
        if control {
            owner.player = Some(decoy_id);
            owner.player_num = u8::try_from(slot).unwrap_or(0);
        }
    }
    effect(ctx, now, decoy_pose.0);
    effect(ctx, now, player_pose.0);
    Ok(())
}
