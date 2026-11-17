//! Finds repository paths inside free text (comments, markdown) and resolves them to repository-relative form.

/// True for a character that can be part of a path token: ASCII letters and digits, `_`, `.`, `/` and `-`.
#[must_use]
pub fn is_path_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '/' | '-')
}

/// Start of the path whose root directory (`docs/`, `apps/`, …) begins at byte `at` of `line`.
///
/// Any `./` or `../` segments right before the root belong to the path. `None` when the root is part of a longer
/// word or path, such as a URL (`…/r186/docs/…`) or another repository (`../odinlite-game/docs/…`).
#[must_use]
pub fn path_start(line: &str, at: usize) -> Option<usize> {
    let mut start = at;
    loop {
        let before = line.get(..start)?;
        if before.ends_with("../") {
            start -= 3;
        } else if before.ends_with("./") {
            start -= 2;
        } else {
            break;
        }
    }
    let before = line.get(..start)?;
    match before.chars().next_back() {
        Some(c) if is_path_char(c) => None,
        _ => Some(start),
    }
}

/// The longest run of path characters at the start of `text`.
#[must_use]
pub fn path_token(text: &str) -> &str {
    let end = text.find(|c: char| !is_path_char(c)).unwrap_or(text.len());
    text.get(..end).unwrap_or_default()
}

/// Resolves `relative`, written in `from_file` after the `./`/`../` segments `prefix`, to a repository-relative path.
///
/// With an empty prefix the path is already repository-relative. A path that climbs above the repository keeps a
/// leading `..`, so it never matches a repository file.
#[must_use]
pub fn resolve(from_file: &str, prefix: &str, relative: &str) -> String {
    if prefix.is_empty() {
        return normalize(relative);
    }
    let directory = from_file.rsplit_once('/').map_or("", |(dir, _)| dir);
    normalize(&format!("{directory}/{prefix}{relative}"))
}

/// Removes `.` segments, empty segments and `name/..` pairs from a `/`-separated path.
#[must_use]
pub fn normalize(path: &str) -> String {
    let mut parts: Vec<&str> = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                if parts.last().is_some_and(|last| *last != "..") {
                    let _ = parts.pop();
                } else {
                    parts.push("..");
                }
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

#[cfg(test)]
mod tests {
    //! Path boundaries and resolution.

    use super::*;

    /// A bare root, a `../` chain and a quote before it all start a path.
    #[test]
    fn starts_a_path_after_punctuation_or_dot_segments() {
        assert_eq!(path_start("see docs/a.md", 4), Some(4));
        assert_eq!(path_start("(`../../docs/a.md`)", 8), Some(2));
        assert_eq!(path_start("./docs/a.md", 2), Some(0));
    }

    /// A root inside a URL or another repository's path is not a path of this repository.
    #[test]
    fn rejects_roots_inside_longer_paths() {
        let url = "https://github.com/mrdoob/three.js/blob/r186/docs/pages/TSL.html.md";
        assert_eq!(path_start(url, url.find("docs/").unwrap()), None);
        let other = "`../odinlite-game/docs/specs/a.md`";
        assert_eq!(path_start(other, other.find("docs/").unwrap()), None);
    }

    /// Relative segments resolve against the citing file's directory.
    #[test]
    fn resolves_relative_paths_from_the_file() {
        assert_eq!(resolve("apps/game/src/a.ts", "", "docs/x.md"), "docs/x.md");
        assert_eq!(
            resolve(
                "docs/specs/game/shell.md",
                "../../../",
                "apps/game/src/a.ts"
            ),
            "apps/game/src/a.ts"
        );
        assert_eq!(resolve("a.ts", "../", "docs/x.md"), "../docs/x.md");
    }

    /// The token stops at the first character a path cannot hold.
    #[test]
    fn token_stops_at_non_path_characters() {
        assert_eq!(path_token("docs/a.md#x"), "docs/a.md");
        assert_eq!(
            path_token("packages/sim/src/ffi.rs::Setup`"),
            "packages/sim/src/ffi.rs"
        );
    }
}
