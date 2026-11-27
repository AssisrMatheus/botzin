//! The render snapshot: what the WebAssembly side hands the three.js renderer each frame (ADR 0003, 0011).
//!
//! It is a projection of the match state plus presentation-only data (interpolation fraction, correction
//! flags, events). The renderer never writes it back. ADR 0011 fixes the byte layout the bridge uses; this
//! type is the logical contract, and its JSON form is what tests and the debug view use.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::common::{SimMs, Vec3};
use crate::state::{DamageKind, ImageStateName, Life, TurnPhase};

/// One frame's snapshot.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct RenderSnapshot {
    /// Version of this schema and of the byte layout (2: bots carry their mounted weapon and image state; 3: and their
    /// remaining health; 4: and their shape name; 5: and their body action thread).
    pub schema_version: u32,
    /// The latest simulated tick (predicted in rollback mode).
    pub tick: u32,
    /// Simulation time of `tick`.
    pub sim_ms: SimMs,
    /// Fraction of a tick elapsed since `tick`, `0..1`; draw `lerp(prev, curr, alpha)`.
    pub alpha: f32,
    /// The latest tick every peer has confirmed.
    pub confirmed_tick: u32,
    /// Every visible entity.
    pub entities: Vec<EntityView>,
    /// Camera target.
    pub camera: CameraView,
    /// Heads-up display.
    pub hud: HudView,
    /// Effects and messages produced since the last snapshot.
    pub events: Vec<EventView>,
    /// Ids of speculative events a rollback withdrew.
    pub cancelled_events: Vec<u32>,
}

/// One entity's transforms at the previous and the latest tick.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct EntityView {
    /// Entity id (stable for the match).
    pub id: u32,
    /// What it is.
    pub kind: EntityKind,
    /// Content key: a bot key for bots, a weapon key for projectiles, a field-item key for items.
    pub def_id: String,
    /// Transform at `tick − 1`.
    pub prev: Pose,
    /// Transform at `tick`.
    pub curr: Pose,
    /// A rollback moved this entity this frame; the renderer smooths the jump.
    pub corrected: bool,
    /// Enabled companion shapes, bit 0 repair and bit 1 shield (game.cs:569–579, 692–702).
    #[serde(default)]
    pub drone_mask: u8,
    /// Damage state (bots); `alive` for projectiles.
    pub life: Life,
    /// Opacity, `0..=1` (respawn fade).
    pub opacity: f32,
    /// Team, for bots.
    pub team: Option<u8>,
    /// Schema v2: the bot's mounted weapon, a key in `ContentPack.weapons`; `null` for an unarmed bot and for
    /// projectiles. The renderer mounts that weapon's model on the shape.
    pub mounted_weapon: Option<String>,
    /// Schema v2: the state of the mounted weapon's image state machine, from which the renderer picks the
    /// weapon's animation sequence; `null` for projectiles and for a bot with no mounted weapon.
    pub image_state: Option<ImageStateName>,
    /// Schema v3: the bot's remaining health, `maxDamage - damage` clamped to `0..=maxHealth` (the original's
    /// `getDamageLevel` counts damage up to `maxDamage`); `0` for projectiles.
    pub health: f32,
    /// Schema v3: the bot definition's `maxDamage`, so a reader shows `health / maxHealth` without the content;
    /// `0` for projectiles.
    pub max_health: f32,
    /// Schema v4: the bot's shape name, the text of its nameplate (`BotState.name`); empty for projectiles.
    pub name: String,
    /// Schema v5: the shape sequence the bot's action thread plays (`Player` action thread, T-149), an index into the
    /// shape's sequence list (Bot01: `player.cs:2-26`); `null` for projectiles, field items and a thread with no action yet.
    pub body_sequence: Option<u16>,
    /// Schema v5: the action thread's position in its sequence, `0..=1`; `0` when `bodySequence` is `null`.
    pub body_position: f32,
    /// Schema v5: the action thread's signed time scale; `0` when `bodySequence` is `null`.
    pub body_time_scale: f32,
    /// Schema v5: how far the thread has blended in from the previous sequence, `0..=1` (`1` when no transition runs).
    pub body_blend: f32,
}

/// Entity kinds the MVP draws.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum EntityKind {
    /// A bot.
    Bot,
    /// A projectile.
    Projectile,
    /// A field item (T-145); `defId` is a key of `field_items.defs`.
    Item,
    /// Persistent `StaticShape` deployed by the weapon keyed by defId.
    StaticShape,
}

