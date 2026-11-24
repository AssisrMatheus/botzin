//! Match scenarios (T-164): a dev override of the starting state, never a rule of the original.
//!
//! A [`Scenario`] changes values the ported rules produced at match start: each bot's spawn position and facing,
//! health and ammunition, the wind, the first turn's round, number and client, scores and the seed. Every value is
//! optional; an absent value keeps the ported rule, and [`crate::setup::start_match`] (no scenario) is the ported
//! start unchanged, so `GOLDEN_HASH_10000` does not move. The overrides land in the [`MatchState`], so the state
//! hash covers them; the held wind is the one value that outlives the setup and sits in
//! [`MatchState::scenario_wind`], which is neither serialised nor hashed when absent.
//!
//! The ported rules still run first (the spawn pick draws from the `spawn` stream, the wind is rolled), so the random
//! counters are those of a match without the scenario and a scenario that sets nothing is that match.

use botzin_game_schema::content::ContentPack;
use botzin_game_schema::state::{Life, MatchState, WindHold};
use serde::Deserialize;

use crate::access::{bot_mut, client, client_mut};
use crate::error::SimError;
use crate::image::ammo_item;
use crate::world::WorldQuery;

/// A point on the map: `[x, y]` (the height is the ground's plus 1 m, as a spawn places it) or `[x, y, z]`.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum Point {
    /// Ground-relative.
    Xy([f32; 2]),
    /// Explicit.
    Xyz([f32; 3]),
}

/// One bot's overrides, addressed by its owner and slot.
#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct BotScenario {
    /// The owning client id.
    pub client: u8,
    /// The bot's slot (`%player.num`), 0 when absent.
    #[serde(default)]
    pub slot: u8,
    /// Spawn position.
    pub position: Option<Point>,
    /// Body heading in radians; forward is `(-sin yaw, cos yaw)` (`player_physics.rs`, `desired_move`).
    pub yaw: Option<f32>,
    /// Face the point `[x, y]` (sets the yaw). Not with `yaw`.
    pub look_at: Option<[f32; 2]>,
    /// Face the slot-0 bot of this client, wherever the scenario puts it. Not with `yaw` or `lookAt`.
    pub look_at_client: Option<u8>,
    /// Aim elevation in radians.
    pub pitch: Option<f32>,
    /// Damage level, `0 <= damage < maxDamage` of the bot's definition.
    pub damage: Option<f32>,
    /// Ammunition of every weapon the bot carries, up to the weapon's maximum.
    pub ammo: Option<u16>,
}

/// The held wind: `direction` in the XY plane (normalised by the sim), `speed`, and the first turn it holds at.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WindScenario {
    /// Direction in the XY plane, not `[0, 0]`.
    pub direction: [f32; 2],
    /// Speed, the original's wind is 0 or 1 to 7.
    pub speed: u8,
    /// The first `$Game::TurnNum` the wind holds at; 0 or absent holds from the start.
    #[serde(default)]
    pub from_turn: u32,
}

/// One client's score overrides.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ScoreScenario {
    /// The client id.
    pub client: u8,
    /// `score`.
    pub score: Option<i32>,
    /// `kills`.
    pub kills: Option<u32>,
}

/// A match scenario (T-164).
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Scenario {
    /// Replaces the match seed.
    pub seed: Option<[u32; 2]>,
    /// Per-bot overrides.
    #[serde(default)]
    pub bots: Vec<BotScenario>,
    /// The held wind.
    pub wind: Option<WindScenario>,
    /// `$Game::RoundNum` during the first turn (1 or more; today's first turn is round 1).
    pub round: Option<u32>,
    /// `$Game::TurnNum` of the first turn (1 or more; today's is 1).
    pub turn_num: Option<u32>,
    /// The client who plays the first turn.
    pub turn_client: Option<u8>,
    /// Per-client scores.
    #[serde(default)]
    pub scores: Vec<ScoreScenario>,
}

/// Why a scenario is refused.
const fn refuse(reason: &'static str) -> SimError {
    SimError::Setup(reason)
}

