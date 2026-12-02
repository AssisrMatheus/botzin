//! T-521 leaf and subtree tests on built states (spec "Choosing a weapon and where to shoot", "Turn time",
//! "Intentions across turns", "Care packages", "Difficulties"): a CPU seat (client 0, team 1) and a person (client 1,
//! team 2) on the flat test ground, at the CPU's active turn, with the bots placed and armed by hand.

use botzin_game_schema::state::{
    CpuDifficulty, CpuGoal, CpuIntentionKind, CpuPlan, CpuSearchPhase, CpuState, CpuSubject,
    InventoryEntry, Life, MatchState, TurnPhase,
};

use super::brain::{self, Brain, Draft, leaves};
use super::bt::{NoTrace, tick as tick_tree};
use super::perception::Blackboard;
use super::roles::{Role, classify};
use super::search;
use super::tests::{Match, Seat, care_package};
use super::tournament::game_with;
use super::tuning::{DEFAULTS, Tuning, goal_index, tuning};
use crate::trajectory::{ShotPrediction, ShotQuery, predict_shot};

/// The ground's height the bots stand on.
const FEET: f32 = super::tests::GROUND_Z;

/// The mission area's centre on `world_1` (`[-232, -480, 384, 384]`).
const CENTRE: [f32; 2] = [-40.0, -288.0];

/// A CPU of `difficulty` against a person, at the CPU's first active turn, with the CPU's memory fresh and its turn
/// clock at its full `turn_ms`; `pairs` bots per client.
fn at_my_turn(difficulty: CpuDifficulty, turn_ms: u32, pairs: u8) -> Match {
    let seats: [Seat; 2] = [(1, Some(difficulty)), (2, None)];
    let mut game = game_with(&seats, [313, 7], |config| {
        config.settings.turn_time_ms = turn_ms;
        config.settings.players_per_client = pairs;
    });

    while !(game.state.turn.phase == TurnPhase::Active
        && crate::access::turn_client_id(&game.state) == Some(0))
    {
        game.step(false);
        assert!(game.state.tick < 5000, "the CPU never got the turn");
    }
    let cpu = game.state.cpus[0];

    game.state.cpus[0] = CpuState {
        plan: CpuPlan::Idle,
        shot: None,
        search: botzin_game_schema::state::CpuSearch::default(),
        fired: false,
        watch: None,
        intention: None,
        tactics: botzin_game_schema::state::CpuTactics {
            kills_seen: cpu.tactics.kills_seen,
            ..Default::default()
        },
        ..cpu
    };
    let now = game.state.tick * game.content.ruleset.tick_ms;

    game.state.schedules.end_turn = Some(now + turn_ms);
    game
}

/// The CPU's bots, then the person's.
fn bots(game: &Match) -> (Vec<u32>, Vec<u32>) {
    (
        game.state.clients[0].bots.clone(),
        game.state.clients[1].bots.clone(),
    )
}

/// Puts bot `id` standing at `(x, y)`.
fn place(state: &mut MatchState, id: u32, at: [f32; 2]) {
    let found = crate::access::bot_mut(state, id).unwrap();

    found.position = [at[0], at[1], FEET];
    found.velocity = [0.0; 3];
}

/// Gives bot `id` exactly these weapons and ammunition, nothing mounted.
fn arm(state: &mut MatchState, id: u32, weapons: &[(&str, u16)]) {
    let found = crate::access::bot_mut(state, id).unwrap();

    found.inventory = weapons
        .iter()
        .flat_map(|(weapon, ammo)| {
            [
                InventoryEntry {
                    item: (*weapon).to_owned(),
                    count: 1,
                },
                InventoryEntry {
                    item: crate::image::ammo_item(weapon),
                    count: *ammo,
                },
            ]
        })
        .collect();
    found.mounted_weapon = None;
}

/// Sets bot `id`'s damage.
fn wound(state: &mut MatchState, id: u32, damage: f32) {
    crate::access::bot_mut(state, id).unwrap().damage = damage;
}

/// One decision of the CPU's tree, stored in its memory; the draft.
fn decide(game: &mut Match) -> Draft {
    decide_with(game, tuning(game.state.cpus[0].difficulty))
}

/// Runs a decision with this seat's chosen local table.
fn decide_with(game: &mut Match, table: Tuning) -> Draft {
    let cpu = game.state.cpus[0];
    let tree = brain::tree(cpu.difficulty);
    let mut decision = Brain::new(Blackboard::new(
        &game.content,
        &game.state,
        &game.world,
        cpu,
        game.state.tick,
    ));
    decision.board.tuning = table;
    let _ = tick_tree(tree, &mut decision, &mut NoTrace);
    let draft = decision.draft;
    let mut seat = cpu;

    draft.apply(&mut seat, game.state.tick);
    game.state.cpus[0] = seat;
    draft
}

/// Runs a whole search now (no budget), after the decision that starts it.
fn search_now(game: &mut Match) -> CpuState {
    let draft = decide(game);

    assert_ne!(draft.search.phase, CpuSearchPhase::Idle, "{:?}", draft.plan);
    let mut cpu = game.state.cpus[0];

    while matches!(
        cpu.search.phase,
        CpuSearchPhase::Table | CpuSearchPhase::Goals
    ) {
        let _ = search::step(
            &tuning(cpu.difficulty),
            &game.content,
            &game.state,
            &game.world,
            &mut cpu,
            game.state.tick,
            10_000,
        );
    }
    game.state.cpus[0] = cpu;
    cpu
}

/// The effective score of each goal family for the CPU's memory now.
fn effective(game: &Match) -> [Option<f32>; 9] {
    let mut decision = Brain::new(Blackboard::new(
        &game.content,
        &game.state,
        &game.world,
        game.state.cpus[0],
        game.state.tick,
    ));

    super::tuning::GOALS.map(|goal| leaves::effective_score(&mut decision, goal))
}

