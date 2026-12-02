//! The leaves the CPU's trees are made of: conditions read the blackboard and the draft, actions write the draft
//! (the plan, the shot, the search, the course, the intention). Every function here is a leaf a
//! [`Spec`](crate::cpu::bt::Spec) names; [`super::trees`] composes them per difficulty.
//!
//! The turn of a CPU seat, as the leaves play it:
//!
//! 1. **Re-check and list.** At the turn's first decision the seat re-checks its intention ([`recheck_intention`]),
//!    then lists the goals the situation offers with their wanted impact points and starts the search
//!    ([`start_search`]: the reach tables, then every goal's candidates, [`crate::cpu::search`]) while it thinks for
//!    a time scaled to the room's turn length.
//! 2. **Choose.** One weighted draw over the goal families the difficulty plays ([`family_weight`], the trees'
//!    utility selector), and [`commit`] makes the pick the turn's course.
//! 3. **Carry it out.** Switch bot, walk, equip, settle the shot with the difficulty's errors and the bracketing
//!    correction, aim with ease and overshoot, maybe hesitate, charge and release. A wall or a walk ends its course
//!    and the seat decides again; a low clock falls back to the best shot that still fits ([`hurry`]).
//! 4. **Off turn.** Wait; after a kill, maybe a gesture.

use botzin_game_schema::common::Vec3;
use botzin_game_schema::state::{
    CPU_MAX_GOALS, CpuCourse, CpuGoal, CpuGoalSpec, CpuIntentionKind, CpuPlan, CpuSearch,
    CpuSearchPhase, CpuShot, CpuSubject, ImageStateName,
};

use super::Brain;
use crate::cpu::bt::Status;
use crate::cpu::executor::overshoot_target;
use crate::cpu::intention::Verdict;
use crate::cpu::perception::{BotView, MAX_BOTS, OwnBot};
use crate::cpu::roles::Role;
use crate::cpu::search::{self, direction, flat_distance, heading_to};
use crate::cpu::tuning::{GOALS, Tuning, goal_bit, goal_index};

/// Ticks between decisions while the seat has nothing to do (off turn, after its shot).
pub const WAIT_TICKS: u32 = 8;

/// Ticks after which an aim or a charge that has not finished is decided again.
const STALL_TICKS: u32 = 300;

/// Heading and elevation error within which the bot counts as aimed, radians (a few `Move` lattice steps).
const AIMED: f32 = 5e-4;

/// The distance to a hazard under which an enemy is a knock-off goal, units.
pub const KNOCK_RANGE: f32 = 20.0;

/// How far beyond an enemy, away from its hazard, a knock-off shot lands, units: the blast then pushes it toward the
/// hazard.
pub const KNOCK_OFFSET: f32 = 4.0;

/// How far in front of the wounded bot, toward the threat, a wall lands, units (a wall is refused within 2.5 units
/// of any bot, `crate::engineering::impact`).
pub const WALL_DISTANCE: f32 = 5.5;

/// The distance from the enemy a teleport toward it aims for, units.
pub const TELEPORT_IDEAL: f32 = 30.0;

/// How far a teleport out of danger moves the bot, units.
pub const TELEPORT_AWAY: f32 = 20.0;

/// The longest approach walk listed, units (a walk is cut to the time the turn leaves).
pub const APPROACH_STEP: f32 = 70.0;

/// The distance to the primary enemy under which a bot is exposed and a wall is worth listing, units.
pub const EXPOSED_DISTANCE: f32 = 45.0;

/// The distance to the enemy an approach walk stops at, units.
pub const APPROACH_KEEP: f32 = 20.0;

/// The farthest care package the seat walks to (over several turns), units.
pub const PACKAGE_REACH: f32 = 80.0;

/// Score added to the option that continues the seat's intention.
pub const INTENTION_BONUS: f32 = 12.0;

/// The score under which no shot counts as reaching (a teleport or an approach is then worth it).
pub const SHOT_QUALITY: f32 = 8.0;

/// The ticks a low clock keeps for a shot from where the bot stands (a charge to half power and the release).
const HURRY_TICKS: u32 = 40;

/// The length of a turn the tunings' thinking times are given for, ms.
const REFERENCE_TURN_MS: u32 = 15_000;

/// `angle` wrapped into `(-pi, pi]`.
fn wrap(value: f32) -> f32 {
    crate::cpu::executor::wrap(value)
}

/// The seat's tuning.
fn table(brain: &Brain<'_>) -> Tuning {
    brain.board.tuning
}

/// Condition: the seat owns the turn and may act.
pub fn is_my_turn(brain: &mut Brain<'_>) -> bool {
    brain.board.my_turn_active()
}

/// Condition: the seat released a turn-ending shot (or a decoy, or a teleport) this turn.
pub fn fired_this_turn(brain: &mut Brain<'_>) -> bool {
    brain.board.cpu.fired
}

/// Condition: the seat controls a living bot and an enemy is alive.
pub fn has_target(brain: &mut Brain<'_>) -> bool {
    brain.board.controlled_bot().is_some() && brain.board.nearest_enemy().is_some()
}

/// Condition: the seat made a kill it has not celebrated.
pub fn celebrating(brain: &mut Brain<'_>) -> bool {
    brain.draft.tactics.celebrate
}

