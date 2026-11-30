//! A generic behaviour-tree engine (ADR 0061, Decision 3). It knows nothing of Botzin's rules: a tree runs over any
//! [`Context`] that can checkpoint and restore a small `Copy` draft and draw random numbers from a counter the draft
//! holds.
//!
//! A tree is a flat arena of nodes built once ([`Tree::build`]) from a [`Spec`]; leaves are function pointers over a
//! context family ([`Family`]), so the tree itself has no lifetime and lives as long as the program while each
//! decision's context borrows the match. Composites are reactive and stateless: every [`tick`] starts at the root
//! and no node keeps anything between decisions. Ticking allocates nothing.
//!
//! Draft discipline, the rule that keeps a decision deterministic and free of leaks:
//!
//! - a [`Spec::Condition`] (and a [`Spec::Guard`]'s predicate, and a utility score) may read the context but its
//!   draft writes and draws are undone;
//! - a [`Spec::Selector`] gives each child the draft it was entered with, so a rejected branch leaks no plan and no
//!   draw;
//! - a [`Spec::Utility`] selector makes one draw, then gives each child it tries the draft after that draw;
//! - [`tick`] restores the entry draft when the whole tree fails.

use botzin_log::Value;

/// A node's result. There are exactly three.
// spec: docs/specs/game/cpu-players.md#behaviour-tree-engine
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    /// The node did what it is for.
    Success,
    /// The node did not apply.
    Failure,
    /// The node started something that takes more than this decision.
    Running,
}

impl Status {
    /// The status as a short word for traces.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Success => "success",
            Self::Failure => "failure",
            Self::Running => "running",
        }
    }
}

/// What a tree runs over: a decision draft that composites checkpoint and restore, and a counter-based random draw
/// whose counter is part of that draft.
// spec: docs/specs/game/cpu-players.md#behaviour-tree-engine
pub trait Context {
    /// The decision draft: small, `Copy`, and everything a decision writes.
    type Draft: Copy + PartialEq + core::fmt::Debug;

    /// The current draft.
    fn draft(&self) -> Self::Draft;

    /// Puts a checkpointed draft back.
    fn restore(&mut self, draft: Self::Draft);

    /// The next 32 random bits; advances the draw counter held in the draft.
    fn draw(&mut self) -> u32;
}

