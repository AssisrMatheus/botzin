//! The run-record key, computed from plain data so every input is testable on its own.
//!
//! AGENTS.md "Jobs", "Speed": `<key>` is the short HEAD hash plus a 16-hex sha256 of `git diff HEAD --binary`, the
//! untracked files under `apps/`, `packages/` and `tooling/`, `Cargo.lock`, `pnpm-lock.yaml`,
//! `packages/*/dist/*.wasm`, the `agent-browser --version` line, the adapter, and a size-and-mtime listing of the
//! suite's `work/` inputs.

use std::fmt::Write as _;

use sha2::{Digest, Sha256};

/// A file's path with its whole content.
pub type NamedBytes = (String, Vec<u8>);

/// One line of the size-and-mtime listing of a `work/` input.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ListingEntry {
    /// Path as given, relative to the repository root where possible.
    pub path: String,
    /// Size in bytes, or `None` when the file is missing.
    pub size: Option<u64>,
    /// Modification time in nanoseconds since the Unix epoch, or `None` when unknown.
    pub mtime_ns: Option<u128>,
}

/// Everything the key is computed from.
#[derive(Clone, Debug, Default)]
pub struct KeyInputs {
    /// Short HEAD hash.
    pub head: String,
    /// Output of `git diff HEAD --binary`.
    pub diff: Vec<u8>,
    /// Untracked files under `apps/`, `packages/` and `tooling/`.
    pub untracked: Vec<NamedBytes>,
    /// `Cargo.lock` and `pnpm-lock.yaml` (an absent file is an empty content).
    pub lockfiles: Vec<NamedBytes>,
    /// Built `packages/*/dist/*.wasm`.
    pub wasm: Vec<NamedBytes>,
    /// First line of `agent-browser --version`.
    pub browser: String,
    /// The adapter: the real GPU or `SwiftShader`.
    pub adapter: String,
    /// Size-and-mtime listing of the suite's `work/` inputs.
    pub listing: Vec<ListingEntry>,
}

/// A computed key with the digest of each input, so a changed key shows which input changed.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Key {
    /// Short HEAD hash.
    pub head: String,
    /// `(input name, sha256 hex of that input)` in a fixed order.
    pub parts: Vec<(&'static str, String)>,
    /// First 16 hex digits of the sha256 over the parts.
    pub hash: String,
}

impl Key {
    /// The directory name under `work/runs/`: `<head>-<hash>`.
    #[must_use]
    pub fn id(&self) -> String {
        format!("{}-{}", self.head, self.hash)
    }
}

/// Lower-case hex of `bytes`.
fn hex(bytes: &[u8]) -> String {
    bytes
        .iter()
        .fold(String::with_capacity(bytes.len() * 2), |mut out, byte| {
            let _ = write!(out, "{byte:02x}");
            out
        })
}

/// Feeds `bytes` with a length prefix so neighbouring fields cannot run together.
fn feed(hasher: &mut Sha256, bytes: &[u8]) {
    hasher.update((bytes.len() as u64).to_le_bytes());
    hasher.update(bytes);
}

/// sha256 hex of a path-sorted list of files (path and content).
fn digest_files(files: &[NamedBytes]) -> String {
    let mut sorted: Vec<&NamedBytes> = files.iter().collect();
    sorted.sort_by(|a, b| a.0.cmp(&b.0));
    let mut hasher = Sha256::new();
    for (path, content) in sorted {
        feed(&mut hasher, path.as_bytes());
        feed(&mut hasher, content);
    }
    hex(&hasher.finalize())
}

/// sha256 hex of a path-sorted size-and-mtime listing.
fn digest_listing(listing: &[ListingEntry]) -> String {
    let mut sorted: Vec<&ListingEntry> = listing.iter().collect();
    sorted.sort_by(|a, b| a.path.cmp(&b.path));
    let mut hasher = Sha256::new();
    for entry in sorted {
        let line = format!("{}\t{:?}\t{:?}", entry.path, entry.size, entry.mtime_ns);
        feed(&mut hasher, line.as_bytes());
    }
    hex(&hasher.finalize())
}

/// sha256 hex of one byte string.
fn digest_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    feed(&mut hasher, bytes);
    hex(&hasher.finalize())
}

