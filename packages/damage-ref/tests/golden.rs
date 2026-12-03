//! T-038 oracle: the reference functions reproduce every damage amount recorded in the two golden traces
//! (`work/traces/t-054-golden-2/` and `work/traces/t-042-golden-1a/`) to the nearest hit point, in fact bit for bit,
//! and the additive clamp, the kill, the dead-target rule and the respawn reset along the recorded chains.
//!
//! Record layout (`tooling/index.md`, trace-capture): `impact <proj> <tick> <pos xyz> <normal xyz> ...`;
//! `damage <addr> <before> <max> <invincible u8> <amount> <after> <pos xyz>` (the `bin:0x4c2ec0` argument and the
//! `bin:0x4c29e0` reads); `bot <addr> <pos xyz> <team> <damage> <max> <invincible>`.
//!
//! The tests read original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety), so they are `#[ignore]`d in a clean
//! checkout. Run them with `cargo test -p botzin-damage-ref --test golden -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_damage_ref::{
    Armour, DamageState, Explosion, Health, Vec3, WorldBox, apply_damage, armour_step,
    explosion_coverage, impulse_vector, radius_damage, reset, search_order,
};
use botzin_game_schema::content::ContentPack;
use botzin_sim::terrain_world::TerrainWorld;

/// The MVP content pack, whose `maps.world_1` carries the terrain placement.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// Result of a fallible test step.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// A `0x...` word as an `f32`.
fn float(word: &str) -> Check<f32> {
    Ok(f32::from_bits(u32::from_str_radix(
        word.trim_start_matches("0x"),
        16,
    )?))
}

/// The three floats at `words[at..at + 3]`.
fn vec3(words: &[&str], at: usize) -> Check<Vec3> {
    let word = |i: usize| words.get(i).copied().ok_or("short trace record");

    Ok([
        float(word(at)?)?,
        float(word(at + 1)?)?,
        float(word(at + 2)?)?,
    ])
}

/// One `damage` record: a call of `ShapeBase::applyDamage`.
struct Damage {
    /// The shape.
    address: String,
    /// Damage level before the call.
    before: f32,
    /// `maxDamage` read in `setDamageLevel`.
    max: f32,
    /// The amount argument.
    amount: f32,
    /// Damage level after the call.
    after: f32,
    /// The shape's position at the call.
    position: Vec3,
}

/// One `bot` record: a player read at the first player tick after the fire path.
struct Bot {
    /// The shape.
    address: String,
    /// Position.
    position: Vec3,
    /// Damage level.
    level: f32,
}

/// One recorded shot.
struct Shot {
    /// `trace/shot-n`, for messages.
    name: String,
    /// The dispatched impact point (the script's `%position`).
    impact: Vec3,
    /// The `bot` records.
    bots: Vec<Bot>,
    /// The `damage` records, in call order.
    damages: Vec<Damage>,
}

/// Parses `<trace>/shot-<n>.txt`.
fn shot(trace: &str, n: u32) -> Check<Shot> {
    let path = root().join(format!("work/traces/{trace}/shot-{n}.txt"));
    let text = fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()))?;
    let mut impact = None;
    let mut bots = Vec::new();
    let mut damages = Vec::new();

    for line in text.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        let at = |i: usize| words.get(i).copied().ok_or("short trace record");
        match words.first().copied() {
            Some("impact") => impact = Some(vec3(&words, 3)?),
            Some("bot") => bots.push(Bot {
                address: at(1)?.to_owned(),
                position: vec3(&words, 2)?,
                level: float(at(6)?)?,
            }),
            Some("damage") => damages.push(Damage {
                address: at(1)?.to_owned(),
                before: float(at(2)?)?,
                max: float(at(3)?)?,
                amount: float(at(5)?)?,
                after: float(at(6)?)?,
                position: vec3(&words, 7)?,
            }),
            _ => {}
        }
    }

    Ok(Shot {
        name: format!("{trace}/shot-{n}"),
        impact: impact.ok_or("no impact record")?,
        bots,
        damages,
    })
}

/// The recorded shots in capture order: golden-2 (separate bot, kill, clamp, respawn) then golden-1a.
fn all_shots() -> Check<Vec<Shot>> {
    let mut shots = Vec::new();
    for n in 1..=4 {
        shots.push(shot("t-054-golden-2", n)?);
    }
    for n in 1..=3 {
        shots.push(shot("t-042-golden-1a", n)?);
    }

    Ok(shots)
}

/// The decompiled script `base/server/<name>` as text.
fn script(name: &str) -> Check<String> {
    let path = root()
        .join("work/scripts/decompiled/base/server")
        .join(name);

    fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()).into())
}

/// The value of `field = "..."` or `field = ...;` on the first line after `anchor`.
fn field_after(text: &str, anchor: &str, field: &str) -> Check<String> {
    let start = text
        .find(anchor)
        .ok_or_else(|| format!("no {anchor} in the script"))?;
    let rest = text.get(start..).ok_or("bad anchor offset")?;
    let line = rest
        .lines()
        .find(|line| line.trim_start().starts_with(&format!("{field} =")))
        .ok_or_else(|| format!("no {field} after {anchor}"))?;
    let value = line
        .split_once('=')
        .ok_or("no =")?
        .1
        .trim()
        .trim_end_matches(';')
        .trim_matches('"');

    Ok(value.to_owned())
}