/// Position and orientation.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Pose {
    /// Position.
    pub position: Vec3,
    /// Heading, radians (projectiles: of their velocity).
    pub yaw: f32,
    /// Elevation, radians (bots: aim; projectiles: of their velocity).
    pub pitch: f32,
}

/// What the camera follows.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CameraView {
    /// Entity the camera follows: the active bot, then the followed projectile after the hand-off delay, then the item
    /// `endTurn` spawned until `nextTurn` (`focusAllClients`, T-170).
    pub follow: Option<u32>,
}

/// Heads-up display values.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct HudView {
    /// Turn phase.
    pub phase: TurnPhase,
    /// Turn number.
    pub turn_num: u32,
    /// Round number.
    pub round_num: u32,
    /// Round limit.
    pub round_limit: u32,
    /// Score limit.
    pub score_limit: i32,
    /// Client whose turn it is.
    pub turn_client: Option<u8>,
    /// Time left on the turn clock, if it runs.
    pub clock_remaining_ms: Option<u32>,
    /// Wind speed shown (`SetWind`).
    pub wind_speed: u8,
    /// Wind direction.
    pub wind_direction: Vec3,
    /// Charge of the active bot's weapon, `0..=1`.
    pub power: f32,
    /// Trajectory-aid ceiling of the local client (`SetMaxTrajectory`).
    pub max_trajectory: f32,
    /// Ammo of the active bot's mounted weapon.
    pub ammo: Option<u16>,
    /// The active bot's weapon tray, in slot order: what the server's `setInv` carries
    /// (`script:base/server/player.cs:1460-1495`, `Player::getInvString`). Empty when no bot is active.
    pub tray: Vec<TrayView>,
    /// Per-client scores.
    pub clients: Vec<ClientScoreView>,
    /// Team scores (sum of their clients').
    pub team_scores: [i32; 2],
    /// Winner once the match is over.
    pub winner_team: Option<u8>,
}

/// One tray of the weapon tray: a `mounted item ammo` field of `Player::getInvString`
/// (`script:base/server/player.cs:1491`).
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TrayView {
    /// The tray holds the mounted (or pending) image (`:1480-1485`).
    pub mounted: bool,
    /// The weapon's content key (the client resolves the item id with `getItemByID`).
    pub item: String,
    /// The tray's ammo: `inv[item.image.ammo]` (`:1471-1478`).
    pub ammo: u16,
}

/// One client's line on the scoreboard and on the player list (T-161).
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ClientScoreView {
    /// Client id.
    pub id: u8,
    /// Team.
    pub team: u8,
    /// Score.
    pub score: i32,
    /// Kills.
    pub kills: u32,
    /// `nameBase`, the list's Name column (`script:base/client/clientList.cs:68`).
    pub name: String,
    /// `numPlayers`, the list's Botz column: the client's bots that are not parked (`removePlayer`,
    /// `script:base/server/game.cs:768`).
    pub num_players: u8,
    /// `order`, the list's sort key: the client's place in `PlayingClients`, -1 when it is not in it
    /// (`script:base/server/game.cs:451`, `gamelobby.cs:55`).
    pub order: i32,
    /// `isAdmin`, the `@` prefix of the Name column (`script:base/client/ui/playerList.gui:105`).
    pub is_admin: bool,
    /// False once the client left the match: the list drops its row (`clientCmdClientRemove`,
    /// `script:base/client/clientList.cs:114`).
    pub connected: bool,
}

/// One effect or message, tagged with its tick.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct EventView {
    /// Event id, unique in the match; `cancelledEvents` refers to it.
    pub id: u32,
    /// Tick that produced it.
    pub tick: u32,
    /// The tick is confirmed; otherwise a rollback may cancel it.
    pub confirmed: bool,
    /// What happened.
    pub event: GameEvent,
}

