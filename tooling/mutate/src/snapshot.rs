//! Byte-exact snapshots of the target files, with the sha256 of each, and the live-mutant guard that restores one.

use std::collections::BTreeMap;
use std::fmt::Write;
use std::fs;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::Error;

/// The lowercase hex sha256 of `bytes`.
#[must_use]
pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .fold(String::new(), |mut hex, b| {
            let _ = write!(hex, "{b:02x}");
            hex
        })
}

/// The original bytes of each target file under a root, with their hashes.
#[derive(Clone, Debug)]
pub struct Snapshot {
    /// The tree the files live in.
    root: PathBuf,
    /// Path relative to the root, to the bytes and their sha256.
    files: BTreeMap<PathBuf, (Vec<u8>, String)>,
}

impl Snapshot {
    /// Reads every file of `rels` under `root`.
    ///
    /// # Errors
    /// [`Error::Io`] when a file cannot be read.
    pub fn take(root: &Path, rels: &[PathBuf]) -> Result<Self, Error> {
        let mut files = BTreeMap::new();
        for rel in rels {
            let path = root.join(rel);
            let bytes = fs::read(&path).map_err(|e| Error::io(&path, e))?;
            let sha = sha256_hex(&bytes);
            let _ = files.insert(rel.clone(), (bytes, sha));
        }
        Ok(Self {
            root: root.to_path_buf(),
            files,
        })
    }

    /// The tree this snapshot was taken from.
    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// The snapshotted paths, relative to the root.
    pub fn paths(&self) -> impl Iterator<Item = &PathBuf> {
        self.files.keys()
    }

    /// The sha256 recorded for `rel`.
    #[must_use]
    pub fn sha(&self, rel: &Path) -> Option<&str> {
        self.files.get(rel).map(|(_, sha)| sha.as_str())
    }

    /// The original text of `rel`.
    ///
    /// # Errors
    /// [`Error::Snapshot`] when `rel` is not snapshotted or is not UTF-8.
    pub fn text(&self, rel: &Path) -> Result<String, Error> {
        let (bytes, _) = self
            .files
            .get(rel)
            .ok_or_else(|| Error::Snapshot(vec![format!("{} is not a target", rel.display())]))?;
        String::from_utf8(bytes.clone())
            .map_err(|_| Error::Snapshot(vec![format!("{} is not UTF-8", rel.display())]))
    }

    /// `<sha256>  <path>` lines, one per file, as `sha256sum` writes them (paths with `/`).
    #[must_use]
    pub fn manifest(&self) -> String {
        self.files
            .iter()
            .fold(String::new(), |mut text, (rel, (_, sha))| {
                let _ = writeln!(text, "{sha}  {}", slash(rel));
                text
            })
    }

    /// Compares the files on disk with the snapshot; one message per difference.
    #[must_use]
    pub fn verify(&self) -> Vec<String> {
        self.files
            .iter()
            .filter_map(|(rel, (_, sha))| {
                let now = fs::read(self.root.join(rel)).map(|b| sha256_hex(&b));
                match now {
                    Ok(now) if now == *sha => None,
                    Ok(now) => Some(format!("{} is {now}, snapshot {sha}", slash(rel))),
                    Err(e) => Some(format!("{}: {e}", slash(rel))),
                }
            })
            .collect()
    }

    /// Writes the original bytes of `rel` back and checks the hash.
    ///
    /// # Errors
    /// [`Error::Io`] when the write fails, [`Error::Snapshot`] when the hash differs afterwards.
    pub fn restore(&self, rel: &Path) -> Result<(), Error> {
        let (bytes, sha) = self
            .files
            .get(rel)
            .ok_or_else(|| Error::Snapshot(vec![format!("{} is not a target", rel.display())]))?;
        let path = self.root.join(rel);
        fs::write(&path, bytes).map_err(|e| Error::io(&path, e))?;
        let now = fs::read(&path).map_err(|e| Error::io(&path, e))?;
        if sha256_hex(&now) == *sha {
            Ok(())
        } else {
            Err(Error::Snapshot(vec![format!(
                "restore of {} failed",
                slash(rel)
            )]))
        }
    }

    /// Restores every file that differs.
    ///
    /// # Errors
    /// The first restore error.
    pub fn restore_all(&self) -> Result<(), Error> {
        for rel in self.files.keys() {
            self.restore(rel)?;
        }
        Ok(())
    }

