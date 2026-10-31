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
/// (`script:base/client/inventory.cs:3`). Botzin's `Move` also carries `roll`, `freeLook`, `mvFP` and `mvBlimp` and
/// triggers 1 and 3 to 5, which this type does not represent.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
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
    /// Tray slot to equip this tick (`equipItem`), if any.
    pub equip_slot: Option<u8>,
}
