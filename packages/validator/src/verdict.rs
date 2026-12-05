//! What a re-simulation decides: the verdict, its tick and its reason (ADR 0020, Decision 4).

use core::fmt;

/// A document a replay names.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DocKind {
    /// The content pack.
    Content,
    /// The terrain.
    Terrain,
    /// The shape blob.
    Shapes,
}

impl DocKind {
    /// The name used in reports and in the replay header.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Content => "content",
            Self::Terrain => "terrain",
            Self::Shapes => "shapes",
        }
    }

    /// Every kind, in the order the validator checks them.
    pub const ALL: [Self; 3] = [Self::Content, Self::Terrain, Self::Shapes];
}

/// Why a replay is invalid.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Reason {
    /// The file is not a replay of this format (what part is wrong).
    Malformed(&'static str),
    /// The replay stopped recording at a cap: it is not a whole match.
    Capped,
    /// The replay carries signatures but its header names no seat keys to check them against; the validator never
    /// accepts a signature it did not check.
    SignaturesUnverifiable,
    /// A ranked validation of a replay that names no seats and carries no signatures (INV-NET-007).
    Unsigned,
    /// The seat's revealed nonce does not hash to its commitment (INV-NET-009).
    CommitmentMismatch {
        /// The seat's client id.
        client: u8,
    },
    /// Every reveal matches its commitment, but the header's seed is not the one they give (INV-NET-009).
    SeedMismatch,
    /// A seat's signature of a checkpoint is missing.
    MissingSignature {
        /// The seat's client id.
        client: u8,
    },
    /// A seat's signature of a checkpoint does not verify against its key, its recorded digest and the state hash
    /// (INV-NET-007).
    BadSignature {
        /// The seat's client id.
        client: u8,
    },
    /// A checkpoint in one seat's slot is signed with another seat's key (INV-NET-007).
    WrongSigner {
        /// The seat whose slot holds the signature.
        client: u8,
        /// The seat whose key made it.
        signer: u8,
    },
    /// The replay names a sim build other than the one this engine is.
    UnknownSimBuild,
    /// The replay names a release the validator does not hold.
    UnknownSimRelease(String),
    /// The selected release differs from the replay.
    SimReleaseMismatch {
        /// The replay release.
        replay: String,
        /// The selected release.
        selected: String,
    },
    /// The replay names a document hash the validator holds no derived document for.
    UnknownDocument(DocKind),
    /// The derived document the validator holds does not match its own manifest hash.
    CorruptDocument(DocKind),
    /// The header contradicts the setup or the sim (which field).
    HeaderMismatch(&'static str),
    /// The sim refused to start the match (its error code).
    StartRefused(u32),
    /// The sim refused a tick (its error code).
    TickRefused(u32),
    /// A client's inputs digest at a checkpoint differs from the one recomputed from the recorded inputs.
    DigestMismatch {
        /// The client whose inputs differ.
        client: u8,
    },
    /// The state hash at a checkpoint differs from the re-simulation's.
    HashMismatch {
        /// The hash in the replay.
        recorded: u64,
        /// The hash the validator's own sim computed.
        simulated: u64,
    },
    /// A seat's absence in the replay has no matching absence in the directory's evidence (T-555).
    AbsenceUnattested {
        /// The seat's client id.
        client: u8,
    },
    /// A seat's absence lasts longer than the grace allows (T-555).
    AbsenceTooLong {
        /// The seat's client id.
        client: u8,
    },
    /// A seat's input during its absence is not exactly neutral (T-555).
    AbsentInput {
        /// The seat's client id.
        client: u8,
    },
    /// A seat's signing epoch carries no receipt at its last tick (T-555).
    MissingReceipt {
        /// The seat's client id.
        client: u8,
    },
    /// A seat's receipt does not verify against its epoch key and the recorded inputs of that epoch (T-555,
    /// INV-NET-007).
    BadReceipt {
        /// The seat's client id.
        client: u8,
    },
    /// A seat's epoch key is not the header key (epoch 0), not the directory's (a later epoch), invalid, or another
    /// seat's (T-555).
    EpochKey {
        /// The seat's client id.
        client: u8,
    },
    /// The directory evidence does not parse, or names another match (T-555).
    EvidenceMismatch,
}

impl Reason {
    /// A stable number for the WebAssembly entry: 1 malformed, 2 capped, 3 signatures without keys, 4 sim build,
    /// 5 unknown document, 6 corrupt document, 7 header, 8 start refused, 9 tick refused, 10 digest, 11 hash,
    /// 13 unknown sim release, 14 sim release mismatch, 15 unsigned, 16 commitment, 17 seed, 18 missing signature,
    /// 19 bad signature, 20 wrong signer, 24 absence unattested, 25 absence too long, 26 absent input, 27 missing
    /// receipt, 28 bad receipt, 29 epoch key, 30 evidence mismatch (21 to 23 are the entry's own codes).
    #[must_use]
    pub const fn code(&self) -> u32 {
        match self {
            Self::Malformed(_) => 1,
            Self::Capped => 2,
            Self::SignaturesUnverifiable => 3,
            Self::Unsigned => 15,
            Self::CommitmentMismatch { .. } => 16,
            Self::SeedMismatch => 17,
            Self::MissingSignature { .. } => 18,
            Self::BadSignature { .. } => 19,
            Self::WrongSigner { .. } => 20,
            Self::UnknownSimBuild => 4,
            Self::UnknownSimRelease(_) => 13,
            Self::SimReleaseMismatch { .. } => 14,
            Self::UnknownDocument(_) => 5,
            Self::CorruptDocument(_) => 6,
            Self::HeaderMismatch(_) => 7,
            Self::StartRefused(_) => 8,
            Self::TickRefused(_) => 9,
            Self::DigestMismatch { .. } => 10,
            Self::HashMismatch { .. } => 11,
            Self::AbsenceUnattested { .. } => 24,
            Self::AbsenceTooLong { .. } => 25,
            Self::AbsentInput { .. } => 26,
            Self::MissingReceipt { .. } => 27,
            Self::BadReceipt { .. } => 28,
            Self::EpochKey { .. } => 29,
            Self::EvidenceMismatch => 30,
        }
    }
}

impl fmt::Display for Reason {
    /// One line: the reason's name and its detail.
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Malformed(part) => write!(out, "malformed replay: {part}"),
            Self::Capped => write!(out, "replay hit a recording cap"),
            Self::SignaturesUnverifiable => {
                write!(out, "replay carries signatures but names no seat keys")
            }
            Self::Unsigned => write!(out, "ranked replay is unsigned"),
            Self::CommitmentMismatch { client } => {
                write!(out, "seat {client}'s reveal does not match its commitment")
            }
            Self::SeedMismatch => write!(out, "seed is not the commit-reveal of the seats"),
            Self::MissingSignature { client } => {
                write!(out, "seat {client}'s chunk signature is missing")
            }
            Self::BadSignature { client } => write!(out, "seat {client}'s chunk signature is bad"),
            Self::WrongSigner { client, signer } => {
                write!(
                    out,
                    "seat {client}'s chunk is signed by seat {signer}'s key"
                )
            }
            Self::UnknownSimBuild => write!(out, "unknown sim build"),
            Self::UnknownSimRelease(name) => write!(out, "unknown sim release: {name}"),
            Self::SimReleaseMismatch { replay, selected } => write!(
                out,
                "sim release mismatch: replay {replay}, selected {selected}"
            ),
            Self::UnknownDocument(kind) => write!(out, "unknown {} document", kind.name()),
            Self::CorruptDocument(kind) => write!(out, "corrupt {} document", kind.name()),
            Self::HeaderMismatch(field) => write!(out, "header disagrees with the match: {field}"),
            Self::StartRefused(code) => write!(out, "sim refused the match (code {code})"),
            Self::TickRefused(code) => write!(out, "sim refused the tick (code {code})"),
            Self::DigestMismatch { client } => {
                write!(out, "inputs digest of client {client} differs")
            }
            Self::HashMismatch {
                recorded,
                simulated,
            } => write!(
                out,
                "state hash differs: recorded {recorded:#018x}, simulated {simulated:#018x}"
            ),
            Self::AbsenceUnattested { client } => {
                write!(
                    out,
                    "seat {client}'s absence is not attested by the directory"
                )
            }
            Self::AbsenceTooLong { client } => {
                write!(out, "seat {client}'s absence is longer than the grace")
            }
            Self::AbsentInput { client } => {
                write!(
                    out,
                    "seat {client}'s input during its absence is not neutral"
                )
            }
            Self::MissingReceipt { client } => {
                write!(out, "seat {client}'s input receipt is missing")
            }
            Self::BadReceipt { client } => write!(out, "seat {client}'s input receipt is bad"),
            Self::EpochKey { client } => write!(out, "seat {client}'s epoch key is not attested"),
            Self::EvidenceMismatch => {
                write!(out, "directory evidence is malformed or of another match")
            }
        }
    }
}

