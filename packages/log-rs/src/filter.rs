//! The scope filter grammar: `warn,net.rtc:debug,physics`.

use crate::level::Level;

/// A parsed filter spec.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Filter {
    /// Lowest severity that passes for every scope.
    floor: u8,
    /// Scope names that lower the floor for themselves and their dot-children.
    scopes: Vec<(String, u8)>,
}

impl Filter {
    /// Parses a spec; unknown tokens are ignored and the default floor is `error`.
    #[must_use]
    pub fn parse(spec: &str) -> Self {
        let mut floor: Option<u8> = None;
        let mut scopes = Vec::new();

        for token in spec.split(',').map(|entry| entry.trim().to_lowercase()) {
            if token.is_empty() {
                continue;
            }
            let level = if token == "*" {
                Some(Level::Debug)
            } else {
                Level::parse(&token)
            };

            if let Some(level) = level {
                floor = Some(floor.map_or(level.severity(), |known| known.min(level.severity())));
                continue;
            }
            let mut parts = token.split(':');
            let name = parts.next().unwrap_or_default();
            let level_text = parts.next();
            let severity = level_text.map_or(Some(Level::Debug), Level::parse);

            if parts.next().is_none()
                && !name.is_empty()
                && let Some(severity) = severity
            {
                scopes.push((name.to_owned(), severity.severity()));
            }
        }

        Self {
            floor: floor.unwrap_or_else(|| Level::Error.severity()),
            scopes,
        }
    }

    /// Reports whether a record of `level` in `scope` (if any) passes.
    #[must_use]
    pub fn is_enabled(&self, level: Level, scope: Option<&str>) -> bool {
        let severity = level.severity();

        severity >= self.floor
            || scope.is_some_and(|scope| {
                if scope.is_ascii() {
                    return self.scopes.iter().any(|(name, minimum)| {
                        severity >= *minimum
                            && scope
                                .get(..name.len())
                                .is_some_and(|prefix| prefix.eq_ignore_ascii_case(name))
                            && (scope.len() == name.len()
                                || scope.as_bytes().get(name.len()) == Some(&b'.'))
                    });
                }
                let lowered = scope.to_lowercase();
                self.scopes.iter().any(|(name, minimum)| {
                    severity >= *minimum
                        && (lowered == *name
                            || lowered
                                .strip_prefix(name.as_str())
                                .is_some_and(|rest| rest.starts_with('.')))
                })
            })
    }
}
