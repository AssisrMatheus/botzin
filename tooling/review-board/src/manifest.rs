//! The manifest: the list of items the owner is asked to decide, parsed strictly.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

/// Why a manifest could not be used.
#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum ManifestError {
    /// The text is not JSON of the manifest's shape.
    #[error("manifest is not valid: {0}")]
    Parse(String),
    /// The manifest has no items.
    #[error("manifest has no items")]
    NoItems,
    /// An item id is empty.
    #[error("item {0} has an empty id")]
    EmptyId(usize),
    /// Two items share an id.
    #[error("duplicate item id {0:?}")]
    DuplicateId(String),
    /// A choice is empty or repeated within its item.
    #[error("item {0:?} has an empty or repeated choice")]
    BadChoice(String),
    /// A compare's images are not all PNGs of one size.
    #[error("compare {index} of item {item:?}: {reason}")]
    BadCompare {
        /// The item that lists the compare.
        item: String,
        /// Position of the compare in the item.
        index: usize,
        /// What is wrong.
        reason: String,
    },
    /// A listed image does not exist as a file.
    #[error("image {path:?} of item {item:?} is not a file")]
    MissingImage {
        /// The item that lists the image.
        item: String,
        /// The resolved path that was checked.
        path: String,
    },
}

/// A labelled rectangle in an image's own pixel coordinates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Highlight {
    /// Left edge, in pixels.
    pub x: u32,
    /// Top edge, in pixels.
    pub y: u32,
    /// Width, in pixels.
    pub w: u32,
    /// Height, in pixels.
    pub h: u32,
    /// Text drawn on the outline.
    #[serde(default)]
    pub label: String,
}

/// One image of an item.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Image {
    /// File path, absolute or relative to the manifest's directory.
    pub path: String,
    /// Text shown under the image.
    #[serde(default)]
    pub caption: String,
    /// Outlines drawn over the image.
    #[serde(default)]
    pub highlights: Vec<Highlight>,
}

/// Two same-size images compared with a drag needle, each with an optional masked version.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Compare {
    /// Text shown under the compare.
    #[serde(default)]
    pub caption: String,
    /// Image left of the needle (PNG, path as for [`Image::path`]).
    pub left: String,
    /// Image right of the needle.
    pub right: String,
    /// Masked version of `left`, shown by the Masked toggle.
    #[serde(default)]
    pub left_masked: Option<String>,
    /// Masked version of `right`.
    #[serde(default)]
    pub right_masked: Option<String>,
    /// Corner label of the left image.
    #[serde(default = "default_left")]
    pub left_label: String,
    /// Corner label of the right image.
    #[serde(default = "default_right")]
    pub right_label: String,
    /// Outlines drawn over both sides.
    #[serde(default)]
    pub highlights: Vec<Highlight>,
}

/// Default corner label of the left image.
fn default_left() -> String {
    "left".into()
}

/// Default corner label of the right image.
fn default_right() -> String {
    "right".into()
}

/// One decision the owner is asked to make.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Item {
    /// Unique identifier reported in answers.
    pub id: String,
    /// Heading of the item.
    pub title: String,
    /// Description, plain text with blank-line paragraphs.
    #[serde(default)]
    pub body: String,
    /// What the owner should check, shown above the images as "What to check".
    #[serde(default)]
    pub look_for: String,
    /// Images shown with the item, in order.
    #[serde(default)]
    pub images: Vec<Image>,
    /// Drag-needle compares shown after the images, in order.
    #[serde(default)]
    pub compares: Vec<Compare>,
    /// Choice buttons; when empty the item needs no answer.
    #[serde(default)]
    pub choices: Vec<String>,
    /// Whether the page shows a free-text note box.
    #[serde(default)]
    pub note: bool,
}

/// The whole manifest.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    /// Page title.
    pub title: String,
    /// Introduction shown above the items.
    #[serde(default)]
    pub intro: String,
    /// The items, in display order.
    pub items: Vec<Item>,
}

