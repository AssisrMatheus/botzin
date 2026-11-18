//! The mutant list: parsing, the anchor rules and applying one mutant to a source text.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::Error;

/// One mutant as the list file writes it.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
struct Raw {
    /// The mutant id, unique across the lists of one run.
    id: String,
    /// A key of the `--file` map, or a path relative to the root.
    file: String,
    /// The text to replace.
    find: String,
    /// The replacement (`repl` or `replace`).
    #[serde(alias = "replace")]
    repl: String,
    /// Which match to replace when `find` occurs more than once (`occ` or `occurrence`, from 0).
    #[serde(alias = "occurrence")]
    occ: Option<usize>,
    /// What the mutant breaks, for the report.
    #[serde(default)]
    desc: String,
    /// A command line that replaces the run's check for this mutant.
    check: Option<String>,
}

/// One mutant.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Mutant {
    /// The id.
    pub id: String,
    /// The target file, relative to the root.
    pub file: PathBuf,
    /// The text to replace.
    pub find: String,
    /// The replacement.
    pub repl: String,
    /// Which match to replace (from 0); `None` requires `find` to match exactly once.
    pub occ: Option<usize>,
    /// What the mutant breaks.
    pub desc: String,
    /// A per-mutant check command line.
    pub check: Option<String>,
}

/// Maps the list's `file` keys to paths relative to the root.
pub type FileMap = BTreeMap<String, PathBuf>;

/// Parses one list (a JSON array), resolving `file` through `files` (a key not in the map is taken as a path).
///
/// # Errors
/// [`Error::List`] for invalid JSON, a duplicate id or an empty `find`.
pub fn parse_list(json: &str, files: &FileMap) -> Result<Vec<Mutant>, Error> {
    let raw: Vec<Raw> = serde_json::from_str(json).map_err(|e| Error::List(e.to_string()))?;
    let mut seen = BTreeSet::new();
    let mut out = Vec::with_capacity(raw.len());
    for r in raw {
        if r.find.is_empty() {
            return Err(Error::List(format!("{}: empty find", r.id)));
        }
        if !seen.insert(r.id.clone()) {
            return Err(Error::List(format!("duplicate id {}", r.id)));
        }
        let file = files
            .get(&r.file)
            .cloned()
            .unwrap_or_else(|| PathBuf::from(&r.file));
        out.push(Mutant {
            id: r.id,
            file,
            find: r.find,
            repl: r.repl,
            occ: r.occ,
            desc: r.desc,
            check: r.check,
        });
    }
    Ok(out)
}

/// Joins several lists, refusing an id used twice.
///
/// # Errors
/// [`Error::List`] for a duplicate id across lists.
pub fn merge_lists(lists: Vec<Vec<Mutant>>) -> Result<Vec<Mutant>, Error> {
    let mut seen = BTreeSet::new();
    let mut all = Vec::new();
    for mutant in lists.into_iter().flatten() {
        if !seen.insert(mutant.id.clone()) {
            return Err(Error::List(format!(
                "duplicate id {} across lists",
                mutant.id
            )));
        }
        all.push(mutant);
    }
    Ok(all)
}

/// The distinct target files of `mutants`, in sorted order.
#[must_use]
pub fn targets(mutants: &[Mutant]) -> Vec<PathBuf> {
    let set: BTreeSet<&PathBuf> = mutants.iter().map(|m| &m.file).collect();
    set.into_iter().cloned().collect()
}

/// Applies `mutant` to `src`.
///
/// # Errors
/// [`Error::Anchors`] when `find` is absent, matches more than once without an `occ`, `occ` is out of range, or the
/// result equals `src` (an equivalent-by-construction mutant).
pub fn apply(src: &str, mutant: &Mutant) -> Result<String, Error> {
    let at: Vec<usize> = src.match_indices(&mutant.find).map(|(i, _)| i).collect();
    let fail = |why: String| Err(Error::Anchors(vec![format!("{}: {why}", mutant.id)]));
    let index = match (at.len(), mutant.occ) {
        (0, _) => return fail("find is not present".into()),
        (1, None) => 0,
        (n, None) => return fail(format!("find occurs {n} times and no occurrence is given")),
        (n, Some(o)) if o >= n => return fail(format!("occurrence {o} but find occurs {n} times")),
        (_, Some(o)) => o,
    };
    let Some(&start) = at.get(index) else {
        return fail("occurrence out of range".into());
    };
    let end = start + mutant.find.len();
    let (Some(head), Some(tail)) = (src.get(..start), src.get(end..)) else {
        return fail("match not on a character boundary".into());
    };
    let mutated = format!("{head}{}{tail}", mutant.repl);
    if mutated == src {
        return fail("the replacement equals the find".into());
    }
    Ok(mutated)
}