/// Effects and messages.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum GameEvent {
    /// `StartTurn`: a turn's clock starts.
    TurnStarted {
        /// Turn number.
        turn_num: u32,
        /// Clock length.
        turn_time_ms: u32,
        /// Active client.
        client_id: u8,
    },
    /// `spawnTeleportEffect` creates `TeleportEffectData` at this position.
    TeleportEffect {
        /// Effect origin.
        position: Vec3,
    },
    /// `sendClockEnding`.
    ClockWarning,
    /// A shot left the muzzle.
    ShotFired {
        /// Shooting bot.
        bot_id: u32,
        /// Weapon key.
        weapon_id: String,
    },
    /// A projectile exploded.
    Explosion {
        /// The hit surface's normal, which `Projectile::explode` hands the client's `Explosion` as its axis (T-150).
        normal: Vec3,
        /// Where.
        position: Vec3,
        /// Weapon key (selects the explosion effect).
        weapon_id: String,
    },
    /// `BoobyTrap::onPickup` set the item `Destroyed` (`script:base/server/item.cs:228`), and the client's `ShapeBase::blowUp`
    /// (`bin:0x4cf040`) made its `Explosion` datablock, `BoobyTrapExplosion`: `BoobyTrapExplosionSound` (T-142) and its drawn
    /// effects (T-183).
    BoobyTrapExploded {
        /// The item's entity id (the explosion is drawn at that entity's interpolated position, T-183).
        item_id: u32,
        /// Where `blowUp` makes the explosion: the centre of the item's object box moved to its position
        /// (`ShapeBase::blowUp`, `bin:0x4cf040`; T-183).
        position: Vec3,
    },
    /// `Weapon::onUse` mounted a weapon that was not mounted and played `WeaponUseSound` (T-150).
    WeaponEquipped {
        /// Bot that mounted it.
        bot_id: u32,
        /// Weapon key.
        weapon_id: String,
    },
    /// A bot took damage.
    Damaged {
        /// Bot.
        bot_id: u32,
        /// Amount applied.
        amount: f32,
        /// Damage type.
        damage_type: String,
        /// How it was dealt (`lastDmg[type]`'s second field, `Radius` for an explosion; T-180).
        damage_kind: DamageKind,
    },
    /// A bot died.
    Killed {
        /// Bot.
        bot_id: u32,
        /// Credited client, if any.
        killer_client: Option<u8>,
        /// The client that owned the bot (`GameConnection::onDeath`'s `%this`; T-180).
        victim_client: Option<u8>,
    },
    /// A bot (re)spawned.
    Spawned {
        /// Bot.
        bot_id: u32,
        /// Where (teleport effect).
        position: Vec3,
    },
    /// Wind changed (`SetWind`).
    WindChanged {
        /// New speed.
        speed: u8,
    },
    /// The verdict (`Fim de jogo`).
    GameOver {
        /// Winning team.
        winner_team: u8,
    },
    /// `Player::playGrAnimation` ran for a living bot (`serverCmdPlayGr`, `script:base/server/game.cs:1175`,
    /// `script:base/server/player.cs:1401`): the gesture's action thread started (where the shape has the sequence)
    /// and its `PlayerGR<number>` sound plays on the bot (T-179).
    GestureStarted {
        /// Bot that gestures.
        bot_id: u32,
        /// The gesture, 1 to 10 (the script's `%anim`, `"01"`..`"10"`).
        number: u8,
    },
    /// The scheduled `setDamageState("Destroyed")` of a dead bot ran (`script:base/server/player.cs:1361`): the client's
    /// `ShapeBase::blowUp` (`bin:0x4cf040`, stock `shapeBase.cc:1414`) makes the datablock's `Explosion` (`BotG1Explosion`,
    /// `player.cs:752`) at the centre of the bot's object box, and the bot stops being drawn (`renderWhenDestroyed = 0`)
    /// (T-183).
    Destroyed {
        /// Bot.
        bot_id: u32,
        /// The explosion's point: the bot's position plus half its box height (`getCenter` of `mObjBox`, then `+ getPosition`).
        position: Vec3,
    },
    /// A world-anchored combat message from `Player::calcDamage` or a field item pickup (T-343).
    CombatFeedback {
        /// Bot whose transform supplied the anchor.
        bot_id: u32,
        /// Fixed world position at the time of the command.
        position: Vec3,
        /// Which number or item description to display.
        feedback: CombatFeedback,
        /// The unsigned, floored number for damage or healing. Zero for item messages.
        amount: u32,
    },
}

/// The text selected by the original's `PushDisplay` command (T-343).
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum CombatFeedback {
    /// Damage, with a minus sign.
    Damage = 0,
    /// Repair, with a plus sign.
    Heal = 1,
    /// The trap's pickup message.
    BoobyTrap = 2,
    /// The double-damage pickup message.
    DoubleDamage = 3,
    /// The health pack pickup message.
    HealthPack = 4,
}
