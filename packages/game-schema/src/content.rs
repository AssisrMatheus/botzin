//! Content: stateless definitions of the ruleset, bots, weapons and maps (INV-DATA-001).
//!
//! Every value is recovered from the original's scripts or binary; the citation of each one is in
//! `mapping/game-rules.json` or in ADR 0011. Content never holds live match state.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::common::{Attributes, Vec3};

/// One content pack: everything a match reads but never writes. A match pins it by `contentVersion`.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ContentPack {
    /// Version of this schema; bumped on any incompatible change.
    pub schema_version: u32,
    /// Identifies these exact values; a match state names the pack it runs against.
    pub content_version: String,
    /// Match rules shared by every map, bot and weapon.
    pub ruleset: Ruleset,
    /// Bot definitions keyed by the original datablock name (`Bot01Shape`).
    pub bots: BTreeMap<String, BotDef>,
    /// Weapon definitions keyed by the original item name (`SingleCannon`).
    pub weapons: BTreeMap<String, WeaponDef>,
    /// Passive drones of the shop (`$ItemType::Drone`), keyed by the original item name (`RepairDrone`). A loadout
    /// lists them beside its weapons, as the original's client item table does, but they are never given, mounted
    /// or fired. Packs written before drones were imported have none.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub drones: BTreeMap<String, DroneDef>,
    /// Map definitions keyed by mission file stem (`world_1`).
    pub maps: BTreeMap<String, MapDef>,
    /// What each map's mission file places that the simulation does not read, keyed like `maps` (schema v4, T-190).
    pub environments: BTreeMap<String, MapEnvironment>,
    /// Items that spawn on the field between turns (`respawnItems`, `item.cs`; T-145).
    pub field_items: FieldItems,
}

impl ContentPack {
    /// Resolves the named bot's body rig. Earlier packs keep their original static rig fallback.
    #[must_use]
    pub fn player_rig(&self, id: &str) -> Option<&crate::player_rig::PlayerRig> {
        self.bots.get(id).and_then(|def| def.rig.as_ref())
    }
    /// Whether `id` names equipment a loadout may hold: a weapon, an engineering tool or a drone.
    #[must_use]
    pub fn is_equipment(&self, id: &str) -> bool {
        self.weapons.contains_key(id) || self.drones.contains_key(id)
    }
    /// The generation of the weapon or drone `id`, or `None` when the pack registers no such equipment.
    #[must_use]
    pub fn equipment_generation(&self, id: &str) -> Option<u8> {
        self.weapons
            .get(id)
            .map(|weapon| weapon.generation)
            .or_else(|| self.drones.get(id).map(|drone| drone.generation))
    }
    /// The drone of `effect`'s kind a loadout holds, chosen as the original's `isItemEquipped` if/else chain does:
    /// the lowest [`DroneDef::precedence`] wins (`script:base/server/game.cs:251`, `script:base/server/player.cs:1256`).
    #[must_use]
    pub fn equipped_drone<'a>(&'a self, items: &[String], kind: DroneKind) -> Option<&'a DroneDef> {
        items
            .iter()
            .filter_map(|item| self.drones.get(item))
            .filter(|drone| drone.effect.kind() == kind)
            .min_by_key(|drone| drone.precedence)
    }
    /// Resolves the snapshot key of a primary shot or an explosion’s child to its flight and damage rules.
    #[must_use]
    pub fn projectile(&self, key: &str) -> Option<&ProjectileDef> {
        self.weapons
            .get(key)
            .filter(|weapon| weapon.engineering != Some(Engineering::Decoy))
            .map(|weapon| &weapon.projectile)
            .or_else(|| {
                self.weapons
                    .values()
                    .filter_map(|weapon| weapon.sub_projectile.as_ref())
                    .find(|child| child.name == key)
            })
    }
}

/// Match rules (`base/server/game.cs`, `gamelobby.cs`, `player.cs`, `radiusDamage.cs`).
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Ruleset {
    /// Fixed simulation tick in milliseconds (projectile and image tick `dt` 0.032 s).
    pub tick_ms: u32,
    /// Downward acceleration used by the projectile tick, in units per second squared.
    pub gravity: f32,
    /// The match type; the original sets only `DeathMatch`.
    pub game_type: GameType,
    /// Fixed delays of the turn loop.
    pub delays_ms: Delays,
    /// How long before the turn clock ends the clients are warned (`sendClockEnding`).
    pub clock_warning_lead_ms: u32,
    /// Turn-clock lobby option.
    pub turn_time: TurnTimeRule,
    /// Bots-per-client lobby option.
    pub players_per_client: PlayersPerClientRule,
    /// Team rules.
    pub teams: TeamRules,
    /// Score changes on a death.
    pub score: ScoreRules,
    /// Score and round limits.
    pub limits: LimitRules,
    /// Divisor that turns an attribute into its modifier (`STMod = ST / 100`).
    pub stat_scale: f32,
    /// Death, removal and respawn timing.
    pub respawn: RespawnRules,
    /// Spawn-point choice.
    pub spawn: SpawnRules,
    /// Damage dealt by the environment.
    pub hazards: HazardRules,
    /// Explosion damage falloff.
    pub radius_damage: RadiusDamageRules,
    /// Wind rolls.
    pub wind: WindRules,
    /// Trajectory-aid ceiling.
    pub aim: AimRules,
    /// Shot hand-off timing.
    pub shot: ShotRules,
}