/// The goals the CPU lists now.
fn goals(game: &Match) -> Vec<(CpuGoal, CpuSubject, [f32; 3])> {
    let mut decision = Brain::new(Blackboard::new(
        &game.content,
        &game.state,
        &game.world,
        game.state.cpus[0],
        game.state.tick,
    ));

    leaves::list_goals(&mut decision).map_or_else(Vec::new, |(list, _, _)| {
        list.iter()
            .flatten()
            .map(|spec| (spec.goal, spec.subject, spec.point))
            .collect()
    })
}

/// The standard duel: the CPU's bot at the centre's west, the enemy 70 units east, both with a cannon.
fn duel(difficulty: CpuDifficulty, turn_ms: u32) -> (Match, u32, u32) {
    let mut game = at_my_turn(difficulty, turn_ms, 1);
    let (own, enemy) = bots(&game);
    let (own, enemy) = (own[0], enemy[0]);

    place(&mut game.state, own, [CENTRE[0] - 35.0, CENTRE[1]]);
    place(&mut game.state, enemy, [CENTRE[0] + 35.0, CENTRE[1]]);
    arm(&mut game.state, own, &[("SingleCannon", 5)]);
    arm(&mut game.state, enemy, &[("SingleCannon", 5)]);
    (game, own, enemy)
}

#[test]
/// Spec "Choosing a weapon and where to shoot": every weapon of the content pack has a role from its datablock
/// values alone, and a copy under another name is classified the same.
fn every_tray_weapon_has_a_role_from_its_fields() {
    let content = super::tests::content();
    let expected = |key: &str| match key {
        "WallPistol" => (Role::Wall, false),
        "TeleportGun" => (Role::Teleport, false),
        "GuidedTeleport" => (Role::Teleport, true),
        "DecoyProducer" => (Role::Decoy, false),
        "GuidedMissile" | "SniperRifle" | "LightSniperRifle" => (Role::Damage, true),
        _ => (Role::Damage, false),
    };

    for (key, weapon) in &content.weapons {
        let role = classify(weapon);

        assert_eq!((role.role, role.guided), expected(key), "{key}");
        assert_eq!(role.keeps_turn, weapon.disable_end_turn, "{key}");
        assert_eq!(role.charged, weapon.image.power_rate > 0.0, "{key}");
        assert_eq!(classify(&weapon.clone()), role, "{key}: a renamed copy");
        if role.role == Role::Damage {
            assert!(role.max_damage() > 0.0, "{key}");
        }
    }
    assert!(classify(&content.weapons["WallPistol"]).deployed_faces > 0);
    assert!(classify(&content.weapons["SingleCannon"]).traceable());
    assert!(!classify(&content.weapons["GuidedMissile"]).traceable());
}

#[test]
/// Spec "Choosing a weapon and where to shoot": the reach table holds what `predict_shot` gives along the heading,
/// and a table read lands where it was asked to (within a power step).
fn the_reach_table_matches_predict_shot() {
    let (mut game, own, _) = duel(CpuDifficulty::Advanced, 15_000);

    arm(
        &mut game.state,
        own,
        &[("SingleCannon", 5), ("TeleportGun", 2)],
    );
    let cpu = search_now(&mut game);
    let table = cpu.tactics.reach[0];
    let found = crate::access::bot(&game.state, own).unwrap();

    assert_eq!(table.bot, own);
    assert_eq!(table.built, table.total);
    assert_eq!(
        table.total,
        2 * 3 * 20,
        "two charged weapons, three pitches, 20 traced powers"
    );
    let wind = search::estimated_wind(&tuning(cpu.difficulty), &game.state, &cpu);
    let mut prediction = ShotPrediction::default();

    for (weapon, key) in [(0, "SingleCannon"), (1, "TeleportGun")] {
        for pitch in 0..3 {
            for cell in [4, 10, 20] {
                let (aim_pitch, power) = search::cell_aim(true, 3, pitch, cell);
                let query = ShotQuery {
                    bot: own,
                    weapon: key,
                    yaw: table.heading,
                    pitch: aim_pitch,
                    power,
                    wind: Some(wind),
                };

                predict_shot(
                    &game.content,
                    &game.state,
                    &game.world,
                    &query,
                    &mut prediction,
                )
                .unwrap();
                let hit = prediction.landing.hit.unwrap().point;
                let [dx, dy] = search::direction(table.heading);
                let along = (hit[0] - found.position[0]) * dx + (hit[1] - found.position[1]) * dy;
                let stored = f32::from(table.ranges[weapon * 3 + pitch][cell]) / 10.0;

                assert!(
                    (stored - along).abs() <= 0.06,
                    "{key} {pitch} {cell}: {stored} vs {along}"
                );
            }
        }
    }
    let solution = search::solve(&table, 0, true, 3, 70.0, true).unwrap();
    let query = ShotQuery {
        bot: own,
        weapon: "SingleCannon",
        yaw: table.heading,
        pitch: solution.pitch,
        power: solution.power,
        wind: Some(wind),
    };

    predict_shot(
        &game.content,
        &game.state,
        &game.world,
        &query,
        &mut prediction,
    )
    .unwrap();
    let hit = prediction.landing.hit.unwrap().point;
    let landed = search::flat_distance(found.position, hit);

    assert!(
        (landed - 70.0).abs() < 70.0 * 0.06,
        "the read lands at {landed}"
    );
}

