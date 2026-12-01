//! The content pack as the validator holds it in its staged documents: a binary image of the parsed pack (T-530).
//!
//! The sim reads the content pack as JSON (1.8 MB for the released content), and parsing it is the costliest piece of
//! creating a match: 3.2 ms natively and about 3.4 ms in the validator's WebAssembly under V8, more than a third of the
//! Workers Free CPU limit of one Durable Object alarm. The pack never changes for a release, so `sim-derive stage`
//! writes the validation layout's content document as this image instead, derived from the JSON once on the local
//! machine: `BZCP`, a format byte, then the [`ContentPack`] as `MessagePack` with named fields (self-describing, so
//! the pack's optional and skipped fields round-trip, and every float keeps its exact bits). The validator decodes it
//! in about a third of the time and creates exactly the match the JSON creates ([`botzin_sim::ffi::Session::create_replay`]);
//! the pack is checked like the JSON's (`validate_content`). The release's `content.json`, which the game loads, stays
//! JSON, and the validator still takes a JSON content document (a derived documents directory holds one).
// spec: docs/specs/networking/match-validator.md#documents
// INV-NET-010

use botzin_game_schema::content::ContentPack;

/// Bytes that open an image.
pub const MAGIC: &[u8; 4] = b"BZCP";

/// The image format.
pub const FORMAT: u8 = 1;

/// Whether `bytes` are an image (else they are the pack's JSON).
#[must_use]
pub fn is_image(bytes: &[u8]) -> bool {
    bytes.starts_with(MAGIC)
}

/// The image of `pack`.
///
/// # Errors
///
/// The encoder's error text, which the pack's types never give.
pub fn encode(pack: &ContentPack) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(1 << 20);

    out.extend_from_slice(MAGIC);
    out.push(FORMAT);
    rmp_serde::encode::write_named(&mut out, pack).map_err(|error| error.to_string())?;
    Ok(out)
}

/// The image of the content pack JSON `json`.
///
/// # Errors
///
/// When `json` is not a content pack, or the encoder's error text.
pub fn from_json(json: &[u8]) -> Result<Vec<u8>, String> {
    let pack: ContentPack = serde_json::from_slice(json).map_err(|error| error.to_string())?;

    encode(&pack)
}

/// The pack an image holds.
///
/// # Errors
///
/// When `bytes` are not an image of this format or do not decode to a pack.
pub fn decode(bytes: &[u8]) -> Result<ContentPack, &'static str> {
    let body = bytes
        .strip_prefix(MAGIC.as_slice())
        .and_then(|rest| rest.strip_prefix(&[FORMAT]))
        .ok_or("not a content image")?;

    rmp_serde::from_slice(body).map_err(|_| "the content image does not decode")
}

#[cfg(test)]
mod tests {
    use super::{decode, encode, from_json, is_image};
    use botzin_game_schema::content::ContentPack;

    /// The pack of every content JSON the tests can read: the synthetic fixture's, and the released one under `work/`
    /// when it is there.
    fn packs() -> Vec<(String, Vec<u8>)> {
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../..");
        let mut found = vec![(
            "content.mvp.json".to_owned(),
            include_bytes!("../../game-schema/fixtures/content.mvp.json").to_vec(),
        )];

        let released = "work/sim/dev/world_1/content.json";

        if let Ok(bytes) = std::fs::read(format!("{root}/{released}")) {
            found.push((released.to_owned(), bytes));
        }
        found
    }

    /// An image decodes to exactly the pack its JSON parses to, and encoding is deterministic.
    #[test]
    fn an_image_holds_exactly_the_pack_of_its_json() {
        for (name, json) in packs() {
            let pack: ContentPack = serde_json::from_slice(&json).unwrap();
            let image = from_json(&json).unwrap();

            assert!(is_image(&image), "{name}");
            assert!(!is_image(&json), "{name}");
            assert_eq!(decode(&image).unwrap(), pack, "{name}");
            assert_eq!(encode(&decode(&image).unwrap()).unwrap(), image, "{name}");
            assert!(
                image.len() < json.len(),
                "{name}: the image is smaller than the JSON"
            );
        }
    }

    /// A damaged or foreign image is refused, never decoded into another pack.
    #[test]
    fn a_damaged_image_is_refused() {
        let (_, json) = packs().remove(0);
        let image = from_json(&json).unwrap();
        let mut other_format = image.clone();

        other_format[4] = 2;
        assert!(decode(&other_format).is_err());
        assert!(decode(&image[..image.len() / 2]).is_err());
        assert!(decode(&json).is_err());
    }
}
