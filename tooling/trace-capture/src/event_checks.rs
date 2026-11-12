//! The `events` check of `verify` (T-005): what a run's `events.txt` must show, from the goals of a scenario file.
//!
//! Each check is derived from the decompiled engine and tests that the original behaves as the code says; none reads a
//! value the worker wrote. A goal that needs a situation (a held key while locked, a tie of equal-time events, a bot
//! that runs out of ammunition) fails when the run never produced it, so a check cannot pass vacuously. Findings that
//! the checks measured (observed timeouts, tick counts, queue ties) are returned as `finding` lines.
//!
//! The derivations, with their evidence (`docs/tasks/open/T-005-observe-gameplay.md`, Phase 1):
//!
//! - **Filter.** `Player::processTick` (`bin:0x4b0120`) with `disableMove` (`+0x830`, tested at `bin:0x4b01ec`) copies
//!   the move, zeroes `x y z` (`0x4b0200..0x4b0208`) and the six triggers (`0x4b020c..0x4b0218`), keeps the rest, and
//!   every path then reaches `0x4b022c`, where `move_used` is read. `ShapeBase::processTick` (`0x4cd830`, the image
//!   advance) is called at `0x4b0318` and `Player::updateMove` at `0x4b0631`, after it.
//! - **Frame.** `ProcessList::advanceServerTime` (`0x48df70`): `target = (lastTime + delta) & !31` (`0x48dfff`), one
//!   `advanceObjects` per 32 ms from `lastTick` (`0x48e01b`), then `Sim::advanceTime` pops the events due
//!   (`bin:0x4966c0` order).
//! - **Process-list order.** `GameBase::onAdd` (`bin:0x486020`, server branch `0x48605f push 0x93c5b8; call 0x402973`
//!   -> `plLinkBefore(head)` `bin:0x485bc0`) appends a new object at the tail; `GameBase::processAfter` (`bin:0x4860a0`)
//!   sets `+0x264` and the server dirty byte `0x93c835`; `ProcessList::orderList` (`bin:0x48dbd0`, run when that byte is
//!   set, `0x48dfdd`; tags `+0x26c`/`+0x258`, after-object `+0x264`) is the stock reverse topological sort
//!   (`vendor/tge14/.../game/gameProcess.cc:34-70`, `plJoin` `bin:0x485c00`), and `advanceObjects` (`bin:0x48dd60`) walks
//!   the list from the front, relinking each object before the head after its tick (`0x48de1c..0x48de29`), calling a
//!   controlled player's `processTick` once per pending move (`0x48de62..0x48de88`, stride `0x44`) and any other object
//!   once (`0x48de9c..0x48deb1`). `processAfter` is called from `bin:0x479f49`, `0x47b2f6` (the stock camera orbit
//!   pattern, `camera.cc:390,559`; `HYPOTHESIS` that they are `Camera`'s), `0x4b327c`, `0x4c26b4`, `0x4c26df`, `0x4c64c8`
//!   and `0x4f5d96`; the scripts point every client's camera at the shot 800 ms after launch (`weapon.cs:165` ->
//!   `game.cs:1059` -> `:856`), so a projectile can be pulled ahead of the bots. `projectile_order` therefore records the
//!   list and the calls and checks the observed tick order against the model, instead of assuming "bots first".
//! - **Remote command.** `RemoteCommandEvent::process` (`bin:0x516780`) calls `Con::execute` at `bin:0x5168fe` for the
//!   server branch (`serverCmd<Name>` in `0x945170`, connection id from `[ebp+0xc0]`, control object `[ebp+0x348]`,
//!   `0x48de3c`); the script handler, and so `mountImage`, runs between `bin:0x5168fe` and `bin:0x516903`.
//! - **Queue.** `Sim::postEvent` (`0x450020`) inserts before the first queued event whose time is `>=` the new time
//!   (`0x450063 cmp; jae`), so ties pop last-posted-first; `Sim::advanceToTime` (`0x450190`) pops from the head.
//! - **Clock.** The `tick` column is the raw server `lastTick` (see [`crate::events`]), the same value for every object
//!   tick of one engine tick. `frame_order` requires the distinct `move_in` ticks of a frame to be exactly
//!   `last_tick, last_tick + 32, ...` as often as the frame arithmetic says.
//! - **Timeout.** `updateImageState` (`0x4d51f0`) does `delay = f32(delay - dt)` and fires the timeout transition when
//!   the result is `<= 0` (`0x4d5217..0x4d5329`), `dt = 0.032f`; `setImageState` (`0x4d49f0`) sets the new state's
//!   delay without a decrement.

use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};
use std::hash::BuildHasher;

use crate::events::{Ev, EventGoals, Move, Row, parse_rows};
use crate::trace::{Rec, word_text};
use crate::verify::{Outcome, all};

/// Citation prefix of the script lines of the client's equip command (`script:base/client/inventory.cs:3`).
const EQUIP_CITE: &str = "script:base/client/inventory.cs:";

/// The script function the server runs for the client's equip command (`script:base/server/game.cs:1184`).
const EQUIP_COMMAND: &str = "serverCmdEquipItem";

/// Ticks are 32 ms (`bin:0x48e01b`).
const TICK_MS: u64 = 32;

/// Upper bound on the ticks of one modelled timeout.
const MODEL_LIMIT: u32 = 100_000;

/// Runs the `events` check: parses `events.txt`, links its actions to `run.txt`, then each goal that is set.
///
/// # Errors
///
/// Returns the message naming the record (its order number), the bot or the delay that broke a check.
pub fn check(
    goals: &EventGoals,
    run: &[Rec],
    events: &[Rec],
    scripts: &Scripts<'_>,
    findings: &mut Vec<String>,
) -> Outcome {
    let rows = parse_rows(events)?;
    actions_match_run(&rows, run)?;
    if goals.bots_min > 0 {
        bots_min(&rows, goals.bots_min)?;
    }
    if let Some(expect) = goals.mounted_at_first_tick {
        mounted_at_first_tick(&rows, expect, findings)?;
    }
    if goals.equip_mounts {
        equip_mounts(&rows, findings)?;
    }
    if let Some(script) = &goals.image_state_names {
        state_names(&rows, script, scripts, findings)?;
    }
    if goals.locked_trigger_ignored {
        locked_trigger_ignored(&rows, findings)?;
    }
    ammo(&rows, goals, findings)?;
    frames(&rows, goals, findings)?;
    if goals.tick_order {
        tick_order(&rows)?;
    }
    if goals.projectile_order {
        projectile_order(&rows, findings)?;
    }
    if goals.event_lifo {
        event_lifo(&rows, findings)?;
    }
    if !goals.image_timeouts.is_empty() {
        image_timeouts(&rows, &goals.image_timeouts, findings)?;
    }
    Ok(())
}

/// Reads a script of the original by its path under the decompiled scripts, for the checks that compare with it.
pub type Scripts<'a> = dyn Fn(&str) -> Result<String, String> + 'a;

/// The bots that have a `move_in`, in the order they first appear.
fn bots(rows: &[Row]) -> Vec<u32> {
    let mut seen = Vec::new();
    for row in rows {
        if let Ev::MoveIn { bot, .. } = &row.ev
            && !seen.contains(bot)
        {
            seen.push(*bot);
        }
    }
    seen
}

/// The message prefix naming a record.
fn at(row: &Row) -> String {
    format!("events record {} ({})", row.order, row.ev.kind())
}

/// An `action` must be one of the `write`s of `run.txt`, at the same tick, with a matching `effect` and citation.
fn actions_match_run(rows: &[Row], run: &[Rec]) -> Outcome {
    let writes = all(run, "write");
    let effects = all(run, "effect");
    for row in rows {
        let Ev::Action { index, bot, call } = &row.ev else {
            continue;
        };
        let write = usize::try_from(*index)
            .ok()
            .and_then(|number| number.checked_sub(1))
            .and_then(|slot| writes.get(slot))
            .ok_or_else(|| format!("{}: run.txt has no write {index}", at(row)))?;
        let tick = write.vals.get(2).and_then(|tick| tick.parse::<u64>().ok());
        if tick != Some(row.tick) {
            return Err(format!(
                "{}: write {index} ran at tick {tick:?}, the action says {}",
                at(row),
                row.tick
            ));
        }
        let linked = effects.iter().any(|effect| {
            effect
                .vals
                .first()
                .is_some_and(|first| *first == index.to_string())
                && effect.word(1).ok() == Some(*bot)
                && effect.vals.get(2) == Some(call)
                && effect.cite == row.cite
        });
        if !linked {
            return Err(format!(
                "{}: run.txt has no effect of write {index} for bot {} calling {call} cited {}",
                at(row),
                word_text(*bot),
                row.cite
            ));
        }
    }
    Ok(())
}

/// At least `n` distinct bots were ticked.
fn bots_min(rows: &[Row], n: usize) -> Outcome {
    let found = bots(rows).len();
    if found < n {
        return Err(format!(
            "only {found} bot(s) have move_in records, need {n}"
        ));
    }
    Ok(())
}

/// (a) The image slots of each bot at its first tick: one `mount_state` per bot, empty or mounted as the goal says.
fn mounted_at_first_tick(rows: &[Row], expect: bool, findings: &mut Vec<String>) -> Outcome {
    let bots = bots(rows);
    if bots.is_empty() {
        return Err("mounted_at_first_tick: no move_in records, no bot was ticked".to_owned());
    }
    for bot in &bots {
        let first = rows
            .iter()
            .find(|row| matches!(&row.ev, Ev::MoveIn { bot: b, .. } if b == bot));
        let states: Vec<(&Row, [u32; 4])> = rows
            .iter()
            .filter_map(|row| match &row.ev {
                Ev::MountState { bot: b, slots } if b == bot => Some((row, *slots)),
                _ => None,
            })
            .collect();
        let (Some(first), [(row, slots)]) = (first, states.as_slice()) else {
            return Err(format!(
                "bot {}: expected exactly one mount_state, found {}",
                word_text(*bot),
                states.len()
            ));
        };
        if row.tick != first.tick || row.order < first.order {
            return Err(format!(
                "{}: bot {} mount_state must be read at its first tick ({}) after its first move_in",
                at(row),
                word_text(*bot),
                first.tick
            ));
        }
        let mounted = slots.first().is_some_and(|slot| *slot != 0);
        let empty = slots.iter().all(|slot| *slot == 0);
        let ok = if expect { mounted } else { empty };
        if !ok {
            return Err(format!(
                "{}: bot {} slots at its first tick are {}, the scenario says mounted_at_first_tick {}",
                at(row),
                word_text(*bot),
                slots.map(word_text).join(" "),
                if expect { "yes" } else { "no" }
            ));
        }
    }
    findings.push(format!(
        "mounted at first tick: {} for {} bot(s)",
        if expect {
            "yes"
        } else {
            "no (every slot empty)"
        },
        bots.len()
    ));
    Ok(())
}

/// The bot of an `action` row that is the client's equip command.
fn equip_bot(row: &Row) -> Option<u32> {
    match &row.ev {
        Ev::Action { bot, .. } if row.cite.starts_with(EQUIP_CITE) => Some(*bot),
        _ => None,
    }
}

/// The tick of the first lock-to-unlock edge of `bot`: the first `move_in` with `disableMove` off after one with it on.
fn first_unlock_edge(rows: &[Row], bot: u32) -> Option<&Row> {
    let mut locked = false;
    for row in rows {
        if let Ev::MoveIn {
            bot: b, disable, ..
        } = &row.ev
            && *b == bot
        {
            if locked && !*disable {
                return Some(row);
            }
            locked |= *disable;
        }
    }
    None
}

/// One server dispatch of a remote command: `command_in` to `command_out`.
struct Dispatch<'a> {
    /// Order of the `command_in`.
    start: &'a Row,
    /// Order of the `command_out`.
    end: u64,
    /// The script function name.
    name: &'a str,
    /// The connection's control object.
    control: u32,
}