/// Match types. Only `deathMatch` has a setter in the scripts.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum GameType {
    /// Two teams, score and round limits.
    DeathMatch,
}

/// The four fixed delays of the turn loop.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Delays {
    /// From mission start to the first turn (`$Game::StartDelay`).
    pub start: u32,
    /// From `nextTurn` to `startTurn`, bots locked (`$Game::TurnStartDelay`).
    pub turn_start: u32,
    /// From a shot ending, or the clock expiring, to the next turn (`$Game::TurnEndDelay`).
    pub turn_end: u32,
    /// From the verdict to returning to the lobby (`$Game::EndDelay`).
    pub end: u32,
}

/// The turn-clock option: `(pos + 5) × 3` seconds for lobby positions 0 to 2.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TurnTimeRule {
    /// Default turn clock.
    pub default_ms: u32,
    /// Every value the lobby offers.
    pub options_ms: Vec<u32>,
}

/// The bots-per-client option.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PlayersPerClientRule {
    /// Default (`$Game::PlayersPerClient = 1`).
    pub default: u8,
    /// Highest value the admin may set.
    pub max: u8,
}

/// Team rules.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TeamRules {
    /// Number of teams (1 and 2).
    pub count: u8,
    /// A team refuses a client when it already has this many.
    pub max_clients_per_team: u8,
    /// A shipping build starts a match only with equal team sizes.
    pub require_equal_size: bool,
}

/// Score deltas applied in `GameConnection::onDeath`.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ScoreRules {
    /// Killer of an enemy bot.
    pub kill_enemy: i32,
    /// Victim's client when an enemy killed its bot.
    pub killed_by_enemy: i32,
    /// Killer of a teammate's bot.
    pub team_kill: i32,
    /// Victim's client when its bot died with no enemy killer.
    pub self_kill: i32,
}

/// Score and round limits, computed once the mission loads.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct LimitRules {
    /// Score limit for 1 to 10 clients (index `N − 1`).
    pub score_limit_by_clients: Vec<i32>,
    /// Score limit for any other client count.
    pub score_limit_default: i32,
    /// Round-limit formula.
    pub round_limit: RoundLimitRule,
}

/// `RoundLimit = floor(matchMs / 1000 / (avg × N))`, with
/// `avg = ((baseDelayMs + turnEnd) × baseDelayScale + T × turnTimeScale + turnStart + turnEnd) / 1000`.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct RoundLimitRule {
    /// Target match length (21 minutes).
    pub match_ms: u32,
    /// The literal 4000 in the average-turn formula.
    pub base_delay_ms: u32,
    /// Weight of the first term (0.8).
    pub base_delay_scale: f32,
    /// Weight of the turn clock (0.9).
    pub turn_time_scale: f32,
}

/// Death, removal and respawn timing.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct RespawnRules {
    /// Dead bots are parked for reuse (`Hide`), not deleted.
    pub mode: RespawnMode,
    /// From death to the `Destroyed` damage state.
    pub destroyed_after_ms: u32,
    /// From death to removal from the client.
    pub remove_after_ms: u32,
    /// Fade-in of a respawned bot.
    pub fade_in_ms: u32,
}

/// Respawn modes. Only `hide` is set.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RespawnMode {
    /// Park the dead bot and `reset()` it on respawn.
    Hide,
}

/// Spawn-point scoring and placement (`pickSpawnPoint`).
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct SpawnRules {
    /// Weight of `1 − timesThisClientSpawnedHere / thisClientSpawns`.
    pub client_weight: f32,
    /// Weight of `1 − timesSpawnUsed / totalSpawns`.
    pub global_weight: f32,
    /// Placement attempts per spawn sphere.
    pub max_retries: u32,
    /// A candidate is rejected when another shape is this close.
    pub clearance_radius: f32,
    /// Position used when no spawn is valid.
    pub fallback_position: Vec3,
    /// Team mix is on when `getRandom(0, 100)` exceeds this.
    pub team_mix_threshold: u32,
    /// A spawn-score tie is broken when `getRandom(100)` exceeds this.
    pub tie_break_threshold: u32,
}

/// Environmental damage.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct HazardRules {
    /// Dealt at the end of the turn to a bot of the active client outside the mission area.
    pub out_of_area_damage: f32,
    /// Dealt by a kill volume to any shape that enters it.
    pub kill_volume_damage: f32,
}

/// Explosion falloff: `scale = 1` below `minRadius`, else `1 − (dist − minRadius) / radius`.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct RadiusDamageRules {
    /// Distance under which damage is not reduced.
    pub min_radius: f32,
    /// Coverage used until `calcExplosionCoverage` is recovered (`HYPOTHESIS`, T-038).
    pub assumed_coverage: f32,
}

/// Wind rolls (`updateWind`).
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WindRules {
    /// Wind is on by default in the lobby (`$Game::Wind = 1`).
    pub enabled_default: bool,
    /// Lowest integer speed rolled.
    pub min_speed: u8,
    /// Highest integer speed rolled.
    pub max_speed: u8,
    /// Shortest time to the next roll.
    pub change_min_ms: u32,
    /// Longest time to the next roll.
    pub change_max_ms: u32,
}

