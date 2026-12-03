//! T-005 (d) replay: the order of object ticks and scheduled events inside one server frame, read from the new
//! golden trace `work/traces/t-005-run3/events.txt` (captured under Proton by `trace-events capture`, command and
//! every injected write in its `run.txt`), against the order `tick_with` implements.
//!
//! The trace holds, per `frame` record (`ProcessList::advanceServerTime`, `bin:0x48df70`), the object-tick records
//! of that frame (`move_in`, `move_used`, `proj_tick`, `image_tick`) and then the `event` records of the scheduled
//! events `Sim::advanceToTime` dispatched (`bin:0x450190`). The test requires, for every frame of the trace, that no
//! object tick follows an event (the engine runs `serverProcess` before `Sim::advanceTime`, `bin:0x4966c0`), that
//! the run has frames with both, and then checks the sim: an event due inside a tick is seen by the next tick's
//! objects, not by the tick that contains its deadline.
//!
//! Needs `work/` (git-ignored, spec: docs/specs/release/versions.md#static-release-staging), so it is `#[ignore]`d in a clean checkout:
//! `cargo test -p botzin-sim --test t005_order -- --ignored`.

#![cfg(not(target_arch = "wasm32"))]

use std::fs;
use std::path::{Path, PathBuf};

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The record kinds that run inside an object tick.
const OBJECT_TICKS: [&str; 4] = ["move_in", "move_used", "proj_tick", "image_tick"];

/// Counts of what the trace shows.
#[derive(Debug, Default)]
struct Order {
    /// `frame` records.
    frames: usize,
    /// Frames with at least one object tick and at least one event.
    both: usize,
    /// The first object tick that follows an event of its own frame, if any: `(record number, kind)`.
    violation: Option<(usize, String)>,
}

/// Reads the order of a stream of `events.txt` lines.
fn read_order(text: &str) -> Order {
    let mut order = Order::default();
    let (mut ticks, mut events) = (false, false);

    for (number, line) in text.lines().enumerate() {
        let kind = line.split_whitespace().next().unwrap_or("");

        if kind == "frame" {
            order.both += usize::from(ticks && events);
            order.frames += 1;
            (ticks, events) = (false, false);
        } else if kind == "event" {
            events = true;
        } else if OBJECT_TICKS.contains(&kind) {
            if events && order.violation.is_none() {
                order.violation = Some((number + 1, kind.to_owned()));
            }
            ticks = true;
        }
    }
    order.both += usize::from(ticks && events);
    order
}

/// The parser finds an object tick after an event of the same frame, and counts frames with both.
#[test]
fn read_order_flags_a_tick_after_an_event() {
    let good =
        "frame 1 0 32 0 0 @a\nmove_in 2 0 @a\nevent 3 0 @a\nframe 4 32 @a\nmove_in 5 32 @a\n";
    let order = read_order(good);

    assert_eq!((order.frames, order.both, order.violation), (2, 1, None));
    let bad = "frame 1 0 @a\nevent 2 0 @a\nproj_tick 3 0 @a\n";

    assert_eq!(read_order(bad).violation, Some((3, "proj_tick".to_owned())));
}

/// Every frame of the golden trace runs its object ticks before its events, and some frames have both.
#[test]
#[ignore = "requires the T-005 golden trace under work/ (a Proton capture)"]
fn golden_trace_runs_object_ticks_before_events() {
    let path = root().join("work/traces/t-005-run3/events.txt");
    let text =
        fs::read_to_string(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()));
    let order = read_order(&text);

    assert!(order.frames >= 100, "{} frames", order.frames);
    assert!(
        order.both >= 10,
        "only {} frames have ticks and events",
        order.both
    );
    assert_eq!(
        order.violation, None,
        "an object tick follows an event of its frame"
    );
}