/// Pairs each `command_in` with its `command_out` (same name and connection, no nesting, none left open).
fn dispatches(rows: &[Row]) -> Result<Vec<Dispatch<'_>>, String> {
    let mut open: Option<(&Row, &str, u32, u32)> = None;
    let mut found = Vec::new();
    for row in rows {
        match &row.ev {
            Ev::CommandIn {
                name,
                conn,
                control,
            } => {
                if let Some((first, ..)) = open {
                    return Err(format!(
                        "{}: a remote command starts inside the one of order {}",
                        at(row),
                        first.order
                    ));
                }
                open = Some((row, name, *conn, *control));
            }
            Ev::CommandOut { name, conn } => {
                let Some((start, open_name, open_conn, control)) = open.take() else {
                    return Err(format!("{}: command_out without a command_in", at(row)));
                };
                if open_name != name || open_conn != *conn {
                    return Err(format!(
                        "{}: command_out {name} (connection {}) does not close command_in {open_name} (connection {})",
                        at(row),
                        word_text(*conn),
                        word_text(open_conn)
                    ));
                }
                found.push(Dispatch {
                    start,
                    end: row.order,
                    name: open_name,
                    control,
                });
            }
            _ => {}
        }
    }
    if let Some((row, ..)) = open {
        return Err(format!("{}: the dispatch never returns", at(row)));
    }
    Ok(found)
}

/// (a) Every bot has its own equip action, after its first unlock edge. Every `serverCmdEquipItem` dispatch follows an
/// unused equip action of the bot the connection controls, every equip action is dispatched, and every slot-0 `mount_call`
/// lies between the entry and the return of such a dispatch for its bot (a causal bracket: `serverCmdEquipItem` reaches
/// `mountImage` synchronously, `script:base/server/game.cs:1190`, `player.cs:1436`, `inventory.cs:53`, `weapon.cs:53`),
/// then reaches `Ready`.
///
/// The scripts mount only from `Weapon::onUse` (`script:base/server/weapon.cs:53`; no other script calls `mountImage`),
/// so a mount outside the bracket is a path the scripts do not have.
fn equip_mounts(rows: &[Row], findings: &mut Vec<String>) -> Outcome {
    let bots = bots(rows);
    for bot in &bots {
        let first = rows
            .iter()
            .find(|row| equip_bot(row) == Some(*bot))
            .ok_or_else(|| {
                format!(
                    "equip_mounts: bot {} has no equip action (every bot is equipped by its own command)",
                    word_text(*bot)
                )
            })?;
        let edge = first_unlock_edge(rows, *bot).ok_or_else(|| {
            format!(
                "equip_mounts: bot {} has no lock-to-unlock edge, so its equip cannot follow one",
                word_text(*bot)
            )
        })?;
        if first.order < edge.order {
            return Err(format!(
                "{}: bot {} is equipped before its first unlock edge (order {})",
                at(first),
                word_text(*bot),
                edge.order
            ));
        }
    }
    let brackets = dispatches(rows)?;
    let equips: Vec<&Dispatch<'_>> = brackets
        .iter()
        .filter(|dispatch| dispatch.name == EQUIP_COMMAND)
        .collect();
    let mut unused: Vec<(u64, u32)> = Vec::new();
    let mut remaining = equips.iter().peekable();
    for row in rows {
        if let Some(bot) = equip_bot(row) {
            unused.push((row.order, bot));
        }
        while let Some(dispatch) = remaining.next_if(|dispatch| dispatch.start.order == row.order) {
            let Some(index) = unused.iter().position(|(_, bot)| *bot == dispatch.control) else {
                return Err(format!(
                    "{}: {EQUIP_COMMAND} for control object {} with no unused equip action of that bot before it",
                    at(dispatch.start),
                    word_text(dispatch.control)
                ));
            };
            let _ = unused.remove(index);
        }
    }
    if let Some((order, bot)) = unused.first() {
        return Err(format!(
            "equip_mounts: the equip action of order {order} (bot {}) was never dispatched as {EQUIP_COMMAND}",
            word_text(*bot)
        ));
    }
    for row in rows {
        let Ev::MountCall { bot, slot: 0, .. } = &row.ev else {
            continue;
        };
        let inside = equips.iter().any(|dispatch| {
            dispatch.control == *bot && dispatch.start.order < row.order && row.order < dispatch.end
        });
        if !inside {
            return Err(format!(
                "{}: bot {} mounts slot 0 outside every {EQUIP_COMMAND} dispatch that controls it: a mount the equip command did not cause",
                at(row),
                word_text(*bot)
            ));
        }
    }
    for bot in &bots {
        let Some(mount) = rows
            .iter()
            .find(|row| matches!(&row.ev, Ev::MountCall { bot: b, slot: 0, .. } if b == bot))
        else {
            return Err(format!(
                "equip_mounts: bot {} was equipped but no slot-0 mount_call follows",
                word_text(*bot)
            ));
        };
        let ready = rows.iter().any(|row| {
            row.order > mount.order
                && matches!(&row.ev, Ev::ImageState { bot: b, slot: 0, new, .. } if b == bot && new == "Ready")
        });
        if !ready {
            return Err(format!(
                "{}: bot {} never reaches Ready on slot 0 after the mount",
                at(mount),
                word_text(*bot)
            ));
        }
    }
    findings.push(format!(
        "equip mounts: {} bot(s), each equipped after its first unlock edge, {} {EQUIP_COMMAND} dispatch(es) each from an equip action, every slot-0 mount inside its bot's dispatch, then Ready",
        bots.len(),
        equips.len()
    ));
    Ok(())
}

/// True when `mv` has any trigger down.
fn trigger_down(mv: &Move) -> bool {
    mv.triggers.iter().any(|trigger| *trigger)
}

/// What the `disableMove` filter makes of `input` (`bin:0x4b01ec..0x4b0221`): axes and triggers cleared.
fn filtered(input: Move) -> Move {
    Move {
        axes: [0; 3],
        triggers: [false; 6],
        ..input
    }
}

/// Checks one `move_used` against its `move_in`.
fn used_matches(row: &Row, disable: bool, input: Option<Move>, used: Option<Move>) -> Outcome {
    let name = at(row);
    match (input, used) {
        (Some(_), None) => Err(format!(
            "{name}: the tick has no move although it was given one"
        )),
        (None, Some(used)) if disable && (used.axes != [0; 3] || trigger_down(&used)) => Err(
            format!("{name}: disable_move=1 but the AI move keeps axes or triggers"),
        ),
        (Some(input), Some(used)) => {
            let want = if disable { filtered(input) } else { input };
            if used == want {
                return Ok(());
            }
            let what = if used.axes != want.axes {
                "axes"
            } else if used.triggers != want.triggers {
                "triggers"
            } else {
                "angles or flags"
            };
            Err(format!(
                "{name}: disable_move={}: the used {what} differ from the {} move (input triggers {:?}, used triggers {:?})",
                u8::from(disable),
                if disable { "filtered" } else { "unchanged" },
                input.triggers,
                used.triggers
            ))
        }
        _ => Ok(()),
    }
}

/// (c) The `disableMove` filter holds in every tick; a key was held while locked with the weapon in `Ready` (a locked
/// `Power` attempt); `Power` was entered at least once unlocked (so the state decode and the press work); and no `Power`
/// is entered two locked ticks in a row (the triggers of ticks `t - 1` and `t` are both cleared).
fn locked_trigger_ignored(rows: &[Row], findings: &mut Vec<String>) -> Outcome {
    let mut last_in: HashMap<u32, (u64, bool, Option<Move>)> = HashMap::new();
    let mut disabled: HashMap<(u32, u64), bool> = HashMap::new();
    let mut state: HashMap<u32, &str> = HashMap::new();
    let (mut locked, mut held, mut attempts, mut powers) = (0_usize, 0_usize, 0_usize, 0_usize);
    for row in rows {
        match &row.ev {
            Ev::MoveIn { bot, disable, mv } => {
                let _ = last_in.insert(*bot, (row.tick, *disable, *mv));
                let _ = disabled.insert((*bot, row.tick), *disable);
                let down = mv.as_ref().is_some_and(trigger_down);
                locked += usize::from(*disable);
                held += usize::from(*disable && down);
                attempts += usize::from(
                    *disable && down && state.get(bot).is_some_and(|name| *name == "Ready"),
                );
            }
            Ev::MoveUsed { bot, mv } => {
                let Some((tick, disable, input)) = last_in.get(bot).copied() else {
                    return Err(format!(
                        "{}: no move_in of bot {} before it",
                        at(row),
                        word_text(*bot)
                    ));
                };
                if tick != row.tick {
                    return Err(format!(
                        "{}: the last move_in of bot {} is at tick {tick}",
                        at(row),
                        word_text(*bot)
                    ));
                }
                used_matches(row, disable, input, *mv)?;
            }
            Ev::ImageState {
                bot, slot: 0, new, ..
            } => {
                let _ = state.insert(*bot, new.as_str());
                if new == "Power" {
                    powers += 1;
                    let locked_at = |tick: u64| disabled.get(&(*bot, tick)).copied() == Some(true);
                    if row.tick >= TICK_MS && locked_at(row.tick) && locked_at(row.tick - TICK_MS) {
                        return Err(format!(
                            "{}: bot {} enters Power at tick {} while locked at ticks {} and {}",
                            at(row),
                            word_text(*bot),
                            row.tick,
                            row.tick - TICK_MS,
                            row.tick
                        ));
                    }
                }
            }
            _ => {}
        }
    }
    if held == 0 {
        return Err(format!(
            "locked_trigger_ignored: no move_in with disable_move=1 and a trigger down ({locked} locked move_in records): the key was never held while locked"
        ));
    }
    if attempts == 0 {
        return Err(
            "locked_trigger_ignored: no locked Power attempt: no move_in with disable_move=1 and a trigger down while slot 0 was in Ready, so the filter was never tested against a weapon that could start charging"
                .to_owned(),
        );
    }
    if powers == 0 {
        return Err(
            "locked_trigger_ignored: no image_state to Power in the whole run: the unlocked press, or the state-name decode, is not shown"
                .to_owned(),
        );
    }
    findings.push(format!(
        "locked trigger: {held} of {locked} locked move_in records had a trigger down, {attempts} while Ready; {powers} Power entries, none two locked ticks in a row; every move_used had axes and triggers cleared and angles kept"
    ));
    Ok(())
}

/// Counts the lock-to-unlock edges (`disableMove` 1 then 0) of `bot` whose later `move_in` lies in `(from, to)`.
fn unlock_edges(rows: &[Row], bot: u32, from: u64, to: u64) -> usize {
    let mut previous: Option<bool> = None;
    let mut edges = 0;
    for row in rows {
        if let Ev::MoveIn {
            bot: b, disable, ..
        } = &row.ev
            && *b == bot
        {
            if previous == Some(true) && !*disable && row.order > from && row.order < to {
                edges += 1;
            }
            previous = Some(*disable);
        }
    }
    edges
}

/// (b) Shots before the first `DryFire`, the lock edges between them, and whether ammunition is ever set again.
fn ammo(rows: &[Row], goals: &EventGoals, findings: &mut Vec<String>) -> Outcome {
    let wants_dry = goals.shots_before_dry_fire > 0 || goals.turn_unlocks > 0;
    if !wants_dry && goals.refill.is_none() {
        return Ok(());
    }
    let mut dry: Vec<(u32, &Row)> = Vec::new();
    for row in rows {
        if let Ev::ImageState {
            bot, slot: 0, new, ..
        } = &row.ev
            && new == "DryFire"
            && !dry.iter().any(|(b, _)| b == bot)
        {
            dry.push((*bot, row));
        }
    }
    if wants_dry && dry.is_empty() {
        return Err("ammo: no bot reached DryFire (a trigger down with no ammunition)".to_owned());
    }
    for (bot, row) in &dry {
        let fires: Vec<&Row> = rows
            .iter()
            .filter(|r| {
                r.order < row.order && matches!(&r.ev, Ev::Fire { shooter } if shooter == bot)
            })
            .collect();
        if goals.shots_before_dry_fire > 0 && fires.len() != goals.shots_before_dry_fire {
            return Err(format!(
                "{}: bot {} fired {} time(s) before its first DryFire, the scenario says {}",
                at(row),
                word_text(*bot),
                fires.len(),
                goals.shots_before_dry_fire
            ));
        }
        let first = fires.first().map_or(row.order, |fire| fire.order);
        let edges = unlock_edges(rows, *bot, first, row.order);
        if edges < goals.turn_unlocks {
            return Err(format!(
                "{}: bot {} saw {edges} lock-to-unlock edge(s) between its first fire and DryFire, need {}",
                at(row),
                word_text(*bot),
                goals.turn_unlocks
            ));
        }
        findings.push(format!(
            "ammo: bot {} fired {} time(s), then DryFire at order {} after {edges} unlock edge(s)",
            word_text(*bot),
            fires.len(),
            row.order
        ));
    }
    if let Some(expect) = goals.refill {
        refill(rows, &dry, expect, findings)?;
    }
    Ok(())
}