/// Trajectory-aid ceiling: `clamp(baseTraj + IQMod − 1, baseTraj, 1)`, a client aid, not a shot rule.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct AimRules {
    /// `baseTraj` for mission types 1, 2 and 3 (index `type − 1`); 0 for any other type.
    pub base_trajectory_by_mission_type: Vec<f32>,
}

/// Shot hand-off timing.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ShotRules {
    /// Delay before the camera is handed to the followed projectile.
    pub camera_follow_delay_ms: u32,
}

/// A bot type (`registerItem(..., $ItemType::Bot, ...)` plus the `PlayerData` datablock).
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct BotDef {
    /// Original player shape action timing and mount channels (T-486).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rig: Option<crate::player_rig::PlayerRig>,
    /// Item id in the original's item table.
    pub item_id: u32,
    /// Display name.
    pub name: String,
    /// Generation; a server offers only items of its generation.
    pub generation: u8,
    /// Highest total payload of enabled items.
    pub payload_capacity: u8,
    /// Attributes added to the account's base attributes.
    pub attributes: Attributes,
    /// Damage level at which the bot is disabled (hit points).
    pub max_damage: f32,
    /// Effective `PlayerData` explosion datablock, absent in older packs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub explosion: Option<String>,
    /// Optional `PlayerData` debris shape path (`base/server/player.cs`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub debris_shape: Option<String>,
    /// Shape directory of the bot's model.
    pub shape_path: String,
    /// Where each drone slot floats: the effective `droneShapeName[slot]` and `droneOffset[slot]` of the bot's
    /// `PlayerData` after inheritance (`script:base/server/player.cs:737-740`, `830-831`, `860-861`). Absent in older
    /// packs.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub drone_mounts: Vec<DroneMount>,
    /// `PlayerData` movement values. Their use is engine code (`HYPOTHESIS` until a player-physics task).
    pub armor: ArmorDef,
}

/// One drone slot of a bot: the shape the engine floats beside the bot and where.
///
/// The spawn and decoy scripts enable slot 0 for repair and slot 1 for shield (game.cs:569–579, 692–702).
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct DroneMount {
    /// The index of `droneShapeName[slot]` and `droneOffset[slot]`.
    pub slot: u8,
    /// The original shape path as the script writes it (`~/data/shapes/weapons/drones/repairdrone.dts`).
    pub shape: String,
    /// `droneOffset[slot]`: position relative to the bot, in the original's axes.
    pub offset: Vec3,
}

/// `PlayerData` values the movement and impact rules read.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ArmorDef {
    /// Mass.
    pub mass: f32,
    /// Drag.
    pub drag: f32,
    /// Run force (`48 × 80`).
    pub run_force: f32,
    /// Jump force (`8.3 × 80`).
    pub jump_force: f32,
    /// Maximum forward speed.
    pub max_forward_speed: f32,
    /// Maximum backward speed.
    pub max_backward_speed: f32,
    /// Maximum side speed.
    pub max_side_speed: f32,
    /// Lowest speed whose impact deals damage.
    pub min_impact_speed: f32,
    /// Impact damage per unit of speed.
    pub speed_damage_scale: f32,
    /// `repairRate`: most damage `ShapeBase::processTick` takes off per tick from the repair reserve (T-145).
    pub repair_rate: f32,
    /// Collision box size.
    pub bounding_box: Vec3,
    /// `minLookAngle`: lowest head pitch, radians (`Player::updateMove` clamps with it, T-174).
    pub min_look_angle: f32,
    /// `maxLookAngle`: highest head pitch, radians.
    pub max_look_angle: f32,
    /// `runSurfaceAngle`: steepest ground, degrees, the bot runs on (`PlayerData::preload` takes its cosine).
    pub run_surface_angle: f32,
    /// `jumpSurfaceAngle`: steepest ground, degrees, the bot jumps from.
    pub jump_surface_angle: f32,
    /// `maxStepHeight`: highest ledge the bot steps onto.
    pub max_step_height: f32,
    /// `minJumpSpeed`: upward speed below which a jump has its full force.
    pub min_jump_speed: f32,
    /// `maxJumpSpeed`: upward speed above which a jump adds nothing.
    pub max_jump_speed: f32,
    /// `horizMaxSpeed`: horizontal speed the resistance pulls towards.
    pub horiz_max_speed: f32,
    /// `horizResistSpeed`: horizontal speed above which the resistance acts.
    pub horiz_resist_speed: f32,
    /// `horizResistFactor`: share of the excess speed removed per second.
    pub horiz_resist_factor: f32,
    /// `upMaxSpeed`: upward speed ceiling.
    pub up_max_speed: f32,
    /// `upResistSpeed`: upward speed above which the resistance acts.
    pub up_resist_speed: f32,
    /// `upResistFactor`: share of the excess upward speed removed per second.
    pub up_resist_factor: f32,
    /// `jumpDelay`: ticks after a jump before the next is allowed.
    pub jump_delay: u32,
    /// `recoverDelay`: ticks of the recovery after a hard landing.
    pub recover_delay: u32,
    /// `recoverRunForceScale`: run force multiplier while recovering.
    pub recover_run_force_scale: f32,
    /// `density` (`ShapeBaseData+0x70`): the water's density over this is the buoyancy per unit of coverage
    /// (`ShapeBase::updateContainer`, `bin:0x4c2d30`; T-198).
    pub density: f32,
    /// `maxUnderwaterForwardSpeed` (`PlayerData+0x33c`): forward speed once the water covers 0.9 of the box.
    pub max_underwater_forward_speed: f32,
    /// `maxUnderwaterBackwardSpeed` (`PlayerData+0x340`): backward speed under water.
    pub max_underwater_backward_speed: f32,
    /// `maxUnderwaterSideSpeed` (`PlayerData+0x344`): side speed under water.
    pub max_underwater_side_speed: f32,
}