impl Scenario {
    /// Checks every value against the content and the client list before the match starts.
    ///
    /// # Errors
    ///
    /// [`SimError::Setup`] naming the first value that is not usable.
    pub fn validate(&self, clients: &[u8]) -> Result<(), SimError> {
        let known = |id: u8| clients.contains(&id);

        for bot in &self.bots {
            if !known(bot.client) {
                return Err(refuse("scenario: a bot names an unknown client"));
            }
            if usize::from(bot.slot) >= crate::players::MAX_PLAYERS_PER_CLIENT {
                return Err(refuse("scenario: a bot slot is out of range"));
            }
            let facings = [
                bot.yaw.is_some(),
                bot.look_at.is_some(),
                bot.look_at_client.is_some(),
            ];

            if facings.into_iter().filter(|set| *set).count() > 1 {
                return Err(refuse(
                    "scenario: a bot sets more than one of yaw, lookAt and lookAtClient",
                ));
            }
            if bot.look_at_client.is_some_and(|id| !known(id)) {
                return Err(refuse("scenario: lookAtClient names an unknown client"));
            }
            let finite = bot.yaw.into_iter().chain(bot.pitch).chain(bot.damage);
            let mut numbers =
                finite
                    .chain(bot.look_at.into_iter().flatten())
                    .chain(match bot.position {
                        Some(Point::Xy(xy)) => xy.to_vec(),
                        Some(Point::Xyz(xyz)) => xyz.to_vec(),
                        None => Vec::new(),
                    });

            if numbers.any(|number| !number.is_finite()) {
                return Err(refuse("scenario: a bot value is not a finite number"));
            }
            if bot.damage.is_some_and(|damage| damage < 0.0) {
                return Err(refuse("scenario: damage is negative"));
            }
        }
        if let Some(wind) = &self.wind {
            let [x, y] = wind.direction;

            if !x.is_finite() || !y.is_finite() || (x == 0.0 && y == 0.0) {
                return Err(refuse("scenario: the wind direction is not a direction"));
            }
        }
        if self.round == Some(0) || self.turn_num == Some(0) {
            return Err(refuse("scenario: round and turnNum start at 1"));
        }
        if self.turn_client.is_some_and(|id| !known(id)) {
            return Err(refuse("scenario: turnClient names an unknown client"));
        }
        if self.scores.iter().any(|score| !known(score.client)) {
            return Err(refuse("scenario: a score names an unknown client"));
        }
        Ok(())
    }
}

/// The unit direction of `[x, y]` (`f32` arithmetic only, so every platform agrees).
fn unit(direction: [f32; 2]) -> [f32; 3] {
    let [x, y] = direction;
    let length = crate::dmath::hypotf(x, y);

    [x / length, y / length, 0.0]
}

/// The yaw that faces `from` toward `to`: forward is `(-sin yaw, cos yaw)`, so `yaw = atan2(-dx, dy)`.
fn yaw_toward(from: [f32; 2], to: [f32; 2]) -> f32 {
    crate::dmath::atan2f(-(to[0] - from[0]), to[1] - from[1])
}

/// One bot's overrides of [`apply`].
fn apply_bot(
    entry: &BotScenario,
    content: &ContentPack,
    world: &dyn WorldQuery,
    state: &mut MatchState,
) -> Result<(), SimError> {
    let id = bot_id(state, entry.client, entry.slot)?;
    let owner_def = client(state, entry.client)
        .map(|owner| owner.bot_def.clone())
        .ok_or_else(|| refuse("scenario: a bot names an unknown client"))?;
    let max_damage = content
        .bots
        .get(&owner_def)
        .map(|def| def.max_damage)
        .ok_or_else(|| SimError::UnknownBot(owner_def.clone()))?;
    let position = match entry.position {
        Some(Point::Xyz(xyz)) => Some(xyz),
        Some(Point::Xy([x, y])) => {
            let ground = world
                .ground_height(x, y)
                .ok_or_else(|| refuse("scenario: a position has no ground under it"))?;

            Some([x, y, ground + 1.0])
        }
        None => None,
    };

    if let Some(at) = position
        && !world.inside_mission_area(at)
    {
        return Err(refuse("scenario: a position is outside the mission area"));
    }
    if entry.damage.is_some_and(|damage| damage >= max_damage) {
        return Err(refuse("scenario: damage is not below the bot's maximum"));
    }
    let weapons = client(state, entry.client).map_or_default(|owner| owner.items.clone());

    if let Some(count) = entry.ammo {
        for item in weapons
            .iter()
            .filter(|item| !content.drones.contains_key(*item))
        {
            let max = content
                .weapons
                .get(item)
                .map(|weapon| weapon.ammo.max)
                .ok_or_else(|| SimError::UnknownWeapon(item.clone()))?;

            if count > max {
                return Err(refuse("scenario: ammo is above the weapon's maximum"));
            }
        }
    }
    let Some(bot) = bot_mut(state, id) else {
        return Err(refuse("scenario: a bot is missing"));
    };

    if let Some(at) = position {
        bot.position = at;
    }
    if let Some(pitch) = entry.pitch {
        bot.pitch = pitch;
    }
    if let Some(yaw) = entry.yaw {
        bot.yaw = yaw;
    }
    if let Some(target) = entry.look_at {
        bot.yaw = yaw_toward([bot.position[0], bot.position[1]], target);
    }
    if let Some(damage) = entry.damage {
        bot.damage = damage;
        bot.life = Life::Alive;
    }
    if let Some(count) = entry.ammo {
        for item in &weapons {
            let ammo = ammo_item(item);

            for held in bot.inventory.iter_mut().filter(|held| held.item == ammo) {
                held.count = count;
            }
        }
    }
    Ok(())
}

