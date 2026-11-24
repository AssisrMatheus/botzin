//! Engineering callbacks driven by their registered image and projectile definitions.
use super::harness::Sim;
use crate::flight::BallisticFlight;
use crate::projectile::ProjectileStep;
use crate::render::{View, render_snapshot};
use crate::tick::Ctx;
use crate::world::FlatWorld;
use botzin_game_schema::snapshot::{EntityKind, GameEvent};
use botzin_game_schema::state::{InventoryEntry, ProjectileState};

/// A stationary flat arena, with the shooter well away from the impact.
fn arena() -> (Sim, FlatWorld) {
    let mut sim = Sim::new(&[1, 2], [4, 7]);
    sim.state.bots[0].position = [0.0, 0.0, 0.0];
    sim.state.bots[1].position = [50.0, 0.0, 0.0];
    let world = FlatWorld::new(sim.content.maps["world_1"].mission_area, 0.0);
    (sim, world)
}

/// One real projectile tick crossing a flat surface.
fn impact(sim: &mut Sim, world: &FlatWorld, key: &str, x: f32) {
    let id = crate::access::alloc_entity_id(&mut sim.state);
    sim.state.projectiles.push(ProjectileState {
        id,
        weapon_id: key.to_owned(),
        owner_bot: sim.state.bots[0].id,
        owner_client: sim.state.bots[0].client_id,
        position: [x, 0.0, 0.25],
        velocity: [0.0, 0.0, -30.0],
        spawned_at_ms: 0,
        counter: 8,
        exploded_at_ms: None,
        follow: false,
        launch_position: None,
        pending_inheritance: false,
        guided_velocity: None,
    });
    let mut ctx = Ctx::new(&sim.content, world, 1);
    let _removed = BallisticFlight.step(&mut ctx, &mut sim.state, 32).unwrap();
    sim.log.extend(ctx.into_events());
}

#[test]
/// `WallPistolProjectile::onCollision` rejects players within 2.5; `onExplode` overrides radius damage.
fn wall_placement_is_persistent_and_blocks_the_next_projectile() {
    let (mut sim, world) = arena();
    impact(&mut sim, &world, "WallPistol", 0.0);
    assert_eq!(sim.state.walls.len(), 0);
    assert_eq!(sim.state.bots[0].damage, 0.0);
    impact(&mut sim, &world, "WallPistol", 12.0);
    assert_eq!(sim.state.walls.len(), 1);
    let wall = sim.state.walls[0];
    let view = render_snapshot(View {
        content: &sim.content,
        curr: &sim.state,
        prev: &sim.state,
        events: vec![],
        alpha: 0.0,
    });
    assert!(
        view.entities.iter().any(|e| e.id == wall.id
            && e.kind == EntityKind::StaticShape
            && e.def_id == "WallPistol")
    );
    let index = botzin_snapshot::ContentIndex::from_pack(&sim.content);
    let bytes = botzin_snapshot::write(&view, &index, botzin_snapshot::TailMode::Include).unwrap();
    let decoded = botzin_snapshot::read(&bytes, &index, None).unwrap();
    assert_eq!(decoded.entities, view.entities);
    let ray = crate::engineering::wall_ray(
        &sim.state,
        &sim.content,
        [12.0, -8.0, 2.0],
        [12.0, 8.0, 2.0],
    );
    let crossing = ray.unwrap();
    let mut shot = sim.state.projectiles.last().unwrap().clone();
    shot.position = [12.0, crossing.point[1] - 0.5, 2.0];
    shot.velocity = [0.0, 40.0, 0.0];
    shot.exploded_at_ms = None;
    shot.id = crate::access::alloc_entity_id(&mut sim.state);
    let id = shot.id;
    sim.state.projectiles.push(shot);
    let mut ctx = Ctx::new(&sim.content, &world, 2);
    let _removed = BallisticFlight.step(&mut ctx, &mut sim.state, 64).unwrap();
    assert!(
        sim.state
            .projectiles
            .iter()
            .any(|p| p.id == id && p.exploded_at_ms == Some(64))
    );
    assert_eq!(sim.state.walls.len(), 1);
}