/// A weapon (`registerItem(..., $ItemType::Weapon, ...)`, its `ProjectileData` and `ShapeBaseImageData`).
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WeaponDef {
    /// Item id in the original's item table.
    pub item_id: u32,
    /// Generation.
    pub generation: u8,
    /// Payload the weapon takes from the bot's capacity.
    pub payload: u8,
    /// Engineering tools never end the turn (`disableEndTurn`).
    pub disable_end_turn: bool,
    /// Delay from the followed projectile's removal to `endTurn`; `null` uses `delaysMs.turnEnd`.
    pub end_turn_time_ms: Option<u32>,
    /// Script callback selected by the registered engineering item's image or projectile.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engineering: Option<Engineering>,
    /// `StaticShapeData` shape placed by the collision callback.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deployed_shape: Option<String>,
    /// Object-space collision faces from the deployed DTS.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub deployed_faces: Vec<[Vec3; 3]>,
    /// The projectile datablock, absent from a direct-fire tool's wire representation.
    #[serde(default, skip_serializing_if = "ProjectileDef::absent")]
    pub projectile: ProjectileDef,
    /// Secondary projectile spawned by the primary projectile’s explosion callback.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sub_projectile: Option<ProjectileDef>,
    /// The weapon image (state machine) datablock.
    pub image: ImageDef,
    /// Ammunition.
    pub ammo: AmmoDef,
}

/// A passive drone of the shop: a `registerItem` row of type `$ItemType::Drone` (`script:base/main.cs:665-669`) and
/// the script that reads it while the client has it enabled.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct DroneDef {
    /// Item id in the original's item table.
    pub item_id: u32,
    /// Generation.
    pub generation: u8,
    /// Payload the drone takes from the bot's capacity (0 for every shipped drone, so it takes no slot either).
    pub payload: u8,
    /// Position of this class in its script's `isItemEquipped` if/else chain: when a loadout holds two drones of one
    /// kind, only the lowest counts.
    pub precedence: u8,
    /// What the drone does in a match.
    pub effect: DroneEffect,
}

/// What a drone does while its client has it enabled.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase", tag = "kind")]
pub enum DroneEffect {
    /// `activateRepairDrones`: at every `nextTurn`, `applyRepair(amount)` on each living bot of the client
    /// (`script:base/server/game.cs:241`). `applyRepair` ignores an amount that is not above 0.
    Repair {
        /// The amount the script passes to `applyRepair`.
        amount: f32,
    },
    /// `Armor::Damage`: the target's damage, after `HTMod`, loses `reduction` and stops at 0
    /// (`script:base/server/player.cs:1256`).
    Shield {
        /// Damage taken off each hit.
        reduction: f32,
    },
}

/// The kind of a [`DroneEffect`], without its values.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DroneKind {
    /// [`DroneEffect::Repair`].
    Repair,
    /// [`DroneEffect::Shield`].
    Shield,
}

impl DroneEffect {
    /// The kind of this effect.
    #[must_use]
    pub const fn kind(&self) -> DroneKind {
        match self {
            Self::Repair { .. } => DroneKind::Repair,
            Self::Shield { .. } => DroneKind::Shield,
        }
    }
}

/// Original engineering callback families (base/server/weapons).
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Engineering {
    /// Place a `StaticShape` on contact.
    Wall,
    /// Move the shooter after finding a clear destination.
    Teleport,
    /// Create a second controllable player at the muzzle.
    Decoy,
}

impl ProjectileDef {
    /// An image with no projectile datablock or lifetime.
    fn absent(&self) -> bool {
        self.name.is_empty() && self.lifetime_ms == 0
    }
}

/// Original projectile engine class selected by the image.
#[derive(Clone, Copy, Debug, Default, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProjectileKind {
    /// The ordinary projectile tick.
    #[default]
    Standard,
    /// Applies the guided movement step before the ordinary tick.
    Guided,
}