    /// Writes `text` into `rel` and returns the guard that puts the original back, on [`Live::restore`] or on drop
    /// (a panic, an early return).
    ///
    /// # Errors
    /// [`Error::Io`] when the write fails (the file is restored first).
    pub fn apply_live(&self, rel: &Path, text: &str) -> Result<Live<'_>, Error> {
        let path = self.root.join(rel);
        let live = Live {
            snapshot: self,
            rel: rel.to_path_buf(),
            done: false,
        };
        // WHY: the guard exists before the write, so a failed or partial write is still restored.
        fs::write(&path, text).map_err(|e| Error::io(&path, e))?;
        Ok(live)
    }
}

/// A mutant live in a file; dropping it restores the file.
#[derive(Debug)]
pub struct Live<'a> {
    /// The snapshot holding the original.
    snapshot: &'a Snapshot,
    /// The mutated file.
    rel: PathBuf,
    /// Whether the file was already restored.
    done: bool,
}

impl Live<'_> {
    /// Restores the file and verifies its hash.
    ///
    /// # Errors
    /// The restore error.
    pub fn restore(mut self) -> Result<(), Error> {
        self.done = true;
        self.snapshot.restore(&self.rel)
    }
}

impl Drop for Live<'_> {
    fn drop(&mut self) {
        if !self.done {
            let _ = self.snapshot.restore(&self.rel);
        }
    }
}

/// A path with `/` separators, for output and manifests.
#[must_use]
pub fn slash(path: &Path) -> String {
    path.components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mutate-snap-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// The sha256 of known bytes matches the published digest.
    #[test]
    fn sha256_known_value() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    /// A restore brings back the exact bytes, including a CRLF and a non-UTF-8-free binary tail, and checks the hash.
    #[test]
    fn restores_byte_identically() {
        let dir = temp("restore");
        let rel = PathBuf::from("a.txt");
        let original = b"line one\r\nline two\n\xe2\x82\xac end".to_vec();
        fs::write(dir.join(&rel), &original).unwrap();
        let snap = Snapshot::take(&dir, std::slice::from_ref(&rel)).unwrap();
        let live = snap.apply_live(&rel, "mutated").unwrap();
        assert_eq!(snap.verify().len(), 1);
        live.restore().unwrap();
        assert_eq!(fs::read(dir.join(&rel)).unwrap(), original);
        assert_eq!(snap.verify().len(), 0);
        assert_eq!(snap.sha(&rel), Some(sha256_hex(&original).as_str()));
        assert!(snap.manifest().ends_with("  a.txt\n"));
    }

    /// Dropping the guard (a panic, an early return) restores the file.
    #[test]
    fn dropping_the_guard_restores() {
        let dir = temp("drop");
        let rel = PathBuf::from("b.txt");
        fs::write(dir.join(&rel), "keep").unwrap();
        let snap = Snapshot::take(&dir, std::slice::from_ref(&rel)).unwrap();
        {
            let _live = snap.apply_live(&rel, "changed").unwrap();
            assert_eq!(fs::read_to_string(dir.join(&rel)).unwrap(), "changed");
        }
        assert_eq!(fs::read_to_string(dir.join(&rel)).unwrap(), "keep");
    }

    /// `verify` names an outside edit, and `restore_all` undoes it.
    #[test]
    fn verify_finds_an_outside_edit() {
        let dir = temp("verify");
        let rel = PathBuf::from("c.txt");
        fs::write(dir.join(&rel), "one").unwrap();
        let snap = Snapshot::take(&dir, std::slice::from_ref(&rel)).unwrap();
        fs::write(dir.join(&rel), "two").unwrap();
        assert_eq!(snap.verify().len(), 1);
        snap.restore_all().unwrap();
        assert_eq!(snap.verify().len(), 0);
    }

    /// A target that was deleted is a difference, not a pass.
    #[test]
    fn verify_names_a_deleted_target() {
        let dir = temp("deleted");
        fs::write(dir.join("f.txt"), "x").unwrap();
        let snap = Snapshot::take(&dir, &[PathBuf::from("f.txt")]).unwrap();
        assert_eq!(snap.verify().len(), 0);
        fs::remove_file(dir.join("f.txt")).unwrap();
        let problems = snap.verify();
        assert_eq!(problems.len(), 1, "{problems:?}");
        assert!(problems[0].starts_with("f.txt:"), "{problems:?}");
    }
}
