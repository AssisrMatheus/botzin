//! The three trees (spec "Difficulties"), each a [`Spec`] built from the same shared subtrees and leaves
//! ([`super::leaves`]). What differs between them is the goal families their utility choice offers and their
//! tuning tables ([`crate::cpu::tuning`]): perception, search resolution, errors and weights.
//!
//! | Family    | Novice | Advanced | Pro |
//! | --------- | ------ | -------- | --- |
//! | hit       | yes    | yes      | yes |
//! | finish    |        | yes      | yes |
//! | knock-off |        |          | yes |
//! | wall      |        | yes      | yes |
//! | teleport  | yes    | yes      | yes |
//! | package   | yes    | yes      | yes |
//! | escape    |        | yes      | yes |
//! | approach  | yes    | yes      | yes |
//! | decoy     |        |          | yes |
//!
//! Bot switching comes with the candidates: a Pro seat studies every own bot, so its pick may name another bot and
//! the course switches to it first.

use super::leaves::{
    aim_at_shot, aimed_at_shot, approach_weight, can_fire, celebrating, charge_shot, clock_low,
    commit_approach, commit_decoy, commit_escape, commit_finish, commit_hit, commit_knock,
    commit_package, commit_teleport, commit_wall, course_finished, course_walks, decoy_weight,
    end_course, equip_course, escape_weight, finish_weight, fired_this_turn, gesture, has_course,
    has_target, hesitate, hit_weight, hurry, is_my_turn, knock_weight, may_hesitate, needs_equip,
    needs_switch, no_option, nothing_to_do, package_weight, recheck_intention, search_done,
    search_started, settle_shot, shot_settled, start_search, switch_bot, teleport_weight, think,
    wait_for_turn, walk, wall_weight,
};
use super::{CpuFamily, CpuTree, action, condition, scored};
use crate::cpu::bt::{
    BuildError, Family, Spec, Tree, inverter, selector, sequence, succeeder, utility,
};

/// One goal family of the choice: its name, utility weight and commit.
type GoalFamily = (
    &'static str,
    <CpuFamily as Family>::Score,
    <CpuFamily as Family>::Action,
);

/// The hit family.
const HIT: GoalFamily = ("hit", hit_weight, commit_hit);
/// The finish family.
const FINISH: GoalFamily = ("finish", finish_weight, commit_finish);
/// The knock-off family.
const KNOCK: GoalFamily = ("knock off", knock_weight, commit_knock);
/// The wall family.
const WALL: GoalFamily = ("wall", wall_weight, commit_wall);
/// The teleport family.
const TELEPORT: GoalFamily = ("teleport", teleport_weight, commit_teleport);
/// The care-package family.
const PACKAGE: GoalFamily = ("package", package_weight, commit_package);
/// The escape family.
const ESCAPE: GoalFamily = ("escape", escape_weight, commit_escape);
/// The approach family.
const APPROACH: GoalFamily = ("approach", approach_weight, commit_approach);
/// The decoy family.
const DECOY: GoalFamily = ("decoy", decoy_weight, commit_decoy);

/// Off turn: after a kill, maybe a gesture; else wait.
fn off_turn() -> Spec<CpuFamily> {
    sequence(
        "off turn",
        vec![
            inverter("not my turn", condition("my turn", is_my_turn)),
            selector(
                "react",
                vec![
                    sequence(
                        "after a kill",
                        vec![
                            condition("celebrating", celebrating),
                            action("gesture", gesture),
                        ],
                    ),
                    action("wait for turn", wait_for_turn),
                ],
            ),
        ],
    )
}

/// After the turn-ending shot: wait (and gesture if it killed).
fn after_shot() -> Spec<CpuFamily> {
    sequence(
        "after the shot",
        vec![
            condition("fired this turn", fired_this_turn),
            selector(
                "after",
                vec![
                    sequence(
                        "after a kill",
                        vec![
                            condition("celebrating", celebrating),
                            action("gesture", gesture),
                        ],
                    ),
                    action("wait after shot", wait_for_turn),
                ],
            ),
        ],
    )
}

/// No controlled bot or no enemy: idle.
fn no_target() -> Spec<CpuFamily> {
    sequence(
        "no target",
        vec![
            inverter("no enemy", condition("has target", has_target)),
            action("idle", nothing_to_do),
        ],
    )
}

/// The low-clock fallback.
fn low_clock() -> Spec<CpuFamily> {
    sequence(
        "low clock",
        vec![condition("clock low", clock_low), action("hurry", hurry)],
    )
}

