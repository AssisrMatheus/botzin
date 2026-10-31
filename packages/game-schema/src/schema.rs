//! JSON Schema generation for the four documents.

use schemars::{JsonSchema, Schema, schema_for};

use crate::content::ContentPack;
use crate::input::TickInputs;
use crate::snapshot::RenderSnapshot;
use crate::state::MatchState;

/// The documents this crate defines, with the file their schema is committed to under `schema/`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Document {
    /// [`ContentPack`].
    Content,
    /// [`MatchState`].
    State,
    /// [`TickInputs`].
    Input,
    /// [`RenderSnapshot`].
    Snapshot,
}

impl Document {
    /// Every document, in a fixed order.
    pub const ALL: [Self; 4] = [Self::Content, Self::State, Self::Input, Self::Snapshot];

    /// File name of the committed schema.
    #[must_use]
    pub const fn file_name(self) -> &'static str {
        match self {
            Self::Content => "content.schema.json",
            Self::State => "state.schema.json",
            Self::Input => "input.schema.json",
            Self::Snapshot => "snapshot.schema.json",
        }
    }

    /// Generates the document's JSON Schema (draft 2020-12) from the Rust types.
    #[must_use]
    pub fn schema(self) -> Schema {
        match self {
            Self::Content => with_id::<ContentPack>(self),
            Self::State => with_id::<MatchState>(self),
            Self::Input => with_id::<TickInputs>(self),
            Self::Snapshot => with_id::<RenderSnapshot>(self),
        }
    }

    /// The schema as the pretty-printed text committed under `schema/`, ending with a newline.
    ///
    /// # Errors
    ///
    /// If the schema cannot be serialised (never for these types).
    pub fn schema_text(self) -> Result<String, serde_json::Error> {
        let mut text = serde_json::to_string_pretty(&self.schema())?;
        text.push('\n');
        Ok(text)
    }
}

/// Generates `T`'s schema and gives it a stable `$id`.
fn with_id<T: JsonSchema>(document: Document) -> Schema {
    let mut schema = schema_for!(T);
    let _previous = schema.insert(
        "$id".to_owned(),
        format!("https://botzin.local/schema/{}", document.file_name()).into(),
    );
    schema
}
