//! One test per rule of the engine's node table (`docs/specs/game/cpu-players.md`, "Behaviour-tree engine").

use super::{
    BuildError, Context, Family, NoTrace, Spec, Status, TraceBuffer, TraceEvent, Tree, chance,
    inverter, selector, sequence, succeeder, tick, utility,
};

/// The draft of the test context: a short log of action marks and the draw counter.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Draft {
    /// Marks written by actions, in order.
    log: [u8; 8],
    /// Valid marks.
    len: usize,
    /// Draws taken.
    draws: u32,
}

/// A context with a flag the conditions read and a draft the actions write.
#[derive(Debug, Default)]
struct Ctx {
    /// What `flag_set` reads.
    flag: bool,
    /// The decision draft.
    draft: Draft,
    /// Score of the utility tests' first child.
    score_a: u32,
    /// Score of the second child.
    score_b: u32,
    /// Score of the third child.
    score_c: u32,
}

impl Ctx {
    /// Appends a mark.
    fn mark(&mut self, mark: u8) {
        if let Some(slot) = self.draft.log.get_mut(self.draft.len) {
            *slot = mark;
            self.draft.len += 1;
        }
    }

    /// The marks.
    fn marks(&self) -> &[u8] {
        &self.draft.log[..self.draft.len]
    }
}

impl Context for Ctx {
    type Draft = Draft;

    fn draft(&self) -> Draft {
        self.draft
    }

    fn restore(&mut self, draft: Draft) {
        self.draft = draft;
    }

    fn draw(&mut self) -> u32 {
        let n = self.draft.draws;

        self.draft.draws += 1;
        u32::try_from(crate::rng::draw_keyed([1, 2], 77, n) >> 32).unwrap()
    }
}

/// The test family.
struct Test;

impl Family for Test {
    type Ctx<'a> = Ctx;
    type Condition = fn(&mut Ctx) -> bool;
    type Action = fn(&mut Ctx) -> Status;
    type Score = fn(&mut Ctx) -> u32;

    fn condition(leaf: Self::Condition, ctx: &mut Ctx) -> bool {
        leaf(ctx)
    }

    fn action(leaf: Self::Action, ctx: &mut Ctx) -> Status {
        leaf(ctx)
    }

    fn score(leaf: Self::Score, ctx: &mut Ctx) -> u32 {
        leaf(ctx)
    }
}

/// A condition leaf of the test family.
fn condition(name: &'static str, leaf: fn(&mut Ctx) -> bool) -> Spec<Test> {
    super::condition(name, leaf)
}

/// An action leaf of the test family.
fn action(name: &'static str, leaf: fn(&mut Ctx) -> Status) -> Spec<Test> {
    super::action(name, leaf)
}

/// A guard of the test family.
fn guard(name: &'static str, leaf: fn(&mut Ctx) -> bool, child: Spec<Test>) -> Spec<Test> {
    super::guard(name, leaf, child)
}

/// A scored child of a utility selector.
fn scored(leaf: fn(&mut Ctx) -> u32, child: Spec<Test>) -> (fn(&mut Ctx) -> u32, Spec<Test>) {
    (leaf, child)
}

/// `flag`.
fn flag_set(ctx: &mut Ctx) -> bool {
    ctx.flag
}

/// Always true.
fn yes(_ctx: &mut Ctx) -> bool {
    true
}

/// A condition that breaks the rule by writing the draft.
fn writes(ctx: &mut Ctx) -> bool {
    ctx.mark(9);
    true
}

/// Marks 1, succeeds.
fn a(ctx: &mut Ctx) -> Status {
    ctx.mark(1);
    Status::Success
}

/// Marks 2, succeeds.
fn b(ctx: &mut Ctx) -> Status {
    ctx.mark(2);
    Status::Success
}

/// Marks 3, succeeds.
fn c(ctx: &mut Ctx) -> Status {
    ctx.mark(3);
    Status::Success
}

/// Marks 4, draws, fails: a rejected branch that leaves writes and draws behind unless restored.
fn draws_then_fails(ctx: &mut Ctx) -> Status {
    ctx.mark(4);
    let _ = ctx.draw();
    Status::Failure
}