/// One human seat's values at the end of a valid match (ADR 0062, Decision 2): from the validator's own final
/// state (`botzin_sim::report`), and the account and committed level from the signed header.
// ADR 0062
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct SeatFacts {
    /// Client id.
    pub client: u8,
    /// The seat's team (1 or 2); the other team's seats are its opposing seats (ADR 0062 `mult`).
    pub team: u8,
    /// The seat's account id from the signed header; `None` for a guest or an unsigned replay.
    pub account: Option<String>,
    /// The seat's committed level from the signed header; 0 for an unsigned replay.
    pub level: u8,
    /// Enemy bots killed (`numKills`).
    pub kills: u32,
    /// Own bots alive at the end (`numPlayers`).
    pub alive: u32,
    /// The seat left before the end (the sim moved it to the dropped clients).
    pub dropped: bool,
    /// The seat's team won.
    pub won: bool,
    /// The seat fired at least once (it was the turn's `FireClient` on some re-simulated tick).
    pub fired: bool,
}

/// The result of a valid match, from the validator's own final state (ADR 0020 Decision 4, step 6).
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Outcome {
    /// Ticks re-simulated.
    pub ticks: u32,
    /// The state hash after the last tick.
    pub final_hash: u64,
    /// The winning team, when the engine can read its state and the match has one.
    pub winner_team: Option<u8>,
    /// `(client id, score)` per client, when the engine can read its state; empty otherwise.
    pub scores: Vec<(u8, i32)>,
    /// Every chunk was signed by its seat and the seed is the seats' commit-reveal (INV-NET-007, INV-NET-009).
    pub signed: bool,
    /// The round the match reached (`$Game::RoundNum`), when the engine can read its state; 0 otherwise.
    pub round: u32,
    /// Bots per client (`$Game::PlayersPerClient`), when the engine can read its state; 0 otherwise.
    pub bots_per_client: u8,
    /// Each human seat's values, ascending client id, when the engine can read its state; empty otherwise.
    pub seats: Vec<SeatFacts>,
    /// CPU seats that played (ADR 0061), when the engine can read its state; 0 otherwise.
    pub cpu_seats: u32,
}