#[test]
/// Spec "Difficulties" and "Choosing a weapon and where to shoot": Novice ignores the wind, reads a coarse table and
/// misjudges ranges by a fixed share per target; Advanced estimates the wind with an error fixed for the turn; Pro
/// reads the exact wind and ranges and tables every own bot.
fn perception_differs_by_difficulty() {
    let (game, _, enemy) = duel(CpuDifficulty::Advanced, 15_000);
    let exact = crate::flight::wind_vector(&game.state.wind);
    let seat = |difficulty| CpuState {
        difficulty,
        ..game.state.cpus[0]
    };

    assert_eq!(
        search::estimated_wind(
            &tuning(CpuDifficulty::Novice),
            &game.state,
            &seat(CpuDifficulty::Novice)
        ),
        [0.0; 3]
    );
    assert_eq!(
        search::estimated_wind(
            &tuning(CpuDifficulty::Pro),
            &game.state,
            &seat(CpuDifficulty::Pro)
        ),
        exact
    );
    let advanced = search::estimated_wind(
        &tuning(CpuDifficulty::Advanced),
        &game.state,
        &seat(CpuDifficulty::Advanced),
    );
    let speed = |v: [f32; 3]| crate::dmath::hypotf(v[0], v[1]);

    assert!(
        advanced
            .iter()
            .zip(exact)
            .any(|(a, b)| (a - b).abs() > 1e-6),
        "Advanced estimates"
    );
    assert!((speed(advanced) - speed(exact)).abs() <= speed(exact) * 0.3 + 1e-4);
    assert_eq!(
        search::range_error(
            &tuning(CpuDifficulty::Pro),
            &game.state,
            &seat(CpuDifficulty::Pro),
            enemy
        ),
        0.0
    );
    let guess = search::range_error(
        &tuning(CpuDifficulty::Novice),
        &game.state,
        &seat(CpuDifficulty::Novice),
        enemy,
    );

    assert!(guess != 0.0 && guess.abs() <= 0.15, "{guess}");
    assert_eq!(
        guess,
        search::range_error(
            &tuning(CpuDifficulty::Novice),
            &game.state,
            &seat(CpuDifficulty::Novice),
            enemy
        ),
        "fixed per target"
    );
    assert_eq!(search::resolution(CpuDifficulty::Novice), (2, 2), "coarse");
    assert_eq!(search::resolution(CpuDifficulty::Pro), (1, 3));
    assert!(tuning(CpuDifficulty::Pro).every_bot && !tuning(CpuDifficulty::Advanced).every_bot);
    assert!(
        tuning(CpuDifficulty::Novice).refine == 0 && tuning(CpuDifficulty::Advanced).refine == 1
    );
}

#[test]
/// Spec "Choosing a weapon and where to shoot", "Goals first": Novice targets the nearest enemy only; Advanced
/// finishes a weak one; Pro lists a knock-off of an enemy near an edge, landing beyond it away from the edge.
fn targets_are_nearest_weakest_and_closest_to_a_fall() {
    let seats: [Seat; 3] = [(1, Some(CpuDifficulty::Novice)), (2, None), (2, None)];
    let mut game = game_with(&seats, [313, 7], |_| {});

    while !(game.state.turn.phase == TurnPhase::Active
        && crate::access::turn_client_id(&game.state) == Some(0))
    {
        game.step(false);
    }
    let own = game.state.clients[0].bots[0];
    let near = game.state.clients[1].bots[0];
    let weak = game.state.clients[2].bots[0];

    place(&mut game.state, own, CENTRE);
    place(&mut game.state, near, [CENTRE[0] + 40.0, CENTRE[1]]);
    // 4 units from the mission area's east edge (x 152).
    place(&mut game.state, weak, [148.0, CENTRE[1]]);
    wound(&mut game.state, weak, 80.0);
    arm(&mut game.state, own, &[("SingleCannon", 5)]);
    let novice = goals(&game);

    assert_eq!(
        novice
            .iter()
            .filter(|(goal, ..)| *goal == CpuGoal::Hit)
            .count(),
        1,
        "{novice:?}"
    );
    assert!(novice.contains(&(
        CpuGoal::Hit,
        CpuSubject::Bot { id: near },
        [CENTRE[0] + 40.0, CENTRE[1], FEET]
    )));
    game.state.cpus[0].difficulty = CpuDifficulty::Advanced;
    let advanced = goals(&game);

    assert!(
        advanced
            .iter()
            .any(|(goal, subject, _)| *goal == CpuGoal::Finish
                && *subject == CpuSubject::Bot { id: weak }),
        "{advanced:?}"
    );
    assert!(!advanced.iter().any(|(goal, ..)| *goal == CpuGoal::KnockOff));
    game.state.cpus[0].difficulty = CpuDifficulty::Pro;
    let pro = goals(&game);
    let knock = pro
        .iter()
        .find(|(goal, subject, _)| {
            *goal == CpuGoal::KnockOff && *subject == CpuSubject::Bot { id: weak }
        })
        .unwrap_or_else(|| panic!("{pro:?}"));

    assert!(
        knock.2[0] < 148.0 - 3.0,
        "the blast lands west of it, pushing it east: {knock:?}"
    );
}

#[test]
/// Spec "Choosing a weapon and where to shoot": the weapon is chosen by range, splash and ammunition: of a cannon and
/// a machine gun the cannon's splash wins; a weapon with no ammunition is not in the table.
fn the_weapon_is_chosen_by_splash_and_ammo() {
    let (mut game, own, _) = duel(CpuDifficulty::Pro, 15_000);

    arm(
        &mut game.state,
        own,
        &[
            ("MachineGun", 50),
            ("SingleCannon", 5),
            ("GrenadeLauncher", 0),
        ],
    );
    let cpu = search_now(&mut game);
    let hit = cpu.search.options[goal_index(CpuGoal::Hit)].unwrap();

    assert_eq!(
        cpu.tactics.reach[0].slots,
        [0, 1, u8::MAX, u8::MAX],
        "no ammo, no row"
    );
    assert_eq!(hit.slot, 1, "the cannon: {hit:?}");
}

