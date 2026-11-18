//! Sharding a list across worktrees, shifting fixed ports per shard, and merging the shards' results.

use std::collections::BTreeMap;
use std::path::PathBuf;

use crate::Error;
use crate::list::Mutant;
use crate::runner::Outcome;

/// Splits `count` mutants over `shards` workers, round-robin so a run of related, equally heavy mutants spreads out.
///
/// Returns one list of mutant indices per worker; there are never more workers than mutants, and none for an empty
/// list. `shards` of 0 is treated as 1.
#[must_use]
pub fn shard_plan(count: usize, shards: usize) -> Vec<Vec<usize>> {
    let workers = shards.max(1).min(count);
    let mut plan = vec![Vec::new(); workers];
    for index in 0..count {
        if let Some(bucket) = plan.get_mut(index % workers) {
            bucket.push(index);
        }
    }
    plan
}

/// Joins the shards' outcomes in the list's order.
///
/// A mutant with no outcome (the run was stopped) is left out; the caller counts the gap.
///
/// # Errors
/// [`Error::List`] when an outcome names a mutant not in `order`, or two shards report the same mutant.
pub fn merge(order: &[Mutant], parts: Vec<Vec<Outcome>>) -> Result<Vec<Outcome>, Error> {
    let rank: BTreeMap<&str, usize> = order
        .iter()
        .enumerate()
        .map(|(i, m)| (m.id.as_str(), i))
        .collect();
    let mut merged: Vec<(usize, Outcome)> = Vec::new();
    for outcome in parts.into_iter().flatten() {
        let Some(&at) = rank.get(outcome.id.as_str()) else {
            return Err(Error::List(format!(
                "result for unknown mutant {}",
                outcome.id
            )));
        };
        if merged.iter().any(|(i, _)| *i == at) {
            return Err(Error::List(format!("mutant {} reported twice", outcome.id)));
        }
        merged.push((at, outcome));
    }
    merged.sort_by_key(|(i, _)| *i);
    Ok(merged.into_iter().map(|(_, o)| o).collect())
}

/// A file whose port literals differ per shard (`--port <file>=<port>[,<port>...]`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PortSpec {
    /// The file, relative to the tree.
    pub file: PathBuf,
    /// The port numbers written in it.
    pub ports: Vec<u16>,
}

impl PortSpec {
    /// Parses `<file>=<port>[,<port>...]`.
    ///
    /// # Errors
    /// [`Error::Usage`] for a missing `=` or a port that is not a number.
    pub fn parse(text: &str) -> Result<Self, Error> {
        let bad = || Error::Usage(format!("--port {text}: expected <file>=<port>[,<port>...]"));
        let (file, ports) = text.split_once('=').ok_or_else(bad)?;
        let ports: Result<Vec<u16>, _> = ports.split(',').map(|p| p.trim().parse()).collect();
        Ok(Self {
            file: PathBuf::from(file),
            ports: ports.map_err(|_| bad())?,
        })
    }
}

/// Replaces each whole number in `text` that equals one of `ports` with the port plus `offset`.
///
/// A number is a maximal run of ASCII digits, so `1234` in `ws://x:1234/` moves, but `12345` and `0.1234` pieces
/// that are longer or shorter runs do not match.
#[must_use]
pub fn shift_ports(text: &str, ports: &[u16], offset: u32) -> String {
    let mut out = String::with_capacity(text.len());
    let mut digits = String::new();
    let flush = |digits: &mut String, out: &mut String| {
        if let Ok(n) = digits.parse::<u32>()
            && ports.iter().any(|p| u32::from(*p) == n)
        {
            out.push_str(&(n + offset).to_string());
        } else {
            out.push_str(digits);
        }
        digits.clear();
    };
    for c in text.chars() {
        if c.is_ascii_digit() {
            digits.push(c);
        } else {
            flush(&mut digits, &mut out);
            out.push(c);
        }
    }
    flush(&mut digits, &mut out);
    out
}