/// `ProjectileData` fields.
#[derive(Default, Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ProjectileDef {
    /// Original datablock name, also used for a secondary projectile’s snapshot key.
    #[serde(default)]
    pub name: String,
    /// The followed projectile accepts moves after the camera handover.
    #[serde(default)]
    pub is_controllable: bool,
    /// Trigger zero detonates this projectile once it has control.
    #[serde(default)]
    pub trigger_explosion: bool,
    /// Engine class that advances this projectile.
    #[serde(default)]
    pub kind: ProjectileKind,
    /// Damage to a shape the projectile touches.
    pub direct_damage: f32,
    /// Damage at the centre of the explosion.
    pub radius_damage: f32,
    /// Explosion radius.
    pub damage_radius: f32,
    /// Impulse at the centre of the explosion.
    pub radius_impulse: f32,
    /// Damage type reported with every hit.
    pub damage_type: String,
    /// Launch speed at full power.
    pub muzzle_velocity: f32,
    /// Share of the shooter's velocity added at launch.
    pub vel_inherit_factor: f32,
    /// Time before the projectile can explode.
    pub arming_delay_ms: u32,
    /// Lifetime (`HYPOTHESIS`: milliseconds, T-037).
    pub lifetime_ms: u32,
    /// Bounce elasticity.
    pub bounce_elasticity: f32,
    /// Bounce friction.
    pub bounce_friction: f32,
    /// Gravity applies.
    pub is_ballistic: bool,
    /// Gravity multiplier.
    pub gravity_mod: f32,
    /// Wind multiplier.
    pub wind_mod: f32,
}

/// `ShapeBaseImageData` fields the turn and charge read.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ImageDef {
    /// Item animation type used by `Player::setItemAnim`.
    #[serde(default)]
    pub item_type: String,
    /// Whether the first-person eye ray can correct this image's shot direction.
    #[serde(default)]
    pub correct_muzzle_vector: bool,
    /// Projectiles per shot.
    pub num_projectiles: u8,
    /// Time between the projectiles of one shot.
    pub shot_interval_ms: u32,
    /// Player shape mount node index from the weapon image.
    #[serde(default)]
    pub mount_point: u8,
    /// Muzzle in the image’s attachment frame, from the weapon DTS.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub muzzle_point: Option<[f64; 3]>,
    /// Mount-space muzzle after Reload when it differs from the deployed socket.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reload_muzzle_point: Option<[f64; 3]>,
    /// Deployed muzzle's forward axis in the attachment frame (column 1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub muzzle_forward: Option<[f64; 3]>,
    /// Forward axis after Reload when it differs from the deployed axis.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reload_muzzle_forward: Option<[f64; 3]>,
    /// Scripted vertical spread in degrees.
    #[serde(default)]
    pub spread_pitch: f32,
    /// Scripted horizontal spread in degrees.
    #[serde(default)]
    pub spread_yaw: f32,
    /// Alternating distance along the shooter’s right axis per projectile.
    #[serde(default)]
    pub muzzle_offset: f32,
    /// Power gained per second in the `Power` state (`HYPOTHESIS` mapping, T-037).
    pub power_rate: f32,
    /// `Activate` state timeout.
    pub activate_ms: u32,
    /// `StartFire` state timeout: from trigger release to `onFire`.
    pub start_fire_ms: u32,
    /// `Fire` state timeout.
    pub fire_ms: u32,
    /// `Reload` state timeout.
    pub reload_ms: u32,
    /// Empty-trigger animation timeout from the image's `DryFire` state.
    #[serde(default = "default_dry_fire_ms")]
    pub dry_fire_ms: u32,
}

/// All original images declare one second for dry fire (machinegun.cs:302).
const fn default_dry_fire_ms() -> u32 {
    1000
}

/// Ammunition given at spawn and its inventory cap.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct AmmoDef {
    /// Count `equipPlayer` sets; the inventory clamps it to `max`.
    pub initial: u16,
    /// `maxInv` of the ammo item.
    pub max: u16,
}

/// A map: the mission file's facts the rules read.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MapDef {
    /// Index in `MissionList`.
    pub list_index: u32,
    /// `MissionInfo.dbIndex`.
    pub db_index: u32,
    /// Localised name key (`$Str::Map_BraveRiver_name`).
    pub name_key: String,
    /// Generation.
    pub generation: u8,
    /// Mission type (`$Server::MissionType`); `null` until recovered.
    pub mission_type: Option<u8>,
    /// The play area.
    pub mission_area: MissionArea,
    /// Terrain file, relative to the mission; omitted for an interior-only map (schema v10, T-239).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terrain_file: Option<String>,
    /// How the terrain block sits in the world (schema v3); omitted for an interior-only map (schema v10, T-239).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terrain: Option<TerrainDef>,
    /// The sky's wind before the server overwrites it.
    pub sky_wind: Vec3,
    /// The sky disables wind (`Sky.noWind`).
    pub no_wind: bool,
    /// The water-rise mode (`useCataclism`).
    pub use_cataclysm: bool,
    /// Spawn spheres under `PlayerDropPoints`, in file order.
    pub spawns: Vec<SpawnSphere>,
    /// Kill triggers.
    pub kill_volumes: Vec<KillVolume>,
    /// Water blocks.
    pub water: Vec<WaterBlock>,
    /// `TSStatic` scenery shapes in file order (schema v2). They collide and render; the mission's
    /// lighting fields on them are renderer concerns and are not imported.
    pub statics: Vec<TsStatic>,
    /// `InteriorInstance` buildings in file order (schema v8, T-228). They collide through the original DIF's BSP
    /// and convex hulls; absent (and omitted when written) for a map without any.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub interiors: Vec<InteriorInstance>,
    /// `fxShapeReplicator` objects in file order (schema v9, T-230): shapes the game places itself from a seed. The
    /// sim places those with `interactions` (they collide); absent (and omitted when written) for a map without any.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub replicators: Vec<ShapeReplicator>,
    /// `PhysicalZone` volumes in file order (schema v10, T-239): low-gravity or force volumes read by
    /// `ShapeBase::updateContainer` (`bin:0x4c2d30`) and `GuiTrajectoryHud` (`bin:0x4e70b0`); absent (and omitted
    /// when written) for a map without any.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub physical_zones: Vec<PhysicalZone>,
}

