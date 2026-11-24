//! Player shape data used by the server action thread and mounted image transforms (T-486).

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// The named sequences the server selects, in the stable order used by its action state.
pub const ACTION_NAMES: [&str; 27] = [
    "root",
    "look",
    "run",
    "back",
    "strafeL",
    "strafeR",
    "fall",
    "land",
    "jump",
    "standjump",
    "shotrifleroot",
    "shotriflelook",
    "shotbackpackroot",
    "shotbackpacklook",
    "shotpistolroot",
    "shotpistollook",
    "shotlauncherroot",
    "shotlauncherlook",
    "gr01",
    "gr02",
    "gr03",
    "gr04",
    "gr05",
    "gr06",
    "gr07",
    "gr08",
    "impact",
];

/// Bind pose and sequence data along the player shape's mount chains.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PlayerRig {
    /// Default local poses in the original Torque coordinate system.
    pub nodes: Vec<BindPose>,
    /// Node indices from root to Mount0 (hand) and Mount1 (back).
    pub mounts: [Vec<usize>; 2],
    /// Eye node parent chain used by first-person aim correction. Older packs omit it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub eye: Vec<usize>,
    /// Clips keyed by the stable action sequence, with absent names left empty.
    pub clips: Vec<Option<PlayerClip>>,
}

/// Compressed DTS orientation and position of one node in its parent's coordinate system.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct BindPose {
    /// Original row-vector quaternion components.
    pub rotation: [i16; 4],
    /// Local offset in metres.
    pub translation: [f32; 3],
}

/// Timing and mount channels of one constructor sequence.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PlayerClip {
    /// Sequence index after constructor registration.
    pub index: u16,
    /// Duration in seconds from the DSQ.
    pub duration: f32,
    /// Whether the final key wraps to key zero.
    pub cyclic: bool,
    /// Velocity-scaled displacement from one second of ground motion (getGroundInfo).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ground: Option<GroundMotion>,
    /// Mount node channels, aligned with the rig nodes, for root and look poses.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub nodes: Vec<NodeTrack>,
}

/// Local keyframes, empty when a sequence leaves a component untouched.
#[derive(Clone, Debug, Default, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct NodeTrack {
    /// DSQ row-vector quaternions, in key order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rotations: Vec<[i16; 4]>,
    /// Local translation keys in metres.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub translations: Vec<[f32; 3]>,
}

impl PlayerRig {
    /// A named action's clip. A shape lacking a weapon-specific pose uses ordinary root/look.
    #[must_use]
    pub fn clip(&self, sequence: u16) -> Option<&PlayerClip> {
        self.clips
            .get(usize::from(sequence))
            .and_then(Option::as_ref)
            .or_else(|| {
                (10..=17)
                    .contains(&sequence)
                    .then(|| self.clips.get(usize::from(sequence % 2))?.as_ref())
                    .flatten()
            })
    }
}

/// Authored direction and speed of a moving sequence after `PlayerData::getGroundInfo`.
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct GroundMotion {
    /// Unit direction in the body frame.
    pub direction: [f32; 3],
    /// Displacement over one second.
    pub speed: f32,
}