/// A script number or a product of two (`18.0 * 80.0`, the form `radiusImpulse` is stored in).
fn number(text: &str) -> Check<f64> {
    text.split('*')
        .map(|part| part.trim().parse::<f64>())
        .try_fold(1.0, |product, part| {
            Ok::<f64, Box<dyn std::error::Error>>(product * part?)
        })
}

/// The `SingleCannonProjectile` explosion values and `Bot01Shape` box and mass, from the decompiled scripts.
struct Data {
    /// `radiusDamage`, `damageRadius` and `radiusImpulse` of `SingleCannonProjectile`.
    explosion: (f64, f64, f64),
    /// `Bot01Shape.boundingBox`.
    bounding_box: Vec3,
    /// `maxDamage` of the player datablock.
    max_damage: f32,
}

/// Reads [`Data`] from `work/scripts/decompiled`.
fn data() -> Check<Data> {
    let cannon = script("weapons/singlecannon.cs")?;
    let anchor = "datablock ProjectileData(SingleCannonProjectile)";
    let player = script("player.cs")?;
    let bot = "datablock PlayerData(Bot01Shape";
    let sizes: Vec<f32> = field_after(&player, bot, "boundingBox")?
        .split_whitespace()
        .map(str::parse)
        .collect::<Result<_, _>>()?;
    let [bx, by, bz] = sizes[..] else {
        return Err("boundingBox is not three numbers".into());
    };

    Ok(Data {
        explosion: (
            number(&field_after(&cannon, anchor, "radiusDamage")?)?,
            number(&field_after(&cannon, anchor, "damageRadius")?)?,
            number(&field_after(&cannon, anchor, "radiusImpulse")?)?,
        ),
        bounding_box: [bx, by, bz],
        max_damage: field_after(&player, "datablock PlayerData(DefaultShape)", "maxDamage")?
            .parse()?,
    })
}

/// `world_1`'s terrain, placed from the content pack alone (as `packages/sim/tests/terrain_golden.rs`).
fn world_1() -> Check<TerrainWorld> {
    let bytes = fs::read(root().join("work/assets/data/missions/world_1.ter"))?;
    let terrain = botzin_terrain::parse(&bytes)?;
    let content: ContentPack = serde_json::from_str(CONTENT)?;
    let map = content.maps.get("world_1").ok_or("no world_1 in content")?;

    Ok(TerrainWorld::from_content(&terrain, map)?)
}

/// The explosion of `SingleCannonProjectile` at `position`.
fn explosion(data: &Data, position: Vec3) -> Explosion {
    Explosion {
        position,
        radius: data.explosion.1,
        damage: data.explosion.0,
        impulse: data.explosion.2,
    }
}

/// Coverage of `target` from `position`, with the terrain as the only occluder.
fn coverage(world: &TerrainWorld, position: Vec3, target: &WorldBox) -> f32 {
    explosion_coverage(position, target.center(), |from, to| {
        world.cast_ray(from, to).is_some()
    })
}

#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and the golden traces under work/"]
/// Every recorded `applyDamage` amount (8 in the two traces) is the reference's radius damage, armour step and
/// `%g` string, bit for bit, with full terrain coverage and the box and falloff recovered in
/// `docs/research/physics.md`.
#[expect(
    clippy::print_stderr,
    reason = "the per-hit errors are the oracle's measurement; `cargo test -- --nocapture` shows them"
)]
fn recorded_amounts_reproduce_to_the_hit_point() {
    let data = data().unwrap();
    let world = world_1().unwrap();
    let mut worst = 0.0_f32;
    let mut count = 0;

    for shot in all_shots().unwrap() {
        for hit in &shot.damages {
            let target = WorldBox::player(hit.position, data.bounding_box);
            let covered = coverage(&world, shot.impact, &target);
            let hits = radius_damage(&explosion(&data, shot.impact), &[target], |_| covered);
            let [found] = hits[..] else {
                panic!("{}: {} is outside the explosion", shot.name, hit.address);
            };
            let amount = armour_step(found.damage_argument, false, Armour::NEUTRAL)
                .unwrap_or_else(|| panic!("{}: amount ignored", shot.name));
            let error = (amount - hit.amount).abs();

            eprintln!(
                "{} {}: coverage {covered}, dist {:.4}, scale {:.6}, predicted {amount} recorded {}, error {error:e}",
                shot.name, hit.address, found.dist, found.dist_scale, hit.amount
            );
            assert!(
                covered.to_bits() == 1.0_f32.to_bits(),
                "{}: coverage {covered}",
                shot.name
            );
            assert!(error <= 0.5, "{}: {error}", shot.name);
            assert_eq!(
                amount.to_bits(),
                hit.amount.to_bits(),
                "{} {}",
                shot.name,
                hit.address
            );
            worst = worst.max(error);
            count += 1;
        }
    }
    eprintln!("{count} hits, worst error {worst:e}");
    assert_eq!(count, 8);
}