/// Action: after a kill, a gesture with the tuning's chance (one draw, then one for the gesture number); the flag
/// clears either way.
// spec: docs/specs/game/cpu-players.md#difficulties
pub fn gesture(brain: &mut Brain<'_>) -> Status {
    let chance = table(brain).gesture_per_mille;

    brain.draft.tactics.celebrate = false;
    if brain.up_to(999) < chance {
        let number = u8::try_from(1 + brain.up_to(u32::from(crate::players::GESTURE_COUNT) - 1))
            .unwrap_or(1);

        brain.draft.plan = CpuPlan::Gesture { number };
        brain.draft.next_decision_tick = brain.board.tick.saturating_add(WAIT_TICKS);
        return Status::Running;
    }
    wait_for_turn(brain)
}

/// Action: wait [`WAIT_TICKS`] and decide again.
pub fn wait_for_turn(brain: &mut Brain<'_>) -> Status {
    let until_tick = brain.board.tick.saturating_add(WAIT_TICKS);

    brain.draft.plan = CpuPlan::Wait { until_tick };
    brain.draft.next_decision_tick = until_tick;
    Status::Success
}

/// Action: nothing to do; wait like [`wait_for_turn`].
pub fn nothing_to_do(brain: &mut Brain<'_>) -> Status {
    wait_for_turn(brain)
}

/// The shooter bot's state (the controlled bot's when no course names one).
fn controlled_state<'a>(brain: &mut Brain<'a>) -> Option<&'a botzin_game_schema::state::BotState> {
    let id = brain.board.controlled_bot()?.view.id;

    crate::access::bot(brain.board.state, id)
}

// ---- Turn time --------------------------------------------------------------------------------------------------

/// Condition: the turn clock is too low for the plan in hand: fewer ticks are left than the course still needs (or
/// than 40 ticks without one), and no charge is under way.
// spec: docs/specs/game/cpu-players.md#turn-time
pub fn clock_low(brain: &mut Brain<'_>) -> bool {
    let Some(left) = brain.board.turn_ticks_left() else {
        return false;
    };
    if matches!(brain.draft.plan, CpuPlan::Charge { .. }) {
        return false;
    }
    let needed = brain
        .draft
        .tactics
        .course
        .filter(|course| course.pick.slot != u8::MAX)
        .and_then(|course| {
            let found = crate::access::bot(brain.board.state, course.pick.shooter)?;

            Some(search::shot_ticks(
                &brain.board.tuning,
                brain.board.content,
                brain.board.state,
                &brain.board.cpu,
                found,
                course.pick.slot,
                (course.pick.yaw, course.pick.pitch, course.pick.power),
            ))
        })
        .unwrap_or(HURRY_TICKS)
        .max(HURRY_TICKS);

    left <= needed.saturating_add(4)
}

/// Action: the low-clock fallback: charge what is mounted to the power that still fits and release (the course's
/// shot, else the current aim); with no damaging weapon mounted, equip one if there is time; else wait out the turn.
// spec: docs/specs/game/cpu-players.md#turn-time
pub fn hurry(brain: &mut Brain<'_>) -> Status {
    let Some(own) = brain.board.controlled_bot() else {
        return Status::Failure;
    };
    let Some(found) = crate::access::bot(brain.board.state, own.view.id) else {
        return Status::Failure;
    };
    let left = brain.board.turn_ticks_left().unwrap_or(0);
    let tick_ms = brain.board.content.ruleset.tick_ms;
    let mounted = own.mounted_slot.and_then(|slot| own.weapon_in(slot));
    let usable = |weapon: &crate::cpu::perception::TrayWeapon| {
        weapon.ammo > 0 && weapon.role.role == Role::Damage
    };

    if let Some(weapon) = mounted.filter(usable) {
        let busy = matches!(
            found.image.state,
            ImageStateName::Preactivate | ImageStateName::Activate
        );
        let per_tick = weapon.power_rate * f32::from(u16::try_from(tick_ms).unwrap_or(32)) / 1000.0;
        let reachable = per_tick * f32::from(u16::try_from(left.saturating_sub(3)).unwrap_or(0));
        let wanted = brain
            .draft
            .tactics
            .course
            .map_or(0.6, |course| course.pick.power);
        let power = if weapon.role.charged {
            wanted.min(reachable).max(0.05)
        } else {
            1.0
        };

        if brain.draft.shot.is_none() {
            brain.draft.shot = Some(CpuShot {
                target_bot: brain.board.nearest_enemy().map_or(0, |enemy| enemy.id),
                slot: weapon.slot,
                yaw: found.yaw,
                pitch: found.pitch,
                power,
                score: 0.0,
                impact: found.position,
            });
        }
        brain.draft.plan = if busy {
            CpuPlan::Wait {
                until_tick: brain.board.tick.saturating_add(1),
            }
        } else {
            CpuPlan::Charge { power }
        };
        brain.draft.next_decision_tick = brain.board.tick.saturating_add(STALL_TICKS);
        return Status::Running;
    }
    let equip = own
        .tray
        .as_slice()
        .iter()
        .find(|weapon| usable(weapon))
        .copied();

    if let Some(weapon) = equip {
        let needs = 1 + weapon.activate_ms.div_ceil(tick_ms.max(1)) + 2;

        if left > needs {
            brain.draft.plan = CpuPlan::Equip { slot: weapon.slot };
            brain.draft.next_decision_tick = brain.board.tick.saturating_add(1);
            return Status::Running;
        }
    }
    wait_for_turn(brain)
}