impl Manifest {
    /// Parses and validates manifest JSON (not the image files, which [`crate::board::Board::new`] checks).
    ///
    /// # Errors
    ///
    /// [`ManifestError`] for malformed JSON, unknown fields, no items, empty or duplicate ids, and empty or
    /// repeated choices.
    pub fn parse(text: &str) -> Result<Self, ManifestError> {
        let manifest: Self =
            serde_json::from_str(text).map_err(|e| ManifestError::Parse(e.to_string()))?;
        if manifest.items.is_empty() {
            return Err(ManifestError::NoItems);
        }
        let mut ids = HashSet::new();
        for (index, item) in manifest.items.iter().enumerate() {
            if item.id.is_empty() {
                return Err(ManifestError::EmptyId(index));
            }
            if !ids.insert(item.id.as_str()) {
                return Err(ManifestError::DuplicateId(item.id.clone()));
            }
            let mut choices = HashSet::new();
            if item
                .choices
                .iter()
                .any(|c| c.is_empty() || !choices.insert(c.as_str()))
            {
                return Err(ManifestError::BadChoice(item.id.clone()));
            }
        }
        Ok(manifest)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A minimal valid manifest parses and fills the defaults.
    #[test]
    fn parses_minimal() {
        let m = Manifest::parse(r#"{"title":"T","items":[{"id":"a","title":"A"}]}"#).unwrap();
        assert_eq!(m.intro, "");
        assert!(m.items[0].choices.is_empty() && !m.items[0].note);
    }

    /// The full schema parses.
    #[test]
    fn parses_full() {
        let m = Manifest::parse(
            r#"{"title":"T","intro":"i","items":[{"id":"a","title":"A","body":"b",
            "look_for":"edges","images":[{"path":"x.png","caption":"c",
            "highlights":[{"x":1,"y":2,"w":3,"h":4,"label":"L"}]}],
            "compares":[{"left":"l.png","right":"r.png","right_masked":"rm.png"}],"choices":["approve","reject"],"note":true}]}"#,
        )
        .unwrap();
        assert_eq!(m.items[0].images[0].caption, "c");
        assert_eq!(m.items[0].choices, ["approve", "reject"]);
        assert_eq!(m.items[0].look_for, "edges");
        assert_eq!(m.items[0].images[0].highlights[0].w, 3);
        let c = &m.items[0].compares[0];
        assert_eq!(
            (c.left_label.as_str(), c.right_label.as_str()),
            ("left", "right")
        );
        assert_eq!(c.left_masked, None);
        assert_eq!(c.right_masked.as_deref(), Some("rm.png"));
    }

    /// Bad manifests are refused with a specific error.
    #[test]
    fn rejects_bad() {
        let item = |s: &str| format!(r#"{{"title":"T","items":[{s}]}}"#);
        assert!(matches!(Manifest::parse("{"), Err(ManifestError::Parse(_))));
        assert_eq!(
            Manifest::parse(r#"{"title":"T","items":[]}"#),
            Err(ManifestError::NoItems)
        );
        assert!(matches!(
            Manifest::parse(&item(r#"{"id":"a","title":"A","extra":1}"#)),
            Err(ManifestError::Parse(_))
        ));
        assert_eq!(
            Manifest::parse(&item(r#"{"id":"","title":"A"}"#)),
            Err(ManifestError::EmptyId(0))
        );
        assert_eq!(
            Manifest::parse(&item(r#"{"id":"a","title":"A"},{"id":"a","title":"B"}"#)),
            Err(ManifestError::DuplicateId("a".into()))
        );
        assert_eq!(
            Manifest::parse(&item(r#"{"id":"a","title":"A","choices":["x","x"]}"#)),
            Err(ManifestError::BadChoice("a".into()))
        );
        assert_eq!(
            Manifest::parse(&item(r#"{"id":"a","title":"A","choices":[""]}"#)),
            Err(ManifestError::BadChoice("a".into()))
        );
    }
}