/// Computes the key. Input order inside each list does not matter; content, names, sizes and mtimes do.
#[must_use]
pub fn compute_key(inputs: &KeyInputs) -> Key {
    let parts: Vec<(&'static str, String)> = vec![
        ("diff", digest_bytes(&inputs.diff)),
        ("untracked", digest_files(&inputs.untracked)),
        ("lockfiles", digest_files(&inputs.lockfiles)),
        ("wasm", digest_files(&inputs.wasm)),
        ("browser", digest_bytes(inputs.browser.as_bytes())),
        ("adapter", digest_bytes(inputs.adapter.as_bytes())),
        ("work-inputs", digest_listing(&inputs.listing)),
    ];
    let mut hasher = Sha256::new();
    for (name, digest) in &parts {
        feed(&mut hasher, format!("{name}={digest}").as_bytes());
    }
    let full = hex(&hasher.finalize());
    let hash = full.chars().take(16).collect();
    Key {
        head: inputs.head.clone(),
        parts,
        hash,
    }
}

#[cfg(test)]
mod tests {
    use super::{KeyInputs, ListingEntry, compute_key};

    /// A baseline with every input filled.
    fn base() -> KeyInputs {
        KeyInputs {
            head: "abc1234".into(),
            diff: b"diff".to_vec(),
            untracked: vec![("apps/a.ts".into(), b"a".to_vec())],
            lockfiles: vec![
                ("Cargo.lock".into(), b"c".to_vec()),
                ("pnpm-lock.yaml".into(), b"p".to_vec()),
            ],
            wasm: vec![("packages/x/dist/x.wasm".into(), b"w".to_vec())],
            browser: "agent-browser 1.0".into(),
            adapter: "rtx3070".into(),
            listing: vec![ListingEntry {
                path: "work/converted/a".into(),
                size: Some(3),
                mtime_ns: Some(10),
            }],
        }
    }

    /// Asserts that `change` alters the key id.
    fn changes(change: impl FnOnce(&mut KeyInputs)) {
        let before = compute_key(&base());
        let mut inputs = base();
        change(&mut inputs);
        assert_ne!(before.id(), compute_key(&inputs).id());
    }

    /// The same inputs give the same key, in the documented shape.
    #[test]
    fn stable_and_shaped() {
        let key = compute_key(&base());
        assert_eq!(key, compute_key(&base()));
        assert_eq!(key.hash.len(), 16);
        assert!(key.id().starts_with("abc1234-"));
    }

    /// The short HEAD hash is part of the key.
    #[test]
    fn head_changes_key() {
        changes(|i| i.head = "def5678".into());
    }

    /// An uncommitted edit (the diff) changes the key.
    #[test]
    fn diff_changes_key() {
        changes(|i| i.diff.push(b'x'));
    }

    /// Untracked file content and presence change the key.
    #[test]
    fn untracked_changes_key() {
        changes(|i| i.untracked[0].1 = b"b".to_vec());
        changes(|i| i.untracked.push(("tooling/n".into(), vec![])));
    }

    /// Each lockfile changes the key.
    #[test]
    fn lockfiles_change_key() {
        changes(|i| i.lockfiles[0].1 = b"z".to_vec());
        changes(|i| i.lockfiles[1].1 = b"z".to_vec());
    }

    /// Built WASM content changes the key.
    #[test]
    fn wasm_changes_key() {
        changes(|i| i.wasm[0].1 = b"v".to_vec());
    }

    /// The browser version line changes the key.
    #[test]
    fn browser_changes_key() {
        changes(|i| i.browser = "agent-browser 1.1".into());
    }

    /// The adapter changes the key.
    #[test]
    fn adapter_changes_key() {
        changes(|i| i.adapter = "swiftshader".into());
    }

    /// A `work/` input's size or mtime changes the key.
    #[test]
    fn work_listing_changes_key() {
        changes(|i| i.listing[0].size = Some(4));
        changes(|i| i.listing[0].mtime_ns = Some(11));
        changes(|i| i.listing[0].path = "work/converted/b".into());
    }

    /// The order of files inside a list does not change the key.
    #[test]
    fn order_does_not_matter() {
        let mut a = base();
        a.lockfiles.reverse();
        assert_eq!(compute_key(&a).id(), compute_key(&base()).id());
    }
}