#[test]
/// The two teleport projectiles share placement, transform scheduling and fade timing (teleportgun.cs:127–154).
fn teleports_fade_move_and_emit_the_scripted_effect() {
    for key in ["TeleportGun", "GuidedTeleport"] {
        let (mut sim, world) = arena();
        impact(&mut sim, &world, key, 15.0);
        let fade = sim.state.bots[0].engineering_fade.unwrap();
        let destination = fade.destination.unwrap();
        assert_eq!(crate::engineering::opacity(fade, 282), 0.5);
        assert_eq!(crate::engineering::opacity(fade, 632), 0.0);
        assert_eq!(crate::engineering::opacity(fade, 882), 0.5);
        crate::engineering::step(&mut sim.state, 531);
        assert_eq!(sim.state.bots[0].position, [0.0; 3]);
        crate::engineering::step(&mut sim.state, 532);
        assert_eq!(sim.state.bots[0].position, destination);
        let effects = sim.game(|e| {
            if let GameEvent::TeleportEffect { position } = e {
                Some(*position)
            } else {
                None
            }
        });
        assert_eq!(effects.len(), 1);
        assert_eq!(effects[0].1[2] + 0.1, destination[2]);
        assert_eq!(
            crate::frame::event_code(&GameEvent::TeleportEffect {
                position: destination
            }),
            14
        );
    }
}

#[test]
/// All nine occupied boxes refund one round; `DecoyProducer`'s failed first or second cast consumes nothing.
fn blocked_teleport_refunds_its_own_ammunition() {
    let (mut sim, world) = arena();
    let owner = sim.state.bots[0].id;
    sim.state.bots[0].inventory.push(InventoryEntry {
        item: "TeleportGunAmmo".into(),
        count: 0,
    });
    sim.state.bots[1].position = [15.0, 0.0, 0.0];
    sim.content
        .bots
        .get_mut("Bot01Shape")
        .unwrap()
        .armor
        .bounding_box = [8.0; 3];
    impact(&mut sim, &world, "TeleportGun", 15.0);
    assert!(
        crate::access::bot(&sim.state, owner)
            .unwrap()
            .engineering_fade
            .is_none()
    );
    assert_eq!(sim.state.bots[0].inventory.last().unwrap().count, 1);
}

#[test]
/// `createDecoy` copies the source shape, damage and name, takes one slot but no `numPlayers`, and never earns a kill.
fn decoy_is_a_control_slot_and_dies_without_scoring() {
    let (mut sim, world) = arena();
    let client = sim.state.bots[0].client_id;
    sim.state.turn.turn_client = sim
        .state
        .playing_order
        .iter()
        .position(|id| *id == client)
        .map(|i| u8::try_from(i).unwrap());
    sim.state.schedules.end_turn = Some(15000);
    let source = &mut sim.state.bots[0];
    let id = source.id;
    source.yaw = 0.0;
    source.pitch = 0.0;
    source.damage = 10.0;
    source.mounted_weapon = Some("DecoyProducer".into());
    source.inventory.push(InventoryEntry {
        item: "DecoyProducerAmmo".into(),
        count: 3,
    });
    let mut ctx = Ctx::new(&sim.content, &world, 1);
    let result = crate::turn::on_fire(&mut sim.state, &mut ctx, 32, id).unwrap();
    assert!(result.is_none());
    assert_eq!(sim.state.bots.len(), 3);
    let decoy = sim.state.bots.last().unwrap();
    let decoy_id = decoy.id;
    assert_eq!(decoy.decoy_source, Some(id));
    assert_eq!(decoy.damage, 10.0);
    assert_eq!(decoy.name, sim.state.bots[0].name);
    assert_eq!(decoy.inventory.last().unwrap().count, 1);
    assert_eq!(sim.state.bots[0].inventory.last().unwrap().count, 1);
    assert!(sim.state.bots[0].mounted_weapon.is_none());
    let owner = sim
        .state
        .clients
        .iter()
        .position(|c| c.id == client)
        .unwrap();
    assert!(sim.state.clients[owner].bots.contains(&decoy_id));
    assert_eq!(
        crate::engineering::num_players(&sim.state, &sim.state.clients[owner]),
        1
    );
    crate::damage::apply_damage(
        &mut sim.state,
        &mut ctx,
        64,
        decoy_id,
        Some(1),
        1.0,
        "test",
        crate::damage::DamageKind::Direct,
    )
    .unwrap();
    assert_eq!(
        sim.state
            .bots
            .last()
            .unwrap()
            .last_damage
            .as_ref()
            .unwrap()
            .amount,
        100.0
    );
    assert_eq!(sim.state.clients[1].kills, 0);
    crate::respawn::remove_player(&mut sim.state, &mut ctx, 5064, decoy_id).unwrap();
    assert!(crate::access::bot(&sim.state, decoy_id).is_none());
    assert_eq!(sim.state.clients[owner].parked_bots.len(), 0);
}