/// A walk or a wall ended its course: decide afresh.
fn course_done() -> Spec<CpuFamily> {
    sequence(
        "course done",
        vec![
            condition("course finished", course_finished),
            action("end course", end_course),
            succeeder("recheck", action("recheck intention", recheck_intention)),
            action("start search", start_search),
        ],
    )
}

/// The turn's first decision: re-check the intention, list the goals, start the search and think.
fn plan_turn() -> Spec<CpuFamily> {
    sequence(
        "plan the turn",
        vec![
            inverter(
                "search not started",
                condition("search started", search_started),
            ),
            succeeder("recheck", action("recheck intention", recheck_intention)),
            action("start search", start_search),
        ],
    )
}

/// Think while the search runs.
fn thinking() -> Spec<CpuFamily> {
    sequence(
        "thinking",
        vec![
            inverter("search not done", condition("search done", search_done)),
            action("think", think),
        ],
    )
}

/// The one weighted choice over `families`, then the fallback when none is eligible.
fn choose(families: &[GoalFamily]) -> Spec<CpuFamily> {
    sequence(
        "choose",
        vec![
            inverter("no course yet", condition("has course", has_course)),
            selector(
                "pick",
                vec![
                    utility(
                        "goals",
                        families
                            .iter()
                            .map(|(name, weight, commit)| scored(*weight, action(name, *commit)))
                            .collect(),
                    ),
                    action("no option", no_option),
                ],
            ),
        ],
    )
}

/// Carry out the course, one step per decision.
fn carry_out() -> Spec<CpuFamily> {
    selector(
        "carry out",
        vec![
            sequence(
                "switch",
                vec![
                    condition("needs switch", needs_switch),
                    action("switch bot", switch_bot),
                ],
            ),
            sequence(
                "walk",
                vec![
                    condition("course walks", course_walks),
                    action("walk", walk),
                ],
            ),
            sequence(
                "equip",
                vec![
                    condition("needs equip", needs_equip),
                    action("equip weapon", equip_course),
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
                "hesitate",
                vec![
                    condition("may hesitate", may_hesitate),
                    action("hesitate", hesitate),
                ],
            ),
            sequence(
                "fire",
                vec![
                    condition("can fire", can_fire),
                    action("charge and release", charge_shot),
                ],
            ),
        ],
    )
}

/// A difficulty's tree over the shared subtrees, offering `families`.
fn tree_of(name: &'static str, families: &[GoalFamily]) -> Spec<CpuFamily> {
    selector(
        name,
        vec![
            off_turn(),
            after_shot(),
            no_target(),
            low_clock(),
            course_done(),
            plan_turn(),
            thinking(),
            choose(families),
            carry_out(),
            action("nothing to do", nothing_to_do),
        ],
    )
}

/// The Novice tree: the nearest enemy, basic weapons, care packages, walking closer when nothing reaches.
// spec: docs/specs/game/cpu-players.md#difficulties
#[must_use]
pub fn novice() -> Spec<CpuFamily> {
    tree_of("novice", &[HIT, TELEPORT, PACKAGE, APPROACH])
}

/// The Advanced tree: weapon choice and targets, finishing, cover (a wall when wounded), teleporting, escaping an
/// edge, packages.
// spec: docs/specs/game/cpu-players.md#difficulties
#[must_use]
pub fn advanced() -> Spec<CpuFamily> {
    tree_of(
        "advanced",
        &[HIT, FINISH, WALL, TELEPORT, PACKAGE, ESCAPE, APPROACH],
    )
}

/// The Pro tree: everything, knock-offs and decoys included, over every own bot.
// spec: docs/specs/game/cpu-players.md#difficulties
#[must_use]
pub fn pro() -> Spec<CpuFamily> {
    tree_of(
        "pro",
        &[
            HIT, FINISH, KNOCK, WALL, TELEPORT, PACKAGE, ESCAPE, APPROACH, DECOY,
        ],
    )
}

/// Builds a tree. The specs are constants a test builds, so a build error is a programming error: debug builds stop
/// on it, release builds fall back to a tree that only idles.
#[must_use]
pub fn build(spec: Spec<CpuFamily>) -> CpuTree {
    Tree::build(spec).unwrap_or_else(|error: BuildError| {
        debug_assert!(false, "a CPU tree does not build: {error}");
        let idle: <CpuFamily as Family>::Action = nothing_to_do;

        Tree::single("nothing to do", idle)
    })
}

/// Leaves that every tree names (so a refactor that drops one from the shared subtrees fails a test).
pub const SHARED_LEAVES: [&str; 6] = [
    "recheck intention",
    "start search",
    "charge and release",
    "hurry",
    "gesture",
    "walk",
];
