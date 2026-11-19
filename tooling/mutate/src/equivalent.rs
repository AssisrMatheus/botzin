//! The equivalence list check: every survivor must be listed with a reason, or a named deferral.

use std::collections::BTreeMap;

use crate::runner::{Outcome, Status};

/// The verdict of the check.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Verdict {
    /// Survivors listed with a reason (id, reason).
    pub explained: Vec<(String, String)>,
    /// Survivors missing from the list, or listed without a reason.
    pub unexplained: Vec<String>,
}

impl Verdict {
    /// PASS only when no survivor is unexplained.
    #[must_use]
    pub fn pass(&self) -> bool {
        self.unexplained.is_empty()
    }
}

/// The id at the start of `text`: letters, digits and `_`, plus a `-` between digits once a digit was read (`R2-05`),
/// so a dash that starts the reason (`R01 - why`, `R01-` at a line end) stays out of the id.
fn id_prefix(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut id = String::new();
    for (i, &c) in chars.iter().enumerate() {
        let dash_in_id = c == '-'
            && id.chars().any(|d| d.is_ascii_digit())
            && chars.get(i + 1).is_some_and(char::is_ascii_digit);
        if c.is_ascii_alphanumeric() || c == '_' || dash_in_id {
            id.push(c);
        } else {
            break;
        }
    }
    id
}

/// Reads the list: a text or Markdown file where a line (or table row) starts with a mutant id followed by its
/// reason, for example `- V16: reason`, `V16 reason` or `| V16 | yes | reason |`. Returns id to reason; an id with
/// nothing after it maps to an empty reason.
#[must_use]
pub fn parse(text: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    for line in text.lines() {
        let trimmed = line.trim_start_matches(|c: char| c.is_whitespace() || "-*|>`".contains(c));
        let id = id_prefix(trimmed);
        // An id is a letter prefix and digits (T04, V65i, R01), which keeps words such as `Each` out.
        let looks_like_id = id.chars().next().is_some_and(|c| c.is_ascii_uppercase())
            && id.chars().any(|c| c.is_ascii_digit());
        if !looks_like_id {
            continue;
        }
        let rest = trimmed.get(id.len()..).unwrap_or_default();
        let reason = rest
            .trim_matches(|c: char| c.is_whitespace() || ":|-—`*".contains(c))
            .to_string();
        let _ = map.entry(id).or_insert(reason);
    }
    map
}

/// Judges the survivors of `outcomes` against `listed`.
#[must_use]
pub fn check(outcomes: &[Outcome], listed: &BTreeMap<String, String>) -> Verdict {
    let mut explained = Vec::new();
    let mut unexplained = Vec::new();
    for outcome in outcomes.iter().filter(|o| o.status == Status::Survived) {
        match listed.get(&outcome.id) {
            Some(reason) if !reason.is_empty() => {
                explained.push((outcome.id.clone(), reason.clone()));
            }
            _ => unexplained.push(outcome.id.clone()),
        }
    }
    Verdict {
        explained,
        unexplained,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn outcome(id: &str, status: Status) -> Outcome {
        Outcome {
            id: id.into(),
            desc: String::new(),
            status,
            first_fail: String::new(),
            secs: 0.0,
            log: PathBuf::new(),
        }
    }

    /// Bullets, tables, colons and bare lines parse; prose does not.
    #[test]
    fn parses_the_shapes_validators_write() {
        let text = "# Title\nEach was read against the source.\n| Mutant | Why |\n| T04 | clamp is already applied |\n- V16: equal on every call\nV20 same control flow\n- N02\n`R01` | deferred: a later task adds the case\n";
        let map = parse(text);
        assert_eq!(
            map.get("T04").map(String::as_str),
            Some("clamp is already applied")
        );
        assert_eq!(
            map.get("V16").map(String::as_str),
            Some("equal on every call")
        );
        assert_eq!(
            map.get("V20").map(String::as_str),
            Some("same control flow")
        );
        assert_eq!(map.get("N02").map(String::as_str), Some(""));
        // V8 (session 9): a dashed id keeps its dash; a dash after the id starts the reason.
        let dashed = parse("- R2-05: equal after the clamp\nR01 - a dash after the id\n");
        assert_eq!(
            dashed.get("R2-05").map(String::as_str),
            Some("equal after the clamp")
        );
        assert_eq!(
            dashed.get("R01").map(String::as_str),
            Some("a dash after the id")
        );
        assert_eq!(
            map.get("R01").map(String::as_str),
            Some("deferred: a later task adds the case")
        );
        assert!(
            !map.contains_key("Each") && !map.contains_key("Mutant") && !map.contains_key("Title")
        );
    }

    /// PASS only when each survivor has a non-empty reason; killed mutants need none.
    #[test]
    fn passes_only_when_every_survivor_is_explained() {
        let outcomes = [
            outcome("A", Status::Survived),
            outcome("B", Status::Killed),
            outcome("C", Status::Survived),
            outcome("D", Status::Survived),
        ];
        let listed = BTreeMap::from([
            ("A".to_string(), "equivalent".to_string()),
            ("C".to_string(), String::new()),
        ]);
        let verdict = check(&outcomes, &listed);
        assert!(!verdict.pass());
        assert_eq!(
            verdict.explained,
            [("A".to_string(), "equivalent".to_string())]
        );
        assert_eq!(verdict.unexplained, ["C", "D"]);
        let all = BTreeMap::from([
            ("A".to_string(), "x".to_string()),
            ("C".to_string(), "y".to_string()),
            ("D".to_string(), "z".to_string()),
        ]);
        assert!(check(&outcomes, &all).pass());
    }
}