/// The mission's `TerrainBlock` placement: the fields of the object that the `.ter` file does not hold (schema v3).
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TerrainDef {
    /// `squareSize`: world units per grid square (the engine keeps an integer).
    pub square_size: u16,
    /// `position`: the block's world origin; the object-to-world transform is this translation only.
    pub position: Vec3,
    /// `emptySquares`: hole runs as `(run << 16) | offset` over the row-major square index
    /// (`TerrainBlock::unpackEmptySquares`). Empty when the mission file sets
    /// none (`deadcolony.mis`; schema v6, T-224).
    pub empty_squares: Vec<u32>,
}

/// `MissionArea`.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MissionArea {
    /// `Area` as `x y width height`.
    pub area: [f32; 4],
    /// Hard ceiling.
    pub hard_ceiling: f32,
    /// Floor (`bottom`).
    pub bottom: f32,
    /// Flight ceiling.
    pub flight_ceiling: f32,
    /// Flight ceiling range.
    pub flight_ceiling_range: f32,
}

/// A `SpawnSphere`.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct SpawnSphere {
    /// Object name in the mission.
    pub name: String,
    /// Centre.
    pub position: Vec3,
    /// Jitter radius.
    pub radius: f32,
    /// Team (1 or 2).
    pub team: u8,
}

/// A kill `Trigger`: an oriented box given by Torque's polyhedron (origin and three edges) times `scale`.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct KillVolume {
    /// Trigger position.
    pub position: Vec3,
    /// Trigger scale.
    pub scale: Vec3,
    /// `polyhedron`: origin, then three edge vectors, in object space.
    pub polyhedron: [Vec3; 4],
    /// Damage type dealt.
    pub damage_type: String,
}

/// A `PhysicalZone`: a polyhedral volume that scales gravity or velocity or adds a steady force to overlapping
/// `ShapeBase` objects (`PhysicalZone::PhysicalZone`, `bin:0x49d500`; `ShapeBase::physicalZoneFind`, `bin:0x4c2c50`;
/// schema v10, T-239).
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PhysicalZone {
    /// Object name, when the mission names it.
    pub name: Option<String>,
    /// Zone position in world units.
    pub position: Vec3,
    /// Rotation as Torque's axis and angle: `x y z` of the axis, then the angle in degrees.
    pub rotation: [f32; 4],
    /// Zone scale per axis.
    pub scale: Vec3,
    /// `polyhedron`: origin, then three edge vectors, in object space.
    pub polyhedron: [Vec3; 4],
    /// `velocityMod` (`PhysicalZone+0x250`): velocity scale (constructor default `1.0`, `bin:0x49d565`).
    pub velocity_mod: f32,
    /// `gravityMod` (`PhysicalZone+0x254`): multiplies `ShapeBase::mGravityMod` while inside
    /// (`bin:0x4c2c83..0x4c2c8f`; constructor default `1.0`, `bin:0x49d55b`).
    pub gravity_mod: f32,
    /// `appliedForce` (`PhysicalZone+0x258..0x260`): force added to `ShapeBase::mAppliedForce` while inside
    /// (`bin:0x4c2c95..0x4c2cc5`; constructor default `[0, 0, 0]`, `bin:0x49d532..0x49d550`).
    pub applied_force: Vec3,
}

/// A `WaterBlock`.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct WaterBlock {
    /// Object name.
    pub name: String,
    /// Position.
    pub position: Vec3,
    /// Scale.
    pub scale: Vec3,
    /// Liquid type.
    pub liquid_type: String,
    /// `density` (`WaterBlock+0x510`): the numerator of a shape's buoyancy (`bin:0x4c2d30`; T-198).
    pub density: f32,
    /// `viscosity` (`WaterBlock+0x514`): multiplies a shape's drag once it is covered by 0.1 (`bin:0x4c2d30`).
    pub viscosity: f32,
    /// `waveMagnitude` (`WaterBlock::mWaveMagnitude`, `bin:0x60a410` stores it as the fluid's wave amplitude): the
    /// fluid's wet level is the surface plus half of it (schema v7, T-227).
    pub wave_magnitude: f32,
    /// `removeWetEdges` (`WaterBlock::mRemoveWetEdges`, the fluid's flag at `+0x2c`): wet ground connected to the edge
    /// of the block's grid is dried (schema v7, T-227).
    pub remove_wet_edges: bool,
}