#[test]
/// Spec "Difficulties" ("a guess corrected shot by shot"): a landed miss folds into the correction of the next shot
/// at the same target, which moves the wanted point against the miss; another target starts afresh.
fn bracketing_corrects_the_next_shot() {
    let (mut game, own, enemy) = duel(CpuDifficulty::Novice, 15_000);
    let origin = crate::access::bot(&game.state, own).unwrap().position;
    let target = crate::access::bot(&game.state, enemy).unwrap().position;
    let watch = botzin_game_schema::state::CpuWatch {
        projectile: Some(1),
        target,
        last: target,
        target_bot: enemy,
        origin,
    };
    let mut cpu = game.state.cpus[0];

    // 10 units long (east), 4 to the left (north) of a shot heading east.
    super::bracket(
        &tuning(cpu.difficulty),
        &game.state,
        &mut cpu,
        &watch,
        [target[0] + 10.0, target[1] + 4.0, FEET],
    );
    let adjust = cpu.tactics.adjust.unwrap();
    let gain = tuning(CpuDifficulty::Novice).bracket_gain;

    assert!((adjust.along + 10.0 * gain).abs() < 1e-3, "{adjust:?}");
    assert!((adjust.lateral + 4.0 * gain).abs() < 1e-3, "{adjust:?}");
    super::bracket(
        &tuning(cpu.difficulty),
        &game.state,
        &mut cpu,
        &watch,
        [target[0] - 2.0, target[1], FEET],
    );
    let twice = cpu.tactics.adjust.unwrap();

    assert_eq!(twice.shots, 2);
    assert!(
        (twice.along - (adjust.along + 2.0 * gain)).abs() < 1e-3,
        "{twice:?}"
    );
    game.state.cpus[0] = cpu;
    let corrected = search_now(&mut game).search.options[goal_index(CpuGoal::Hit)].unwrap();

    assert!(corrected.power > 0.0);
    let other = botzin_game_schema::state::CpuWatch {
        target_bot: own,
        ..watch
    };

    super::bracket(
        &tuning(cpu.difficulty),
        &game.state,
        &mut cpu,
        &other,
        target,
    );
    assert_eq!(
        cpu.tactics.adjust.unwrap().shots,
        1,
        "a new target starts a new correction"
    );
}

#[test]
/// Spec "Choosing a weapon and where to shoot": a blast that pushes an enemy into a hazard scores the knock-off; the
/// same push in the open does not; harm to the own team costs.
fn knock_offs_score_and_own_harm_costs() {
    let (mut game, own, enemy) = duel(CpuDifficulty::Pro, 15_000);
    let table: Tuning = tuning(CpuDifficulty::Pro);
    let push = [2000.0, 0.0, 0.0];
    let effects = |bot| {
        [crate::trajectory::BotEffect {
            bot,
            damage: 5.0,
            impulse: push,
        }]
    };
    let score = |game: &Match, bot| {
        search::score_effects(
            &game.content,
            &game.state,
            &game.world,
            1,
            &table,
            &effects(bot),
        )
    };
    let open = score(&game, enemy);

    assert!((open - 5.0 * table.damage_weight).abs() < 1e-3, "{open}");
    place(&mut game.state, enemy, [150.0, CENTRE[1]]);
    let edge = score(&game, enemy);

    assert!((edge - open - table.knock_weight).abs() < 1e-3, "{edge}");
    place(&mut game.state, own, [150.0, CENTRE[1] + 30.0]);
    assert!(
        score(&game, own) < -table.knock_weight,
        "pushing its own bot off costs"
    );
    wound(&mut game.state, enemy, 96.0);
    assert!(score(&game, enemy) >= table.kill_weight, "a kill");
}

#[test]
/// Spec "Choosing a weapon and where to shoot": a Pro seat near an enemy on an edge lists the knock-off and finds a
/// shot whose blast pushes it out: its best shot scores the knock-off on top of the damage.
fn a_pro_knocks_an_enemy_off_the_edge() {
    let (mut game, own, enemy) = duel(CpuDifficulty::Pro, 15_000);

    place(&mut game.state, own, [100.0, CENTRE[1]]);
    place(&mut game.state, enemy, [149.0, CENTRE[1]]);
    arm(&mut game.state, own, &[("GrenadeLauncher", 5)]);
    assert!(
        goals(&game)
            .iter()
            .any(|(goal, ..)| *goal == CpuGoal::KnockOff)
    );
    let cpu = search_now(&mut game);
    let best = [CpuGoal::Hit, CpuGoal::KnockOff]
        .iter()
        .filter_map(|goal| cpu.search.options[goal_index(*goal)])
        .map(|option| option.score)
        .fold(f32::MIN, f32::max);
    let damage = classify(&game.content.weapons["GrenadeLauncher"]).max_damage();

    assert!(
        cpu.search.options[goal_index(CpuGoal::KnockOff)].is_some(),
        "{:?}",
        cpu.search.options
    );
    assert!(
        best > damage + tuning(CpuDifficulty::Pro).knock_weight * 0.5,
        "{best}"
    );
}

#[test]
/// Spec "Choosing a weapon and where to shoot": an enemy one shot can kill is a finish, worth a kill.
fn a_weak_enemy_is_finished() {
    let (mut game, _, enemy) = duel(CpuDifficulty::Advanced, 15_000);

    wound(&mut game.state, enemy, 70.0);
    let cpu = search_now(&mut game);
    let finish = cpu.search.options[goal_index(CpuGoal::Finish)].unwrap();

    assert!(cpu.search.options[goal_index(CpuGoal::Hit)].is_none());
    assert!(
        finish.score > tuning(CpuDifficulty::Advanced).kill_weight * 0.5,
        "{finish:?}"
    );
}

#[test]
/// Spec "Difficulties" (Pro: bot switching, every bot): a Pro seat whose controlled bot cannot reach the enemy picks
/// a shot of its other bot and switches to it first.
fn a_pro_switches_to_its_better_placed_bot() {
    let mut game = at_my_turn(CpuDifficulty::Pro, 15_000, 2);
    let (own, enemy) = bots(&game);
    let controlled = crate::players::controlled_bot(&game.state, 0).unwrap();
    let other = *own.iter().find(|id| **id != controlled).unwrap();

    for id in &enemy {
        place(&mut game.state, *id, [CENTRE[0] + 30.0, CENTRE[1]]);
        arm(&mut game.state, *id, &[("SingleCannon", 5)]);
    }
    place(
        &mut game.state,
        enemy[1],
        [CENTRE[0] + 30.0, CENTRE[1] + 10.0],
    );
    // The controlled bot has only a decoy; the other a cannon.
    place(&mut game.state, controlled, [CENTRE[0] - 120.0, CENTRE[1]]);
    arm(&mut game.state, controlled, &[("DecoyProducer", 1)]);
    place(&mut game.state, other, [CENTRE[0] - 30.0, CENTRE[1]]);
    arm(&mut game.state, other, &[("SingleCannon", 5)]);
    let cpu = search_now(&mut game);
    let hit = cpu.search.options[goal_index(CpuGoal::Hit)].unwrap();

    assert_eq!(hit.shooter, other, "{hit:?}");
    let mut draft = decide(&mut game);

    for _ in 0..4 {
        if draft.plan == CpuPlan::SwitchBot {
            break;
        }
        draft = decide(&mut game);
    }
    assert_eq!(draft.plan, CpuPlan::SwitchBot, "{draft:?}");
}

