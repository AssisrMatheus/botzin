//! Spawn choice and placement: `GameConnection::pickSpawnPoint` and `getTerrainLevel`
//! (`script:base/server/game.cs:606` and `:1076`).
//!
//! The scripts are ported literally, including three quirks that the research summary smooths over; each is
//! cited where it happens and pinned by a test:
//!
//! - `%this.numSpaws++` (`game.cs:1142`) is a typo of `numSpawns`, so a client's `numSpawns` stays 0 and the
//!   per-client term of the spawn score is never added;
//! - `getTerrainLevel(..., %ignoreCrowd)` passes `%ignoreCrowd` as its `%checkEmpty` (`game.cs:1139`), so the
//!   crowd check runs only in the last-resort case;
//! - `if (%bestScore == 0.0)` (`game.cs:1098`) takes any candidate while the best score is still 0.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::{ContentPack, MapDef};
use botzin_game_schema::state::{BotState, MatchState};

use crate::access::client;
use crate::damage_model::WorldBox;
use crate::error::SimError;
use crate::fluid_mask::FluidMask;
use crate::hazard::point_submerged;
use crate::rng::{self, Stream};
use crate::tick::Ctx;

/// The spawn-score tie window (`script:base/server/game.cs:1105 "mAbs(%score - %bestScore) < 0.01"`).
const TIE_WINDOW: f64 = 0.01;

/// The spawn score of sphere `index` for `client_id`
/// (`script:base/server/game.cs:1092 "%score += (1.0 - %spawn.tmpNumCLSpawns[%this] / %this.numSpawns) *
/// 2.0"`, `:1096 "%score += (1.0 - %spawn.tmpSpawnCount / $Game::NumSpawns) * 1.0"`): the client term needs
/// `numSpawns > 0` and the global term `NumSpawns > 0`. Script arithmetic is double precision.
#[must_use]
pub fn spawn_score(content: &ContentPack, state: &MatchState, client_id: u8, index: usize) -> f64 {
    let rules = &content.ruleset.spawn;
    let mut score = 0.0;

    if let Some(client) = client(state, client_id)
        && client.num_spawns > 0
    {
        let times = client.spawn_history.get(index).copied().unwrap_or(0);

        score += (1.0 - f64::from(times) / f64::from(client.num_spawns))
            * f64::from(rules.client_weight);
    }
    let total = state
        .spawn_use
        .iter()
        .fold(0_u32, |sum, used| sum.saturating_add(*used));

    if total > 0 {
        let used = state.spawn_use.get(index).copied().unwrap_or(0);

        score += (1.0 - f64::from(used) / f64::from(total)) * f64::from(rules.global_weight);
    }
    score
}

/// `containerBoxEmpty($TypeMasks::ShapeBaseObjectType, %position, %chkrad)` (`script:base/server/game.cs:625
/// "if (%checkEmpty)"`).
///
/// The engine function (`bin:0x5fdb10`, T-038) is not a point test: it builds the cube `position +- radius` as six
/// planes and asks the container whether any object of the mask has collision polygons inside; the box is empty
/// when none has. A bot on the field (not hidden) contributes its collision box, so the cube is occupied when it
/// overlaps the bot's world box ([`WorldBox::player`], no yaw). `HYPOTHESIS`: stock `Player::buildPolyList` is a
/// box, and overlap of the two boxes is what leaves a clipped polygon inside the cube (a cube entirely inside
/// the bot's box would clip every face away; the clearance radius is small against a bot, so this case does not
/// arise at the spawn clearance).
fn box_empty(state: &MatchState, content: &ContentPack, position: Vec3, radius: f32) -> bool {
    let [px, py, pz] = position;
    let low = [px - radius, py - radius, pz - radius];
    let high = [px + radius, py + radius, pz + radius];

    !state.bots.iter().any(|bot| {
        let on_field = matches!(
            bot.life,
            botzin_game_schema::state::Life::Alive
                | botzin_game_schema::state::Life::Dead
                | botzin_game_schema::state::Life::Destroyed
        );
        let size = content
            .bots
            .get(&bot.def_id)
            .map_or([0.0; 3], |def| def.armor.bounding_box);
        let found = WorldBox::player(bot.position, size);

        on_field
            && (0..3).all(|axis| {
                found.min.get(axis).copied().unwrap_or(0.0)
                    <= high.get(axis).copied().unwrap_or(0.0)
                    && found.max.get(axis).copied().unwrap_or(0.0)
                        >= low.get(axis).copied().unwrap_or(0.0)
            })
    })
}

