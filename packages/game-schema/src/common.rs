//! Small value types shared by content, state, input and snapshot.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// A point or vector in Torque world units (x east, y north, z up), as the original's `F32` triple.
pub type Vec3 = [f32; 3];

/// Simulation time in integer milliseconds since the match's tick 0 (`tick × tickMs`). Never wall-clock time.
pub type SimMs = u32;

/// The four bot attributes the original registers per item and per account (`ST`, `DX`, `IQ`, `HT`).
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Attributes {
    /// Strength: scales the damage the owner's projectiles deal (`STMod = ST / statScale`).
    pub st: u16,
    /// Dexterity; read by no MVP rule.
    pub dx: u16,
    /// Intelligence: raises the trajectory-aid ceiling (`IQMod − 1`).
    pub iq: u16,
    /// Health: divides the damage the bot receives (`HTMod = HT / statScale`).
    pub ht: u16,
}
