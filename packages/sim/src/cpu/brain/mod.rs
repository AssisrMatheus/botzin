//! The CPU's trees: one per difficulty, built once ([`tree`]), over the decision context [`Brain`] (ADR 0061).
//!
//! A decision ticks the seat's tree with a fresh [`Blackboard`] and the seat's [`Draft`]; the tree writes the plan,
//! the settled shot, the search and the course into the draft, and [`Draft::apply`] stores them in the seat's
//! memory. Leaves are plain functions in [`leaves`]; the three trees are [`Spec`]s in [`trees`], built from the same
//! shared subtrees, so adding a leaf or a behaviour is adding a function and naming it in a tree.

pub mod leaves;
pub mod trees;

use std::sync::OnceLock;

use botzin_game_schema::state::{
    CpuDifficulty, CpuIntention, CpuIntentionKind, CpuPlan, CpuSearch, CpuShot, CpuState,
    CpuSubject, CpuTactics,
};

use super::bt::{Context, Family, Spec, Status, Tree};
use super::perception::Blackboard;

/// What a decision writes: small and `Copy`, checkpointed and restored by the tree's selectors.
// spec: docs/specs/game/cpu-players.md#behaviour-tree-engine
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Draft {
    /// The plan.
    pub plan: CpuPlan,
    /// The settled shot.
    pub shot: Option<CpuShot>,
    /// The shot search.
    pub search: CpuSearch,
    /// When the plan is decided again at the latest.
    pub next_decision_tick: u32,
    /// Draws taken from the seat's decision stream.
    pub draws: u32,
    /// The seat's intention across turns (set, refreshed or cleared by the tree; restored with the rest of the draft
    /// when a branch is rejected).
    // spec: docs/specs/game/cpu-players.md#intentions-across-turns
    pub intention: Option<CpuIntention>,
    /// The tactics memory: the course, the bracketing correction, the celebration flag (the reach tables ride along
    /// unchanged; only the executor writes them).
    pub tactics: CpuTactics,
}

impl Draft {
    /// The draft a decision of `cpu` starts from.
    #[must_use]
    pub const fn of(cpu: &CpuState) -> Self {
        Self {
            plan: cpu.plan,
            shot: cpu.shot,
            search: cpu.search,
            next_decision_tick: cpu.next_decision_tick,
            draws: cpu.draws,
            intention: cpu.intention,
            tactics: cpu.tactics,
        }
    }

    /// Stores the draft in the seat's memory. A self-scheduled decision is always strictly later than `tick`.
    pub const fn apply(self, cpu: &mut CpuState, tick: u32) {
        cpu.plan = self.plan;
        cpu.shot = self.shot;
        cpu.search = self.search;
        cpu.draws = self.draws;
        cpu.intention = self.intention;
        cpu.tactics = self.tactics;
        cpu.next_decision_tick = if self.next_decision_tick > tick {
            self.next_decision_tick
        } else {
            tick.saturating_add(1)
        };
    }
}

/// The context of one decision: the blackboard and the draft.
pub struct Brain<'a> {
    /// The seat's perception.
    pub board: Blackboard<'a>,
    /// What the decision writes.
    pub draft: Draft,
}

impl<'a> Brain<'a> {
    /// The context of a decision over `board`.
    #[must_use]
    pub const fn new(board: Blackboard<'a>) -> Self {
        let draft = Draft::of(&board.cpu);

        Self { board, draft }
    }

    /// A uniform value in `[0, 1)` from the seat's decision stream.
    pub fn unit(&mut self) -> f32 {
        let bits = self.draw() >> 9;

        f32::from_bits(0x3F80_0000 | bits) - 1.0
    }

    /// A uniform value in `[-1, 1)`.
    pub fn signed(&mut self) -> f32 {
        self.unit() * 2.0 - 1.0
    }

    /// Forms an intention of `kind` about `subject`, carried by `carrier`, recording the world now
    /// ([`super::intention::form`]); `false` (and nothing set) when the subject or the carrier is gone.
    pub fn set_intention(
        &mut self,
        kind: CpuIntentionKind,
        subject: CpuSubject,
        carrier: u32,
    ) -> bool {
        let formed = super::intention::form(
            self.board.content,
            self.board.state,
            kind,
            subject,
            carrier,
            self.board.tick,
        );

        if formed.is_some() {
            self.draft.intention = formed;
        }
        formed.is_some()
    }