// ---- Intentions -------------------------------------------------------------------------------------------------

/// Action: re-checks the seat's intention against the present ([`crate::cpu::intention::compare`], the blackboard's
/// verdict slot): continue or adapt refreshes its record (the plan is made again this turn either way), drop clears
/// it. Succeeds with or without an intention.
// spec: docs/specs/game/cpu-players.md#intentions-across-turns
pub fn recheck_intention(brain: &mut Brain<'_>) -> Status {
    match brain.board.intention_verdict() {
        None => {}
        Some(Verdict::Continue | Verdict::Adapt) => {
            let _kept = brain.refresh_intention();
        }
        Some(Verdict::Drop) => brain.clear_intention(),
    }
    Status::Success
}

/// The intention kind that carries `goal` over several turns, if any.
const fn intention_of(goal: CpuGoal) -> Option<CpuIntentionKind> {
    match goal {
        CpuGoal::Package => Some(CpuIntentionKind::ReachItem),
        CpuGoal::Escape => Some(CpuIntentionKind::ReachPoint),
        CpuGoal::Approach | CpuGoal::Teleport => Some(CpuIntentionKind::CloseOnEnemy),
        CpuGoal::KnockOff => Some(CpuIntentionKind::PushEnemy),
        CpuGoal::Hit | CpuGoal::Finish | CpuGoal::Wall | CpuGoal::Decoy => None,
    }
}

/// Whether `spec` continues the drafted intention (same kind and subject).
fn continues(brain: &Brain<'_>, spec: &CpuGoalSpec) -> bool {
    let Some(intention) = brain.draft.intention else {
        return false;
    };
    let same_subject = match (intention.subject, spec.subject) {
        (CpuSubject::Bot { id: a }, CpuSubject::Bot { id: b })
        | (CpuSubject::Item { id: a }, CpuSubject::Item { id: b }) => a == b,
        (CpuSubject::Point { position }, _) => flat_distance(position, spec.point) < 4.0,
        _ => false,
    };

    intention_of(spec.goal) == Some(intention.kind) && same_subject
}

// ---- Goals and the search ---------------------------------------------------------------------------------------

/// Condition: this turn's search started.
pub fn search_started(brain: &mut Brain<'_>) -> bool {
    brain.draft.search.phase != CpuSearchPhase::Idle
}

/// Condition: this turn's search evaluated every candidate.
pub fn search_done(brain: &mut Brain<'_>) -> bool {
    brain.draft.search.phase == CpuSearchPhase::Done
}

/// The goals list being built.
struct Goals {
    /// The goals.
    list: [Option<CpuGoalSpec>; CPU_MAX_GOALS],
    /// Valid entries.
    len: usize,
    /// The difficulty's goal mask.
    mask: u16,
}

impl Goals {
    /// Appends a goal the difficulty plays, when there is room and it is not listed yet.
    fn push(&mut self, goal: CpuGoal, subject: CpuSubject, point: Vec3) {
        if self.mask & goal_bit(goal) == 0 {
            return;
        }
        let spec = CpuGoalSpec {
            goal,
            subject,
            point,
        };

        if self.list.iter().flatten().any(|kept| *kept == spec) {
            return;
        }
        if let Some(slot) = self.list.get_mut(self.len) {
            *slot = Some(spec);
            self.len += 1;
        }
    }
}

/// The enemies in order of distance from the controlled bot (ties: lower client id, then state order).
fn enemies_by_distance(brain: &mut Brain<'_>) -> ([BotView; MAX_BOTS], usize) {
    let mut list = [BotView::default(); MAX_BOTS];
    let enemies = brain.board.enemies();
    let count = enemies.len().min(MAX_BOTS);

    for (slot, view) in list.iter_mut().zip(enemies) {
        *slot = *view;
    }
    let sorted = list.get_mut(..count).unwrap_or(&mut []);

    sorted.sort_by(|a, b| {
        a.distance
            .total_cmp(&b.distance)
            .then(a.client_id.cmp(&b.client_id))
    });
    (list, count)
}

/// The most damage one shot of the seat's tray deals (over every own bot's damage weapons with ammunition).
fn best_damage(brain: &mut Brain<'_>) -> f32 {
    let mut best = 0.0_f32;

    for own in brain.board.own_bots() {
        for weapon in own.tray.as_slice() {
            if weapon.role.role == Role::Damage && weapon.ammo > 0 && weapon.role.traceable() {
                best = best.max(weapon.role.max_damage());
            }
        }
    }
    best
}