/// Applies the bot, score and turn overrides to a freshly started match (after the spawns and the wind roll, before
/// tick 0).
///
/// # Errors
///
/// [`SimError`] when a named bot does not exist, a position has no ground or lies outside the mission area, or a
/// damage or ammunition value exceeds what the content allows.
pub fn apply(
    scenario: &Scenario,
    content: &ContentPack,
    world: &dyn WorldQuery,
    state: &mut MatchState,
) -> Result<(), SimError> {
    for entry in &scenario.bots {
        apply_bot(entry, content, world, state)?;
    }
    // `lookAtClient` reads the final position of the other client's slot-0 bot.
    for entry in &scenario.bots {
        let Some(target_client) = entry.look_at_client else {
            continue;
        };
        let target_id = bot_id(state, target_client, 0)?;
        let target = crate::access::bot(state, target_id)
            .map(|bot| [bot.position[0], bot.position[1]])
            .ok_or_else(|| refuse("scenario: a bot is missing"))?;
        let id = bot_id(state, entry.client, entry.slot)?;

        if let Some(bot) = bot_mut(state, id) {
            bot.yaw = yaw_toward([bot.position[0], bot.position[1]], target);
        }
    }
    for entry in &scenario.scores {
        if let Some(owner) = client_mut(state, entry.client) {
            if let Some(score) = entry.score {
                owner.score = score;
            }
            if let Some(kills) = entry.kills {
                owner.kills = kills;
            }
        }
    }
    if let Some(wind) = &scenario.wind {
        state.scenario_wind = Some(WindHold {
            direction: unit(wind.direction),
            speed: wind.speed,
            from_turn: wind.from_turn,
        });
    }
    Ok(())
}

/// The id of the bot of `client_id` in `slot`.
fn bot_id(state: &MatchState, client_id: u8, slot: u8) -> Result<u32, SimError> {
    let owner = client(state, client_id).ok_or_else(|| refuse("scenario: unknown client"))?;

    owner
        .bots
        .iter()
        .copied()
        .find(|id| crate::access::bot(state, *id).is_some_and(|bot| bot.slot == slot))
        .ok_or_else(|| refuse("scenario: a client has no bot in that slot"))
}

/// Sets what the first `nextTurn` will make of `turn_num`, `round_num` and `turn_client` (`tabClients`,
/// `script:base/server/game.cs:177`, adds one to the client index and counts a round on the wrap to 0): the state holds
/// the turn before, so the first turn is the wanted one.
pub(crate) fn apply_turn(scenario: &Scenario, state: &mut MatchState) -> Result<(), SimError> {
    if scenario.round.is_none() && scenario.turn_num.is_none() && scenario.turn_client.is_none() {
        return Ok(());
    }
    let count = state.playing_order.len();
    let first = match scenario.turn_client {
        Some(id) => state
            .playing_order
            .iter()
            .position(|candidate| *candidate == id)
            .ok_or_else(|| refuse("scenario: turnClient does not play"))?,
        None => 0,
    };
    let before = if first == 0 { count - 1 } else { first - 1 };
    let round = scenario.round.unwrap_or(1);

    state.turn.turn_client = u8::try_from(before).ok();
    state.turn.turn_num = scenario.turn_num.unwrap_or(1) - 1;
    state.turn.round_num = if first == 0 { round - 1 } else { round };
    Ok(())
}