/// `isPointValid` (`script:base/server/game.cs:585 "function isPointValid"`): a point is invalid when a `Lava` or
/// `Acid` water block says `isPointSubmerged` for it (`script:base/server/game.cs:596 "if (%obj.liquidType $= \"Lava\"
/// || %obj.liquidType $= \"Acid\")"`).
///
/// `isPointSubmerged` is the surface test plus the fluid mask, not the block's box (T-083, [`crate::hazard`]):
/// [`point_submerged`] with the block's [`FluidMask`] (T-227); a block with no mask is tested by its rectangle.
/// `world_1`'s block is `OceanWater`, so no `world_1` spawn is refused.
fn point_valid(map: &MapDef, masks: &[FluidMask], point: Vec3) -> bool {
    !map.water.iter().enumerate().any(|(index, block)| {
        (block.liquid_type == "Lava" || block.liquid_type == "Acid")
            && point_submerged(block, masks.get(index), point)
    })
}

/// `getRandom(%rad * 2.0)`: `dAtoi` truncates the argument, then `randI(0, n)` is inclusive.
fn truncated(value: f32) -> i64 {
    // The radius is a small positive map value; truncation toward zero is `dAtoi`'s behaviour.
    #[expect(
        clippy::cast_possible_truncation,
        reason = "dAtoi truncates a small positive value"
    )]
    let whole = value as i64;

    whole
}

/// `mFloor` of an `f64`, to `f32`.
fn floor_f32(value: f64) -> f32 {
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the jitter is a whole number within a few dozen units, exact in f32"
    )]
    let narrowed = value.floor() as f32;

    narrowed
}

/// `getTerrainLevel` (`script:base/server/game.cs:606`): up to `spawn.maxRetries` jittered tries inside the
/// sphere; each drops the point onto the ground with a vertical ray, checks for another shape when
/// `check_empty`, and rejects points in lava or acid. `None` when every try failed.
pub(crate) fn terrain_level(
    state: &mut MatchState,
    ctx: &Ctx<'_>,
    map: &MapDef,
    centre: Vec3,
    radius: f32,
    offset: f32,
    check_empty: bool,
) -> Option<Vec3> {
    terrain_level_on(
        state,
        ctx,
        map,
        centre,
        radius,
        offset,
        check_empty,
        Stream::Spawn,
    )
}

/// [`terrain_level`] drawing from `stream`: the script is the same function whoever calls it, and the sim keeps one
/// random stream per rule that draws (ADR 0011), so `getItemSpawnPoint` uses [`Stream::Items`].
#[expect(
    clippy::too_many_arguments,
    reason = "the script function's four arguments plus the state, context, map and stream"
)]
pub(crate) fn terrain_level_on(
    state: &mut MatchState,
    ctx: &Ctx<'_>,
    map: &MapDef,
    centre: Vec3,
    radius: f32,
    offset: f32,
    check_empty: bool,
    stream: Stream,
) -> Option<Vec3> {
    let rules = &ctx.content.ruleset.spawn;
    let [cx, cy, cz] = centre;

    for _ in 0..rules.max_retries {
        let span = truncated(radius * 2.0);
        let dx = rng::range(&mut state.rng, stream, 0, span);
        let dy = rng::range(&mut state.rng, stream, 0, span);
        // `getRandom(%rad * 2.0)` is an integer draw; minus the radius, floored.
        let x = cx + floor_f32(f64::from(i32::try_from(dx).unwrap_or(0)) - f64::from(radius));
        let y = cy + floor_f32(f64::from(i32::try_from(dy).unwrap_or(0)) - f64::from(radius));
        let mut z = cz;
        let above = floor_f32(f64::from(radius));
        let below = floor_f32(f64::from(radius) * 8.0);

        if let Some(hit) = ctx.world.cast_segment([x, y, z + above], [x, y, z - below]) {
            z = hit[2];
        }
        let mut empty = true;

        if check_empty {
            let clearance = rules.clearance_radius;

            empty = box_empty(
                state,
                ctx.content,
                [x, y, z + offset + clearance],
                clearance,
            );
        }
        let position = [x, y, z + offset];

        if !point_valid(map, ctx.world.fluid_masks(), position) {
            empty = false;
        }
        if empty {
            return Some(position);
        }
    }
    None
}