#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and the golden traces under work/"]
/// Along every recorded shape the levels chain: `after` is the additive clamp of `before + amount`, the shape is
/// disabled exactly at `maxDamage` (the kill at 99 -> 100 and the clamp 66.3 -> 100), and after the kill a reset
/// gives the recorded `before` of 0 (the respawn of shot 4, `docs/research/physics.md`).
fn recorded_levels_chain_with_kill_clamp_and_reset() {
    let data = data().unwrap();
    let mut state: HashMap<String, Health> = HashMap::new();
    let mut kills = 0;
    let mut resets = 0;

    for shot in all_shots().unwrap() {
        for hit in &shot.damages {
            assert_eq!(hit.max.to_bits(), data.max_damage.to_bits());
            let mut health = state.get(&hit.address).copied().unwrap_or(Health {
                level: hit.before,
                state: DamageState::Enabled,
            });
            if health.level.to_bits() != hit.before.to_bits() {
                // `Player::reset` (`bin:0x4a2ec0`) is what returns a disabled shape to 0 (`addPlayer` reuses a
                // hidden dead player, `game.cs:660-669`).
                assert!(health.is_dead(), "{}: {} jumped", shot.name, hit.address);
                health = reset(health, data.max_damage, false);
                resets += 1;
                assert_eq!(health.level.to_bits(), hit.before.to_bits());
            }
            let outcome = apply_damage(health, hit.amount, data.max_damage, false);

            assert!(
                outcome.health.level.to_bits() == hit.after.to_bits(),
                "{} {}: {} + {} -> {}, recorded {}",
                shot.name,
                hit.address,
                health.level,
                hit.amount,
                outcome.health.level,
                hit.after
            );
            assert_eq!(
                outcome.health.is_dead(),
                hit.after.to_bits() == data.max_damage.to_bits()
            );
            kills += i32::from(outcome.became_disabled);
            let _ = state.insert(hit.address.clone(), outcome.health);
        }
    }
    // The kill of the separate bot (shot 1) and the shooter's death by clamp (shot 3).
    assert_eq!(kills, 2);
    assert_eq!(resets, 1);
}

#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and the golden traces under work/"]
/// The radius search lists a dead bot inside the radius, and `Armor::Damage` ignores it: shot 2 of golden-2
/// has the dead bot 12 units from the impact and no `applyDamage` call for it. Shot 1 lists the shooter
/// before the target by centre distance, as the damage records do.
fn dead_targets_are_listed_but_ignored_and_search_order_follows_distance() {
    let data = data().unwrap();
    let shots = all_shots().unwrap();
    let first = shots.first().unwrap();
    let boxes: Vec<WorldBox> = first
        .damages
        .iter()
        .map(|hit| WorldBox::player(hit.position, data.bounding_box))
        .collect();
    let order = search_order(first.impact, 20.0, &boxes);

    assert_eq!(order, vec![0, 1], "{}", first.name);

    for shot in shots.iter().skip(1).take(1) {
        let dead = shot
            .bots
            .iter()
            .find(|bot| bot.level.to_bits() == data.max_damage.to_bits())
            .unwrap_or_else(|| panic!("{}: no dead bot", shot.name));
        let target = WorldBox::player(dead.position, data.bounding_box);

        assert!(
            search_order(shot.impact, 20.0, &[target]) == vec![0],
            "{}: the dead bot is outside the radius",
            shot.name
        );
        assert!(
            shot.damages.iter().all(|hit| hit.address != dead.address),
            "{}: the dead bot was damaged",
            shot.name
        );
        let health = Health {
            level: dead.level,
            state: DamageState::Disabled,
        };
        assert_eq!(armour_step(30.0, health.is_dead(), Armour::NEUTRAL), None);
    }
}

#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and the golden traces under work/"]
/// The push direction: the shooter's horizontal displacement from one shot to the next is within a few degrees of
/// the impulse's horizontal direction (`normalize(centre - explosion)`, `radiusDamage.cs:48-52`) for the four
/// consecutive pairs that have no respawn. The size is not checked: velocity was not recorded and the motion after
/// the impulse is `Player` movement physics.
fn push_direction_matches_the_shooters_displacement() {
    let data = data().unwrap();
    let shots = all_shots().unwrap();
    let pairs = [(0, 1), (1, 2), (4, 5), (5, 6)];
    let mut checked = 0;

    for (a, b) in pairs {
        let (before, after) = (&shots[a], &shots[b]);
        let hit = before.damages.first().unwrap();
        let next = after.damages.first().unwrap();
        let centre = WorldBox::player(hit.position, data.bounding_box).center();
        let push = impulse_vector(centre, before.impact, 1000.0);
        let moved = [
            next.position[0] - hit.position[0],
            next.position[1] - hit.position[1],
        ];
        let cosine = (push[0] * moved[0] + push[1] * moved[1])
            / (push[0].hypot(push[1]) * moved[0].hypot(moved[1]));

        assert!(
            cosine > 0.99,
            "{} -> {}: cos {cosine}",
            before.name,
            after.name
        );
        checked += 1;
    }
    assert_eq!(checked, 4);
}