/// (b) Whether `setImageAmmo(slot, 1)` follows `setImageAmmo(slot, 0)` of the same bot, and no shot follows `DryFire`.
fn refill(rows: &[Row], dry: &[(u32, &Row)], expect: bool, findings: &mut Vec<String>) -> Outcome {
    let mut emptied: BTreeSet<(u32, u8)> = BTreeSet::new();
    let mut refilled: Option<&Row> = None;
    for row in rows {
        let Ev::SetImageAmmo { bot, slot, value } = &row.ev else {
            continue;
        };
        if !*value {
            let _ = emptied.insert((*bot, *slot));
        } else if emptied.remove(&(*bot, *slot)) && refilled.is_none() {
            refilled = Some(row);
        }
    }
    let ran_dry = refilled.is_some() || !emptied.is_empty();
    if !ran_dry {
        return Err("refill: no set_image_ammo 0: no bot ran out of ammunition".to_owned());
    }
    match (expect, refilled) {
        (false, Some(row)) => {
            return Err(format!(
                "{}: ammunition set again after it reached 0, the scenario says refill no",
                at(row)
            ));
        }
        (true, None) => {
            return Err(
                "refill: ammunition was never set again after 0, the scenario says refill yes"
                    .to_owned(),
            );
        }
        _ => {}
    }
    if !expect {
        for (bot, row) in dry {
            if let Some(shot) = rows.iter().find(|r| {
                r.order > row.order && matches!(&r.ev, Ev::Fire { shooter } if shooter == bot)
            }) {
                return Err(format!(
                    "{}: bot {} fires after its DryFire although ammunition was never refilled",
                    at(shot),
                    word_text(*bot)
                ));
            }
        }
    }
    findings.push(format!(
        "refill: ammunition {} set again after 0",
        if refilled.is_some() {
            "was"
        } else {
            "was never"
        }
    ));
    Ok(())
}

/// True for the records that run inside an object tick: player and projectile ticks and the timed image advance.
fn object_tick(ev: &Ev) -> bool {
    match ev {
        Ev::MoveIn { .. } | Ev::MoveUsed { .. } | Ev::ProjTick { .. } => true,
        Ev::ImageTick { dt, .. } => f32::from_bits(*dt) > 0.0,
        _ => false,
    }
}

/// One server frame while walking the stream.
struct Segment {
    /// Order of the `frame` record.
    order: u64,
    /// Milliseconds advanced.
    delta: u64,
    /// The last tick time.
    last_tick: u64,
    /// The last frame time.
    last_time: u64,
    /// An `event` was seen in this frame.
    has_event: bool,
    /// An object tick was seen in this frame.
    has_tick: bool,
    /// Distinct ticks that had a `move_in`.
    ticks: BTreeSet<u64>,
}

impl Segment {
    /// Ticks the frame arithmetic gives: `((last_time + delta) & !31 - last_tick) / 32` (`bin:0x48dfff..0x48e006`).
    fn expected(&self) -> Result<u64, String> {
        let target = self.last_time.saturating_add(self.delta) & !(TICK_MS - 1);
        if !self.last_tick.is_multiple_of(TICK_MS) {
            return Err(format!(
                "frame at order {}: last_tick {} is not a multiple of {TICK_MS}",
                self.order, self.last_tick
            ));
        }
        target
            .checked_sub(self.last_tick)
            .map(|span| span / TICK_MS)
            .ok_or_else(|| {
                format!(
                    "frame at order {}: target tick {target} is below last_tick {}",
                    self.order, self.last_tick
                )
            })
    }
}

/// (d) The frame count, the order of ticks and events inside a frame, and the tick arithmetic of each frame.
fn frames(rows: &[Row], goals: &EventGoals, findings: &mut Vec<String>) -> Outcome {
    let count = rows
        .iter()
        .filter(|row| matches!(row.ev, Ev::Frame { .. }))
        .count();
    if count < goals.frames_min {
        return Err(format!(
            "only {count} frame record(s), need {}",
            goals.frames_min
        ));
    }
    if !goals.frame_order {
        return Ok(());
    }
    let mut current: Option<Segment> = None;
    let (mut ordered, mut most, mut seen_move) = (0_usize, 0_u64, false);
    for row in rows {
        match &row.ev {
            Ev::Frame {
                delta,
                last_tick,
                last_time,
            } => {
                if let Some(done) = current.take() {
                    let expected = done.expected()?;
                    let observed = u64::try_from(done.ticks.len()).unwrap_or(u64::MAX);
                    let want: BTreeSet<u64> = (0..expected)
                        .map(|index| done.last_tick + index * TICK_MS)
                        .collect();
                    if (seen_move || observed > 0) && done.ticks != want {
                        return Err(format!(
                            "frame at order {}: the arithmetic gives {expected} tick(s) from {}, the move_in ticks are {:?}",
                            done.order, done.last_tick, done.ticks
                        ));
                    }
                    if *last_tick != done.last_tick + expected * TICK_MS {
                        return Err(format!(
                            "{}: last_tick {last_tick} does not continue frame at order {} (last_tick {} + {expected} ticks)",
                            at(row),
                            done.order,
                            done.last_tick
                        ));
                    }
                    seen_move |= observed > 0;
                    most = most.max(expected);
                    ordered += usize::from(done.has_tick && done.has_event);
                }
                current = Some(Segment {
                    order: row.order,
                    delta: *delta,
                    last_tick: *last_tick,
                    last_time: *last_time,
                    has_event: false,
                    has_tick: false,
                    ticks: BTreeSet::new(),
                });
            }
            Ev::Event { .. } => {
                if let Some(frame) = current.as_mut() {
                    frame.has_event = true;
                }
            }
            ev if object_tick(ev) => {
                if let Some(frame) = current.as_mut() {
                    if frame.has_event {
                        return Err(format!(
                            "{}: an object tick after an event of the same frame (frame at order {}): the engine runs the ticks first",
                            at(row),
                            frame.order
                        ));
                    }
                    frame.has_tick = true;
                    if matches!(ev, Ev::MoveIn { .. }) {
                        let _ = frame.ticks.insert(row.tick);
                    }
                }
            }
            _ => {}
        }
    }
    if let Some(last) = current.as_ref() {
        ordered += usize::from(last.has_tick && last.has_event);
    }
    if ordered == 0 {
        return Err(
            "frame_order: no frame has both object ticks and events, so their order is not shown"
                .to_owned(),
        );
    }
    findings.push(format!(
        "frames: {count} frames, {ordered} with ticks then events, at most {most} tick(s) in one frame"
    ));
    Ok(())
}

/// (d) Inside a bot's tick: `move_in`, then `move_used`, then the timed image advance.
fn tick_order(rows: &[Row]) -> Outcome {
    let mut input: HashMap<u32, u64> = HashMap::new();
    let mut used: HashMap<u32, u64> = HashMap::new();
    for row in rows {
        match &row.ev {
            Ev::MoveIn { bot, .. } => {
                let _ = input.insert(*bot, row.tick);
            }
            Ev::MoveUsed { bot, .. } => {
                if input.get(bot) != Some(&row.tick) {
                    return Err(format!(
                        "{}: bot {} has no move_in of tick {} before its move_used",
                        at(row),
                        word_text(*bot),
                        row.tick
                    ));
                }
                let _ = used.insert(*bot, row.tick);
            }
            Ev::ImageTick { bot, dt, .. }
                if f32::from_bits(*dt) > 0.0 && used.get(bot) != Some(&row.tick) =>
            {
                return Err(format!(
                    "{}: the image advance of bot {} at tick {} came before that tick's move_used",
                    at(row),
                    word_text(*bot),
                    row.tick
                ));
            }
            _ => {}
        }
    }
    Ok(())
}

/// (d) Replays the queue with the stock insertion rule and requires every dispatch to be the head, with a tie seen.
fn event_lifo(rows: &[Row], findings: &mut Vec<String>) -> Outcome {
    let mut queue: Vec<(u32, u32)> = Vec::new();
    let mut ties: Vec<(u32, u32)> = Vec::new();
    let mut dispatched: BTreeSet<u32> = BTreeSet::new();
    let mut skipped: Vec<(u32, u32)> = Vec::new();
    let (mut matched, mut predated) = (0_usize, 0_usize);
    for row in rows {
        match &row.ev {
            Ev::EventPost { seq, time, .. } => {
                let at_index = queue
                    .iter()
                    .position(|(queued, _)| queued >= time)
                    .unwrap_or(queue.len());
                if let Some((queued, older)) = queue.get(at_index).copied()
                    && queued == *time
                {
                    ties.push((*seq, older));
                }
                queue.insert(at_index, (*time, *seq));
            }
            Ev::Event {
                seq, time, target, ..
            } => {
                if time > target {
                    return Err(format!(
                        "{}: seq {seq} is due at {time}, after the target {target}",
                        at(row)
                    ));
                }
                if let Some((ahead, later)) = skipped.iter().find(|(ahead, _)| ahead == seq) {
                    return Err(format!(
                        "{}: seq {ahead} was dispatched after seq {later} although it sorts first in the queue (equal times pop last-posted-first)",
                        at(row)
                    ));
                }
                let _ = dispatched.insert(*seq);
                match queue.iter().position(|(_, queued)| queued == seq) {
                    None => predated += 1,
                    Some(index) => {
                        for (_, ahead) in queue.iter().take(index) {
                            skipped.push((*ahead, *seq));
                        }
                        let _ = queue.remove(index);
                        matched += 1;
                    }
                }
            }
            _ => {}
        }
    }
    let injected = |seq: &u32| {
        rows.iter().any(|row| {
            matches!(&row.ev, Ev::EventPost { seq: s, .. } if s == seq)
                && rows.iter().any(|action| {
                    action.tick == row.tick
                        && action.order < row.order
                        && matches!(&action.ev, Ev::Action { call, .. } if call == "schedule")
                })
        })
    };
    let covered = ties
        .iter()
        .filter(|(newer, older)| {
            dispatched.contains(newer)
                && dispatched.contains(older)
                && injected(newer)
                && injected(older)
        })
        .count();
    if covered == 0 {
        return Err("event_lifo: no pair of equal-time events was posted by a declared `schedule` action (S7, listed in run.txt) and dispatched, so last-posted-first is not exercised".to_owned());
    }
    findings.push(format!(
        "event queue: {matched} dispatches follow the stock insertion order, {predated} events predate the capture, {covered} equal-time pair(s) popped last-posted-first"
    ));
    Ok(())
}

/// The stock `ProcessList::orderList` (`bin:0x48dbd0`, `gameProcess.cc:34-70`) over `list` (head to tail) with the
/// `processAfter` links in `after`: objects are taken from the front; one with an after-object pulls the chain of
/// untagged after-objects in front of itself, and the chain is appended whole.
#[must_use]
pub fn order_list<S: BuildHasher>(list: &[u32], after: &HashMap<u32, u32, S>) -> Vec<u32> {
    let mut source: VecDeque<u32> = list.iter().copied().collect();
    let mut tagged: HashSet<u32> = HashSet::new();
    let mut sorted = Vec::with_capacity(list.len());
    while let Some(first) = source.pop_front() {
        let _ = tagged.insert(first);
        let mut chain = VecDeque::from([first]);
        let mut current = first;
        while let Some(next) = after
            .get(&current)
            .copied()
            .filter(|next| *next != 0 && !tagged.contains(next) && source.contains(next))
        {
            let _ = tagged.insert(next);
            source.retain(|object| *object != next);
            chain.push_front(next);
            current = next;
        }
        sorted.extend(chain);
    }
    sorted
}

/// The model of the server process list while walking the stream.
struct ListModel {
    /// The list, head to tail.
    list: Vec<u32>,
    /// The `processAfter` links of objects in the list.
    after: HashMap<u32, u32>,
    /// A snapshot was read.
    started: bool,
}

impl ListModel {
    /// Removes `object` and clears the links that point at it.
    fn remove(&mut self, object: u32) {
        self.list.retain(|listed| *listed != object);
        let _ = self.after.remove(&object);
        self.after.retain(|_, target| *target != object);
    }

    /// The position of `object` in the list.
    fn position(&self, object: u32) -> Option<usize> {
        self.list.iter().position(|listed| *listed == object)
    }
}

/// The objects whose list order the check compares: bots, projectiles and every object named by a `processAfter` call.
fn tracked_objects(rows: &[Row]) -> HashSet<u32> {
    let mut tracked = HashSet::new();
    for row in rows {
        match &row.ev {
            Ev::MoveIn { bot, .. } => {
                let _ = tracked.insert(*bot);
            }
            Ev::ProjTick { object } => {
                let _ = tracked.insert(*object);
            }
            Ev::ProcessAfter { this, after } => {
                let _ = tracked.insert(*this);
                let _ = tracked.insert(*after);
            }
            _ => {}
        }
    }
    let _ = tracked.remove(&0);
    tracked
}

