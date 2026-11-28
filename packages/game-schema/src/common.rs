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

/// Points every player's four attributes add up to, whatever bot they pick (owner, 2026-11-28).
/// spec: docs/specs/game/player-attributes.md#budget
pub const ATTRIBUTE_BUDGET: u16 = 400;

/// Lowest value one attribute may hold. Above 0 so `HTMod`, `DXMod` and `STMod` never reach 0.
/// spec: docs/specs/game/player-attributes.md#budget
pub const ATTRIBUTE_MIN: u16 = 50;

/// Highest value one attribute may hold (`avatarMenuGui.gui:890,1004`, the original's per-attribute cap of 200).
/// spec: docs/specs/game/player-attributes.md#budget
pub const ATTRIBUTE_MAX: u16 = 200;

impl Attributes {
    /// The allocation every new player starts with and every AI bot plays with: the budget split evenly.
    /// spec: docs/specs/game/player-attributes.md#budget
    pub const DEFAULT: Self = Self {
        st: ATTRIBUTE_BUDGET / 4,
        dx: ATTRIBUTE_BUDGET / 4,
        iq: ATTRIBUTE_BUDGET / 4,
        ht: ATTRIBUTE_BUDGET / 4,
    };

    /// The four values in `[ST, DX, IQ, HT]` order.
    #[must_use]
    pub const fn to_array(self) -> [u16; 4] {
        [self.st, self.dx, self.iq, self.ht]
    }

    /// Whether this is an allocation a player may play with: every value in
    /// `ATTRIBUTE_MIN..=ATTRIBUTE_MAX` and the four adding up to exactly [`ATTRIBUTE_BUDGET`].
    /// spec: docs/specs/game/player-attributes.md#validation
    #[must_use]
    pub fn is_valid_allocation(self) -> bool {
        let values = self.to_array();
        values
            .iter()
            .all(|value| (ATTRIBUTE_MIN..=ATTRIBUTE_MAX).contains(value))
            && values.iter().map(|&value| u32::from(value)).sum::<u32>()
                == u32::from(ATTRIBUTE_BUDGET)
    }
}

impl Default for Attributes {
    fn default() -> Self {
        Self::DEFAULT
    }
}