/// `GameConnection::pickSpawnPoint` (`script:base/server/game.cs:1062 "function GameConnection::pickSpawnPoint"`): the position for `client_id`'s next
/// bot, and the bookkeeping of the sphere it came from.
///
/// Candidates are the spheres on the client's team (or the other team when `teamMix` is set,
/// `:1084 "%rndTeam = $Game::TeamMix ? %this.team == 1.0 ? 2 : 1 : %this.team"`) that are not blocked; the
/// best spawn score wins and a tie inside the 0.01 window is a coin flip. With no valid sphere the result is
/// `spawn.fallbackPosition` (`:1163 "return \"0 0 300 1 0 0 0\""`).
///
/// # Errors
///
/// [`SimError`] when the map or the client is not in the content or state.
pub fn pick_spawn_point(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    client_id: u8,
) -> Result<Vec3, SimError> {
    let content = ctx.content;
    let rules = &content.ruleset.spawn;
    let map = content
        .maps
        .get(&state.map_id)
        .ok_or_else(|| SimError::UnknownMap(state.map_id.clone()))?;
    let team = client(state, client_id)
        .ok_or(SimError::Dangling {
            kind: "client",
            id: u32::from(client_id),
        })?
        .team;
    let count = map.spawns.len();
    let mut blocked = ctx.take_spawn_flags(count);
    let mut last_case: Option<usize> = None;
    let mut last_case_score = 0.0_f64;
    let mut retries = 0;

    while retries < count {
        let mut best: Option<usize> = None;
        let mut best_score = 0.0_f64;

        for (index, sphere) in map.spawns.iter().enumerate() {
            let wanted = if state.team_mix {
                if team == 1 { 2 } else { 1 }
            } else {
                team
            };
            let free = blocked.get(index).is_some_and(|blocked| !blocked);

            if !(sphere.team == 0 || sphere.team == wanted) || !free {
                continue;
            }
            let score = spawn_score(content, state, client_id, index);

            if best_score == 0.0 {
                best_score = score;
                best = Some(index);
            } else if (score - best_score).abs() < TIE_WINDOW {
                let roll = rng::range(&mut state.rng, Stream::Spawn, 0, 100);

                if roll > i64::from(rules.tie_break_threshold) {
                    best_score = score;
                    best = Some(index);
                }
            } else if score > best_score {
                best_score = score;
                best = Some(index);
            }
        }
        let mut ignore_crowd = false;
        let chosen = if let Some(index) = best {
            index
        } else {
            let Some(fallback) = last_case else {
                break;
            };

            ignore_crowd = true;
            fallback
        };

        if best_score > last_case_score {
            last_case_score = best_score;
            last_case = Some(chosen);
        }
        let Some(sphere) = map.spawns.get(chosen) else {
            break;
        };

        if let Some(position) = terrain_level(
            state,
            ctx,
            map,
            sphere.position,
            sphere.radius,
            1.0,
            ignore_crowd,
        ) {
            // `%bestSpawn.tmpNumCLSpawns[%this]++`, `%bestSpawn.tmpSpawnCount++`: the per-client count of
            // the sphere and its total. `%this.numSpaws++` (a typo) increments nothing that is read.
            if let Some(client) = crate::access::client_mut(state, client_id)
                && let Some(times) = client.spawn_history.get_mut(chosen)
            {
                *times = times.saturating_add(1);
            }
            if let Some(used) = state.spawn_use.get_mut(chosen) {
                *used = used.saturating_add(1);
            }
            ctx.return_spawn_flags(blocked);
            return Ok(position);
        }
        if let Some(entry) = blocked.get_mut(chosen) {
            *entry = true;
        }
        retries += 1;
    }
    ctx.return_spawn_flags(blocked);
    Ok(rules.fallback_position)
}

/// Puts `bot` at `position` with the identity rotation of `setTransform("x y z 1 0 0 0")`.
pub fn place(bot: &mut BotState, position: Vec3) {
    bot.position = position;
    bot.velocity = [0.0; 3];
    bot.yaw = 0.0;
    bot.pitch = 0.0;
}