#[test]
/// Spec "Difficulties" (Pro: self-preservation, bot switching): a Pro seat whose other bot stands at an edge walks it
/// inland, switching to it first.
fn a_pro_switches_to_save_a_bot_in_danger() {
    let mut game = at_my_turn(CpuDifficulty::Pro, 21_000, 2);
    let (own, enemy) = bots(&game);
    let controlled = crate::players::controlled_bot(&game.state, 0).unwrap();
    let other = *own.iter().find(|id| **id != controlled).unwrap();

    place(&mut game.state, enemy[0], [CENTRE[0] + 60.0, CENTRE[1]]);
    place(
        &mut game.state,
        enemy[1],
        [CENTRE[0] + 60.0, CENTRE[1] + 10.0],
    );
    place(&mut game.state, controlled, CENTRE);
    arm(&mut game.state, controlled, &[("MachineGun", 1)]);
    place(&mut game.state, other, [CENTRE[0], -98.0]);
    let listed = goals(&game);

    assert!(
        listed
            .iter()
            .any(|(goal, subject, point)| *goal == CpuGoal::Escape
                && *subject == CpuSubject::Bot { id: other }
                && point[1] < -98.0 - 5.0),
        "inland, away from the north edge: {listed:?}"
    );
    let cpu = search_now(&mut game);
    let escape = cpu.search.options[goal_index(CpuGoal::Escape)].unwrap();

    assert_eq!(escape.shooter, other);
    let mut seat = game.state.cpus[0];

    seat.tactics.course = Some(botzin_game_schema::state::CpuCourse {
        pick: escape,
        deadline_tick: game.state.tick + escape.ticks,
        hesitated: false,
        walking: false,
    });
    game.state.cpus[0] = seat;
    assert_eq!(decide(&mut game).plan, CpuPlan::SwitchBot);
}

#[test]
/// Spec "Choosing a weapon and where to shoot": a healthy bot with an enemy close by is exposed and lists a wall.
fn an_exposed_bot_lists_a_wall() {
    let (mut game, own, enemy) = duel(CpuDifficulty::Advanced, 15_000);

    arm(
        &mut game.state,
        own,
        &[("SingleCannon", 5), ("WallPistol", 3)],
    );
    assert!(
        !goals(&game).iter().any(|(goal, ..)| *goal == CpuGoal::Wall),
        "70 units: not exposed"
    );
    place(&mut game.state, enemy, [CENTRE[0] + 5.0, CENTRE[1]]);
    assert!(
        goals(&game).iter().any(|(goal, ..)| *goal == CpuGoal::Wall),
        "40 units: exposed"
    );
}

#[test]
/// Spec "Choosing a weapon and where to shoot" and "Turn time": a bot near the mission edge lists a walk inland
/// (escape) and, with a teleport gun, a teleport away; both are on offer.
fn a_bot_near_an_edge_walks_or_teleports_away() {
    let (mut game, own, _) = duel(CpuDifficulty::Advanced, 21_000);

    place(&mut game.state, own, [150.0, CENTRE[1]]);
    arm(
        &mut game.state,
        own,
        &[("SingleCannon", 5), ("TeleportGun", 2)],
    );
    let listed = goals(&game);
    let escape = listed
        .iter()
        .find(|(goal, ..)| *goal == CpuGoal::Escape)
        .unwrap_or_else(|| panic!("{listed:?}"));

    assert!(escape.2[0] < 150.0 - 5.0, "inland: {escape:?}");
    let teleport = listed
        .iter()
        .find(|(goal, ..)| *goal == CpuGoal::Teleport)
        .unwrap();

    assert!(teleport.2[0] < 150.0 - 10.0, "{teleport:?}");
    let _ = search_now(&mut game);
    let scores = effective(&game);

    assert!(scores[goal_index(CpuGoal::Escape)].is_some(), "{scores:?}");
    assert!(
        scores[goal_index(CpuGoal::Teleport)].is_some(),
        "in danger: {scores:?}"
    );
}

#[test]
/// Spec "Choosing a weapon and where to shoot": a wounded bot with a wall gun walls before it shoots (the engineering
/// weapon wins); a healthy one shoots (the damage weapon wins). After the wall lands the seat decides again.
fn a_wounded_bot_walls_first_and_a_healthy_one_shoots() {
    let (mut game, own, _) = duel(CpuDifficulty::Pro, 21_000);

    arm(
        &mut game.state,
        own,
        &[("SingleCannon", 5), ("WallPistol", 3)],
    );
    let _ = search_now(&mut game);
    let healthy = effective(&game);

    assert!(healthy[goal_index(CpuGoal::Wall)].is_none(), "{healthy:?}");
    assert!(healthy[goal_index(CpuGoal::Hit)].is_some());
    let (mut game, own, _) = duel(CpuDifficulty::Pro, 21_000);

    arm(
        &mut game.state,
        own,
        &[("SingleCannon", 5), ("WallPistol", 3)],
    );
    wound(&mut game.state, own, 75.0);
    let cpu = search_now(&mut game);
    let wall = cpu.search.options[goal_index(CpuGoal::Wall)].unwrap();
    let wounded = effective(&game);

    assert!(
        wounded[goal_index(CpuGoal::Wall)] > wounded[goal_index(CpuGoal::Hit)],
        "{wounded:?}"
    );
    assert_eq!(wall.slot, 1);
    let mut cpu = game.state.cpus[0];

    cpu.tactics.course = Some(botzin_game_schema::state::CpuCourse {
        pick: wall,
        deadline_tick: game.state.tick + 300,
        hesitated: true,
        walking: false,
    });
    cpu.tactics.walled = true;
    game.state.cpus[0] = cpu;
    let draft = decide(&mut game);

    assert!(draft.tactics.course.is_none(), "the wall course ended");
    assert!(
        matches!(draft.plan, CpuPlan::Think { .. }),
        "{:?}",
        draft.plan
    );
    assert!(
        !goals(&game).iter().any(|(goal, ..)| *goal == CpuGoal::Wall),
        "one wall a turn"
    );
}