/// The spot a teleport aims for: away from the nearest hazard when the bot is in danger, else on the line to the
/// primary enemy at [`TELEPORT_IDEAL`] from it (turned ±30° and ±60° when that spot is a hazard).
fn teleport_spot(brain: &mut Brain<'_>, own: &OwnBot, primary: &BotView, danger: bool) -> Vec3 {
    let from = own.view.position;

    if danger && own.view.hazard_ahead() {
        let [hx, hy] = own.view.hazard_dir;

        return [
            from[0] - hx * TELEPORT_AWAY,
            from[1] - hy * TELEPORT_AWAY,
            from[2],
        ];
    }
    let back = heading_to(primary.position, from);

    for turn in [0.0, 0.52, -0.52, 1.05, -1.05] {
        let [dx, dy] = direction(back + turn);
        let spot = [
            primary.position[0] + dx * TELEPORT_IDEAL,
            primary.position[1] + dy * TELEPORT_IDEAL,
            primary.position[2],
        ];

        if !brain.board.hazard_at(from, spot) {
            return spot;
        }
    }
    primary.position
}

/// Lists the goals the situation offers, in priority order, with their wanted impact points (spec "Choosing a weapon
/// and where to shoot", "Goals first, then shots"), within the difficulty's goal kinds: the intention's goal first,
/// then for each target (the nearest only, or every enemy by distance) a finish when one shot can kill it else a
/// hit; knock-offs of enemies near a hazard; a wall in front of a wounded or exposed bot; a teleport; an escape from an
/// edge (another own bot's too, for a seat that studies every bot); a decoy; an approach toward the primary enemy; the
/// nearest care packages. Returns the list, the primary enemy's position and its id.
#[must_use]
pub fn list_goals(
    brain: &mut Brain<'_>,
) -> Option<([Option<CpuGoalSpec>; CPU_MAX_GOALS], Vec3, u32)> {
    let tuned = table(brain);
    let own = brain.board.controlled_bot()?;
    let (enemies, count) = enemies_by_distance(brain);
    let targets = enemies.get(..count).unwrap_or(&[]);
    let mut goals = Goals {
        list: [None; CPU_MAX_GOALS],
        len: 0,
        mask: tuned.goals,
    };
    let primary =
        intention_goals(brain, &mut goals, targets).or_else(|| targets.first().copied())?;

    target_goals(brain, &mut goals, &tuned, targets);
    protective_goals(brain, &mut goals, &tuned, &own, &primary);
    walk_goals(brain, &mut goals, &own, &primary);
    Some((goals.list, primary.position, primary.id))
}

/// The intention's goal, listed first; its bot (when it is a living enemy) becomes the primary target.
fn intention_goals(brain: &Brain<'_>, goals: &mut Goals, targets: &[BotView]) -> Option<BotView> {
    let intention = brain.draft.intention?;

    match intention.subject {
        CpuSubject::Bot { id } => {
            let found = targets.iter().find(|view| view.id == id)?;

            if intention.kind == CpuIntentionKind::PushEnemy
                && found.hazard_distance < KNOCK_RANGE * 2.0
            {
                goals.push(CpuGoal::KnockOff, intention.subject, knock_point(found));
            }
            Some(*found)
        }
        CpuSubject::Item { .. } => {
            goals.push(
                CpuGoal::Package,
                intention.subject,
                intention.record.subject_position,
            );
            None
        }
        CpuSubject::Point { position } => {
            goals.push(CpuGoal::Escape, intention.subject, position);
            None
        }
    }
}

/// The shots at enemies: a finish or a hit per target, then knock-offs of targets near a hazard.
fn target_goals(brain: &mut Brain<'_>, goals: &mut Goals, tuned: &Tuning, targets: &[BotView]) {
    let killer = best_damage(brain);
    let chosen = if tuned.nearest_only {
        targets.get(..1).unwrap_or(&[])
    } else {
        targets
    };

    for enemy in chosen {
        let goal = if goals.mask & goal_bit(CpuGoal::Finish) != 0 && enemy.health <= killer {
            CpuGoal::Finish
        } else {
            CpuGoal::Hit
        };

        goals.push(goal, CpuSubject::Bot { id: enemy.id }, enemy.position);
    }
    for enemy in chosen {
        if enemy.hazard_distance < KNOCK_RANGE {
            goals.push(
                CpuGoal::KnockOff,
                CpuSubject::Bot { id: enemy.id },
                knock_point(enemy),
            );
        }
    }
}

/// The point `away` units from `at`, opposite the hazard direction `toward`.
fn inland(at: Vec3, toward: [f32; 2], away: f32) -> Vec3 {
    [at[0] - toward[0] * away, at[1] - toward[1] * away, at[2]]
}