/// The results file: one line per mutant.
#[must_use]
pub fn results_text(outcomes: &[Outcome]) -> String {
    outcomes.iter().fold(String::new(), |mut text, o| {
        text.push_str(&o.line());
        text.push('\n');
        text
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runner::Status;

    fn mutant(id: &str) -> Mutant {
        Mutant {
            id: id.into(),
            file: "f".into(),
            find: "x".into(),
            repl: "y".into(),
            occ: None,
            desc: String::new(),
            check: None,
        }
    }

    fn outcome(id: &str, status: Status) -> Outcome {
        Outcome {
            id: id.into(),
            desc: String::new(),
            status,
            first_fail: String::new(),
            secs: 1.0,
            log: PathBuf::from(format!("{id}.log")),
        }
    }

    /// Round-robin, never more workers than mutants, every index once.
    #[test]
    fn shard_plan_spreads_round_robin() {
        assert_eq!(shard_plan(5, 2), vec![vec![0, 2, 4], vec![1, 3]]);
        assert_eq!(shard_plan(2, 8), vec![vec![0], vec![1]]);
        assert_eq!(shard_plan(3, 0), vec![vec![0, 1, 2]]);
        assert_eq!(shard_plan(0, 3).len(), 0);
        let plan = shard_plan(139, 4);
        let mut all: Vec<usize> = plan.into_iter().flatten().collect();
        all.sort_unstable();
        assert_eq!(all, (0..139).collect::<Vec<_>>());
    }

    /// Merging restores the list's order and refuses a repeated or unknown mutant.
    #[test]
    fn merge_orders_and_checks() {
        let order = [mutant("A"), mutant("B"), mutant("C")];
        let parts = vec![
            vec![outcome("C", Status::Killed), outcome("A", Status::Survived)],
            vec![outcome("B", Status::KilledTimeout)],
        ];
        let merged = merge(&order, parts).unwrap();
        let ids: Vec<_> = merged.iter().map(|o| o.id.as_str()).collect();
        assert_eq!(ids, ["A", "B", "C"]);
        assert!(
            merge(
                &order,
                vec![
                    vec![outcome("A", Status::Killed)],
                    vec![outcome("A", Status::Killed)]
                ]
            )
            .is_err()
        );
        assert!(merge(&order, vec![vec![outcome("Z", Status::Killed)]]).is_err());
        let partial = merge(&order, vec![vec![outcome("B", Status::Killed)]]).unwrap();
        assert_eq!(partial.len(), 1);
    }

    /// Port literals move by the shard's offset, whole numbers only.
    #[test]
    fn ports_shift_by_shard() {
        let spec = PortSpec::parse("apps/game/e2e/run.ts=4321,8787").unwrap();
        assert_eq!(spec.ports, [4321, 8787]);
        let src = "const a = 4321; url = `http://127.0.0.1:4321/x`; relay = 8787; other = 43210; v = 1.4321x";
        let shifted = shift_ports(src, &spec.ports, 20);
        assert!(shifted.contains("const a = 4341;"));
        assert!(shifted.contains("127.0.0.1:4341/x"));
        assert!(shifted.contains("relay = 8807;"));
        assert!(shifted.contains("other = 43210;"), "longer run untouched");
        assert!(
            shifted.contains("v = 1.4341x"),
            "digits after a dot are their own run"
        );
        assert_eq!(shift_ports(src, &spec.ports, 0), src);
        assert!(PortSpec::parse("nofile").is_err());
        assert!(PortSpec::parse("f=abc").is_err());
    }

    /// A port at the very end of the text moves too (the last digit run is flushed).
    #[test]
    fn a_trailing_port_is_shifted() {
        assert_eq!(shift_ports("port 4321", &[4321], 10), "port 4331");
        assert_eq!(shift_ports("4321", &[4321], 5), "4326");
    }
}