#[test]
/// Spec "Difficulties" (Pro: self-preservation, item combos): a nearly dead Pro bot with a decoy producer lists a
/// decoy and has a candidate for it.
fn a_nearly_dead_pro_leaves_a_decoy() {
    let (mut game, own, _) = duel(CpuDifficulty::Pro, 15_000);

    arm(
        &mut game.state,
        own,
        &[("SingleCannon", 5), ("DecoyProducer", 1)],
    );
    wound(&mut game.state, own, 85.0);
    let cpu = search_now(&mut game);
    let decoy = cpu.search.options[goal_index(CpuGoal::Decoy)].unwrap();

    assert_eq!(decoy.slot, 1);
    assert!(decoy.score > 0.0);
}

#[test]
/// Spec "Turn time": when the clock is lower than the plan needs, the seat fires what it holds at the charge that
/// still fits; with no weapon mounted it equips one if there is time.
fn a_low_clock_fires_what_fits() {
    let (mut game, own, _) = duel(CpuDifficulty::Advanced, 15_000);
    let now = game.state.tick * game.content.ruleset.tick_ms;

    game.state.schedules.end_turn = Some(now + 30 * 32);
    let draft = decide(&mut game);

    assert_eq!(
        draft.plan,
        CpuPlan::Equip { slot: 0 },
        "nothing mounted: equip"
    );
    crate::access::bot_mut(&mut game.state, own)
        .unwrap()
        .mounted_weapon = Some("SingleCannon".to_owned());
    crate::access::bot_mut(&mut game.state, own)
        .unwrap()
        .image
        .state = botzin_game_schema::state::ImageStateName::Ready;
    let draft = decide(&mut game);
    let CpuPlan::Charge { power } = draft.plan else {
        panic!("{:?}", draft.plan);
    };
    let reachable = game.content.weapons["SingleCannon"].image.power_rate * 0.032 * 27.0;

    assert!(power <= reachable + 1e-4, "{power} > {reachable}");
}

#[test]
/// Spec "Turn time": the same state chooses differently on a long and a short turn: walking to a care package (then
/// shooting) on a long turn, shooting from where it stands on a short one; and thinking scales with the turn.
fn a_long_and_a_short_turn_choose_differently() {
    let scores = |turn_ms| {
        let (mut game, own, _) = duel(CpuDifficulty::Pro, turn_ms);
        let at = crate::access::bot(&game.state, own).unwrap().position;

        game.state
            .items
            .push(care_package(900, [at[0], at[1] + 50.0, FEET]));
        let _ = search_now(&mut game);
        let think = {
            let mut decision = Brain::new(Blackboard::new(
                &game.content,
                &game.state,
                &game.world,
                game.state.cpus[0],
                game.state.tick,
            ));

            leaves::think_time(&mut decision)
        };

        (effective(&game), think)
    };
    let (long, long_think) = scores(21_000);
    let (short, short_think) = scores(15_000);
    let package = goal_index(CpuGoal::Package);
    let hit = goal_index(CpuGoal::Hit);

    assert!(long[package] > long[hit], "long turn: {long:?}");
    assert!(
        short[package].is_none_or(|score| Some(score) < short[hit]),
        "short turn: {short:?}"
    );
    assert!(long_think > short_think, "{long_think} vs {short_think}");
}

#[test]
/// Spec "Turn time": out of every weapon's reach, a long turn walks closer and a short one teleports.
fn out_of_reach_a_long_turn_walks_and_a_short_one_teleports() {
    let scores = |turn_ms| {
        let (mut game, own, enemy) = duel(CpuDifficulty::Advanced, turn_ms);

        // The cannon's reach on the test ground, and the enemy 50 units beyond it.
        place(&mut game.state, own, [-200.0, CENTRE[1]]);
        arm(
            &mut game.state,
            own,
            &[("LightRocketLauncher", 20), ("TeleportGun", 2)],
        );
        let _ = search_now(&mut game);
        let reach = search::max_reach(&game.state.cpus[0].tactics.reach[0], 0);

        place(&mut game.state, enemy, [-200.0 + reach + 50.0, CENTRE[1]]);
        game.state.cpus[0].search = botzin_game_schema::state::CpuSearch::default();
        game.state.cpus[0].tactics.reach = Default::default();
        let _ = search_now(&mut game);

        effective(&game)
    };
    let long = scores(21_000);
    let short = scores(15_000);
    let approach = goal_index(CpuGoal::Approach);
    let teleport = goal_index(CpuGoal::Teleport);

    assert!(
        long[goal_index(CpuGoal::Hit)].is_none_or(|score| score < leaves::SHOT_QUALITY),
        "{long:?}"
    );
    assert!(long[approach] > long[teleport], "long: {long:?}");
    assert!(short[teleport] > short[approach], "short: {short:?}");
}

#[test]
/// Spec "Care packages": with a package in reach on a long turn, a Pro seat's course walks to it.
fn a_seat_walks_to_a_care_package() {
    let (mut game, own, _) = duel(CpuDifficulty::Pro, 21_000);
    let at = crate::access::bot(&game.state, own).unwrap().position;

    game.state
        .items
        .push(care_package(900, [at[0], at[1] + 25.0, FEET]));
    let _ = search_now(&mut game);
    let mut cpu = game.state.cpus[0];
    let package = cpu.search.options[goal_index(CpuGoal::Package)].unwrap();

    // The choice is one weighted draw; carry the package course out as the commit leaf writes it.
    cpu.tactics.course = Some(botzin_game_schema::state::CpuCourse {
        pick: package,
        deadline_tick: game.state.tick + package.ticks,
        hesitated: false,
        walking: false,
    });
    game.state.cpus[0] = cpu;
    let draft = decide(&mut game);
    let CpuPlan::Walk { to, .. } = draft.plan else {
        panic!("{:?}", draft.plan);
    };

    assert!((to[1] - (at[1] + 25.0)).abs() < 1e-3);
}

