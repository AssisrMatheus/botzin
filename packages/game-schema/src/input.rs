//! Per-tick inputs: the only thing peers exchange in rollback mode (ADR 0006).

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Every client's input for one tick, in client-id order.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TickInputs {
    /// Tick the inputs apply to.
    pub tick: u32,
    /// One entry per client that has a bot; a missing client is neutral input.
    pub inputs: Vec<ClientInput>,
}

/// One client's input for one tick, shaped like Torque's `Move` plus game actions.
///
/// T-005 (f), read from the original's move pack and unpack (`bin:0x48ced0`, `bin:0x48c9f0`;
/// `docs/research/sim-core.md`, "Client `Move` layout"): `axes` are the 6-bit `x y z` quantised to 1/16
/// (`(p - 16) / 16`), `yaw` and `pitch` are per-tick deltas of 16 bits (`2 pi / 65536`), `fire` is `trigger[0]`
/// and `jump` is `trigger[2]`. `equip_slot` is not in the `Move`: it is the `EquipItem` network command
/// (`script:base/client/inventory.cs:3`). The view buttons represent the original `freeLook` and `mvFP` bits. The original also carries
/// `roll`, `mvBlimp` and triggers 1 and 3 to 5.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
#[expect(
    clippy::struct_excessive_bools,
    reason = "the four independent Torque Move buttons can be held together"
)]
pub struct ClientInput {
    /// Client id.
    pub client_id: u8,
    /// Move axes `x` (strafe), `y` (forward), `z` (up), each `-1..=1`.
    pub axes: [f32; 3],
    /// Heading change, radians.
    pub yaw: f32,
    /// Elevation change, radians.
    pub pitch: f32,
    /// Fire trigger held.
    pub fire: bool,
    /// Jump trigger held.
    pub jump: bool,
    /// First-person button held (original Move byte +0x39).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub first_person: bool,
    /// Free-look button held (original Move byte +0x38).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub free_look: bool,
    /// Tray slot to equip this tick (`equipItem`), if any.
    pub equip_slot: Option<u8>,
}

/// A debug command (T-183, INV-LEVERS-001): an override of a sandbox match that the shell sends through the
/// `botzin_sim_debug` export. It is applied after the tick it is queued before, so it is part of the hashed state and a replay
/// that re-applies the session's command log (`(tick, command)`) reaches the same state. A rollback sandbox shares it with
/// the peer and both apply it after the same tick; a normal match, local or networked, refuses it.
/// Not a rule of the original: it reaches the same code the rules do (`apply_damage`, the destroy and removal timers, the
/// field item list), so the real events fire.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(
    deny_unknown_fields,
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
pub enum DebugCommand {
    /// Adds a bot of the selected definition to a playing client on the team.
    AddBot {
        /// Team number of the owner.
        team: u8,
        /// Key in the content pack's bot definitions.
        bot_def: String,
    },
    /// Kills a team's bot through the normal damage and death rules.
    KillBot {
        /// Team that owns the bot.
        team: u8,
        /// Bot entity id.
        bot_id: u32,
    },
    /// Gives a bot the selected weapon and its starting ammunition.
    GiveWeapon {
        /// Bot entity id.
        bot_id: u32,
        /// Key in the content pack's weapon definitions.
        weapon: String,
    },
    /// Starts the normal turn countdown for the specified client and clears a previous loop.
    ForceTurn {
        /// Playing client id.
        client_id: u8,
    },
    /// Gives the client the current and subsequent turns until the override is cleared.
    LoopTurn {
        /// Playing client id, or null to resume the normal rotation.
        client_id: Option<u8>,
    },
    /// Puts a bot at a world position with no velocity.
    PlaceBot {
        /// The bot's entity id.
        bot_id: u32,
        /// Where, in world coordinates.
        position: [f32; 3],
    },
    /// Creates a field item (`BoobyTrap`, `HealthPack`, `DoubleDamage`) at a world position, at rest, as `respawnItems` does.
    SpawnItem {
        /// Key in `ContentPack.field_items.defs`.
        item: String,
        /// Where its origin goes, in world coordinates.
        position: [f32; 3],
    },
    /// Kills a bot through `Armor::Damage` (damage type `Debug`, an environment hit, no source), so `onDisabled`, `onDeath`, the
    /// scores and the 1000 ms destroy timer run. With `destroy` its `Destroyed` state follows on the next tick instead of
    /// 1 s later.
    Kill {
        /// The bot's entity id.
        bot_id: u32,
        /// Run the destroy at once.
        destroy: bool,
    },
}