/// Checks every mutant's anchor against the text `read` returns for its file; one message per problem.
pub fn check_anchors(
    mutants: &[Mutant],
    read: &mut dyn FnMut(&Path) -> Result<String, Error>,
) -> Vec<String> {
    let mut problems = Vec::new();
    let mut cache: BTreeMap<PathBuf, String> = BTreeMap::new();
    for mutant in mutants {
        if !cache.contains_key(&mutant.file) {
            match read(&mutant.file) {
                Ok(text) => {
                    let _ = cache.insert(mutant.file.clone(), text);
                }
                Err(e) => {
                    problems.push(format!("{}: {e}", mutant.id));
                    continue;
                }
            }
        }
        if let Some(text) = cache.get(&mutant.file)
            && let Err(Error::Anchors(more)) = apply(text, mutant)
        {
            problems.extend(more);
        }
    }
    problems
}

#[cfg(test)]
mod tests {
    use super::*;

    fn files() -> FileMap {
        FileMap::from([("tp".to_string(), PathBuf::from("src/tp.ts"))])
    }

    fn mutant(find: &str, repl: &str, occ: Option<usize>) -> Mutant {
        Mutant {
            id: "M".into(),
            file: "f".into(),
            find: find.into(),
            repl: repl.into(),
            occ,
            desc: String::new(),
            check: None,
        }
    }

    /// Both spellings of the replacement and the occurrence parse, and a key resolves through the map.
    #[test]
    fn parses_both_spellings() {
        let json = r#"[{"id":"A","file":"tp","find":"x","repl":"y","occ":1,"desc":"d"},
                       {"id":"B","file":"other.ts","find":"x","replace":"z","occurrence":0,"check":"bun test a"}]"#;
        let list = parse_list(json, &files()).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].file, PathBuf::from("src/tp.ts"));
        assert_eq!((list[0].occ, list[0].repl.as_str()), (Some(1), "y"));
        assert_eq!(list[1].file, PathBuf::from("other.ts"));
        assert_eq!(list[1].repl, "z");
        assert_eq!(list[1].check.as_deref(), Some("bun test a"));
    }

    /// A duplicate id, an empty find and bad JSON are refused.
    #[test]
    fn refuses_bad_lists() {
        let dup = r#"[{"id":"A","file":"f","find":"x","repl":"y"},{"id":"A","file":"f","find":"x","repl":"y"}]"#;
        assert!(parse_list(dup, &files()).is_err());
        let empty = r#"[{"id":"A","file":"f","find":"","repl":"y"}]"#;
        assert!(parse_list(empty, &files()).is_err());
        assert!(parse_list("{", &files()).is_err());
        let a = parse_list(r#"[{"id":"A","file":"f","find":"x","repl":"y"}]"#, &files()).unwrap();
        let b = a.clone();
        assert!(merge_lists(vec![a, b]).is_err());
    }

    /// An anchor must match once, or at the given occurrence.
    #[test]
    fn anchors_match_once_or_at_the_occurrence() {
        let src = "a=1; a=1; b=2;";
        assert_eq!(
            apply(src, &mutant("b=2", "b=3", None)).unwrap(),
            "a=1; a=1; b=3;"
        );
        assert!(apply(src, &mutant("a=1", "a=9", None)).is_err());
        assert_eq!(
            apply(src, &mutant("a=1", "a=9", Some(1))).unwrap(),
            "a=1; a=9; b=2;"
        );
        assert_eq!(
            apply(src, &mutant("a=1", "a=9", Some(0))).unwrap(),
            "a=9; a=1; b=2;"
        );
        assert!(apply(src, &mutant("a=1", "a=9", Some(2))).is_err());
        assert!(apply(src, &mutant("zz", "y", None)).is_err());
        assert!(apply(src, &mutant("b=2", "b=2", None)).is_err());
    }

    /// `check_anchors` lists every bad anchor and an unreadable file.
    #[test]
    fn check_anchors_reports_each_problem() {
        let mut ok = mutant("b", "c", None);
        ok.id = "OK".into();
        let mut missing = mutant("zz", "c", None);
        missing.id = "MISS".into();
        let mut gone = mutant("b", "c", None);
        gone.id = "GONE".into();
        gone.file = "gone".into();
        let mut read = |p: &Path| {
            if p == Path::new("f") {
                Ok("abc".to_string())
            } else {
                Err(Error::List("no such file".into()))
            }
        };
        let problems = check_anchors(&[ok, missing, gone], &mut read);
        assert_eq!(problems.len(), 2, "{problems:?}");
        assert!(problems.iter().any(|p| p.starts_with("MISS:")));
        assert!(problems.iter().any(|p| p.starts_with("GONE:")));
    }
}