/// Marks 5, runs.
fn runs(ctx: &mut Ctx) -> Status {
    ctx.mark(5);
    Status::Running
}

/// Score of child a.
fn score_a(ctx: &mut Ctx) -> u32 {
    ctx.score_a
}

/// Score of child b.
fn score_b(ctx: &mut Ctx) -> u32 {
    ctx.score_b
}

/// Score of child c.
fn score_c(ctx: &mut Ctx) -> u32 {
    ctx.score_c
}

/// Builds and ticks `spec` over `ctx`.
fn decide(spec: Spec<Test>, ctx: &mut Ctx) -> Status {
    let tree = Tree::build(spec).unwrap();

    tick(&tree, ctx, &mut NoTrace)
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Condition: success or failure from its predicate, never running, and no draft write.
fn condition_reports_its_predicate() {
    let mut ctx = Ctx::default();

    assert_eq!(
        decide(condition("flag", flag_set), &mut ctx),
        Status::Failure
    );
    ctx.flag = true;
    assert_eq!(
        decide(condition("flag", flag_set), &mut ctx),
        Status::Success
    );
    assert_eq!(ctx.draft, Draft::default());
}

#[test]
#[cfg(debug_assertions)]
#[should_panic(expected = "a condition or score wrote the draft or drew")]
/// Condition: a predicate that writes the draft breaks the rule and is caught in debug builds.
fn condition_that_writes_is_refused() {
    let _ = decide(condition("writes", writes), &mut Ctx::default());
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Action: any status, and its draft writes stay.
fn action_writes_the_draft() {
    let mut ctx = Ctx::default();

    assert_eq!(decide(action("a", a), &mut ctx), Status::Success);
    assert_eq!(ctx.marks(), [1]);
    assert_eq!(decide(action("runs", runs), &mut ctx), Status::Running);
    assert_eq!(ctx.marks(), [1, 5]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Sequence: fails or runs at the first child that does; succeeds when all do.
fn sequence_stops_at_the_first_child_that_does_not_succeed() {
    let mut ctx = Ctx::default();

    assert_eq!(
        decide(
            sequence("all", vec![action("a", a), action("b", b)]),
            &mut ctx
        ),
        Status::Success
    );
    assert_eq!(ctx.marks(), [1, 2]);
    let mut ctx = Ctx::default();

    assert_eq!(
        decide(
            sequence(
                "stops",
                vec![action("a", a), action("runs", runs), action("b", b)]
            ),
            &mut ctx
        ),
        Status::Running
    );
    assert_eq!(ctx.marks(), [1, 5]);
    let mut ctx = Ctx::default();

    assert_eq!(
        decide(
            sequence(
                "fails",
                vec![action("a", a), condition("flag", flag_set), action("b", b)]
            ),
            &mut ctx
        ),
        Status::Failure
    );
    assert_eq!(ctx.draft, Draft::default(), "a failed tree leaves no draft");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Selector: the first child that succeeds or runs wins; a rejected branch leaks neither its writes nor its draws.
fn selector_restores_the_entry_draft_for_each_child() {
    let mut ctx = Ctx::default();
    let status = decide(
        selector(
            "root",
            vec![
                action("draws then fails", draws_then_fails),
                action("b", b),
                action("c", c),
            ],
        ),
        &mut ctx,
    );

    assert_eq!(status, Status::Success);
    assert_eq!(ctx.marks(), [2]);
    assert_eq!(
        ctx.draft.draws, 0,
        "the rejected branch's draw is rolled back"
    );
    let mut ctx = Ctx::default();

    assert_eq!(
        decide(
            selector("runs", vec![action("runs", runs), action("b", b)]),
            &mut ctx
        ),
        Status::Running
    );
    assert_eq!(ctx.marks(), [5]);
}

/// A utility selector over a, b and c.
fn three_way() -> Spec<Test> {
    utility(
        "pick",
        vec![
            scored(score_a, action("a", a)),
            scored(score_b, action("b", b)),
            scored(score_c, action("c", c)),
        ],
    )
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Utility selector: one draw per decision over the eligible children, picked in proportion to their scores; a
/// zero score is never picked.
fn utility_draws_once_in_proportion_to_the_scores() {
    let tree = Tree::build(three_way()).unwrap();
    let mut counts = [0_u32; 4];

    for draws in 0..3000 {
        let mut ctx = Ctx {
            score_a: 1,
            score_b: 3,
            score_c: 0,
            draft: Draft {
                draws,
                ..Draft::default()
            },
            ..Ctx::default()
        };

        assert_eq!(tick(&tree, &mut ctx, &mut NoTrace), Status::Success);
        assert_eq!(ctx.draft.draws, draws + 1, "exactly one draw");
        counts[usize::from(ctx.marks()[0])] += 1;
    }
    assert_eq!(counts[3], 0, "a zero score is never picked");
    // a: about 750, b: about 2250.
    assert!((650..850).contains(&counts[1]), "{counts:?}");
    assert!((2150..2350).contains(&counts[2]), "{counts:?}");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Utility selector: a picked child that fails falls back to the others in score order, each from the draft after
/// the draw; no eligible child fails without a draw.
fn utility_falls_back_in_score_order() {
    let tree = Tree::build(utility(
        "pick",
        vec![
            scored(score_a, action("fails", draws_then_fails)),
            scored(score_b, action("b", b)),
            scored(score_c, action("c", c)),
        ],
    ))
    .unwrap();

    for draws in 0..64 {
        let mut ctx = Ctx {
            score_a: 1000,
            score_b: 1,
            score_c: 2,
            draft: Draft {
                draws,
                ..Draft::default()
            },
            ..Ctx::default()
        };

        assert_eq!(tick(&tree, &mut ctx, &mut NoTrace), Status::Success);
        // When `a` was drawn it failed and `c` (score 2) comes before `b` (score 1).
        assert!(
            ctx.marks() == [3] || ctx.marks() == [2],
            "{:?}",
            ctx.marks()
        );
        assert_eq!(
            ctx.draft.draws,
            draws + 1,
            "the failed child's draw is undone"
        );
    }
    let mut ctx = Ctx::default();

    assert_eq!(tick(&tree, &mut ctx, &mut NoTrace), Status::Failure);
    assert_eq!(ctx.draft.draws, 0, "nothing eligible: no draw");
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Inverter swaps success and failure and passes running through.
fn inverter_swaps_success_and_failure() {
    let mut ctx = Ctx::default();

    assert_eq!(
        decide(inverter("not", condition("flag", flag_set)), &mut ctx),
        Status::Success
    );
    assert_eq!(
        decide(inverter("not", action("a", a)), &mut ctx),
        Status::Failure
    );
    assert_eq!(
        decide(inverter("not", action("runs", runs)), &mut Ctx::default()),
        Status::Running
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Guard runs its child only when its predicate holds.
fn guard_gates_its_child() {
    let mut ctx = Ctx::default();

    assert_eq!(
        decide(guard("if flag", flag_set, action("a", a)), &mut ctx),
        Status::Failure
    );
    assert_eq!(ctx.marks().len(), 0, "the guarded child did not run");
    ctx.flag = true;
    assert_eq!(
        decide(guard("if flag", flag_set, action("a", a)), &mut ctx),
        Status::Success
    );
    assert_eq!(ctx.marks(), [1]);
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Succeeder succeeds whatever its child returns but running, and undoes a failed child's draft.
fn succeeder_hides_failure() {
    let mut ctx = Ctx::default();

    assert_eq!(
        decide(succeeder("ok", action("fails", draws_then_fails)), &mut ctx),
        Status::Success
    );
    assert_eq!(ctx.draft, Draft::default());
    assert_eq!(
        decide(succeeder("ok", action("runs", runs)), &mut ctx),
        Status::Running
    );
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Chance: one draw; the child runs with the given probability; 0 never and 1000 always.
fn chance_runs_its_child_with_its_probability() {
    let tree = Tree::build(chance("quarter", 250, action("a", a))).unwrap();
    let mut ran = 0;

    for draws in 0..4000 {
        let mut ctx = Ctx {
            draft: Draft {
                draws,
                ..Draft::default()
            },
            ..Ctx::default()
        };

        if tick(&tree, &mut ctx, &mut NoTrace) == Status::Success {
            ran += 1;
            assert_eq!(ctx.draft.draws, draws + 1);
        } else {
            assert_eq!(ctx.draft.draws, draws, "a failed tree undoes its draw");
        }
    }
    assert!((900..1100).contains(&ran), "{ran}");
    assert_eq!(
        decide(chance("never", 0, action("a", a)), &mut Ctx::default()),
        Status::Failure
    );
    assert_eq!(
        decide(chance("always", 1000, action("a", a)), &mut Ctx::default()),
        Status::Success
    );
}

/// A tree with every node kind.
fn every_kind() -> Spec<Test> {
    selector(
        "root",
        vec![
            sequence(
                "seq",
                vec![
                    condition("flag", flag_set),
                    guard("guard", yes, action("a", a)),
                ],
            ),
            inverter("not", action("b", b)),
            chance("coin", 500, action("c", c)),
            three_way(),
            succeeder("succeed", action("fails", draws_then_fails)),
        ],
    )
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Stateless and reactive: the same draft and context give the same result every time; ticking allocates nothing.
fn ticking_is_repeatable_and_allocates_nothing() {
    let tree = Tree::build(every_kind()).unwrap();
    let start = Ctx {
        score_a: 2,
        score_b: 5,
        score_c: 1,
        ..Ctx::default()
    };
    let mut first = Ctx { ..start };
    let status = tick(&tree, &mut first, &mut NoTrace);

    for _ in 0..10 {
        let mut again = Ctx { ..start };
        let mut result = None;
        let info = allocation_counter::measure(|| {
            result = Some(tick(&tree, &mut again, &mut NoTrace));
        });

        assert_eq!(info.count_total, 0, "a tick allocates nothing");
        assert_eq!(result, Some(status));
        assert_eq!(again.draft, first.draft);
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// A trace records the path, statuses and draws and changes nothing: the traced decision equals the untraced one.
fn tracing_changes_no_outcome() {
    let tree = Tree::build(every_kind()).unwrap();

    for draws in 0..50 {
        let start = Ctx {
            score_a: 2,
            score_b: 5,
            score_c: 1,
            draft: Draft {
                draws,
                ..Draft::default()
            },
            ..Ctx::default()
        };
        let mut plain = Ctx { ..start };
        let mut traced = Ctx { ..start };
        let mut buffer = TraceBuffer::<64>::default();
        let plain_status = tick(&tree, &mut plain, &mut NoTrace);
        let traced_status = tick(&tree, &mut traced, &mut buffer);

        assert_eq!(plain_status, traced_status);
        assert_eq!(plain.draft, traced.draft);
        let root = tree.find("root").unwrap();

        assert_eq!(buffer.events().first(), Some(&TraceEvent::Enter(root)));
        assert_eq!(
            buffer.events().last(),
            Some(&TraceEvent::Exit(root, traced_status))
        );
        assert!(
            buffer
                .events()
                .iter()
                .any(|event| matches!(event, TraceEvent::Draw(..)))
        );
    }
}

#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
/// Node ids are the post-order positions, so they are stable for a given spec; empty composites are refused.
fn build_assigns_stable_ids_and_refuses_empty_composites() {
    let tree = Tree::build(every_kind()).unwrap();
    let again = Tree::build(every_kind()).unwrap();

    assert_eq!(tree.len(), again.len());
    for id in 0..u16::try_from(tree.len()).unwrap() {
        assert_eq!(tree.name(id), again.name(id));
    }
    assert_eq!(tree.find("flag"), Some(0));
    assert_eq!(tree.name(u16::try_from(tree.len() - 1).unwrap()), "root");
    assert_eq!(
        Tree::<Test>::build(selector("empty", vec![])).unwrap_err(),
        BuildError::Empty("empty")
    );
    let wide = utility(
        "wide",
        (0..17).map(|_| scored(score_a, action("a", a))).collect(),
    );

    assert_eq!(
        Tree::build(wide).unwrap_err(),
        BuildError::TooManyUtilityChildren("wide")
    );
}