/// Self-preservation: a wall, a teleport, escapes from an edge (the controlled bot's, and another own bot's for a seat
/// that studies every bot), a decoy.
fn protective_goals(
    brain: &mut Brain<'_>,
    goals: &mut Goals,
    tuned: &Tuning,
    own: &OwnBot,
    primary: &BotView,
) {
    let from = own.view.position;
    let toward = direction(heading_to(from, primary.position));
    let in_danger = own.view.hazard_distance < tuned.edge_margin;
    let exposed = primary.distance < EXPOSED_DISTANCE && tuned.wall_health > 0.0;

    if !brain.draft.tactics.walled
        && own.weapon_of(Role::Wall).is_some()
        && (own.health_share() <= tuned.wall_health || exposed)
    {
        let point = [
            from[0] + toward[0] * WALL_DISTANCE,
            from[1] + toward[1] * WALL_DISTANCE,
            from[2],
        ];

        goals.push(CpuGoal::Wall, CpuSubject::Bot { id: primary.id }, point);
    }
    if own.weapon_of(Role::Teleport).is_some() {
        let spot = teleport_spot(brain, own, primary, in_danger);
        let subject = if in_danger {
            CpuSubject::Point { position: spot }
        } else {
            CpuSubject::Bot { id: primary.id }
        };

        goals.push(CpuGoal::Teleport, subject, spot);
    }
    let away = tuned.edge_margin + 4.0;

    if in_danger && own.view.hazard_ahead() {
        let spot = inland(from, own.view.hazard_dir, away);

        goals.push(CpuGoal::Escape, CpuSubject::Point { position: spot }, spot);
    }
    if tuned.every_bot {
        let mut endangered = [None; 4];

        for (slot, other) in endangered.iter_mut().zip(brain.board.own_bots()) {
            if !other.controlled
                && other.view.hazard_distance < tuned.edge_margin
                && other.view.hazard_ahead()
            {
                *slot = Some(other.view);
            }
        }
        for other in endangered.into_iter().flatten() {
            let spot = inland(other.position, other.hazard_dir, away);

            goals.push(CpuGoal::Escape, CpuSubject::Bot { id: other.id }, spot);
        }
    }
    if own.weapon_of(Role::Decoy).is_some() && own.health_share() <= tuned.decoy_health {
        goals.push(CpuGoal::Decoy, CpuSubject::Bot { id: own.view.id }, from);
    }
}

/// Walks: an approach toward the primary enemy, the two nearest care packages within reach on a safe path.
fn walk_goals(brain: &mut Brain<'_>, goals: &mut Goals, own: &OwnBot, primary: &BotView) {
    let from = own.view.position;

    if primary.distance > APPROACH_KEEP + 5.0 {
        let toward = direction(heading_to(from, primary.position));
        let step = (primary.distance - APPROACH_KEEP).min(APPROACH_STEP);
        let spot = [
            from[0] + toward[0] * step,
            from[1] + toward[1] * step,
            from[2],
        ];

        goals.push(CpuGoal::Approach, CpuSubject::Bot { id: primary.id }, spot);
    }
    let index = brain
        .board
        .own_bots()
        .iter()
        .position(|bot| bot.controlled)
        .unwrap_or(0);
    let mut packages = [(f32::MAX, 0_u32, [0.0_f32; 3]); 2];

    for item in brain.board.field_items() {
        let walk = item.walk.get(index).copied().unwrap_or(f32::MAX);

        if walk > PACKAGE_REACH {
            continue;
        }
        if walk < packages[0].0 {
            packages[1] = packages[0];
            packages[0] = (walk, item.id, item.position);
        } else if walk < packages[1].0 {
            packages[1] = (walk, item.id, item.position);
        }
    }
    for (walk, id, position) in packages {
        if walk < f32::MAX {
            goals.push(CpuGoal::Package, CpuSubject::Item { id }, position);
        }
    }
}

/// The wanted impact of a knock-off of `enemy`: beyond it, away from its hazard, so the blast pushes it in.
fn knock_point(enemy: &BotView) -> Vec3 {
    let [hx, hy] = enemy.hazard_dir;

    [
        enemy.position[0] - hx * KNOCK_OFFSET,
        enemy.position[1] - hy * KNOCK_OFFSET,
        enemy.position[2],
    ]
}

/// The ticks of thinking at the start of a search: the tuning's time plus its jitter (one draw), scaled by the room's
/// turn length against 15 s and capped at the tuning's share of the time left.
// spec: docs/specs/game/cpu-players.md#turn-time
pub fn think_time(brain: &mut Brain<'_>) -> u32 {
    let tuned = table(brain);
    let base = tuned.think_ticks + brain.up_to(tuned.think_jitter);
    let scaled =
        u64::from(base) * u64::from(brain.board.turn_length_ms()) / u64::from(REFERENCE_TURN_MS);
    let scaled = u32::try_from(scaled).unwrap_or(u32::MAX);
    let cap = brain.board.turn_ticks_left().map_or(u32::MAX, |left| {
        let share = f64::from(left) * f64::from(tuned.think_share);

        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "a non-negative tick count below the turn length"
        )]
        let ticks = share as u32;

        ticks
    });

    scaled.min(cap).max(1)
}

/// Action: starts the turn's search: lists the goals ([`list_goals`]), starts the reach tables along the heading to
/// the primary enemy ([`search::start`]) and thinks for [`think_time`]. Fails when there is nothing to list.
// spec: docs/specs/game/cpu-players.md#choosing-a-weapon-and-where-to-shoot
pub fn start_search(brain: &mut Brain<'_>) -> Status {
    let Some((goals, subject, target_bot)) = list_goals(brain) else {
        return Status::Failure;
    };
    // A search after a walk or a wall in the same turn thinks a third as long: the turn is already under way.
    let again = brain.board.cpu.tactics.course.is_some();
    let think = if again {
        (think_time(brain) / 3).max(1)
    } else {
        think_time(brain)
    };
    let until_tick = brain.board.tick.saturating_add(think);
    let mut cpu = brain.board.cpu;

    cpu.tactics = brain.draft.tactics;
    let (search, reach) = search::start(
        &brain.board.tuning,
        brain.board.content,
        brain.board.state,
        &cpu,
        subject,
        target_bot,
        goals,
    );

    brain.draft.search = search;
    brain.draft.tactics.reach = reach;
    brain.draft.shot = None;
    brain.draft.plan = CpuPlan::Think { until_tick };
    brain.draft.next_decision_tick = until_tick.saturating_add(STALL_TICKS);
    Status::Running
}