/// A `TSStatic`: a placed, immovable shape (a bridge, a tree, a statue) of the mission file (schema v2).
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TsStatic {
    /// Object name, when the mission names it (`Platform_1`).
    pub name: Option<String>,
    /// `shapeName` without its `~/data/shapes/` prefix (`scene/woodbridge2.dts`).
    pub shape: String,
    /// Position in world units.
    pub position: Vec3,
    /// Rotation as Torque's axis and angle: `x y z` of the axis, then the angle in degrees.
    pub rotation: [f32; 4],
    /// Scale per axis.
    pub scale: Vec3,
}

/// An `InteriorInstance`: a building placed from a `.dif` (schema v8, T-228).
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct InteriorInstance {
    /// Object name, when the mission names it.
    pub name: Option<String>,
    /// `interiorFile` without its `~/data/interiors/` prefix (`buildings/platform/platform.dif`).
    pub interior: String,
    /// Position in world units.
    pub position: Vec3,
    /// Rotation as Torque's axis and angle: `x y z` of the axis, then the angle in degrees.
    pub rotation: [f32; 4],
    /// Scale per axis (`mObjScale`; the mission's `scale`).
    pub scale: Vec3,
}

/// An `fxShapeReplicator`: the fields `fxShapeReplicator::CreateShapes` (`bin:0x4f9f90`) reads, as the mission writes
/// them, plus where the object sits among the mission's colliding objects (schema v9, T-230).
///
/// The seed, the radii, the slope and the counts are integer fields of the original (`TypeS32`, stored as `U32` or
/// `S32`); the scale, rotation and alignment fields are `Point3F`.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
#[expect(
    clippy::struct_excessive_bools,
    reason = "the independent flags are fields of the original replicator"
)]
pub struct ShapeReplicator {
    /// Object name, when the mission names it (`rocks`).
    pub name: Option<String>,
    /// `shapeFile` without its `~/data/shapes/` prefix, as written (`Rocks/Rock1/rock1.dts`).
    pub shape: String,
    /// The replicator's position (`mObjToWorld`'s translation); placement is relative to it.
    pub position: Vec3,
    /// The replicator's rotation as axis and angle in degrees.
    pub rotation: [f32; 4],
    /// `Seed`: the `MRandomLCG` seed.
    pub seed: i32,
    /// `ShapeCount`.
    pub shape_count: u32,
    /// `ShapeRetries`: candidate positions tried per shape.
    pub shape_retries: u32,
    /// `InnerRadiusX` and `InnerRadiusY`.
    pub inner_radius: [u32; 2],
    /// `OuterRadiusX` and `OuterRadiusY`.
    pub outer_radius: [u32; 2],
    /// `AllowOnTerrain`.
    pub allow_on_terrain: bool,
    /// `AllowOnInteriors`.
    pub allow_on_interiors: bool,
    /// `AllowOnStatics`.
    pub allow_on_statics: bool,
    /// `AllowOnWater`.
    pub allow_on_water: bool,
    /// `AllowWaterSurface`.
    pub allow_water_surface: bool,
    /// `AlignToTerrain`: the rotation comes from the surface normal and no rotation is drawn.
    pub align_to_terrain: bool,
    /// `Interactions`: the server creates (collidable) shapes too.
    pub interactions: bool,
    /// `AllowedTerrainSlope` in degrees.
    pub allowed_terrain_slope: i32,
    /// `TerrainAlignment`: the per-axis weight of the normal when aligning.
    pub terrain_alignment: Vec3,
    /// `FixShapeAspect`: one scale draw for all three axes.
    pub fix_shape_aspect: bool,
    /// `ShapeScaleMin`.
    pub shape_scale_min: Vec3,
    /// `ShapeScaleMax`.
    pub shape_scale_max: Vec3,
    /// `ShapeRotateMin` in degrees.
    pub shape_rotate_min: Vec3,
    /// `ShapeRotateMax` in degrees.
    pub shape_rotate_max: Vec3,
    /// `OffsetZ`: added to the surface height.
    pub offset_z: i32,
    /// `HideReplications`: nothing is created.
    pub hide_replications: bool,
    /// How many `TSStatic` objects precede this one in the mission file: the server creates its shapes when the
    /// replicator is added, so a ray meets only those (the client creates them after the whole mission is loaded).
    pub statics_before: u32,
    /// How many `InteriorInstance` objects precede this one in the mission file (as `statics_before`).
    pub interiors_before: u32,
}