#[test]
/// Rejected placement plays the scripted sound but leaves the item mounted and its ammunition untouched.
fn decoy_miss_preserves_inventory_and_turn_clock() {
    let (mut sim, _) = arena();
    let shooter = &mut sim.state.bots[0];
    let id = shooter.id;
    let client = shooter.client_id;
    shooter.mounted_weapon = Some("DecoyProducer".into());
    shooter.inventory.push(InventoryEntry {
        item: "DecoyProducerAmmo".into(),
        count: 1,
    });
    sim.state.turn.turn_client = sim
        .state
        .playing_order
        .iter()
        .position(|c| *c == client)
        .map(|i| u8::try_from(i).unwrap());
    sim.state.schedules.end_turn = Some(16000);
    sim.act(|state, ctx| {
        crate::engineering::create_decoy(state, ctx, id, "DecoyProducer", 32).unwrap();
    });
    assert_eq!(sim.state.bots.len(), 2);
    assert_eq!(sim.state.bots[0].inventory.last().unwrap().count, 1);
    assert_eq!(
        sim.state.bots[0].mounted_weapon.as_deref(),
        Some("DecoyProducer")
    );
    assert_eq!(sim.state.schedules.end_turn, Some(16000));
    assert_eq!(
        sim.game(
            |e| matches!(e,GameEvent::ShotFired{weapon_id,..} if weapon_id=="DecoyProducer")
                .then_some(())
        )
        .len(),
        1
    );
}

#[test]
/// `Armor::onRemove` removes the owner's clones from all slots, fades them out, then deletes them at 500 ms.
fn source_removal_fades_and_deletes_its_decoys() {
    let (mut sim, _) = arena();
    let source = sim.state.bots[0].id;
    let mut child = sim.state.bots[0].clone();
    child.id = crate::access::alloc_entity_id(&mut sim.state);
    child.slot = 1;
    child.decoy_source = Some(source);
    let id = child.id;
    let owner = sim
        .state
        .clients
        .iter()
        .position(|c| c.id == child.client_id)
        .unwrap();
    sim.state.clients[owner].bots.push(id);
    sim.state.bots.push(child);
    sim.act(|state, ctx| crate::respawn::remove_player(state, ctx, 32, source).unwrap());
    assert!(!sim.state.clients[owner].bots.contains(&id));
    let fade = crate::access::bot(&sim.state, id)
        .unwrap()
        .engineering_fade
        .unwrap();
    assert!(fade.delete);
    assert_eq!(crate::engineering::opacity(fade, 282), 0.5);
    crate::engineering::step(&mut sim.state, 532);
    assert!(crate::access::bot(&sim.state, id).is_none());
}

#[test]
/// Mission cleanup removes placed shapes, decoys, and the delayed transform of a reused player.
fn mission_restart_discards_engineering_objects_and_schedules() {
    let (mut sim, world) = arena();
    impact(&mut sim, &world, "WallPistol", 12.0);
    impact(&mut sim, &world, "TeleportGun", 18.0);
    let mut decoy = sim.state.bots[0].clone();
    decoy.id = crate::access::alloc_entity_id(&mut sim.state);
    decoy.slot = 1;
    decoy.decoy_source = Some(sim.state.bots[0].id);
    sim.state.bots.push(decoy);
    sim.act(|state, ctx| crate::turn::end_mission(state, ctx, 320).unwrap());
    assert_eq!(sim.state.walls.len(), 0);
    assert_eq!(sim.state.bots.len(), 2);
    assert!(
        sim.state
            .bots
            .iter()
            .all(|bot| bot.engineering_fade.is_none() && bot.decoy_source.is_none())
    );
}
