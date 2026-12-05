//! The directory's absence evidence (T-555; contract `docs/specs/networking/classic-directory.md#ranked-absence-evidence`): what the trusted
//! directory recorded about a seat's absences in one match, passed to the validator out of band, never read from the
//! replay or from a client.
//!
//! ```json
//! { "matchId": "<64 hex>", "absences": [ { "client": 1, "from": 1201, "to": 4300 | null, "key": "<64 hex>" | null } ] }
//! ```
//!
//! `from` is the first neutral tick, `to` the last (`null`: the seat did not come back inside the replay), `key` the
//! public key the reclaiming seat registered for its next signing epoch (`null`: its header key).

use serde::Deserialize;
use sha2::{Digest, Sha256};

/// One absence the directory attests.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Absence {
    /// The absent seat's client id.
    pub client: u8,
    /// The first neutral tick.
    pub from: u32,
    /// The last neutral tick; `None` when the seat did not come back.
    pub to: Option<u32>,
    /// The key of the seat's next signing epoch; `None` for its header key.
    pub key: Option<[u8; 32]>,
}

/// The directory's evidence for one match.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Evidence {
    /// The match id it is about (the replay's `signatures.matchId`).
    pub match_id: [u8; 32],
    /// The absences, in no required order.
    pub absences: Vec<Absence>,
    /// `SHA-256` of the document's bytes: what a persisted validation state binds.
    pub digest: [u8; 32],
}

/// The JSON document.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Document {
    /// Hex match id.
    match_id: String,
    /// The absences.
    absences: Vec<AbsenceDocument>,
}

/// One absence of the JSON document.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AbsenceDocument {
    /// Client id.
    client: u8,
    /// First neutral tick.
    from: u32,
    /// Last neutral tick, or null.
    to: Option<u32>,
    /// Hex key, or null.
    #[serde(default)]
    key: Option<String>,
}

/// 32 bytes from 64 lowercase hex characters.
fn hex32(text: &str) -> Option<[u8; 32]> {
    let bytes = text.as_bytes();
    let mut out = [0; 32];

    if bytes.len() != 64 {
        return None;
    }
    for (slot, pair) in out.iter_mut().zip(bytes.as_chunks::<2>().0) {
        let digit = |byte: u8| match byte {
            b'0'..=b'9' => Some(byte - b'0'),
            b'a'..=b'f' => Some(byte - b'a' + 10),
            _ => None,
        };
        let [high, low] = *pair;

        *slot = digit(high)? << 4 | digit(low)?;
    }
    Some(out)
}

impl Evidence {
    /// Parses the JSON document.
    ///
    /// # Errors
    ///
    /// What is wrong with it: not JSON of this shape, a hex field that is not 64 lowercase characters, a tick 0, or a
    /// `to` before its `from`.
    pub fn parse(bytes: &[u8]) -> Result<Self, &'static str> {
        let document: Document =
            serde_json::from_slice(bytes).map_err(|_| "evidence is not the absence document")?;
        let match_id = hex32(&document.match_id).ok_or("evidence matchId")?;
        let absences = document
            .absences
            .into_iter()
            .map(|absence| {
                if absence.from == 0 || absence.to.is_some_and(|to| to < absence.from) {
                    return Err("evidence absence range");
                }
                let key = match absence.key {
                    None => None,
                    Some(text) => Some(hex32(&text).ok_or("evidence key")?),
                };

                Ok(Absence {
                    client: absence.client,
                    from: absence.from,
                    to: absence.to,
                    key,
                })
            })
            .collect::<Result<Vec<_>, _>>()?;

        Ok(Self {
            match_id,
            absences,
            digest: Sha256::digest(bytes).into(),
        })
    }

    /// The absence of `client` that starts at `from`.
    #[must_use]
    pub fn absence(&self, client: u8, from: u32) -> Option<&Absence> {
        self.absences
            .iter()
            .find(|absence| absence.client == client && absence.from == from)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    /// The document reads into absences; a bad field is refused by name.
    fn the_absence_document_parses_strictly() {
        let id = "ab".repeat(32);
        let key = "cd".repeat(32);
        let text = format!(
            r#"{{"matchId":"{id}","absences":[{{"client":1,"from":10,"to":20,"key":"{key}"}},{{"client":1,"from":40,"to":null,"key":null}}]}}"#
        );
        let evidence = Evidence::parse(text.as_bytes()).unwrap();

        assert_eq!(evidence.match_id, [0xab; 32]);
        assert_eq!(
            evidence.absence(1, 10),
            Some(&Absence {
                client: 1,
                from: 10,
                to: Some(20),
                key: Some([0xcd; 32])
            })
        );
        assert_eq!(evidence.absence(1, 40).unwrap().to, None);
        assert_eq!(evidence.absence(0, 10), None);
        for bad in [
            format!(r#"{{"matchId":"{id}","absences":[{{"client":1,"from":0,"to":null}}]}}"#),
            format!(r#"{{"matchId":"{id}","absences":[{{"client":1,"from":9,"to":8}}]}}"#),
            format!(r#"{{"matchId":"{}","absences":[]}}"#, "AB".repeat(32)),
            format!(r#"{{"matchId":"{id}","absences":[],"extra":1}}"#),
            format!(
                r#"{{"matchId":"{id}","absences":[{{"client":1,"from":9,"to":null,"key":"zz"}}]}}"#
            ),
        ] {
            assert!(Evidence::parse(bad.as_bytes()).is_err(), "{bad}");
        }
    }
}