/// A family of contexts that differ only by lifetime, so a tree built once can run over a context that borrows a
/// match for one decision. The family names its leaf types, plain function pointers over its context (for example
/// `for<'a, 'b> fn(&'b mut Brain<'a>) -> bool`), and how to call them.
pub trait Family: 'static {
    /// The context of one decision.
    type Ctx<'a>: Context;
    /// A predicate leaf: success when it returns `true`.
    type Condition: Copy;
    /// An action leaf: writes the draft and returns any status.
    type Action: Copy;
    /// A utility score: `0` makes the child ineligible, a larger value a likelier pick.
    type Score: Copy;

    /// Calls a predicate leaf.
    fn condition(leaf: Self::Condition, ctx: &mut Self::Ctx<'_>) -> bool;

    /// Calls an action leaf.
    fn action(leaf: Self::Action, ctx: &mut Self::Ctx<'_>) -> Status;

    /// Calls a utility score.
    fn score(leaf: Self::Score, ctx: &mut Self::Ctx<'_>) -> u32;
}

/// A family's predicate leaf.
pub type ConditionFn<F> = <F as Family>::Condition;
/// A family's action leaf.
pub type ActionFn<F> = <F as Family>::Action;
/// A family's utility score.
pub type ScoreFn<F> = <F as Family>::Score;

/// The most children a utility selector may score (they are ranked in a fixed array, so a tick allocates nothing).
pub const MAX_UTILITY_CHILDREN: usize = 16;

/// The description of a tree, nested as it reads; [`Tree::build`] flattens it into the arena. Each node has a name
/// for traces.
pub enum Spec<F: Family> {
    /// Success or failure from a predicate.
    Condition(&'static str, ConditionFn<F>),
    /// Any status; writes the draft.
    Action(&'static str, ActionFn<F>),
    /// Fails or runs at the first child that does; succeeds when all do.
    Sequence(&'static str, Vec<Spec<F>>),
    /// Succeeds or runs at the first child that does; each child starts from the entry draft.
    Selector(&'static str, Vec<Spec<F>>),
    /// Scores every child, makes one weighted draw among the eligible (score above 0), then falls back in score
    /// order (ties: the earlier child first).
    Utility(&'static str, Vec<(ScoreFn<F>, Spec<F>)>),
    /// Swaps success and failure of its child.
    Inverter(&'static str, Box<Spec<F>>),
    /// Runs its child only when the predicate holds; fails otherwise.
    Guard(&'static str, ConditionFn<F>, Box<Spec<F>>),
    /// Succeeds whatever its child returns, except running; a failed child's draft is undone.
    Succeeder(&'static str, Box<Spec<F>>),
    /// Runs its child with a chance of `per_mille / 1000` (one draw); fails otherwise.
    Chance(&'static str, u16, Box<Spec<F>>),
}

/// A condition leaf.
#[must_use]
pub fn condition<F: Family>(name: &'static str, predicate: ConditionFn<F>) -> Spec<F> {
    Spec::Condition(name, predicate)
}

/// An action leaf.
#[must_use]
pub fn action<F: Family>(name: &'static str, run: ActionFn<F>) -> Spec<F> {
    Spec::Action(name, run)
}

/// A sequence.
#[must_use]
pub const fn sequence<F: Family>(name: &'static str, children: Vec<Spec<F>>) -> Spec<F> {
    Spec::Sequence(name, children)
}

/// A selector (fallback).
#[must_use]
pub const fn selector<F: Family>(name: &'static str, children: Vec<Spec<F>>) -> Spec<F> {
    Spec::Selector(name, children)
}

/// A utility selector.
#[must_use]
pub const fn utility<F: Family>(
    name: &'static str,
    children: Vec<(ScoreFn<F>, Spec<F>)>,
) -> Spec<F> {
    Spec::Utility(name, children)
}

/// An inverter.
#[must_use]
pub fn inverter<F: Family>(name: &'static str, child: Spec<F>) -> Spec<F> {
    Spec::Inverter(name, Box::new(child))
}

/// A guard.
#[must_use]
pub fn guard<F: Family>(name: &'static str, predicate: ConditionFn<F>, child: Spec<F>) -> Spec<F> {
    Spec::Guard(name, predicate, Box::new(child))
}

/// A succeeder.
#[must_use]
pub fn succeeder<F: Family>(name: &'static str, child: Spec<F>) -> Spec<F> {
    Spec::Succeeder(name, Box::new(child))
}

/// A chance decorator: the child runs with probability `per_mille / 1000`.
#[must_use]
pub fn chance<F: Family>(name: &'static str, per_mille: u16, child: Spec<F>) -> Spec<F> {
    Spec::Chance(name, per_mille, Box::new(child))
}

/// Why a spec does not make a tree.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum BuildError {
    /// More nodes or links than a `u16` index reaches.
    #[error("the tree has more than 65535 nodes")]
    TooLarge,
    /// A composite without children.
    #[error("composite `{0}` has no children")]
    Empty(&'static str),
    /// A utility selector with more than [`MAX_UTILITY_CHILDREN`] children.
    #[error("utility selector `{0}` has too many children")]
    TooManyUtilityChildren(&'static str),
}

/// One node of the arena.
enum Kind<F: Family> {
    /// See [`Spec::Condition`].
    Condition(ConditionFn<F>),
    /// See [`Spec::Action`].
    Action(ActionFn<F>),
    /// See [`Spec::Sequence`]; children are `links[first..first + count]`.
    Sequence {
        /// First link.
        first: u16,
        /// Number of links.
        count: u16,
    },
    /// See [`Spec::Selector`].
    Selector {
        /// First link.
        first: u16,
        /// Number of links.
        count: u16,
    },
    /// See [`Spec::Utility`].
    Utility {
        /// First link.
        first: u16,
        /// Number of links.
        count: u16,
    },
    /// See [`Spec::Inverter`].
    Inverter(u16),
    /// See [`Spec::Guard`].
    Guard(ConditionFn<F>, u16),
    /// See [`Spec::Succeeder`].
    Succeeder(u16),
    /// See [`Spec::Chance`].
    Chance(u16, u16),
}

/// A node: its kind and its name.
struct Node<F: Family> {
    /// What it does.
    kind: Kind<F>,
    /// Its name, for traces.
    name: &'static str,
}

/// A composite's child: the node and, under a utility selector, its score.
struct Link<F: Family> {
    /// The child node.
    node: u16,
    /// Its score under a utility selector.
    score: Option<ScoreFn<F>>,
}

/// A built tree: a flat arena of nodes with child index ranges. Node ids are stable: the post-order position of the
/// node in its [`Spec`].
pub struct Tree<F: Family> {
    /// Every node, children before parents.
    nodes: Vec<Node<F>>,
    /// The children of every composite, each composite's contiguous.
    links: Vec<Link<F>>,
    /// The root node.
    root: u16,
}

impl<F: Family> core::fmt::Debug for Tree<F> {
    fn fmt(&self, formatter: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        formatter
            .debug_struct("Tree")
            .field("nodes", &self.nodes.len())
            .field("root", &self.root)
            .finish_non_exhaustive()
    }
}

impl<F: Family> Tree<F> {
    /// Flattens `spec` into an arena.
    ///
    /// # Errors
    ///
    /// [`BuildError`] for an empty composite, a utility selector with too many children or a tree too large to index.
    pub fn build(spec: Spec<F>) -> Result<Self, BuildError> {
        let mut tree = Self {
            nodes: Vec::new(),
            links: Vec::new(),
            root: 0,
        };

        tree.root = tree.add(spec)?;
        Ok(tree)
    }

    /// A tree of one action leaf; it cannot fail to build.
    #[must_use]
    pub fn single(name: &'static str, run: ActionFn<F>) -> Self {
        Self {
            nodes: vec![Node {
                kind: Kind::Action(run),
                name,
            }],
            links: Vec::new(),
            root: 0,
        }
    }

    /// The number of nodes.
    #[must_use]
    pub const fn len(&self) -> usize {
        self.nodes.len()
    }

    /// Whether the tree has no node (never, once built).
    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.nodes.is_empty()
    }

    /// The name of node `id`.
    #[must_use]
    pub fn name(&self, id: u16) -> &'static str {
        self.nodes
            .get(usize::from(id))
            .map_or("?", |node| node.name)
    }

    /// The id of the first node called `name`, for tests and traces.
    #[must_use]
    pub fn find(&self, name: &str) -> Option<u16> {
        self.nodes
            .iter()
            .position(|node| node.name == name)
            .and_then(|index| u16::try_from(index).ok())
    }

    /// Pushes a node and returns its id.
    fn push(&mut self, name: &'static str, kind: Kind<F>) -> Result<u16, BuildError> {
        let id = u16::try_from(self.nodes.len()).map_err(|_| BuildError::TooLarge)?;

        self.nodes.push(Node { kind, name });
        Ok(id)
    }

    /// Pushes the links of a composite and returns `(first, count)`.
    fn push_links(
        &mut self,
        name: &'static str,
        children: Vec<(u16, Option<ScoreFn<F>>)>,
    ) -> Result<(u16, u16), BuildError> {
        if children.is_empty() {
            return Err(BuildError::Empty(name));
        }
        let first = u16::try_from(self.links.len()).map_err(|_| BuildError::TooLarge)?;
        let count = u16::try_from(children.len()).map_err(|_| BuildError::TooLarge)?;

        self.links.extend(
            children
                .into_iter()
                .map(|(node, score)| Link { node, score }),
        );
        let _end = u16::try_from(self.links.len()).map_err(|_| BuildError::TooLarge)?;
        Ok((first, count))
    }

    /// Adds `spec` and its children (children first) and returns its id.
    fn add(&mut self, spec: Spec<F>) -> Result<u16, BuildError> {
        match spec {
            Spec::Condition(name, predicate) => self.push(name, Kind::Condition(predicate)),
            Spec::Action(name, run) => self.push(name, Kind::Action(run)),
            Spec::Sequence(name, children) => {
                let ids = children
                    .into_iter()
                    .map(|child| Ok((self.add(child)?, None)))
                    .collect::<Result<Vec<_>, BuildError>>()?;
                let (first, count) = self.push_links(name, ids)?;

                self.push(name, Kind::Sequence { first, count })
            }
            Spec::Selector(name, children) => {
                let ids = children
                    .into_iter()
                    .map(|child| Ok((self.add(child)?, None)))
                    .collect::<Result<Vec<_>, BuildError>>()?;
                let (first, count) = self.push_links(name, ids)?;

                self.push(name, Kind::Selector { first, count })
            }
            Spec::Utility(name, children) => {
                if children.len() > MAX_UTILITY_CHILDREN {
                    return Err(BuildError::TooManyUtilityChildren(name));
                }
                let ids = children
                    .into_iter()
                    .map(|(score, child)| Ok((self.add(child)?, Some(score))))
                    .collect::<Result<Vec<_>, BuildError>>()?;
                let (first, count) = self.push_links(name, ids)?;

                self.push(name, Kind::Utility { first, count })
            }
            Spec::Inverter(name, child) => {
                let child = self.add(*child)?;

                self.push(name, Kind::Inverter(child))
            }
            Spec::Guard(name, predicate, child) => {
                let child = self.add(*child)?;

                self.push(name, Kind::Guard(predicate, child))
            }
            Spec::Succeeder(name, child) => {
                let child = self.add(*child)?;

                self.push(name, Kind::Succeeder(child))
            }
            Spec::Chance(name, per_mille, child) => {
                let child = self.add(*child)?;

                self.push(name, Kind::Chance(per_mille, child))
            }
        }
    }

    /// The link `first + offset`.
    fn link(&self, first: u16, offset: u16) -> Option<&Link<F>> {
        self.links
            .get(usize::from(first).saturating_add(usize::from(offset)))
    }
}

/// One step of a decision's trace.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TraceEvent {
    /// A node was entered.
    Enter(u16),
    /// A node returned.
    Exit(u16, Status),
    /// A node drew a random number.
    Draw(u16, u32),
}

/// Where a decision's trace goes. A sink only records: nothing it does reaches the context.
// spec: docs/specs/game/cpu-players.md#behaviour-tree-engine
pub trait TraceSink {
    /// Records one event.
    fn record(&mut self, event: TraceEvent);
}

/// The sink of an untraced decision.
#[derive(Clone, Copy, Debug, Default)]
pub struct NoTrace;

impl TraceSink for NoTrace {
    fn record(&mut self, _event: TraceEvent) {}
}

/// A fixed-size trace that keeps the first `N` events and counts the rest (no allocation).
#[derive(Clone, Copy, Debug)]
pub struct TraceBuffer<const N: usize> {
    /// The recorded events, the first `len` valid.
    events: [TraceEvent; N],
    /// Valid events.
    len: usize,
    /// Events past capacity.
    dropped: u32,
}

impl<const N: usize> Default for TraceBuffer<N> {
    fn default() -> Self {
        Self {
            events: [TraceEvent::Enter(0); N],
            len: 0,
            dropped: 0,
        }
    }
}

impl<const N: usize> TraceBuffer<N> {
    /// The recorded events.
    #[must_use]
    pub fn events(&self) -> &[TraceEvent] {
        self.events.get(..self.len).unwrap_or(&[])
    }

    /// Events that did not fit.
    #[must_use]
    pub const fn dropped(&self) -> u32 {
        self.dropped
    }

    /// The trace as log fields: the path as `name:status` words and the draws.
    #[must_use]
    pub fn describe<F: Family>(&self, tree: &Tree<F>) -> Vec<(&'static str, Value)> {
        let mut path = String::new();
        let mut draws = Vec::new();

        for event in self.events() {
            match *event {
                TraceEvent::Enter(_) => {}
                TraceEvent::Exit(node, status) => {
                    if !path.is_empty() {
                        path.push(' ');
                    }
                    path.push_str(tree.name(node));
                    path.push(':');
                    path.push_str(status.as_str());
                }
                TraceEvent::Draw(node, value) => {
                    draws.push(Value::from(format!("{}={value}", tree.name(node))));
                }
            }
        }
        vec![
            ("path", Value::from(path)),
            ("draws", Value::List(draws)),
            ("dropped", Value::from(self.dropped)),
        ]
    }
}

impl<const N: usize> TraceSink for TraceBuffer<N> {
    fn record(&mut self, event: TraceEvent) {
        if let Some(slot) = self.events.get_mut(self.len) {
            *slot = event;
            self.len += 1;
        } else {
            self.dropped = self.dropped.saturating_add(1);
        }
    }
}

/// Runs one decision: ticks the tree from its root. A failed tree leaves the draft as it was entered.
// spec: docs/specs/game/cpu-players.md#behaviour-tree-engine
pub fn tick<F: Family>(tree: &Tree<F>, ctx: &mut F::Ctx<'_>, trace: &mut dyn TraceSink) -> Status {
    let entry = ctx.draft();
    let status = run(tree, tree.root, ctx, trace);

    if status == Status::Failure {
        ctx.restore(entry);
    }
    status
}

/// Evaluates a predicate with its draft writes and draws undone.
fn check<C: Context>(ctx: &mut C, predicate: impl FnOnce(&mut C) -> bool) -> bool {
    let before = ctx.draft();
    let holds = predicate(ctx);

    debug_assert_eq!(
        ctx.draft(),
        before,
        "a condition or score wrote the draft or drew"
    );
    ctx.restore(before);
    holds
}

/// Ticks node `id`.
fn run<F: Family>(
    tree: &Tree<F>,
    id: u16,
    ctx: &mut F::Ctx<'_>,
    trace: &mut dyn TraceSink,
) -> Status {
    let Some(node) = tree.nodes.get(usize::from(id)) else {
        return Status::Failure;
    };

    trace.record(TraceEvent::Enter(id));
    let status = match node.kind {
        Kind::Condition(predicate) => {
            if check(ctx, |ctx| F::condition(predicate, ctx)) {
                Status::Success
            } else {
                Status::Failure
            }
        }
        Kind::Action(act) => F::action(act, ctx),
        Kind::Sequence { first, count } => {
            let mut status = Status::Success;

            for offset in 0..count {
                let Some(link) = tree.link(first, offset) else {
                    break;
                };
                status = run(tree, link.node, ctx, trace);
                if status != Status::Success {
                    break;
                }
            }
            status
        }
        Kind::Selector { first, count } => {
            let entry = ctx.draft();
            let mut status = Status::Failure;

            for offset in 0..count {
                let Some(link) = tree.link(first, offset) else {
                    break;
                };
                status = run(tree, link.node, ctx, trace);
                if status != Status::Failure {
                    break;
                }
                ctx.restore(entry);
            }
            status
        }
        Kind::Utility { first, count } => utility_run(tree, id, first, count, ctx, trace),
        Kind::Inverter(child) => match run(tree, child, ctx, trace) {
            Status::Success => Status::Failure,
            Status::Failure => Status::Success,
            Status::Running => Status::Running,
        },
        Kind::Guard(predicate, child) => {
            if check(ctx, |ctx| F::condition(predicate, ctx)) {
                run(tree, child, ctx, trace)
            } else {
                Status::Failure
            }
        }
        Kind::Succeeder(child) => {
            let entry = ctx.draft();

            match run(tree, child, ctx, trace) {
                Status::Running => Status::Running,
                Status::Success => Status::Success,
                Status::Failure => {
                    ctx.restore(entry);
                    Status::Success
                }
            }
        }
        Kind::Chance(per_mille, child) => {
            let draw = ctx.draw();

            trace.record(TraceEvent::Draw(id, draw));
            // `draw / 2^32 < per_mille / 1000`, in integers.
            if u64::from(draw) * 1000 < u64::from(per_mille) << 32 {
                run(tree, child, ctx, trace)
            } else {
                Status::Failure
            }
        }
    };
    trace.record(TraceEvent::Exit(id, status));
    status
}

/// A utility selector: every child scored, one weighted draw, then the rest in score order.
fn utility_run<F: Family>(
    tree: &Tree<F>,
    id: u16,
    first: u16,
    count: u16,
    ctx: &mut F::Ctx<'_>,
    trace: &mut dyn TraceSink,
) -> Status {
    let entry = ctx.draft();
    let mut scores = [0_u32; MAX_UTILITY_CHILDREN];
    let mut total = 0_u64;

    for offset in 0..count {
        let Some(link) = tree.link(first, offset) else {
            break;
        };
        let value = link.score.map_or(0, |score| {
            let before = ctx.draft();
            let value = F::score(score, ctx);

            debug_assert_eq!(
                ctx.draft(),
                before,
                "a utility score wrote the draft or drew"
            );
            ctx.restore(before);
            value
        });
        if let Some(slot) = scores.get_mut(usize::from(offset)) {
            *slot = value;
        }
        total += u64::from(value);
    }
    if total == 0 {
        return Status::Failure;
    }
    let draw = ctx.draw();

    trace.record(TraceEvent::Draw(id, draw));
    let after_draw = ctx.draft();
    // The pick: the child whose cumulative score range holds `draw / 2^32 * total`.
    let target = (u64::from(draw) * total) >> 32;
    let mut cumulative = 0_u64;
    let mut picked = 0_u16;

    for offset in 0..count {
        let value = scores.get(usize::from(offset)).copied().unwrap_or(0);

        cumulative += u64::from(value);
        if value > 0 && target < cumulative {
            picked = offset;
            break;
        }
    }
    let mut tried = [false; MAX_UTILITY_CHILDREN];
    let mut next = Some(picked);

    while let Some(offset) = next {
        if let Some(flag) = tried.get_mut(usize::from(offset)) {
            *flag = true;
        }
        if let Some(link) = tree.link(first, offset) {
            let status = run(tree, link.node, ctx, trace);

            if status != Status::Failure {
                return status;
            }
        }
        ctx.restore(after_draw);
        // The fallback: the untried eligible child with the highest score, the earlier on a tie.
        next = None;
        let mut best = 0_u32;
        for candidate in 0..count {
            let index = usize::from(candidate);
            let value = scores.get(index).copied().unwrap_or(0);

            if value > best && !tried.get(index).copied().unwrap_or(true) {
                best = value;
                next = Some(candidate);
            }
        }
    }
    ctx.restore(entry);
    Status::Failure
}

#[cfg(test)]
mod tests;