    /// Refreshes the drafted intention's record to the present; clears it when its subject or carrier is gone.
    /// Returns whether an intention remains.
    pub fn refresh_intention(&mut self) -> bool {
        self.draft.intention = self.draft.intention.and_then(|intention| {
            super::intention::refresh(self.board.content, self.board.state, intention)
        });
        self.draft.intention.is_some()
    }

    /// Drops the drafted intention.
    pub const fn clear_intention(&mut self) {
        self.draft.intention = None;
    }

    /// A uniform integer in `0..=max`.
    pub fn up_to(&mut self, max: u32) -> u32 {
        let span = u64::from(max) + 1;

        u32::try_from((u64::from(self.draw()) * span) >> 32).unwrap_or(0)
    }
}

impl Context for Brain<'_> {
    type Draft = Draft;

    fn draft(&self) -> Draft {
        self.draft
    }

    fn restore(&mut self, draft: Draft) {
        self.draft = draft;
    }

    /// Draw `draws` of the seat's `cpu_decision` stream.
    // spec: docs/specs/game/cpu-players.md#determinism
    fn draw(&mut self) -> u32 {
        let key = super::seat_key(super::DECISION_KEY, self.board.cpu.client_id);
        let value = crate::rng::draw_keyed(self.board.state.rng.seed, key, self.draft.draws);

        self.draft.draws = self.draft.draws.wrapping_add(1);
        u32::try_from(value >> 32).unwrap_or(0)
    }
}

/// The family of [`Brain`] contexts.
#[derive(Debug)]
pub struct CpuFamily;

impl Family for CpuFamily {
    type Ctx<'a> = Brain<'a>;
    type Condition = for<'a, 'b> fn(&'b mut Brain<'a>) -> bool;
    type Action = for<'a, 'b> fn(&'b mut Brain<'a>) -> Status;
    type Score = for<'a, 'b> fn(&'b mut Brain<'a>) -> u32;

    fn condition(leaf: Self::Condition, ctx: &mut Brain<'_>) -> bool {
        leaf(ctx)
    }

    fn action(leaf: Self::Action, ctx: &mut Brain<'_>) -> Status {
        leaf(ctx)
    }

    fn score(leaf: Self::Score, ctx: &mut Brain<'_>) -> u32 {
        leaf(ctx)
    }
}

/// A CPU tree.
pub type CpuTree = Tree<CpuFamily>;

/// A CPU condition leaf (the engine's [`super::bt::condition`] with the leaf type fixed, so a plain function coerces).
#[must_use]
pub fn condition(name: &'static str, leaf: <CpuFamily as Family>::Condition) -> Spec<CpuFamily> {
    super::bt::condition(name, leaf)
}

/// A CPU action leaf.
#[must_use]
pub fn action(name: &'static str, leaf: <CpuFamily as Family>::Action) -> Spec<CpuFamily> {
    super::bt::action(name, leaf)
}

/// A CPU guard.
#[must_use]
pub fn guard(
    name: &'static str,
    leaf: <CpuFamily as Family>::Condition,
    child: Spec<CpuFamily>,
) -> Spec<CpuFamily> {
    super::bt::guard(name, leaf, child)
}

/// A child of a CPU utility selector with its score.
#[must_use]
pub fn scored(
    leaf: <CpuFamily as Family>::Score,
    child: Spec<CpuFamily>,
) -> (<CpuFamily as Family>::Score, Spec<CpuFamily>) {
    (leaf, child)
}

/// The trees, built on first use.
static TREES: OnceLock<[CpuTree; 3]> = OnceLock::new();

/// The tree of `difficulty` ([`trees::novice`], [`trees::advanced`], [`trees::pro`]).
// spec: docs/specs/game/cpu-players.md#difficulties
#[must_use]
pub fn tree(difficulty: CpuDifficulty) -> &'static CpuTree {
    let trees = TREES.get_or_init(|| {
        [
            trees::build(trees::novice()),
            trees::build(trees::advanced()),
            trees::build(trees::pro()),
        ]
    });
    let [novice, advanced, pro] = trees;

    match difficulty {
        CpuDifficulty::Novice => novice,
        CpuDifficulty::Advanced => advanced,
        CpuDifficulty::Pro => pro,
    }
}