/// Action: keep thinking while the search runs.
pub fn think(brain: &mut Brain<'_>) -> Status {
    if brain.draft.search.phase == CpuSearchPhase::Idle {
        return Status::Failure;
    }
    if !matches!(brain.draft.plan, CpuPlan::Think { .. }) {
        brain.draft.plan = CpuPlan::Think {
            until_tick: brain.board.tick.saturating_add(1),
        };
    }
    brain.draft.next_decision_tick = brain.board.tick.saturating_add(STALL_TICKS);
    Status::Running
}

// ---- The choice -------------------------------------------------------------------------------------------------

/// The best score of the shot families (hit, finish, knock-off), when one has a candidate.
fn best_shot(search: &CpuSearch) -> Option<f32> {
    [CpuGoal::Hit, CpuGoal::Finish, CpuGoal::KnockOff]
        .into_iter()
        .filter_map(|goal| search.options.get(goal_index(goal)).copied().flatten())
        .map(|option| option.score)
        .reduce(f32::max)
}

/// The effective score of goal family `goal` for the choice, or `None` when it is not on offer: the kept candidate's
/// score, plus the follow-up shot's for a wall (a wall alone is no plan), only when no shot reaches for an approach,
/// only when no shot reaches or the bot is in danger for a teleport, and with [`INTENTION_BONUS`] when it continues
/// the intention.
#[must_use]
pub fn effective_score(brain: &mut Brain<'_>, goal: CpuGoal) -> Option<f32> {
    let tuned = table(brain);

    if tuned.goals & goal_bit(goal) == 0 {
        return None;
    }
    let search = brain.draft.search;
    let option = search.options.get(goal_index(goal)).copied().flatten()?;
    let shot = best_shot(&search);
    let reaches = shot.is_some_and(|score| score >= SHOT_QUALITY);
    let mut score = option.score;

    match goal {
        CpuGoal::Wall => score += shot? * 0.8,
        CpuGoal::Approach if reaches => return None,
        CpuGoal::Teleport => {
            let danger = brain
                .board
                .controlled_bot()
                .is_some_and(|own| own.view.hazard_distance < tuned.edge_margin);

            if reaches && !danger {
                return None;
            }
        }
        _ => {}
    }
    if continues(brain, &option.goal) {
        score += INTENTION_BONUS;
    }
    (score > 0.0).then_some(score)
}

/// The utility weight of goal family `goal`: its effective score's share of the best family's, raised to the
/// tuning's sharpness, in thousandths (0: not eligible). A sharper difficulty is surer of its best option.
// spec: docs/specs/game/cpu-players.md#choosing-a-weapon-and-where-to-shoot
pub fn family_weight(brain: &mut Brain<'_>, goal: CpuGoal) -> u32 {
    let Some(score) = effective_score(brain, goal) else {
        return 0;
    };
    let mut best = score;

    for other in GOALS {
        if let Some(found) = effective_score(brain, other) {
            best = best.max(found);
        }
    }
    let share = score / best;
    let mut weight = 1.0_f32;

    for _ in 0..table(brain).sharpness.max(1) {
        weight *= share;
    }
    let scaled = (weight * 1000.0).round();

    if scaled >= 1.0 {
        // A share in `(0, 1]` times 1000.
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "a positive whole number up to 1000"
        )]
        let whole = scaled as u32;

        whole
    } else {
        1
    }
}

/// Makes the kept candidate of `goal` the turn's course: a walk gets its deadline (and an intention when it cannot
/// finish this turn), a knock-off or a teleport toward an enemy keeps an intention for the next turns, and an
/// intention the choice leaves behind is dropped (a better opportunity).
// spec: docs/specs/game/cpu-players.md#intentions-across-turns
pub fn commit(brain: &mut Brain<'_>, goal: CpuGoal) -> Status {
    let Some(pick) = brain
        .draft
        .search
        .options
        .get(goal_index(goal))
        .copied()
        .flatten()
    else {
        return Status::Failure;
    };
    let tick = brain.board.tick;

    if !continues(brain, &pick.goal) {
        brain.clear_intention();
    }
    let rescue = goal == CpuGoal::Escape && matches!(pick.goal.subject, CpuSubject::Bot { .. });

    if let Some(kind) = intention_of(goal)
        && brain.draft.intention.is_none()
        && !rescue
    {
        let _formed = brain.set_intention(kind, pick.goal.subject, pick.shooter);
    }
    brain.draft.tactics.course = Some(CpuCourse {
        pick,
        deadline_tick: tick.saturating_add(pick.ticks.max(1)),
        hesitated: false,
        walking: false,
    });
    brain.draft.shot = None;
    brain.draft.next_decision_tick = tick.saturating_add(1);
    Status::Running
}

