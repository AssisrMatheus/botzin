//! The content keys an entity's content index refers to.

use std::collections::BTreeMap;

use botzin_game_schema::content::ContentPack;
use serde::Deserialize;
use serde_json::Value;

/// The sorted bot and weapon keys of a content pack (ADR 0011: "position of `defId` in the sorted keys of
/// `bots` or `weapons`"). Writer and reader must hold the same pack.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ContentIndex {
    /// Sorted keys of `ContentPack.bots`.
    pub(crate) bots: Vec<String>,
    /// Sorted keys of `ContentPack.weapons`.
    pub(crate) weapons: Vec<String>,
    /// Sorted keys of `ContentPack.field_items.defs`.
    pub(crate) items: Vec<String>,
}

/// The two maps of a content document whose keys the index needs; every other field is ignored.
#[derive(Deserialize)]
struct Keys {
    /// `bots`, values unused.
    bots: BTreeMap<String, Value>,
    /// `weapons`, values unused.
    weapons: BTreeMap<String, Value>,
    /// `fieldItems`, of which only `defs` is read.
    #[serde(rename = "fieldItems")]
    field_items: FieldItemKeys,
}

/// The `defs` map of a content document's `fieldItems`.
#[derive(Deserialize)]
struct FieldItemKeys {
    /// `fieldItems.defs`, values unused.
    defs: BTreeMap<String, Value>,
}

impl ContentIndex {
    /// Indexes a loaded pack (its maps are already sorted by key).
    #[must_use]
    pub fn from_pack(pack: &ContentPack) -> Self {
        Self {
            bots: pack.bots.keys().cloned().collect(),
            weapons: sorted_weapons(pack.weapons.iter().map(|(key, weapon)| {
                (
                    key.as_str(),
                    weapon
                        .sub_projectile
                        .as_ref()
                        .map(|child| child.name.as_str()),
                )
            })),
            items: pack.field_items.defs.keys().cloned().collect(),
        }
    }

    /// Indexes the `bots` and `weapons` keys of a content JSON document.
    ///
    /// # Errors
    ///
    /// If the text is not JSON with object-valued `bots` and `weapons`.
    pub fn from_content_json(text: &str) -> Result<Self, serde_json::Error> {
        let keys: Keys = serde_json::from_str(text)?;
        Ok(Self {
            bots: keys.bots.into_keys().collect(),
            weapons: sorted_weapons(keys.weapons.iter().map(|(key, weapon)| {
                (
                    key.as_str(),
                    weapon
                        .pointer("/subProjectile/name")
                        .and_then(Value::as_str),
                )
            })),
            items: keys.field_items.defs.into_keys().collect(),
        })
    }

    /// Position of a bot key.
    pub(crate) fn bot(&self, key: &str) -> Option<usize> {
        self.bots
            .binary_search_by(|probe| probe.as_str().cmp(key))
            .ok()
    }

    /// Position of a field-item key.
    pub(crate) fn item(&self, key: &str) -> Option<usize> {
        self.items
            .binary_search_by(|probe| probe.as_str().cmp(key))
            .ok()
    }

    /// Position of a weapon key.
    pub(crate) fn weapon(&self, key: &str) -> Option<usize> {
        self.weapons
            .binary_search_by(|probe| probe.as_str().cmp(key))
            .ok()
    }
}

/// The shared definition table contains mounted items and every distinct secondary projectile shape.
fn sorted_weapons<'a>(
    definitions: impl Iterator<Item = (&'a str, Option<&'a str>)>,
) -> Vec<String> {
    let mut names: Vec<_> = definitions
        .flat_map(|(key, child)| std::iter::once(key).chain(child))
        .map(str::to_owned)
        .collect();
    names.sort_unstable();
    names.dedup();
    names
}