impl Outcome {
    /// The outcome as one JSON object for a host that awards from it (T-528, ADR 0062): `ticks`, `finalHash` (hex),
    /// `winnerTeam` (null before a verdict), `round`, `botsPerClient`, `signed`, `cpuSeats` and `seats` (`client`,
    /// `team`, `account` or null, `level`, `kills`, `alive`, `dropped`, `won`, `fired`).
    // ADR 0062
    #[must_use]
    pub fn to_json(&self) -> String {
        let seats: Vec<serde_json::Value> = self
            .seats
            .iter()
            .map(|seat| {
                serde_json::json!({
                    "client": seat.client,
                    "team": seat.team,
                    "account": seat.account,
                    "level": seat.level,
                    "kills": seat.kills,
                    "alive": seat.alive,
                    "dropped": seat.dropped,
                    "won": seat.won,
                    "fired": seat.fired,
                })
            })
            .collect();

        serde_json::json!({
            "ticks": self.ticks,
            "finalHash": format!("{:016x}", self.final_hash),
            "winnerTeam": self.winner_team,
            "round": self.round,
            "botsPerClient": self.bots_per_client,
            "signed": self.signed,
            "cpuSeats": self.cpu_seats,
            "seats": seats,
        })
        .to_string()
    }
}

/// The verdict on a replay.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Verdict {
    /// Every checkpoint reproduced.
    Valid(Outcome),
    /// The first failure: the tick it was found at (0 before the first tick) and why.
    Invalid {
        /// Where the replay first fails: the checkpoint tick for a digest or hash, the tick the sim refused,
        /// else 0.
        tick: u32,
        /// Why.
        reason: Reason,
    },
}