/// Defines the score and commit leaves of one goal family.
macro_rules! family {
    ($weight:ident, $commit:ident, $goal:expr, $doc:literal) => {
        #[doc = concat!("Score: the utility weight of the ", $doc, " family ([`family_weight`]).")]
        pub fn $weight(brain: &mut Brain<'_>) -> u32 {
            family_weight(brain, $goal)
        }

        #[doc = concat!("Action: commits the ", $doc, " candidate ([`commit`]).")]
        pub fn $commit(brain: &mut Brain<'_>) -> Status {
            commit(brain, $goal)
        }
    };
}

family!(hit_weight, commit_hit, CpuGoal::Hit, "hit");
family!(finish_weight, commit_finish, CpuGoal::Finish, "finish");
family!(knock_weight, commit_knock, CpuGoal::KnockOff, "knock-off");
family!(wall_weight, commit_wall, CpuGoal::Wall, "wall");
family!(
    teleport_weight,
    commit_teleport,
    CpuGoal::Teleport,
    "teleport"
);
family!(
    package_weight,
    commit_package,
    CpuGoal::Package,
    "care-package"
);
family!(escape_weight, commit_escape, CpuGoal::Escape, "escape");
family!(
    approach_weight,
    commit_approach,
    CpuGoal::Approach,
    "approach"
);
family!(decoy_weight, commit_decoy, CpuGoal::Decoy, "decoy");

/// Action: no option is eligible this turn: shoot at the nearest enemy from the table's best guess when a damaging
/// weapon is in hand (through the low-clock fallback), else wait.
pub fn no_option(brain: &mut Brain<'_>) -> Status {
    hurry(brain)
}

// ---- Carrying out the course ------------------------------------------------------------------------------------

/// Condition: the seat is carrying out a course.
pub fn has_course(brain: &mut Brain<'_>) -> bool {
    brain.draft.tactics.course.is_some()
}

/// Condition: the course is over without a turn-ending shot: its walk ended (arrived or out of time), or its wall
/// was placed. The seat then decides again.
pub fn course_finished(brain: &mut Brain<'_>) -> bool {
    let Some(course) = brain.draft.tactics.course else {
        return false;
    };

    match course.pick.goal.goal {
        CpuGoal::Package | CpuGoal::Escape | CpuGoal::Approach => {
            course.walking && !matches!(brain.draft.plan, CpuPlan::Walk { .. })
        }
        CpuGoal::Wall => brain.draft.tactics.walled,
        _ => false,
    }
}

/// Action: ends the course and clears the turn's search, shot and tables, so the next leaf decides afresh.
pub fn end_course(brain: &mut Brain<'_>) -> Status {
    brain.draft.tactics.course = None;
    brain.draft.tactics.reach = Default::default();
    brain.draft.search = CpuSearch::default();
    brain.draft.shot = None;
    Status::Success
}

/// Condition: the course's actor is not the controlled bot.
pub fn needs_switch(brain: &mut Brain<'_>) -> bool {
    let Some(course) = brain.draft.tactics.course else {
        return false;
    };

    brain
        .board
        .controlled_bot()
        .is_none_or(|own| own.view.id != course.pick.shooter)
}

/// Action: switch to the next bot (`tabPlayers`), toward the course's actor.
pub fn switch_bot(brain: &mut Brain<'_>) -> Status {
    brain.draft.plan = CpuPlan::SwitchBot;
    brain.draft.next_decision_tick = brain.board.tick.saturating_add(2);
    Status::Running
}

/// Condition: the course is a walk.
pub fn course_walks(brain: &mut Brain<'_>) -> bool {
    brain.draft.tactics.course.is_some_and(|course| {
        course.pick.slot == u8::MAX && course.pick.goal.goal != CpuGoal::Decoy
    })
}

/// Action: walk to the course's destination until its deadline.
pub fn walk(brain: &mut Brain<'_>) -> Status {
    let Some(mut course) = brain.draft.tactics.course else {
        return Status::Failure;
    };
    let to = course.pick.impact;

    course.walking = true;
    brain.draft.tactics.course = Some(course);
    brain.draft.plan = CpuPlan::Walk {
        to: [to[0], to[1]],
        deadline_tick: course.deadline_tick,
    };
    brain.draft.next_decision_tick = course.deadline_tick.saturating_add(1);
    Status::Running
}

/// Condition: the course's weapon is not mounted on its actor.
pub fn needs_equip(brain: &mut Brain<'_>) -> bool {
    let Some(course) = brain.draft.tactics.course else {
        return false;
    };

    course.pick.slot != u8::MAX
        && brain
            .board
            .controlled_bot()
            .is_some_and(|own| own.mounted_slot != Some(course.pick.slot))
}

/// Action: equip the course's weapon.
pub fn equip_course(brain: &mut Brain<'_>) -> Status {
    let Some(course) = brain.draft.tactics.course else {
        return Status::Failure;
    };

    brain.draft.plan = CpuPlan::Equip {
        slot: course.pick.slot,
    };
    brain.draft.next_decision_tick = brain.board.tick.saturating_add(1);
    Status::Running
}