#[test]
/// Spec "Intentions across turns": at the turn's first decision the seat re-checks its intention: a subject gone,
/// moved far or kept past its turns drops it; one moved a little is kept and refreshed; a better opportunity (a
/// committed family that does not continue it) drops it.
fn intentions_continue_adapt_or_drop_at_the_turn_start() {
    let base = || {
        let (mut game, own, enemy) = duel(CpuDifficulty::Advanced, 15_000);
        let intention = super::intention::form(
            &game.content,
            &game.state,
            CpuIntentionKind::CloseOnEnemy,
            CpuSubject::Bot { id: enemy },
            own,
            game.state.tick,
        )
        .unwrap();

        game.state.cpus[0].intention = Some(intention);
        (game, enemy, intention)
    };
    let recheck = |game: &Match| {
        let mut decision = Brain::new(Blackboard::new(
            &game.content,
            &game.state,
            &game.world,
            game.state.cpus[0],
            game.state.tick,
        ));
        let _ = leaves::recheck_intention(&mut decision);

        decision.draft.intention
    };
    let hold = super::intention::tolerance(CpuIntentionKind::CloseOnEnemy, CpuDifficulty::Advanced);
    let shift = |game: &mut Match, enemy, by: f32| {
        let at = crate::access::bot(&game.state, enemy).unwrap().position;

        place(&mut game.state, enemy, [at[0] + by, at[1]]);
    };

    let (game, _, intention) = base();
    assert_eq!(recheck(&game), Some(intention), "unchanged: continue");
    let (mut game, enemy, intention) = base();
    shift(&mut game, enemy, hold.hold.midpoint(hold.adapt));
    let adapted = recheck(&game).expect("moved a little: adapt");
    assert_ne!(adapted.record, intention.record, "the record is refreshed");
    let (mut game, enemy, _) = base();
    shift(&mut game, enemy, hold.adapt + 5.0);
    assert_eq!(recheck(&game), None, "moved far: drop");
    let (mut game, enemy, _) = base();
    crate::access::bot_mut(&mut game.state, enemy).unwrap().life = Life::Dead;
    assert_eq!(recheck(&game), None, "subject gone: drop");
    let (mut game, _, _) = base();
    game.state.turn.turn_num += hold.max_turns + 1;
    assert_eq!(recheck(&game), None, "turn limit: drop");
    let (mut game, _, _) = base();
    let _ = search_now(&mut game);
    let mut decision = Brain::new(Blackboard::new(
        &game.content,
        &game.state,
        &game.world,
        game.state.cpus[0],
        game.state.tick,
    ));

    assert!(decision.draft.intention.is_some());
    assert_eq!(
        leaves::commit(&mut decision, CpuGoal::Hit),
        super::bt::Status::Running
    );
    assert_eq!(
        decision.draft.intention, None,
        "a better opportunity drops it"
    );
}

#[test]
/// Spec "Difficulties": errors, thinking and hesitation shrink from Novice to Pro; a settled shot stays within its
/// difficulty's error; a large turn aims past the target first (overshoot) except for Pro.
fn human_like_execution_scales_with_difficulty() {
    let [novice, advanced, pro] = DEFAULTS;

    for (lower, higher) in [(novice, advanced), (advanced, pro)] {
        assert!(lower.aim_error > higher.aim_error && lower.power_error > higher.power_error);
        assert!(lower.think_ticks > higher.think_ticks && lower.turn_rate < higher.turn_rate);
        assert!(lower.hesitate_per_mille > higher.hesitate_per_mille);
        assert!(lower.time_margin_ticks > higher.time_margin_ticks);
    }
    assert_eq!(pro.overshoot, 0.0);
    assert!(super::executor::overshoot_target(0.0, 1.0, &novice) > 1.0);
    for difficulty in [
        CpuDifficulty::Novice,
        CpuDifficulty::Advanced,
        CpuDifficulty::Pro,
    ] {
        let (mut game, ..) = duel(difficulty, 15_000);
        let cpu = search_now(&mut game);
        let pick = cpu.search.options[goal_index(CpuGoal::Hit)]
            .or(cpu.search.options[goal_index(CpuGoal::Finish)])
            .unwrap();
        let table = tuning(difficulty);

        for draws in 0..40_u32 {
            let mut seat = game.state.cpus[0];

            seat.draws = draws * 7;
            seat.tactics.course = Some(botzin_game_schema::state::CpuCourse {
                pick,
                deadline_tick: game.state.tick + 300,
                hesitated: false,
                walking: false,
            });
            let mut decision = Brain::new(Blackboard::new(
                &game.content,
                &game.state,
                &game.world,
                seat,
                game.state.tick,
            ));
            let _ = leaves::settle_shot(&mut decision);
            let shot = decision.draft.shot.unwrap();

            assert!((shot.yaw - pick.yaw).abs() <= table.aim_error + 1e-6);
            assert!((shot.power - pick.power).abs() <= table.power_error + 1e-6);
        }
    }
}

#[test]
/// Spec "Difficulties": after a kill the seat may gesture (the tuning's chance), off turn or after its shot.
fn a_kill_brings_a_gesture() {
    let (mut game, ..) = duel(CpuDifficulty::Novice, 15_000);

    game.state.cpus[0].tactics.celebrate = true;
    game.state.cpus[0].fired = true;
    let mut sure = DEFAULTS;

    sure[0].gesture_per_mille = 1000;
    let draft = decide_with(&mut game, sure[0]);
    assert!(
        matches!(draft.plan, CpuPlan::Gesture { number } if (1..=10).contains(&number)),
        "{draft:?}"
    );
    assert!(!draft.tactics.celebrate);
    game.state.cpus[0].tactics.celebrate = true;
    let mut never = DEFAULTS;

    never[0].gesture_per_mille = 0;
    let draft = decide_with(&mut game, never[0]);
    assert!(matches!(draft.plan, CpuPlan::Wait { .. }), "{draft:?}");
}