/// What an object-tick record is, for the situation check.
#[derive(Clone, Copy, Eq, PartialEq)]
enum Step {
    /// A projectile step.
    Projectile,
    /// The timed image advance of a bot.
    Image,
    /// Any other record of a bot's tick.
    Bot,
}

/// One object-tick record: `(tick, order, object, step)`.
type TickRow = (u64, u64, u32, Step);

/// The object of a record that runs inside an object tick.
fn ticking_object(ev: &Ev) -> Option<u32> {
    match ev {
        Ev::MoveIn { bot, .. } | Ev::MoveUsed { bot, .. } => Some(*bot),
        Ev::ImageTick { bot, dt, .. } if f32::from_bits(*dt) > 0.0 => Some(*bot),
        Ev::ProjTick { object } => Some(*object),
        _ => None,
    }
}

/// (d) The process list as the engine keeps and orders it.
///
/// - (i) After each recorded `orderList` the tracked objects are in the order the model gives: the previous list, plus
///   the `process_add` objects at the tail, minus the `process_remove` ones, sorted by the stock reverse topological sort
///   over the recorded `processAfter` calls; the recorded `+0x264` links of tracked objects equal the model's.
/// - (ii) Within one engine tick, the records of bots and projectiles follow the list order (an object never ticks after
///   one that is later in the list).
/// - (iii) For some projectile that a `processAfter` names, a tick with a projectile step and a timed image advance occurs
///   both before that call and after the reorder that follows it.
fn projectile_order(rows: &[Row], findings: &mut Vec<String>) -> Outcome {
    let tracked = tracked_objects(rows);
    let mut model = ListModel {
        list: Vec::new(),
        after: HashMap::new(),
        started: false,
    };
    let mut reorders = 0_usize;
    let mut last: Option<(u64, usize, u32)> = None;
    let mut ticks: Vec<TickRow> = Vec::new();
    let mut pulls: Vec<(u32, u64)> = Vec::new();
    let mut lists: Vec<u64> = Vec::new();
    for row in rows {
        match &row.ev {
            Ev::ProcessList { entries } => {
                lists.push(row.order);
                if model.started {
                    verify_list(row, entries, &model, &tracked)?;
                    reorders += 1;
                } else if !row.cite.starts_with("bin:0x93c5b8") {
                    return Err(format!(
                        "{}: the first process_list must be the snapshot read from bin:0x93c5b8 (cited {})",
                        at(row),
                        row.cite
                    ));
                }
                model.started = true;
                model.list = entries.iter().map(|(object, _)| *object).collect();
                model.after = entries
                    .iter()
                    .filter(|(_, target)| *target != 0)
                    .copied()
                    .collect();
            }
            Ev::ProcessAdd { object } => {
                if !model.list.contains(object) {
                    model.list.push(*object);
                }
            }
            Ev::ProcessRemove { object } => model.remove(*object),
            Ev::ProcessAfter { this, after } => {
                if *after == 0 {
                    let _ = model.after.remove(this);
                } else {
                    let _ = model.after.insert(*this, *after);
                    pulls.push((*after, row.order));
                }
            }
            ev => {
                let Some(object) = ticking_object(ev) else {
                    continue;
                };
                if !model.started {
                    continue;
                }
                let position = model.position(object).ok_or_else(|| {
                    format!(
                        "{}: object {} ticks but is not in the process list model",
                        at(row),
                        word_text(object)
                    )
                })?;
                if let Some((tick, before, earlier)) = last
                    && tick == row.tick
                    && position < before
                {
                    return Err(format!(
                        "{}: object {} (list position {position}) ticks after object {} (position {before}) in the same engine tick {tick}: the engine walks the list from the front",
                        at(row),
                        word_text(object),
                        word_text(earlier)
                    ));
                }
                last = Some((row.tick, position, object));
                let step = match ev {
                    Ev::ProjTick { .. } => Step::Projectile,
                    Ev::ImageTick { .. } => Step::Image,
                    _ => Step::Bot,
                };
                ticks.push((row.tick, row.order, object, step));
            }
        }
    }
    if !model.started {
        return Err("projectile_order: no process_list snapshot".to_owned());
    }
    if reorders == 0 {
        return Err("projectile_order: no orderList was recorded after the snapshot, so the sort is not shown".to_owned());
    }
    pull_situation(rows, &pulls, &lists, &ticks)?;
    findings.push(format!(
        "process list: {reorders} recorded reorder(s) equal the model; {} object tick row(s) follow the list; {} processAfter call(s) with an after object",
        ticks.len(),
        pulls.len()
    ));
    Ok(())
}

/// Checks one recorded list (after an `orderList`) against the model's expected order and links.
fn verify_list(
    row: &Row,
    entries: &[(u32, u32)],
    model: &ListModel,
    tracked: &HashSet<u32>,
) -> Outcome {
    let expected = order_list(&model.list, &model.after);
    let want: Vec<u32> = expected
        .into_iter()
        .filter(|o| tracked.contains(o))
        .collect();
    let got: Vec<u32> = entries
        .iter()
        .map(|(object, _)| *object)
        .filter(|o| tracked.contains(o))
        .collect();
    if want != got {
        return Err(format!(
            "{}: the tracked objects are in order {} but the model (snapshot, adds, removes, processAfter calls, stock sort) gives {}",
            at(row),
            got.iter()
                .map(|o| word_text(*o))
                .collect::<Vec<_>>()
                .join(" "),
            want.iter()
                .map(|o| word_text(*o))
                .collect::<Vec<_>>()
                .join(" ")
        ));
    }
    let present: HashSet<u32> = entries.iter().map(|(object, _)| *object).collect();
    for (object, target) in entries.iter().filter(|(o, _)| tracked.contains(o)) {
        let modelled = model
            .after
            .get(object)
            .copied()
            .filter(|t| present.contains(t))
            .unwrap_or(0);
        let recorded = if present.contains(target) { *target } else { 0 };
        if modelled != recorded {
            return Err(format!(
                "{}: object {} has processAfter {} in the list, the recorded calls give {}",
                at(row),
                word_text(*object),
                word_text(recorded),
                word_text(modelled)
            ));
        }
    }
    Ok(())
}

/// (iii) A projectile named by a `processAfter` call has a tick with its step and a timed image advance before the call, and
/// one after the reorder that follows it.
fn pull_situation(rows: &[Row], pulls: &[(u32, u64)], lists: &[u64], ticks: &[TickRow]) -> Outcome {
    let projectiles: HashSet<u32> = rows
        .iter()
        .filter_map(|row| match &row.ev {
            Ev::ProjTick { object } => Some(*object),
            _ => None,
        })
        .collect();
    let has_both = |tick: u64| {
        ticks
            .iter()
            .any(|(t, _, _, step)| *t == tick && *step == Step::Image)
    };
    for (target, call) in pulls
        .iter()
        .filter(|(target, _)| projectiles.contains(target))
    {
        let Some(reorder) = lists.iter().find(|order| *order > call) else {
            continue;
        };
        let stepped = |keep: &dyn Fn(u64) -> bool| {
            ticks.iter().any(|(tick, order, object, step)| {
                *step == Step::Projectile && *object == *target && keep(*order) && has_both(*tick)
            })
        };
        if stepped(&|order| order < *call) && stepped(&|order| order > *reorder) {
            return Ok(());
        }
    }
    Err("projectile_order: no projectile named by a processAfter call has a tick with its step and a timed image advance both before the call and after the reorder that follows it".to_owned())
}

/// The `stateName["i"] = "Name";` lines of a script, in index order.
fn script_state_names(text: &str) -> Result<Vec<String>, String> {
    let mut found: Vec<(usize, String)> = Vec::new();
    for line in text.lines() {
        let Some(rest) = line.trim().strip_prefix("stateName[\"") else {
            continue;
        };
        let parsed = rest
            .split_once("\"]")
            .and_then(|(index, tail)| Some((index.parse::<usize>().ok()?, tail)))
            .and_then(|(index, tail)| {
                let name = tail.split('"').nth(1)?;
                Some((index, name.to_owned()))
            });
        found.push(parsed.ok_or_else(|| format!("unreadable stateName line: {line}"))?);
    }
    found.sort();
    if found
        .iter()
        .enumerate()
        .any(|(want, (index, _))| *index != want)
        || found.is_empty()
    {
        return Err("the stateName indexes of the script are not 0, 1, 2, ...".to_owned());
    }
    Ok(found.into_iter().map(|(_, name)| name).collect())
}

/// (c)/(b)/(d) The names the recorder decoded from the running exe equal the script's `stateName[0..n]`, and every state
/// token of the stream is one of them.
fn state_names(
    rows: &[Row],
    script: &str,
    scripts: &Scripts<'_>,
    findings: &mut Vec<String>,
) -> Outcome {
    let expected = script_state_names(&scripts(script)?)
        .map_err(|why| format!("image_state_names: {script}: {why}"))?;
    let mut images: Vec<u32> = Vec::new();
    for row in rows {
        if let Ev::MountCall { image, slot: 0, .. } = &row.ev
            && !images.contains(image)
        {
            images.push(*image);
        }
    }
    if images.is_empty() {
        return Err("image_state_names: no slot-0 mount_call, no image to decode".to_owned());
    }
    for image in &images {
        let Some(row) = rows
            .iter()
            .find(|row| matches!(&row.ev, Ev::MountNames { image: i, .. } if i == image))
        else {
            return Err(format!(
                "image_state_names: no mount_names record for image {}",
                word_text(*image)
            ));
        };
        let Ev::MountNames { names, .. } = &row.ev else {
            continue;
        };
        for (index, name) in names.iter().enumerate() {
            let want = expected.get(index).map_or("-", String::as_str);
            if name != want {
                return Err(format!(
                    "{}: stateName[{index}] decoded as {name:?}, {script} says {want:?}",
                    at(row)
                ));
            }
        }
    }
    // `StateData.name` is the case-insensitive StringTable entry: a local client's `unpackData` refills the server
    // datablock with `readSTString` (stock `Stream::readSTString`, `StringTable->insert(buf, false)`), which keeps the
    // first interned spelling (the DTS sequence names `activate`, `fire`, `reload`). The engine matches state names
    // with `_stricmp` (`lookupState` `bin:0x4cf8c0` -> `bin:0x6a93ad`), so the tokens compare ignoring ASCII case.
    for row in rows {
        let tokens: Vec<&String> = match &row.ev {
            Ev::ImageTick { state, .. } => vec![state],
            Ev::ImageState { old, new, .. } => vec![old, new],
            _ => continue,
        };
        if let Some(bad) = tokens.into_iter().find(|token| {
            *token != "-" && !expected.iter().any(|name| name.eq_ignore_ascii_case(token))
        }) {
            return Err(format!(
                "{}: state {bad:?} is not one of the {} stateName entries of {script}",
                at(row),
                expected.len()
            ));
        }
    }
    findings.push(format!(
        "state names: {} decoded names equal stateName[0..{}] of {script} for {} image(s)",
        expected.len(),
        expected.len() - 1,
        images.len()
    ));
    Ok(())
}

/// Ticks until `delay` reaches `<= 0` when `dt` is subtracted once per tick in `f32` (`bin:0x4d5217..0x4d5329`).
#[must_use]
pub fn model_ticks(delay: f32, dt: f32) -> Option<u32> {
    let mut left = delay;
    for ticks in 1..=MODEL_LIMIT {
        left -= dt;
        if left <= 0.0 {
            return Some(ticks);
        }
    }
    None
}

/// A completed timed state: the delay it was entered with and the `dt` ticks counted until it timed out.
struct Sample {
    /// Order of the `image_state` that left the state.
    order: u64,
    /// The entered delay, f32 bits.
    delay: u32,
    /// The `dt` of the expiring tick, f32 bits.
    dt: u32,
    /// Timed image ticks counted from the entry up to and including the expiring one.
    observed: u32,
}