/// Condition: the seat settled on a shot this turn.
pub fn shot_settled(brain: &mut Brain<'_>) -> bool {
    brain.draft.shot.is_some()
}

/// The controlled bot's elevation limits (`minLookAngle`, `maxLookAngle`).
fn look_limits(brain: &mut Brain<'_>) -> (f32, f32) {
    controlled_state(brain)
        .and_then(|own| brain.board.content.bots.get(&own.def_id))
        .map_or((-1.4, 1.4), |def| {
            (def.armor.min_look_angle, def.armor.max_look_angle)
        })
}

/// Action: settles the course's shot with the difficulty's aim and charge error (three draws); the bracketing
/// correction is already in the candidate's aim ([`crate::cpu::search`]). Then aims.
// spec: docs/specs/game/cpu-players.md#difficulties
pub fn settle_shot(brain: &mut Brain<'_>) -> Status {
    let Some(course) = brain.draft.tactics.course else {
        return Status::Failure;
    };
    let pick = course.pick;
    let tuned = table(brain);
    let yaw_error = brain.signed() * tuned.aim_error;
    let pitch_error = brain.signed() * tuned.aim_error;
    let power_error = brain.signed() * tuned.power_error;
    let (min_look, max_look) = look_limits(brain);
    let target_bot = match pick.goal.subject {
        CpuSubject::Bot { id }
            if matches!(
                pick.goal.goal,
                CpuGoal::Hit | CpuGoal::Finish | CpuGoal::KnockOff
            ) =>
        {
            id
        }
        _ => 0,
    };

    brain.draft.shot = Some(CpuShot {
        target_bot,
        slot: pick.slot,
        yaw: pick.yaw + yaw_error,
        pitch: (pick.pitch + pitch_error).clamp(min_look, max_look),
        power: (pick.power + power_error).clamp(0.02, 1.0),
        score: pick.score,
        impact: pick.goal.point,
    });
    aim_at_shot(brain)
}

/// Condition: the controlled bot faces the settled shot's heading and elevation.
pub fn aimed_at_shot(brain: &mut Brain<'_>) -> bool {
    let Some(shot) = brain.draft.shot else {
        return false;
    };
    let Some(own) = controlled_state(brain) else {
        return false;
    };

    wrap(shot.yaw - own.yaw).abs() <= AIMED && (shot.pitch - own.pitch).abs() <= AIMED
}

/// Action: turn towards the settled shot (past it on a large turn, by the difficulty's overshoot, then back).
pub fn aim_at_shot(brain: &mut Brain<'_>) -> Status {
    let Some(shot) = brain.draft.shot else {
        return Status::Failure;
    };
    let Some(own) = controlled_state(brain) else {
        return Status::Failure;
    };
    let tuned = table(brain);

    brain.draft.plan = CpuPlan::Aim {
        yaw: overshoot_target(own.yaw, shot.yaw, &tuned),
        pitch: shot.pitch,
    };
    brain.draft.next_decision_tick = brain.board.tick.saturating_add(STALL_TICKS);
    Status::Running
}

/// Condition: the course has not paused yet.
pub fn may_hesitate(brain: &mut Brain<'_>) -> bool {
    brain
        .draft
        .tactics
        .course
        .is_some_and(|course| !course.hesitated)
}

/// Action: the one pause before charging: with the tuning's chance (one draw), wait up to its longest pause (one more
/// draw); either way the course will not pause again.
// spec: docs/specs/game/cpu-players.md#difficulties
pub fn hesitate(brain: &mut Brain<'_>) -> Status {
    let tuned = table(brain);
    let pause = if brain.up_to(999) < tuned.hesitate_per_mille {
        1 + brain.up_to(tuned.hesitate_ticks)
    } else {
        1
    };

    if let Some(course) = brain.draft.tactics.course.as_mut() {
        course.hesitated = true;
    }
    let until_tick = brain.board.tick.saturating_add(pause);

    brain.draft.plan = CpuPlan::Wait { until_tick };
    brain.draft.next_decision_tick = until_tick;
    Status::Running
}

/// Condition: a settled shot, aimed, with its weapon mounted on the course's actor.
pub fn can_fire(brain: &mut Brain<'_>) -> bool {
    let Some(shot) = brain.draft.shot else {
        return false;
    };

    aimed_at_shot(brain)
        && brain
            .board
            .controlled_bot()
            .is_some_and(|own| own.mounted_slot == Some(shot.slot))
}

/// Action: hold the trigger to the settled shot's charge and release.
pub fn charge_shot(brain: &mut Brain<'_>) -> Status {
    let Some(shot) = brain.draft.shot else {
        return Status::Failure;
    };

    if let Some(course) = brain.draft.tactics.course
        && course.pick.goal.goal == CpuGoal::Teleport
        && controlled_state(brain)
            .and_then(|found| {
                brain
                    .board
                    .safe_teleport(found, shot.power, course.pick.goal.point)
            })
            .is_none()
    {
        brain.draft.shot = None;
        brain.draft.tactics.course = None;
        return wait_for_turn(brain);
    }
    brain.draft.plan = CpuPlan::Charge { power: shot.power };
    brain.draft.next_decision_tick = brain.board.tick.saturating_add(STALL_TICKS);
    Status::Running
}