#[test]
/// Spec "Difficulties": the CPU tables round-trip through JSON, reject out-of-range values and match the shell defaults.
fn the_lever_tables_round_trip() {
    let length = super::tuning::write_json(&DEFAULTS);

    assert!(length > 0);
    let json = super::tuning::Tables::from_values(DEFAULTS);
    let text = serde_json::to_string(&json).unwrap();

    assert_eq!(super::tuning::parse(text.as_bytes()).unwrap(), DEFAULTS);
    let mut bad = serde_json::to_value(&json).unwrap();

    bad["pro"]["aimError"] = serde_json::json!(-1.0);
    assert!(super::tuning::parse(bad.to_string().as_bytes()).is_err());
    assert!(super::tuning::parse(b"{}").is_err());
    let shell = include_str!("../../../../apps/game/src/debug/cpu-levers.ts");
    let advanced = DEFAULTS[1];

    for (name, value) in [
        ("aimError", advanced.aim_error.to_string()),
        ("powerError", advanced.power_error.to_string()),
        ("rangeError", advanced.range_error.to_string()),
        ("refine", advanced.refine.to_string()),
        ("sharpness", advanced.sharpness.to_string()),
        ("thinkTicks", advanced.think_ticks.to_string()),
        ("tracesPerTick", advanced.traces_per_tick.to_string()),
    ] {
        let at = shell.find(&format!("    {name}: {{")).unwrap();
        let tail = shell.get(at..).unwrap();
        let number = tail.find("number: [").unwrap();

        assert!(
            tail.get(number + 9..)
                .unwrap()
                .starts_with(&format!("{value},")),
            "{name} default is not {value}"
        );
    }
}

/// A rectangular hole cut out of the duel fixture, optionally spanning the whole map.
struct Gap<'a> {
    /// The ordinary duel floor.
    base: &'a dyn crate::world::WorldQuery,
    /// Half-length across the walking direction.
    half_length: f32,
}

impl crate::world::WorldQuery for Gap<'_> {
    fn cast_hit(&self, from: [f32; 3], to: [f32; 3]) -> Option<crate::world::WorldHit> {
        let hit = self.base.cast_hit(from, to)?;
        self.ground_height(hit.point[0], hit.point[1]).map(|_| hit)
    }
    fn ground_height(&self, x: f32, y: f32) -> Option<f32> {
        if (x - CENTRE[0]).abs() < 1.5 && (y - CENTRE[1]).abs() < self.half_length {
            None
        } else {
            self.base.ground_height(x, y)
        }
    }
    fn inside_mission_area(&self, point: [f32; 3]) -> bool {
        self.base.inside_mission_area(point)
    }
    fn visit_collision_faces(
        &self,
        min: [f32; 3],
        max: [f32; 3],
        visit: &mut dyn FnMut(crate::world::CollisionFace<'_>),
    ) -> Option<()> {
        self.base.visit_collision_faces(min, max, visit)
    }
}

#[test]
/// A short detour reaches the far bank; an unbroken gap has no route. A stale forward command brakes at it.
/// spec: docs/specs/game/cpu-players.md#ground-navigation
fn walks_around_holes_and_brakes_before_a_gap() {
    let (mut game, own, _) = duel(CpuDifficulty::Novice, 21_000);
    let from = [CENTRE[0] - 4.0, CENTRE[1], FEET];
    let to = [CENTRE[0] + 4.0, CENTRE[1], FEET];
    let found = crate::access::bot(&game.state, own).unwrap();
    let gap = Gap {
        base: &game.world,
        half_length: 2.5,
    };
    let ground = super::navigation::Ground::new(&game.content, &game.state, &gap, found).unwrap();
    assert!(ground.segment(from, to).is_none());
    let (waypoint, distance) = ground.route(from, to).unwrap();
    assert!(distance > 8.0);
    assert!(ground.segment(from, waypoint).is_some());
    assert!(ground.segment(waypoint, to).is_some() || ground.route(waypoint, to).is_some());
    let barrier = Gap {
        base: &game.world,
        half_length: 500.0,
    };
    let ground =
        super::navigation::Ground::new(&game.content, &game.state, &barrier, found).unwrap();
    assert!(ground.route(from, to).is_none());
    let near = [CENTRE[0] - 1.6, CENTRE[1], FEET];
    let found = crate::access::bot_mut(&mut game.state, own).unwrap();
    found.position = near;
    found.yaw = search::heading_to(near, to);
    let mut cpu = game.state.cpus[0];
    cpu.plan = CpuPlan::Walk {
        to: [to[0], to[1]],
        deadline_tick: game.state.tick + 20,
    };
    let input = super::executor::execute(
        &DEFAULTS[0],
        &game.content,
        &game.state,
        &barrier,
        &mut cpu,
        game.state.tick,
    );
    assert_eq!(input.axes, [0.0; 3]);
    assert_eq!(cpu.plan, CpuPlan::Idle);
}

#[test]
/// A Novice with loaded teleport ammunition can choose a useful landing, and needs ammunition to do so.
/// spec: docs/specs/game/cpu-players.md#ground-navigation
fn novice_can_choose_a_loaded_teleporter() {
    for (ammo, expected) in [(0, false), (3, true)] {
        let (mut game, own, _) = duel(CpuDifficulty::Novice, 21_000);
        arm(&mut game.state, own, &[("TeleportGun", ammo)]);
        let cpu = search_now(&mut game);
        assert_eq!(
            effective(&game)[goal_index(CpuGoal::Teleport)].is_some(),
            expected
        );
        if let Some(candidate) = cpu.search.options[goal_index(CpuGoal::Teleport)] {
            let found = crate::access::bot_mut(&mut game.state, own).unwrap();
            found.mounted_weapon = Some("TeleportGun".to_owned());
            found.yaw = candidate.yaw;
            found.pitch = candidate.pitch;
            let board = Blackboard::new(
                &game.content,
                &game.state,
                &game.world,
                cpu,
                game.state.tick,
            );
            let found = crate::access::bot(&game.state, own).unwrap();
            assert!(
                board
                    .safe_teleport(found, candidate.power, candidate.goal.point)
                    .is_some()
            );
            assert!(
                board
                    .safe_teleport(found, candidate.power, found.position)
                    .is_none()
            );
        }
    }
}