/// (d) Image timeouts: each timed state is left on the tick the per-tick f32 model predicts, and every listed timeout
/// was observed.
fn image_timeouts(rows: &[Row], goals: &[f32], findings: &mut Vec<String>) -> Outcome {
    let mut entered: HashMap<(u32, u8), (u32, u32)> = HashMap::new();
    let mut pending: HashMap<(u32, u8), (u64, u32)> = HashMap::new();
    let mut samples: Vec<Sample> = Vec::new();
    let missed = |order: u64| {
        format!(
            "events record {order} (image_tick): the f32 model predicts a timeout on this tick but no image_state follows it before the next tick, frame or event"
        )
    };
    for row in rows {
        match &row.ev {
            Ev::Frame { .. } | Ev::Event { .. } => {
                if let Some((order, _)) = pending.values().next() {
                    return Err(missed(*order));
                }
            }
            Ev::ImageTick {
                bot,
                slot,
                dt,
                delay,
                ..
            } if f32::from_bits(*dt) > 0.0 => {
                let key = (*bot, *slot);
                if let Some((order, _)) = pending.get(&key) {
                    return Err(missed(*order));
                }
                if let Some((_, ticks)) = entered.get_mut(&key) {
                    *ticks += 1;
                }
                let (left, step) = (f32::from_bits(*delay), f32::from_bits(*dt));
                if left > 0.0 && left - step <= 0.0 {
                    let _ = pending.insert(key, (row.order, *dt));
                }
            }
            Ev::ImageState {
                bot,
                slot,
                delay_after,
                ..
            } => {
                let key = (*bot, *slot);
                let start = entered.remove(&key);
                if let (Some((_, dt)), Some((delay, observed))) = (pending.remove(&key), start) {
                    samples.push(Sample {
                        order: row.order,
                        delay,
                        dt,
                        observed,
                    });
                }
                if f32::from_bits(*delay_after) > 0.0 {
                    let _ = entered.insert(key, (*delay_after, 0));
                }
            }
            _ => {}
        }
    }
    for sample in &samples {
        let model = model_ticks(f32::from_bits(sample.delay), f32::from_bits(sample.dt));
        if model != Some(sample.observed) {
            return Err(format!(
                "events record {} (image_state): a state entered with delay {} s ({}) timed out after {} tick(s), the f32 model gives {model:?}",
                sample.order,
                f32::from_bits(sample.delay),
                word_text(sample.delay),
                sample.observed
            ));
        }
    }
    for goal in goals {
        let found = samples.iter().find(|sample| sample.delay == goal.to_bits());
        let Some(found) = found else {
            return Err(format!(
                "image_timeouts: no state entered with delay {goal} s ({}) was observed timing out",
                word_text(goal.to_bits())
            ));
        };
        findings.push(format!(
            "image timeout {goal} s -> {} tick(s) (f32 model agrees, {} sample(s))",
            found.observed,
            samples
                .iter()
                .filter(|sample| sample.delay == goal.to_bits())
                .count()
        ));
    }
    Ok(())
}

#[cfg(test)]
/// Tests the `events` check on streams written by a small model of the engine, and on hand-made defects.
mod tests {
    use std::collections::HashMap;
    use std::fmt::Write as _;

    use super::{check, model_ticks, order_list, script_state_names};
    use crate::events::{EventGoals, STATE_NAMES};
    use crate::trace::{Rec, parse};

    /// First bot.
    const A: u32 = 0x100;
    /// Second bot.
    const B: u32 = 0x200;
    /// `0.032f`, the tick length of `updateImageState`.
    const DT: f32 = 0.032;
    /// The `stateName[0..10]` of `SingleCannonImage` (`singlecannon.cs`), the model's states.
    const NAMES: [&str; 11] = [
        "Preactivate",
        "Activate",
        "Ready",
        "Power",
        "Fire",
        "Reload",
        "Deactivate",
        "Moving",
        "NoAmmo",
        "DryFire",
        "StartFire",
    ];
    /// The camera object.
    const CAMERA: u32 = 0x50;
    /// Citation of the equip command.
    const EQUIP: &str = "script:base/client/inventory.cs:3";
    /// Citation of a declared `schedule` effect.
    const SCHEDULE: &str = "script:base/server/game.cs:231";

    /// A script text with the `stateName` lines of [`NAMES`].
    fn script() -> String {
        let mut text = String::from("datablock ShapeBaseImageData(SingleCannonImage) {\n");
        for (index, name) in NAMES.iter().enumerate() {
            let _ = writeln!(text, "  stateName[\"{index}\"] = \"{name}\";");
            let _ = writeln!(text, "  stateTimeoutValue[\"{index}\"] = \"1\";");
        }
        text.push_str("};\n");
        text
    }

    /// The script reader the checks get: only `image.cs` exists.
    fn scripts(path: &str) -> Result<String, String> {
        if path == "image.cs" {
            Ok(script())
        } else {
            Err(format!("{path}: no such script"))
        }
    }

    /// A numbered stream of records.
    #[derive(Default)]
    struct Stream {
        /// The lines.
        lines: Vec<String>,
    }

    impl Stream {
        /// Appends a record; the citation follows the kind.
        fn push(&mut self, tick: u64, key: &str, fields: &str) {
            let cite = match key {
                "action" if fields.ends_with("schedule") => SCHEDULE,
                "action" => EQUIP,
                "process_list" => "bin:0x48dd09",
                _ => "bin:0x4b0120",
            };
            let order = self.lines.len() + 1;
            self.lines
                .push(format!("{key} {order} {tick} {fields} @{cite}"));
        }

        /// Appends a record with an explicit citation.
        fn push_cited(&mut self, tick: u64, key: &str, fields: &str, cite: &str) {
            let order = self.lines.len() + 1;
            self.lines
                .push(format!("{key} {order} {tick} {fields} @{cite}"));
        }

        /// The records.
        fn recs(&self) -> Vec<Rec> {
            parse(&self.lines.join("\n")).unwrap()
        }
    }

    /// `run.txt` records for actions `(tick, bot, call)`: one `write` and one `effect` each.
    fn run_for(actions: &[(u64, u32, &str)]) -> Vec<Rec> {
        let mut text = String::new();
        for (index, (tick, bot, call)) in actions.iter().enumerate() {
            let cite = if *call == "schedule" { SCHEDULE } else { EQUIP };
            let _ = writeln!(text, "write 0x00000001 00 {tick} Con::evaluate @run");
            let _ = writeln!(text, "effect {} {} {call} @{cite}", index + 1, id(*bot));
        }
        parse(&text).unwrap()
    }

    /// A `Move` with `x` set (or not) and trigger 0 `t0`.
    fn mv(x: bool, t0: bool) -> String {
        format!(
            "{} 0x00000000 0x00000000 0x3dcccccd 0x00000000 0x00000000 0 0 0 {} 0 0 0 0 0",
            if x { "0x3f800000" } else { "0x00000000" },
            u8::from(t0)
        )
    }

    /// The word text of an object.
    fn id(object: u32) -> String {
        format!("0x{object:08x}")
    }

    /// The 31 names of `mount_names`.
    fn names31() -> String {
        let mut names: Vec<&str> = NAMES.to_vec();
        names.resize(STATE_NAMES, "-");
        names.join(" ")
    }

    /// Timeout of a state in seconds (the `singlecannon.cs` datablock), `0` for none.
    fn timeout(state: &str) -> f32 {
        match state {
            "Activate" => 0.6,
            "StartFire" | "DryFire" => 1.0,
            "Fire" => 0.2,
            "Reload" => 0.8,
            _ => 0.0,
        }
    }

    /// One bot of the model.
    struct Bot {
        /// Object word.
        id: u32,
        /// Slot 0 state.
        state: Option<&'static str>,
        /// `delayTime`.
        delay: f32,
        /// `triggerDown`.
        trigger: bool,
        /// Ammunition left.
        ammo: u32,
        /// `mount_state` written.
        seen: bool,
    }

    /// A model of the server: frames on the engine clock, bot ticks, the image state machine of `SingleCannonImage`,
    /// projectile steps and the event queue.
    struct Game {
        /// The stream being written.
        stream: Stream,
        /// Frames started.
        frames: u64,
        /// The engine clock (`lastTick`, ms) during the frame's object ticks.
        tick: u64,
        /// The bots.
        bots: [Bot; 2],
        /// The queue as `(time, seq)`, head first.
        queue: Vec<(u32, u32)>,
        /// Next sequence number.
        seq: u32,
        /// Live projectiles as `(object, steps taken)`.
        projectiles: Vec<(u32, u32)>,
        /// The model's process list, head to tail.
        list: Vec<u32>,
        /// The camera's `processAfter` object.
        pulled: Option<u32>,
        /// A `processAfter` call is waiting for the next `orderList`.
        dirty: bool,
        /// Projectiles created so far.
        created: u32,
        /// Actions `(tick, bot, call)` for `run.txt`.
        actions: Vec<(u64, u32, &'static str)>,
    }

    impl Game {
        /// A new game with two unmounted bots.
        fn new() -> Self {
            let bot = |id| Bot {
                id,
                state: None,
                delay: 0.0,
                trigger: false,
                ammo: 0,
                seen: false,
            };
            let mut game = Self {
                stream: Stream::default(),
                frames: 0,
                tick: 0,
                bots: [bot(A), bot(B)],
                queue: Vec::new(),
                seq: 0,
                projectiles: Vec::new(),
                list: vec![CAMERA, A, B],
                pulled: None,
                dirty: false,
                created: 0,
                actions: Vec::new(),
            };
            game.stream
                .push_cited(0, "process_list", &game.list_text(), "bin:0x93c5b8+0x25c");
            game
        }

        /// Starts a frame of one 32 ms tick.
        fn frame(&mut self) {
            self.tick = 32 * self.frames;
            let last = self.tick;
            self.stream
                .push(last, "frame", &format!("32 {last} {last}"));
            self.frames += 1;
            if self.dirty {
                self.dirty = false;
                if let Some(target) = self.pulled.filter(|target| self.list.contains(target)) {
                    let rest: Vec<u32> = self
                        .list
                        .iter()
                        .copied()
                        .filter(|object| *object != target && *object != CAMERA)
                        .collect();
                    self.list = [vec![target, CAMERA], rest].concat();
                }
                let text = self.list_text();
                self.stream.push(last, "process_list", &text);
            }
        }

        /// The `process_list` values: the count and each object with its `processAfter` object.
        fn list_text(&self) -> String {
            let pairs: Vec<String> = self
                .list
                .iter()
                .map(|object| {
                    let after = if *object == CAMERA {
                        self.pulled
                            .filter(|target| self.list.contains(target))
                            .unwrap_or(0)
                    } else {
                        0
                    };
                    format!("{}/{}", id(*object), id(after))
                })
                .collect();
            format!("{} {}", pairs.len(), pairs.join(" "))
        }

        /// One engine tick: every object of the list in order (bots tick, projectiles step), the camera is skipped.
        fn walk(&mut self, a: (bool, bool)) {
            for object in self.list.clone() {
                match object {
                    A => self.bot_tick(0, a.0, a.1),
                    B => self.bot_tick(1, false, false),
                    _ => self.step(object),
                }
            }
        }

        /// A projectile step; at step 25 (800 ms) the camera is pointed at it, at step 40 it is removed.
        fn step(&mut self, object: u32) {
            let Some(entry) = self.projectiles.iter_mut().find(|(id, _)| *id == object) else {
                return;
            };
            entry.1 += 1;
            let age = entry.1;
            self.stream.push(self.tick, "proj_tick", &id(object));
            if age == 25 {
                self.stream.push_cited(
                    self.tick,
                    "process_after",
                    &format!("{} {}", id(CAMERA), id(object)),
                    "bin:0x4860a0",
                );
                self.pulled = Some(object);
                self.dirty = true;
            }
            if age == 40 {
                self.stream
                    .push_cited(self.tick, "process_remove", &id(object), "bin:0x486090");
                self.list.retain(|listed| *listed != object);
                self.projectiles.retain(|(id, _)| *id != object);
                if self.pulled == Some(object) {
                    self.pulled = None;
                }
            }
        }

        /// Ends the frame: the events due by its end (the clock has advanced).
        fn end_frame(&mut self) {
            let after = 32 * self.frames;
            let target = u32::try_from(after).unwrap();
            while let Some(&(time, seq)) = self.queue.first() {
                if time > target {
                    break;
                }
                let _ = self.queue.remove(0);
                self.stream.push(
                    after,
                    "event",
                    &format!("{seq} {time} 0x00000010 0x00730000 {target}"),
                );
            }
        }

        /// Posts an event at `time` (inserted before the first event due at or after `time`).
        fn post(&mut self, time: u32) {
            self.seq += 1;
            let at = self
                .queue
                .iter()
                .position(|(queued, _)| *queued >= time)
                .unwrap_or(self.queue.len());
            self.queue.insert(at, (time, self.seq));
            self.stream.push(
                self.tick,
                "event_post",
                &format!("{} {time} 0x00000010 0x00730000", self.seq),
            );
        }