impl Verdict {
    /// The verdict's code for the WebAssembly entry: 0 valid, else [`Reason::code`].
    #[must_use]
    pub const fn code(&self) -> u32 {
        match self {
            Self::Valid(_) => 0,
            Self::Invalid { reason, .. } => reason.code(),
        }
    }

    /// The tick of an invalid verdict, the tick count of a valid one.
    #[must_use]
    pub const fn tick(&self) -> u32 {
        match self {
            Self::Valid(outcome) => outcome.ticks,
            Self::Invalid { tick, .. } => *tick,
        }
    }
}

impl fmt::Display for Verdict {
    /// One line: `VALID ...` or `INVALID tick=<n> <reason>`.
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Valid(outcome) => {
                write!(
                    out,
                    "VALID ticks={} final_hash={:#018x}",
                    outcome.ticks, outcome.final_hash
                )?;
                if let Some(team) = outcome.winner_team {
                    write!(out, " winner_team={team}")?;
                }
                for (client, score) in &outcome.scores {
                    write!(out, " score[{client}]={score}")?;
                }
                write!(
                    out,
                    " signed={} round={} bots={}",
                    outcome.signed, outcome.round, outcome.bots_per_client
                )?;
                for seat in &outcome.seats {
                    write!(
                        out,
                        " seat[{}]=kills:{},alive:{},dropped:{},won:{},fired:{},level:{}",
                        seat.client,
                        seat.kills,
                        seat.alive,
                        seat.dropped,
                        seat.won,
                        seat.fired,
                        seat.level
                    )?;
                }
                Ok(())
            }
            Self::Invalid { tick, reason } => write!(out, "INVALID tick={tick} {reason}"),
        }
    }
}

#[cfg(test)]
mod code_tests {
    use super::*;

    #[test]
    /// Every reason has its own code (13 and 14 for the release refusals), and the mismatch names both releases.
    // spec: docs/specs/release/versions.md#carrying-the-versions
    fn codes_are_distinct_and_mismatch_prints_both() {
        let unknown = Reason::UnknownSimRelease("a".into());
        let mismatch = Reason::SimReleaseMismatch {
            replay: "rep".into(),
            selected: "sel".into(),
        };
        let all = [
            Reason::Malformed(""),
            Reason::Capped,
            Reason::SignaturesUnverifiable,
            Reason::UnknownSimBuild,
            unknown,
            mismatch,
            Reason::HeaderMismatch("x"),
            Reason::StartRefused(0),
            Reason::TickRefused(0),
            Reason::DigestMismatch { client: 0 },
            Reason::HashMismatch {
                recorded: 0,
                simulated: 0,
            },
            Reason::Unsigned,
            Reason::CommitmentMismatch { client: 0 },
            Reason::SeedMismatch,
            Reason::MissingSignature { client: 0 },
            Reason::BadSignature { client: 0 },
            Reason::WrongSigner {
                client: 0,
                signer: 1,
            },
        ];
        let mut codes: Vec<u32> = all.iter().map(Reason::code).collect();
        codes.sort_unstable();
        codes.dedup();
        assert_eq!(codes.len(), all.len());
        assert_eq!(Reason::UnknownSimRelease("a".into()).code(), 13);
        assert_eq!(all[5].code(), 14);
        let text = all[5].to_string();
        assert!(text.contains("rep") && text.contains("sel"), "{text}");
        assert!(
            Reason::UnknownSimRelease("zz".into())
                .to_string()
                .contains("zz")
        );
    }
}