/// What a mission file places for the renderer and the audio: sky, sun, lens flare, water look, foliage,
/// precipitation, movies, shapes and emitters (schema v4, T-190). The simulation never reads it.
///
/// Every field is kept as the mission writes it (a string) so the shell parses what it draws; the importer records
/// the line of each one.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MapEnvironment {
    /// The mission's renderer and audio objects in file order, including `MissionArea` for its texture, plus `Sky`,
    /// `Sun`, `fxSunLight`, `WaterBlock`, `fxFoliageReplicator`, `Precipitation`, `Movie`, `StaticShape` and `AudioEmitter`.
    pub objects: Vec<MissionObject>,
    /// The datablocks the objects name and the shell draws from: the `PrecipitationData` of a `Precipitation`'s
    /// `dataBlock`, and the `AudioProfile` of an `AudioEmitter`'s `profile` (schema v5, T-221); from schema v6 (T-224)
    /// also the `LightningData` of a `Lightning`, the `ParticleEmitterNodeData`, `ParticleEmitterData` and
    /// `ParticleData` chain of a `ParticleEmitterNode`, the `ActorData` of an `Actor` with the emitters it names, and
    /// the `StaticShapeData` of a `StaticShape`.
    pub datablocks: Vec<MissionObject>,
    /// The music track: `MissionInfo.track`, a path as written (`base/data/sound/bgm/world_1.ogg`); the client
    /// copies it to `$MusicTrack` (`base/client/missionDownload.cs:42`). Schema v5 (T-221).
    pub track: String,
    /// The `TerrainBlock`'s `detailTexture` as written (`~/data/terrains/detail1`); absent when the mission file does
    /// not set the field (`swamp.mis` sets none, and the engine default is not recovered: T-235). It is a renderer
    /// value the simulation never reads, so it lives here and not in [`TerrainDef`] (schema v6, T-224).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terrain_detail_texture: Option<String>,
}

/// One mission object or datablock with its fields as written.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MissionObject {
    /// Torque class (`Sky`, `WaterBlock`) or datablock class (`PrecipitationData`).
    pub class: String,
    /// The object's name (`ocean`), when it has one.
    pub name: Option<String>,
    /// Fields by key, values unquoted as in the file (`position` = `"-208 -416 9.2075"`).
    pub fields: BTreeMap<String, String>,
    /// Nested objects (a `Movie`'s `MoviePivot` and `Actor`), in file order.
    pub children: Vec<MissionObject>,
}

/// The field items of `base/server/item.cs` and their spawner `respawnItems` (T-145).
///
/// Drones and the decoy producer are not here: they are loadout equipment a client enables in the lobby
/// ([`ContentPack::drones`], [`ContentPack::weapons`]), not items `respawnItems` drops.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct FieldItems {
    /// `$Game::MaxItems`: `respawnItems` adds nothing while this many exist.
    pub max_items: u32,
    /// Tries of `getItemSpawnPoint` to find a point in a drop sphere.
    pub spawn_retries: u32,
    /// `getTerrainLevel`'s `%offset` for an item: how high above the ground the item starts.
    pub spawn_offset: f32,
    /// The kind roll of `respawnItems`, in script order: the first entry whose probability is at least the
    /// remaining roll wins, and each miss subtracts its probability.
    pub odds: Vec<FieldItemOdds>,
    /// `Item::updateVelocity` and `updatePos` constants of the engine.
    pub physics: FieldItemPhysics,
    /// `HealthPack::onPickup`: `applyRepair` amount.
    pub health_pack_repair: f32,
    /// `BoobyTrap::onPickup`: the `radiusDamage` call and the delete delay.
    pub booby_trap: BoobyTrapRules,
    /// `maxInv[DoubleDamage]` of the bot's `PlayerData`: pickups stop at this count.
    pub double_damage_max: u16,
    /// The datablocks, keyed by item name.
    pub defs: BTreeMap<String, FieldItemDef>,
}

/// One entry of the kind roll of `respawnItems`.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct FieldItemOdds {
    /// Key in [`FieldItems::defs`].
    pub item: String,
    /// `%itemProb`.
    pub probability: f32,
}

/// Rigid-body constants of a non-static `Item` (`vendor/tge14` `item.cc`; `HYPOTHESIS`: the shipped engine matches
/// stock).
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct FieldItemPhysics {
    /// `Item::mGravity`, units per second squared.
    pub gravity: f32,
    /// `ItemData::drag`.
    pub drag: f32,
    /// `sAtRestVelocity`: the speed under which a touching item rests.
    pub at_rest_velocity: f32,
    /// `Item::csmAtRestTimer`: ticks a resting item sleeps before it is simulated again.
    pub at_rest_ticks: u32,
}

/// `BoobyTrap::onPickup`.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct BoobyTrapRules {
    /// `radiusDamage` radius.
    pub radius: f32,
    /// `radiusDamage` damage.
    pub damage: f32,
    /// `radiusDamage` impulse.
    pub impulse: f32,
    /// `%obj.schedule("500", delete)`: the item stays (counted, not pickable) this long.
    pub delete_after_ms: u32,
}

/// What an item does when a bot touches it (the script function `<Name>::onPickup`).
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FieldItemEffect {
    /// `BoobyTrap::onPickup`: explodes.
    BoobyTrap,
    /// `DoubleDamage::onPickup`: `incInventory`.
    DoubleDamage,
    /// `HealthPack::onPickup`: `applyRepair`.
    HealthPack,
}

/// An `ItemData` datablock of a field item.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct FieldItemDef {
    /// The script function the engine calls on pickup.
    pub effect: FieldItemEffect,
    /// `shapeFile`.
    pub shape_path: String,
    /// `elasticity`.
    pub elasticity: f32,
    /// `friction`.
    pub friction: f32,
    /// The shape's bounding box, minimum corner (DTS header), which is the item's object box.
    pub box_min: Vec3,
    /// The shape's bounding box, maximum corner.
    pub box_max: Vec3,
}