        /// Writes `image_state` and its side effects.
        fn enter(&mut self, bot: usize, new: &'static str) {
            let tick = self.tick;
            let Some(state) = self.bots.get_mut(bot) else {
                return;
            };
            let old = state.state.unwrap_or("-");
            let delay = timeout(new);
            let object = id(state.id);
            state.state = Some(new);
            state.delay = delay;
            let fired = new == "Fire";
            if fired {
                state.ammo -= 1;
            }
            let flag = u8::from(state.ammo > 0);
            self.stream.push(
                tick,
                "image_state",
                &format!("{object} 0 {old} {new} 0x{:08x}", delay.to_bits()),
            );
            if fired {
                self.stream.push(tick, "fire", &object);
                self.stream
                    .push(tick, "set_image_ammo", &format!("{object} 0 {flag}"));
                self.created += 1;
                let object = 0x1000 + self.created;
                self.projectiles.push((object, 0));
                self.list.push(object);
                self.stream
                    .push_cited(tick, "process_add", &id(object), "bin:0x486066");
            }
        }

        /// One tick of a bot: `move_in`, `move_used`, the image advance, then the trigger from the used move.
        fn bot_tick(&mut self, bot: usize, disable: bool, held: bool) {
            let tick = self.tick;
            let Some(state) = self.bots.get_mut(bot) else {
                return;
            };
            let object = id(state.id);
            let first = !state.seen;
            state.seen = true;
            self.stream.push(
                tick,
                "move_in",
                &format!("{object} {} {}", u8::from(disable), mv(true, held)),
            );
            if first {
                let zero = "0x00000000";
                self.stream.push(
                    tick,
                    "mount_state",
                    &format!("{object} {zero} {zero} {zero} {zero}"),
                );
            }
            self.stream.push(
                tick,
                "move_used",
                &format!("{object} {}", mv(!disable, held && !disable)),
            );
            self.advance(bot);
            let down = held && !disable;
            let Some(state) = self.bots.get_mut(bot) else {
                return;
            };
            if down == state.trigger {
                return;
            }
            state.trigger = down;
            let Some(name) = state.state else { return };
            let line = format!(
                "{object} 0 0x00000000 0x{:08x} {name} {} {}",
                state.delay.to_bits(),
                u8::from(down),
                u8::from(state.ammo > 0)
            );
            self.stream.push(tick, "image_tick", &line);
            match (name, down) {
                ("Ready", true) => self.enter(bot, "Power"),
                ("Power", false) => self.enter(bot, "StartFire"),
                ("NoAmmo", true) => self.enter(bot, "DryFire"),
                _ => {}
            }
        }

        /// The timed image advance of a bot (`dt = 0.032f`).
        fn advance(&mut self, bot: usize) {
            let tick = self.tick;
            let Some(state) = self.bots.get_mut(bot) else {
                return;
            };
            let Some(name) = state.state else { return };
            let delay = state.delay;
            let line = format!(
                "{} 0 0x{:08x} 0x{:08x} {name} {} {}",
                id(state.id),
                DT.to_bits(),
                delay.to_bits(),
                u8::from(state.trigger),
                u8::from(state.ammo > 0)
            );
            self.stream.push(tick, "image_tick", &line);
            let left = delay - DT;
            if delay > 0.0 && left <= 0.0 {
                let next = match name {
                    "Activate" | "Reload" if state.ammo > 0 || name == "Activate" => "Ready",
                    "Reload" | "DryFire" => "NoAmmo",
                    "StartFire" => "Fire",
                    _ => "Reload",
                };
                self.enter(bot, next);
            } else if delay > 0.0 {
                state.delay = left;
            }
        }

        /// An injected action of a bot: its `action` record (the `write` of `run.txt` is made by [`Game::run_recs`]).
        fn action(&mut self, bot: usize, call: &'static str) {
            let object = self.bots.get(bot).unwrap().id;
            self.actions.push((self.tick, object, call));
            self.stream.push(
                self.tick,
                "action",
                &format!("{} {} {call}", self.actions.len(), id(object)),
            );
        }

        /// The mount that follows the equip, with `ammo` rounds in the weapon, and the names read after it.
        fn mount(&mut self, bot: usize, ammo: u32) {
            let object = id(self.bots.get(bot).unwrap().id);
            self.stream.push(
                self.tick,
                "command_in",
                &format!("serverCmdEquipItem 0x00000007 {object}"),
            );
            self.stream.push(
                self.tick,
                "mount_call",
                &format!("{object} 0 0x00000500 0x004c7e30"),
            );
            self.stream.push(
                self.tick,
                "mount_names",
                &format!("{object} 0x00000500 {}", names31()),
            );
            self.enter(bot, "Preactivate");
            if let Some(state) = self.bots.get_mut(bot) {
                state.ammo = ammo;
            }
            self.stream
                .push(self.tick, "set_image_ammo", &format!("{object} 0 1"));
            self.enter(bot, "Activate");
            self.stream
                .push(self.tick, "command_out", "serverCmdEquipItem 0x00000007");
        }

        /// A frame in which the objects tick; `a` is bot A's `(disable, held)`.
        fn both(&mut self, a: (bool, bool)) {
            self.frame();
            self.walk(a);
            self.end_frame();
        }

        /// The `run.txt` records of the actions.
        fn run_recs(&self) -> Vec<Rec> {
            run_for(&self.actions)
        }
    }

    /// A press, a release and the rest of the cycle.
    fn shoot(game: &mut Game, cycle: usize) {
        game.both((false, true));
        game.both((false, false));
        for _ in 0..cycle {
            game.both((false, false));
        }
    }

    /// A good run: locked and held, equip of both bots, mounts, two shots over two turns with a locked held key while
    /// Ready, a dry fire, two equal-time events posted by a `schedule` action.
    fn good() -> Game {
        let mut game = Game::new();
        game.frame();
        game.bot_tick(0, true, true);
        game.bot_tick(1, true, false);
        game.end_frame();
        game.frame();
        game.bot_tick(0, false, false);
        game.bot_tick(1, false, false);
        game.action(0, "commandToServer");
        game.action(1, "commandToServer");
        game.action(0, "schedule");
        game.post(1000);
        game.post(1000);
        game.end_frame();
        game.frame();
        game.bot_tick(0, false, false);
        game.bot_tick(1, false, false);
        game.mount(0, 2);
        game.mount(1, 5);
        game.end_frame();
        for _ in 0..22 {
            game.both((false, false));
        }
        shoot(&mut game, 70);
        game.both((true, true));
        game.both((true, false));
        shoot(&mut game, 70);
        game.both((true, true));
        game.both((true, true));
        game.both((false, false));
        game.both((false, true));
        for _ in 0..40 {
            game.both((false, true));
        }
        game
    }

    /// Every goal of the T-005 scenario.
    fn goals() -> EventGoals {
        let mut goals = EventGoals::default();
        for (key, value) in [
            ("bots_min", "2"),
            ("mounted_at_first_tick", "no"),
            ("equip_mounts", "yes"),
            ("shots_before_dry_fire", "2"),
            ("turn_unlocks", "2"),
            ("refill", "no"),
            ("locked_trigger_ignored", "yes"),
            ("frames_min", "100"),
            ("frame_order", "yes"),
            ("tick_order", "yes"),
            ("projectile_order", "yes"),
            ("event_lifo", "yes"),
            ("image_state_names", "image.cs"),
            ("image_timeouts", "0.2 0.6 0.8 1.0"),
        ] {
            assert_eq!(goals.set(key, value), Some(Ok(())), "{key}");
        }
        goals
    }

    /// Runs the check on `stream` with `run` and `goals`.
    fn run(stream: &Stream, run: &[Rec], goals: &EventGoals) -> Result<Vec<String>, String> {
        let mut findings = Vec::new();
        check(goals, run, &stream.recs(), &scripts, &mut findings).map(|()| findings)
    }

    /// Asserts a failure whose message contains `word`.
    fn fails(stream: &Stream, run_recs: &[Rec], goals: &EventGoals, word: &str) {
        let why = run(stream, run_recs, goals).unwrap_err();
        assert!(why.contains(word), "{why:?} lacks {word:?}");
    }

    /// One goal as a set of goals.
    fn goal(key: &str, value: &str) -> EventGoals {
        let mut goals = EventGoals::default();
        assert_eq!(goals.set(key, value), Some(Ok(())), "{key}");
        goals
    }

    /// The f32 model gives the tick counts that the phase 1 reading predicted for the datablock's timeouts.
    #[test]
    fn model_rounds_timeouts() {
        let counts: Vec<Option<u32>> = [0.2, 0.3, 0.6, 0.8, 1.0]
            .iter()
            .map(|seconds| model_ticks(*seconds, DT))
            .collect();
        assert_eq!(counts, [Some(7), Some(10), Some(19), Some(25), Some(32)]);
    }

    /// The model of a good run passes every goal and reports what it measured.
    #[test]
    fn good_run_passes() {
        let game = good();
        let findings = run(&game.stream, &game.run_recs(), &goals()).unwrap();
        let text = findings.join("\n");
        for word in [
            "mounted at first tick: no",
            "equip mounts: 2 bot(s)",
            "process list:",
            "locked trigger",
            "fired 2 time(s)",
            "ammunition was never set again",
            "frames:",
            "state names: 11 decoded names",
            "last-posted-first",
            "image timeout 0.2 s -> 7",
            "image timeout 0.6 s -> 19",
            "image timeout 0.8 s -> 25",
            "image timeout 1 s -> 32",
        ] {
            assert!(text.contains(word), "{word:?} not in {text}");
        }
    }

    /// A stream without goals still has its syntax and its actions checked.
    #[test]
    fn actions_are_linked_to_run_txt() {
        let game = good();
        let none = EventGoals::default();
        assert!(run(&game.stream, &game.run_recs(), &none).is_ok());
        fails(&game.stream, &[], &none, "no write 1");
        let late = parse("write 0x00000001 00 9 Con::evaluate @run\n").unwrap();
        fails(&game.stream, &late, &none, "ran at tick");
        let no_effect = parse("write 0x00000001 00 32 Con::evaluate @run\n").unwrap();
        fails(&game.stream, &no_effect, &none, "no effect");
    }

    /// A goal fails when the run lacks the situation it needs.
    #[test]
    fn goals_need_their_situation() {
        let mut stream = Stream::default();
        stream.push(0, "frame", "32 0 0");
        for (key, value, word) in [
            ("bots_min", "2", "bot(s)"),
            ("mounted_at_first_tick", "no", "no move_in"),
            ("locked_trigger_ignored", "yes", "never held"),
            ("shots_before_dry_fire", "5", "DryFire"),
            ("frames_min", "2", "frame record"),
            ("frame_order", "yes", "no frame has both"),
            ("projectile_order", "yes", "no process_list snapshot"),
            ("event_lifo", "yes", "not exercised"),
            ("image_state_names", "image.cs", "no slot-0 mount_call"),
            ("image_timeouts", "0.2", "was observed"),
        ] {
            fails(&stream, &[], &goal(key, value), word);
        }
        assert!(run(&stream, &[], &goal("equip_mounts", "yes")).is_ok());
    }

    /// (a) A slot that is mounted at the first tick contradicts `mounted_at_first_tick no`.
    #[test]
    fn mounted_slot_at_first_tick() {
        let mut stream = Stream::default();
        stream.push(0, "move_in", &format!("{} 0 {}", id(A), mv(true, false)));
        stream.push(
            0,
            "mount_state",
            &format!("{} 0x00000500 0x00000000 0x00000000 0x00000000", id(A)),
        );
        fails(
            &stream,
            &[],
            &goal("mounted_at_first_tick", "no"),
            "mounted_at_first_tick no",
        );
        assert!(run(&stream, &[], &goal("mounted_at_first_tick", "yes")).is_ok());
    }

    /// A stream of one bot with a lock window, then `rest` (the equip pieces).
    fn equip_base() -> Stream {
        let mut stream = Stream::default();
        for (tick, disable) in [(0, true), (32, false)] {
            stream.push(
                tick,
                "move_in",
                &format!("{} {} {}", id(A), u8::from(disable), mv(true, false)),
            );
        }
        stream
    }

