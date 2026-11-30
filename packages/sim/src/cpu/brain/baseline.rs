//! The baseline tree (T-519), shared by the three difficulties until T-521: wait off turn, equip a damaging weapon,
//! search a shot at the nearest enemy, settle it with the difficulty's error, aim, charge and release.
//!
//! The tree decides one plan step per decision; the executor runs the step and the next decision picks the next one.

use super::CpuTree;
use super::leaves::{
    aim_at_shot, aimed_at_shot, can_fire, charge_shot, equip_weapon, fired_this_turn, has_target,
    has_weapon_ready, is_my_turn, nothing_to_do, search_done, settle_shot, shot_settled,
    start_search, think, wait_for_turn,
};
use super::{action, condition};
use crate::cpu::bt::{BuildError, Spec, Tree, inverter, selector, sequence};

/// The baseline tree's spec.
#[must_use]
pub fn spec() -> Spec<super::CpuFamily> {
    selector(
        "baseline",
        vec![
            sequence(
                "off turn",
                vec![
                    inverter("not my turn", condition("my turn", is_my_turn)),
                    action("wait for turn", wait_for_turn),
                ],
            ),
            sequence(
                "after the shot",
                vec![
                    condition("fired this turn", fired_this_turn),
                    action("wait after shot", wait_for_turn),
                ],
            ),
            sequence(
                "no target",
                vec![
                    inverter("no enemy", condition("has target", has_target)),
                    action("idle", nothing_to_do),
                ],
            ),
            sequence(
                "equip",
                vec![
                    inverter(
                        "weapon not ready",
                        condition("weapon ready", has_weapon_ready),
                    ),
                    action("equip weapon", equip_weapon),
                ],
            ),
            sequence(
                "search",
                vec![
                    inverter("search not done", condition("search done", search_done)),
                    selector(
                        "search or think",
                        vec![action("start search", start_search), action("think", think)],
                    ),
                ],
            ),
            sequence(
                "settle",
                vec![
                    inverter("no shot yet", condition("shot settled", shot_settled)),
                    action("settle shot", settle_shot),
                ],
            ),
            sequence(
                "aim",
                vec![
                    inverter("not aimed", condition("aimed", aimed_at_shot)),
                    action("aim", aim_at_shot),
                ],
            ),
            sequence(
                "fire",
                vec![
                    condition("can fire", can_fire),
                    action("charge and release", charge_shot),
                ],
            ),
            action("nothing to do", nothing_to_do),
        ],
    )
}

/// Builds the baseline tree. The spec is a constant a test builds, so a build error is a programming error: debug
/// builds stop on it, release builds fall back to a tree that only idles.
#[must_use]
pub fn build() -> CpuTree {
    Tree::build(spec()).unwrap_or_else(|error: BuildError| {
        debug_assert!(false, "the baseline tree does not build: {error}");
        let idle: <super::CpuFamily as crate::cpu::bt::Family>::Action = nothing_to_do;

        Tree::single("nothing to do", idle)
    })
}