    /// The pieces of an equip: the action, the dispatch entry, the mount, the dispatch return.
    fn equip_pieces(stream: &mut Stream, action: bool, bracket: bool, inside: bool) {
        let mount = format!("{} 0 0x00000500 0x004c7e30", id(A));
        if action {
            stream.push(64, "action", &format!("1 {} commandToServer", id(A)));
        }
        if bracket {
            stream.push(
                96,
                "command_in",
                &format!("serverCmdEquipItem 0x00000007 {}", id(A)),
            );
        }
        if inside {
            stream.push(96, "mount_call", &mount);
            stream.push(
                96,
                "image_state",
                &format!("{} 0 - Ready 0x00000000", id(A)),
            );
        }
        if bracket {
            stream.push(96, "command_out", "serverCmdEquipItem 0x00000007");
        }
        if !inside {
            stream.push(128, "mount_call", &mount);
            stream.push(
                128,
                "image_state",
                &format!("{} 0 - Ready 0x00000000", id(A)),
            );
        }
    }

    /// (a) The mount must lie inside an `EquipItem` dispatch of its bot that follows an equip action; every action is used.
    #[test]
    fn equip_defects() {
        let wants = goal("equip_mounts", "yes");
        let one = run_for(&[(64, A, "commandToServer")]);
        let mut good = equip_base();
        equip_pieces(&mut good, true, true, true);
        assert!(run(&good, &one, &wants).is_ok());
        let mut outside = equip_base();
        equip_pieces(&mut outside, true, true, false);
        fails(
            &outside,
            &one,
            &wants,
            "outside every serverCmdEquipItem dispatch",
        );
        let mut bare = equip_base();
        equip_pieces(&mut bare, false, true, true);
        fails(&bare, &[], &wants, "has no equip action");
        let mut unused = equip_base();
        unused.push(40, "action", &format!("1 {} commandToServer", id(A)));
        unused.push(
            96,
            "command_in",
            &format!("serverCmdEquipItem 0x00000007 {}", id(B)),
        );
        unused.push(96, "command_out", "serverCmdEquipItem 0x00000007");
        fails(
            &unused,
            &run_for(&[(40, A, "commandToServer")]),
            &wants,
            "no unused equip action of that bot",
        );
        let mut never = equip_base();
        never.push(64, "action", &format!("1 {} commandToServer", id(A)));
        fails(&never, &one, &wants, "never dispatched");
        let mut other = equip_base();
        other.push(64, "action", &format!("1 {} commandToServer", id(A)));
        other.push(
            96,
            "command_in",
            &format!("serverCmdEquipItem 0x00000007 {}", id(A)),
        );
        other.push(96, "command_out", "serverCmdEquipItem 0x00000007");
        other.push(97, "command_in", "serverCmdUse 0x00000007 0x00000100");
        other.push(
            97,
            "mount_call",
            &format!("{} 0 0x00000500 0x004c7e30", id(A)),
        );
        other.push(97, "command_out", "serverCmdUse 0x00000007");
        fails(
            &other,
            &one,
            &wants,
            "outside every serverCmdEquipItem dispatch",
        );
        let mut early = Stream::default();
        early.push(0, "move_in", &format!("{} 1 {}", id(A), mv(true, false)));
        early.push(0, "action", &format!("1 {} commandToServer", id(A)));
        early.push(32, "move_in", &format!("{} 0 {}", id(A), mv(true, false)));
        fails(
            &early,
            &run_for(&[(0, A, "commandToServer")]),
            &wants,
            "before its first unlock edge",
        );
        let mut nested = equip_base();
        nested.push(64, "action", &format!("1 {} commandToServer", id(A)));
        nested.push(
            96,
            "command_in",
            &format!("serverCmdEquipItem 0x00000007 {}", id(A)),
        );
        nested.push(
            96,
            "command_in",
            &format!("serverCmdEquipItem 0x00000007 {}", id(A)),
        );
        fails(&nested, &one, &wants, "starts inside");
        let mut open = equip_base();
        open.push(64, "action", &format!("1 {} commandToServer", id(A)));
        open.push(
            96,
            "command_in",
            &format!("serverCmdEquipItem 0x00000007 {}", id(A)),
        );
        fails(&open, &one, &wants, "never returns");
        let mut mismatch = equip_base();
        mismatch.push(64, "action", &format!("1 {} commandToServer", id(A)));
        mismatch.push(
            96,
            "command_in",
            &format!("serverCmdEquipItem 0x00000007 {}", id(A)),
        );
        mismatch.push(96, "command_out", "serverCmdEquipItem 0x00000008");
        fails(&mismatch, &one, &wants, "does not close");
    }

    /// (c) A used move that keeps a trigger while locked, or loses an angle, fails.
    #[test]
    fn filter_defects() {
        let wants = goal("locked_trigger_ignored", "yes");
        let mut kept = Stream::default();
        kept.push(0, "move_in", &format!("{} 1 {}", id(A), mv(true, true)));
        kept.push(0, "move_used", &format!("{} {}", id(A), mv(false, true)));
        fails(&kept, &[], &wants, "triggers");
        let mut axes = Stream::default();
        axes.push(0, "move_in", &format!("{} 1 {}", id(A), mv(true, true)));
        axes.push(0, "move_used", &format!("{} {}", id(A), mv(true, false)));
        fails(&axes, &[], &wants, "axes");
        let mut angle = Stream::default();
        angle.push(0, "move_in", &format!("{} 1 {}", id(A), mv(true, true)));
        let zeroed = mv(false, false).replace("0x3dcccccd", "0x00000000");
        angle.push(0, "move_used", &format!("{} {zeroed}", id(A)));
        fails(&angle, &[], &wants, "angles or flags");
        let mut unlocked = Stream::default();
        unlocked.push(0, "move_in", &format!("{} 0 {}", id(A), mv(true, true)));
        unlocked.push(0, "move_used", &format!("{} {}", id(A), mv(false, false)));
        fails(&unlocked, &[], &wants, "unchanged");
        let mut none = Stream::default();
        none.push(0, "move_in", &format!("{} 1 {}", id(A), mv(true, true)));
        none.push(0, "move_used", &format!("{} null", id(A)));
        fails(&none, &[], &wants, "no move");
    }

    /// (c) Entering `Power` in the second of two locked ticks fails; the first locked tick is allowed.
    #[test]
    fn power_while_locked() {
        let wants = goal("locked_trigger_ignored", "yes");
        let mut stream = Stream::default();
        stream.push(
            0,
            "image_state",
            &format!("{} 0 Preactivate Ready 0x00000000", id(A)),
        );
        for tick in [0_u64, 32] {
            stream.push(tick, "move_in", &format!("{} 1 {}", id(A), mv(true, true)));
            stream.push(
                tick,
                "move_used",
                &format!("{} {}", id(A), mv(false, false)),
            );
            stream.push(
                tick,
                "image_state",
                &format!("{} 0 Ready Power 0x00000000", id(A)),
            );
            if tick == 0 {
                assert!(run(&stream, &[], &wants).is_ok());
            }
        }
        fails(&stream, &[], &wants, "enters Power");
    }

    /// (c) The check fails without a locked `Power` attempt (key held while Ready) and without any `Power` entry.
    #[test]
    fn locked_needs_an_attempt_and_a_power() {
        let wants = goal("locked_trigger_ignored", "yes");
        let mut not_ready = Stream::default();
        not_ready.push(0, "move_in", &format!("{} 1 {}", id(A), mv(true, true)));
        not_ready.push(0, "move_used", &format!("{} {}", id(A), mv(false, false)));
        fails(&not_ready, &[], &wants, "no locked Power attempt");
        let mut no_power = Stream::default();
        no_power.push(
            0,
            "image_state",
            &format!("{} 0 Preactivate Ready 0x00000000", id(A)),
        );
        no_power.push(0, "move_in", &format!("{} 1 {}", id(A), mv(true, true)));
        no_power.push(0, "move_used", &format!("{} {}", id(A), mv(false, false)));
        fails(&no_power, &[], &wants, "no image_state to Power");
    }

    /// (b) The shot count, the lock edges and a refill are each checked against the scenario.
    #[test]
    fn ammunition_defects() {
        let game = good();
        let run_recs = game.run_recs();
        let mut wants = goals();
        wants.shots_before_dry_fire = 3;
        fails(&game.stream, &run_recs, &wants, "fired 2 time(s)");
        let mut wants = goals();
        wants.turn_unlocks = 9;
        fails(&game.stream, &run_recs, &wants, "lock-to-unlock");
        let mut wants = goals();
        wants.refill = Some(true);
        fails(&game.stream, &run_recs, &wants, "never set again");
        let mut stream = Stream::default();
        for (tick, value) in [(0, 1), (32, 0), (64, 1)] {
            stream.push(tick, "set_image_ammo", &format!("{} 0 {value}", id(A)));
        }
        let mut refill = goal("refill", "no");
        fails(&stream, &[], &refill, "set again after it reached 0");
        let _ = refill.set("refill", "yes");
        assert!(run(&stream, &[], &refill).is_ok());
        let mut fire = Stream::default();
        fire.push(0, "set_image_ammo", &format!("{} 0 0", id(A)));
        fire.push(
            32,
            "image_state",
            &format!("{} 0 NoAmmo DryFire 0x3f800000", id(A)),
        );
        fire.push(64, "fire", &id(A));
        let _ = refill.set("refill", "no");
        fails(&fire, &[], &refill, "fires after its DryFire");
    }

    /// (d) An event before an object tick of the same frame, a wrong tick set and a wrong `last_tick` fail.
    #[test]
    fn frame_defects() {
        let wants = goal("frame_order", "yes");
        let mut early = Stream::default();
        early.push(0, "frame", "32 0 0");
        early.push(0, "event", "1 0 0x00000010 0x00730000 32");
        early.push(0, "move_in", &format!("{} 0 {}", id(A), mv(true, false)));
        fails(&early, &[], &wants, "after an event");
        let mut count = Stream::default();
        count.push(0, "frame", "64 0 0");
        count.push(0, "move_in", &format!("{} 0 {}", id(A), mv(true, false)));
        count.push(64, "frame", "32 64 64");
        fails(&count, &[], &wants, "arithmetic gives 2 tick");
        let mut shifted = Stream::default();
        shifted.push(0, "frame", "32 0 0");
        shifted.push(0, "move_in", &format!("{} 0 {}", id(A), mv(true, false)));
        shifted.push(32, "move_in", &format!("{} 0 {}", id(A), mv(true, false)));
        shifted.push(32, "frame", "32 32 32");
        fails(&shifted, &[], &wants, "arithmetic gives 1 tick");
        let mut jump = Stream::default();
        jump.push(0, "frame", "32 0 0");
        jump.push(0, "move_in", &format!("{} 0 {}", id(A), mv(true, false)));
        jump.push(96, "frame", "32 96 96");
        fails(&jump, &[], &wants, "does not continue");
        let mut odd = Stream::default();
        odd.push(5, "frame", "32 5 5");
        odd.push(5, "frame", "32 5 5");
        fails(&odd, &[], &wants, "multiple of 32");
        let mut zero = Stream::default();
        zero.push(0, "frame", "16 0 0");
        zero.push(0, "event", "1 8 0x00000010 0x00730000 16");
        zero.push(0, "frame", "16 0 16");
        zero.push(0, "move_in", &format!("{} 0 {}", id(A), mv(true, false)));
        zero.push(32, "event", "2 20 0x00000010 0x00730000 32");
        zero.push(32, "frame", "32 32 32");
        assert!(run(&zero, &[], &wants).is_ok());
    }

    /// (d) The image advance before the tick's `move_used` fails.
    #[test]
    fn tick_order_defect() {
        let wants = goal("tick_order", "yes");
        let mut stream = Stream::default();
        stream.push(0, "move_in", &format!("{} 0 {}", id(A), mv(true, false)));
        stream.push(
            0,
            "image_tick",
            &format!("{} 0 0x3d03126f 0x00000000 Ready 0 1", id(A)),
        );
        fails(&stream, &[], &wants, "before that tick's move_used");
        let game = good();
        assert!(run(&game.stream, &game.run_recs(), &wants).is_ok());
    }

    /// A `process_list` value string from `(object, after)` pairs.
    fn plist(pairs: &[(u32, u32)]) -> String {
        let items: Vec<String> = pairs
            .iter()
            .map(|(object, after)| format!("{}/{}", id(*object), id(*after)))
            .collect();
        format!("{} {}", items.len(), items.join(" "))
    }

    /// A stream with a snapshot and the bots ticking, ready for list defects.
    fn list_base(snapshot: &[(u32, u32)]) -> Stream {
        let mut stream = Stream::default();
        stream.push_cited(0, "process_list", &plist(snapshot), "bin:0x93c5b8+0x25c");
        stream
    }

    /// The stock sort on small cases worked out by hand.
    #[test]
    fn order_list_cases() {
        let after = |pairs: &[(u32, u32)]| pairs.iter().copied().collect::<HashMap<u32, u32>>();
        assert_eq!(order_list(&[1, 2, 3, 4], &after(&[])), [1, 2, 3, 4]);
        assert_eq!(
            order_list(&[0x50, 2, 3, 9], &after(&[(0x50, 9)])),
            [9, 0x50, 2, 3]
        );
        assert_eq!(
            order_list(&[1, 2, 3, 4], &after(&[(1, 2), (2, 3)])),
            [3, 2, 1, 4]
        );
        assert_eq!(order_list(&[1, 2, 3], &after(&[(1, 2), (2, 1)])), [2, 1, 3]);
        assert_eq!(
            order_list(&[9, 0x50, 2], &after(&[(0x50, 9)])),
            [9, 0x50, 2]
        );
        assert_eq!(order_list(&[1, 2], &after(&[(1, 7)])), [1, 2]);
    }

    /// (d) The list model, the tick order against it, and the situations each fail on their defect.
    #[test]
    fn projectile_order_defects() {
        let wants = goal("projectile_order", "yes");
        let image = format!("{} 0 0x3d03126f 0x3e4ccccd Reload 0 1", id(A));
        let none = Stream::default();
        fails(&none, &[], &wants, "no process_list snapshot");
        let bare = list_base(&[(CAMERA, 0), (A, 0)]);
        fails(&bare, &[], &wants, "no orderList was recorded");
        let mut late = list_base(&[(CAMERA, 0), (A, 0)]);
        late.push(32, "process_list", &plist(&[(CAMERA, 0), (A, 0)]));
        fails(&late, &[], &wants, "no projectile named by a processAfter");
        let first = {
            let mut stream = Stream::default();
            stream.push(0, "process_list", &plist(&[(A, 0)]));
            stream
        };
        fails(&first, &[], &wants, "must be the snapshot");
        let mut wrong = list_base(&[(CAMERA, 0), (A, 0), (B, 0)]);
        wrong.push(0, "process_add", "0x00001001");
        wrong.push(0, "proj_tick", "0x00001001");
        wrong.push(0, "process_after", &format!("{} 0x00001001", id(CAMERA)));
        wrong.push(
            32,
            "process_list",
            &plist(&[(CAMERA, 0x1001), (A, 0), (B, 0), (0x1001, 0)]),
        );
        fails(&wrong, &[], &wants, "but the model");
        let mut link = list_base(&[(CAMERA, 0), (A, 0), (0x1001, 0)]);
        link.push(0, "move_in", &format!("{} 0 {}", id(A), mv(true, false)));
        link.push(0, "process_after", &format!("{} 0x00001001", id(CAMERA)));
        link.push(
            32,
            "process_list",
            &plist(&[(0x1001, 0), (CAMERA, 0), (A, 0)]),
        );
        fails(&link, &[], &wants, "has processAfter");
        let mut order = list_base(&[(A, 0), (B, 0)]);
        order.push(32, "process_list", &plist(&[(A, 0), (B, 0)]));
        order.push(64, "move_in", &format!("{} 0 {}", id(B), mv(true, false)));
        order.push(64, "move_in", &format!("{} 0 {}", id(A), mv(true, false)));
        fails(&order, &[], &wants, "ticks after object");
        let mut stray = list_base(&[(A, 0)]);
        stray.push(64, "move_in", &format!("{} 0 {}", id(B), mv(true, false)));
        fails(&stray, &[], &wants, "not in the process list model");
        let mut removed = list_base(&[(CAMERA, 0), (A, 0), (0x1001, 0)]);
        removed.push(0, "move_in", &format!("{} 0 {}", id(A), mv(true, false)));
        removed.push(0, "process_after", &format!("{} 0x00001001", id(CAMERA)));
        removed.push(0, "process_remove", "0x00001001");
        removed.push(32, "process_list", &plist(&[(CAMERA, 0), (A, 0)]));
        fails(&removed, &[], &wants, "no projectile named");
        let _ = image;
        let game = good();
        assert!(run(&game.stream, &game.run_recs(), &wants).is_ok());
    }

    /// A small stream with a pull: `before` adds a tick with a projectile step and a timed image advance ahead of the
    /// `processAfter` call, `after` adds one after the reorder.
    fn pull_stream(before: bool, after: bool) -> Stream {
        let image = format!("{} 0 0x3d03126f 0x3e4ccccd Reload 0 1", id(A));
        let mv_a = format!("{} 0 {}", id(A), mv(true, false));
        let mut stream = list_base(&[(CAMERA, 0), (A, 0), (0x1001, 0)]);
        stream.push(0, "move_in", &mv_a);
        if before {
            stream.push(0, "image_tick", &image);
        }
        stream.push(0, "proj_tick", "0x00001001");
        stream.push_cited(
            0,
            "process_after",
            &format!("{} 0x00001001", id(CAMERA)),
            "bin:0x4860a0",
        );
        stream.push(
            32,
            "process_list",
            &plist(&[(0x1001, 0), (CAMERA, 0x1001), (A, 0)]),
        );
        stream.push(32, "proj_tick", "0x00001001");
        stream.push(32, "move_in", &mv_a);
        if after {
            stream.push(32, "image_tick", &image);
        }
        stream
    }

    /// (d) The pull situation needs a tick with a step and a timed advance both before the call and after the reorder.
    #[test]
    fn pull_situation_needs_both_sides() {
        let wants = goal("projectile_order", "yes");
        assert!(run(&pull_stream(true, true), &[], &wants).is_ok());
        fails(
            &pull_stream(false, true),
            &[],
            &wants,
            "no projectile named by a processAfter",
        );
        fails(
            &pull_stream(true, false),
            &[],
            &wants,
            "no projectile named by a processAfter",
        );
    }

    /// (d) Equal-time events popped first-posted-first fail; a cancelled event does not; ties must come from `schedule`.
    #[test]
    fn event_queue_defects() {
        let wants = goal("event_lifo", "yes");
        let run_recs = run_for(&[(0, A, "schedule")]);
        let start = || {
            let mut stream = Stream::default();
            stream.push(0, "action", &format!("1 {} schedule", id(A)));
            stream
        };
        let post = |stream: &mut Stream, seq: u32, time: u32| {
            stream.push(
                0,
                "event_post",
                &format!("{seq} {time} 0x00000010 0x00730000"),
            );
        };
        let pop = |stream: &mut Stream, seq: u32, time: u32| {
            stream.push(
                64,
                "event",
                &format!("{seq} {time} 0x00000010 0x00730000 64"),
            );
        };
        let mut fifo = start();
        post(&mut fifo, 1, 40);
        post(&mut fifo, 2, 40);
        pop(&mut fifo, 1, 40);
        pop(&mut fifo, 2, 40);
        fails(&fifo, &run_recs, &wants, "sorts first");
        let mut lifo = start();
        post(&mut lifo, 1, 40);
        post(&mut lifo, 2, 40);
        pop(&mut lifo, 2, 40);
        pop(&mut lifo, 1, 40);
        assert!(run(&lifo, &run_recs, &wants).is_ok());
        let mut cancelled = start();
        post(&mut cancelled, 1, 30);
        post(&mut cancelled, 2, 40);
        post(&mut cancelled, 3, 40);
        pop(&mut cancelled, 3, 40);
        pop(&mut cancelled, 2, 40);
        assert!(run(&cancelled, &run_recs, &wants).is_ok());
        let mut late = Stream::default();
        late.push(0, "event", "1 70 0x00000010 0x00730000 64");
        fails(&late, &[], &wants, "after the target");
        let mut time = start();
        post(&mut time, 1, 50);
        post(&mut time, 2, 40);
        pop(&mut time, 1, 50);
        pop(&mut time, 2, 40);
        fails(&time, &run_recs, &wants, "sorts first");
        let mut natural = Stream::default();
        post(&mut natural, 1, 40);
        post(&mut natural, 2, 40);
        pop(&mut natural, 2, 40);
        pop(&mut natural, 1, 40);
        fails(&natural, &[], &wants, "declared `schedule` action");
    }

    /// (d) A timeout one tick off the model fails, as does a predicted timeout that never fires.
    #[test]
    fn timeout_defects() {
        let wants = goal("image_timeouts", "0.2");
        let delay = 0.2_f32;
        let mut short = Stream::default();
        short.push(
            0,
            "image_state",
            &format!("{} 0 Fire Reload 0x{:08x}", id(A), delay.to_bits()),
        );
        let mut left = delay;
        for tick in 1..=5_u64 {
            short.push(
                tick,
                "image_tick",
                &format!(
                    "{} 0 0x{:08x} 0x{:08x} Reload 0 1",
                    id(A),
                    DT.to_bits(),
                    left.to_bits()
                ),
            );
            left -= DT;
        }
        short.push(
            6,
            "image_tick",
            &format!(
                "{} 0 0x{:08x} 0x{:08x} Reload 0 1",
                id(A),
                DT.to_bits(),
                (DT / 2.0).to_bits()
            ),
        );
        short.push(
            6,
            "image_state",
            &format!("{} 0 Reload Ready 0x00000000", id(A)),
        );
        fails(&short, &[], &wants, "timed out after 6 tick");
        let mut hang = Stream::default();
        hang.push(
            0,
            "image_tick",
            &format!(
                "{} 0 0x{:08x} 0x{:08x} Reload 0 1",
                id(A),
                DT.to_bits(),
                (DT / 2.0).to_bits()
            ),
        );
        hang.push(1, "frame", "32 1 1");
        fails(&hang, &[], &wants, "no image_state follows");
    }

    /// (a)(c)(d) Decoded names that differ from the script, a missing decode and a state outside the names all fail.
    #[test]
    fn state_name_defects() {
        let wants = goal("image_state_names", "image.cs");
        let game = good();
        let run_recs = game.run_recs();
        assert!(run(&game.stream, &run_recs, &wants).is_ok());
        let renamed = Stream {
            lines: game
                .stream
                .lines
                .iter()
                .map(|line| {
                    if line.starts_with("mount_names") {
                        line.replacen("Power", "Powe", 1)
                    } else {
                        line.clone()
                    }
                })
                .collect(),
        };
        fails(&renamed, &run_recs, &wants, "stateName[3] decoded as");
        let mut bare = Stream::default();
        bare.push(
            0,
            "mount_call",
            &format!("{} 0 0x00000500 0x004c7e30", id(A)),
        );
        fails(&bare, &[], &wants, "no mount_names record");
        let mut stray = Stream::default();
        stray.push(
            0,
            "mount_call",
            &format!("{} 0 0x00000500 0x004c7e30", id(A)),
        );
        stray.push(
            0,
            "mount_names",
            &format!("{} 0x00000500 {}", id(A), names31()),
        );
        stray.push(
            0,
            "image_state",
            &format!("{} 0 Ready Charging 0x00000000", id(A)),
        );
        fails(&stray, &[], &wants, "is not one of the 11");
        let mut folded = Stream::default();
        folded.push(
            0,
            "mount_call",
            &format!("{} 0 0x00000500 0x004c7e30", id(A)),
        );
        folded.push(
            0,
            "mount_names",
            &format!("{} 0x00000500 {}", id(A), names31()),
        );
        folded.push(
            0,
            "image_state",
            &format!("{} 0 Preactivate activate 0x00000000", id(A)),
        );
        assert!(run(&folded, &[], &wants).is_ok());
        let lower = Stream {
            lines: folded
                .lines
                .iter()
                .map(|line| {
                    if line.starts_with("mount_names") {
                        line.replacen("Activate", "activate", 1)
                    } else {
                        line.clone()
                    }
                })
                .collect(),
        };
        fails(&lower, &[], &wants, "stateName[1] decoded as");
        let nothing = goal("image_state_names", "other.cs");
        fails(&bare, &[], &nothing, "other.cs");
    }

    /// The script's `stateName` lines are read in index order, and gaps are refused.
    #[test]
    fn script_names() {
        assert_eq!(script_state_names(&script()).unwrap().len(), 11);
        assert!(script_state_names("stateName[\"1\"] = \"A\";\n").is_err());
        assert!(script_state_names("nothing\n").is_err());
    }

    /// The original's `SingleCannon` script has the 11 names the model uses (`#[ignore]`d when `work/` is absent).
    #[test]
    #[ignore = "reads the decompiled singlecannon.cs from work/scripts (git-ignored)"]
    #[cfg(not(target_arch = "wasm32"))]
    fn original_script_names() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../work/scripts/decompiled/base/server/weapons/singlecannon.cs");
        let text = std::fs::read_to_string(path).unwrap();
        assert_eq!(script_state_names(&text).unwrap(), NAMES);
    }
}
