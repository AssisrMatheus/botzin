//! Server action timing and image mount channels from `TSShapeConstructor`, DTS and DSQ (T-486).
//! DSQ layout follows stock `TSShape::importSequences` and the independently tested dts-to-gltf reader.

use crate::{ImportError, block};
use botzin_dts_collision::{ShapeNode, shape_nodes};
use botzin_game_schema::player_rig::{
    ACTION_NAMES, BindPose, GroundMotion, NodeTrack, PlayerClip, PlayerRig,
};
use std::{fs, path::Path};

/// Reads a required asset and retains its path in the failure.
fn read(path: &Path) -> Result<Vec<u8>, ImportError> {
    fs::read(path).map_err(|source| ImportError::Io {
        path: path.display().to_string(),
        source,
    })
}

/// A bounded cursor over one little-endian DSQ, returning None on malformed fields.
struct Dsq<'a>(&'a [u8]);

impl<'a> Dsq<'a> {
    /// Consumes the next bytes.
    fn take(&mut self, count: usize) -> Option<&'a [u8]> {
        let (head, tail) = self.0.split_at_checked(count)?;
        self.0 = tail;
        Some(head)
    }
    /// One unsigned word.
    fn word(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }
    /// An integer count.
    fn count(&mut self) -> Option<usize> {
        usize::try_from(self.word()?).ok()
    }
    /// Length-prefixed bytes of fixed-size records.
    fn records(&mut self, stride: usize) -> Option<&'a [u8]> {
        let size = self.count()?.checked_mul(stride)?;
        self.take(size)
    }
    /// A stock `TSIntegerSet` in ascending index order.
    fn members(&mut self) -> Option<Vec<usize>> {
        let _capacity = self.word()?;
        let words = self.records(4)?;
        let mut result = Vec::new();
        for (i, chunk) in words.as_chunks::<4>().0.iter().enumerate() {
            let bits = u32::from_le_bytes(*chunk);
            result.extend(
                (0..32)
                    .filter(|bit| bits & (1 << bit) != 0)
                    .map(|bit| i * 32 + bit),
            );
        }
        Some(result)
    }
}

/// Maps DSQ membership to DTS index order as stock `importSequences` does.
fn ranked(members: &[usize], names: &[&str], shape: &[ShapeNode]) -> Option<Vec<usize>> {
    let mut nodes = members
        .iter()
        .map(|i| {
            let name = names.get(*i)?;
            shape
                .iter()
                .position(|node| node.name.eq_ignore_ascii_case(name))
        })
        .collect::<Option<Vec<_>>>()?;
    nodes.sort_unstable();
    Some(nodes)
}

/// Reads the keyframes of one component. Constant channels occupy one key.
fn keys<const N: usize, T: Copy + PartialEq>(
    bytes: &[u8],
    rank: Option<usize>,
    base: usize,
    count: usize,
    decode: impl Fn([u8; N]) -> T,
) -> Option<Vec<T>> {
    let Some(rank) = rank else {
        return Some(Vec::new());
    };
    let begin = base.checked_add(rank.checked_mul(count)?)?;
    let end = begin.checked_add(count)?;
    let mut values: Vec<_> = bytes
        .as_chunks::<N>()
        .0
        .get(begin..end)?
        .iter()
        .copied()
        .map(decode)
        .collect();
    if values.windows(2).all(|w| w.first() == w.last()) {
        values.truncate(1);
    }
    Some(values)
}

/// `getGroundInfo` advances one second then samples ground translation. The shipped player
/// sequences carry zero or one ground key and identity ground rotation (bin:0x49ea30).
fn ground_motion(
    bytes: &[u8],
    first: u32,
    count: u32,
    duration: f32,
    flags: u32,
) -> Result<Option<GroundMotion>, ()> {
    if count == 0 {
        return Ok(None);
    }
    if count != 1 || first != 0 || bytes.len() != 20 {
        return Err(());
    }
    if bytes.get(12..18).ok_or(())? != [0; 6] {
        return Err(());
    }
    let mut words = bytes
        .get(..12)
        .ok_or(())?
        .as_chunks::<4>()
        .0
        .iter()
        .copied()
        .map(f32::from_le_bytes);
    let fraction = if flags & 16 == 0 {
        duration.recip().min(1.0)
    } else {
        duration.recip()
    };
    let distance = [
        words.next().ok_or(())?,
        words.next().ok_or(())?,
        words.next().ok_or(())?,
    ]
    .map(|v| v * fraction * 0.999_999);
    let speed = distance.iter().map(|v| v * v).sum::<f32>().sqrt();
    Ok((speed >= 0.01).then(|| GroundMotion {
        direction: distance.map(|v| v / speed),
        speed,
    }))
}

/// Reads a shipped single-sequence DSQ. A body-only action contributes timing, an aim pose also contributes mount channels.
fn clip(
    bytes: &[u8],
    index: u16,
    mount_pose: bool,
    shape: &[ShapeNode],
    selected: &[usize],
) -> Option<PlayerClip> {
    let mut dsq = Dsq(bytes);
    if !(22..=24).contains(&dsq.word()?) {
        return None;
    }
    let count = dsq.count()?;
    let names = (0..count)
        .map(|_| std::str::from_utf8(dsq.records(1)?).ok())
        .collect::<Option<Vec<_>>>()?;
    let _ = dsq.take(8)?;
    let rotations = dsq.records(8)?;
    let translations = dsq.records(12)?;
    let _ = dsq.records(4)?;
    let _ = dsq.records(12)?;
    let _arbitrary_scales = dsq.records(20)?;
    let ground_frames = dsq.records(20)?;
    if dsq.word()? != 0 || dsq.word()? != 1 {
        return None;
    }
    let _ = dsq.records(1)?;
    let flags = dsq.word()?;
    let count = dsq.count()?;
    let duration = f32::from_bits(dsq.word()?);
    if count == 0 || !duration.is_finite() || duration <= 0.0 {
        return None;
    }
    let _priority = dsq.word()?;
    let first_ground = dsq.word()?;
    let num_ground = dsq.word()?;
    let ground = ground_motion(ground_frames, first_ground, num_ground, duration, flags).ok()?;
    let rotation_base = dsq.count()?;
    let translation_base = dsq.count()?;
    let _ = dsq.take(24)?;
    let mut nodes = Vec::new();
    if mount_pose {
        let rotated = ranked(&dsq.members()?, &names, shape)?;
        let translated = ranked(&dsq.members()?, &names, shape)?;
        for node in selected {
            let rotations = keys::<8, _>(
                rotations,
                rotated.binary_search(node).ok(),
                rotation_base,
                count,
                |[a, b, c, d, e, f, g, h]| [[a, b], [c, d], [e, f], [g, h]].map(i16::from_le_bytes),
            )?;
            let translations = keys::<12, _>(
                translations,
                translated.binary_search(node).ok(),
                translation_base,
                count,
                |[a, b, c, d, e, f, g, h, i, j, k, l]| {
                    [[a, b, c, d], [e, f, g, h], [i, j, k, l]].map(f32::from_le_bytes)
                },
            )?;
            nodes.push(NodeTrack {
                rotations,
                translations,
            });
        }
    }
    Some(PlayerClip {
        index,
        duration,
        ground,
        cyclic: flags & 16 != 0,
        nodes,
    })
}

/// Builds a root-first chain to one named mount on the player shape.
fn mount(shape: &[ShapeNode], name: &str) -> Vec<usize> {
    let leaf = shape
        .iter()
        .position(|node| node.name.eq_ignore_ascii_case(name));
    let mut chain: Vec<_> = std::iter::successors(leaf, |i| shape.get(*i)?.parent).collect();
    chain.reverse();
    chain
}

/// Resolves the original constructor filenames case-insensitively, as on the original game filesystem.
fn asset(folder: &Path, file: &str) -> Result<Vec<u8>, ImportError> {
    let full = folder.join(file.trim_start_matches("./"));
    if full.is_file() {
        return read(&full);
    }
    let entries = fs::read_dir(folder).map_err(|source| ImportError::Io {
        path: folder.display().to_string(),
        source,
    })?;
    for entry in entries.flatten() {
        if Some(entry.file_name().to_ascii_lowercase())
            == full.file_name().map(std::ffi::OsStr::to_ascii_lowercase)
        {
            return read(&entry.path());
        }
    }
    read(&full)
}

/// Imports a registered player's constructor and the subset of its shape channels used by the simulation.
///
/// # Errors
///
/// Names a missing or inconsistent source asset.
pub fn load(
    scripts_root: &Path,
    assets: &Path,
    shape_path: &str,
) -> Result<PlayerRig, ImportError> {
    let relative = Path::new("data/shapes").join(shape_path);
    let folder = assets.join(&relative);
    let script = scripts_root.join("base").join(&relative).join("player.cs");
    let path = script.display().to_string();
    let text = read(&script)?;
    let blocks = block::parse(&path, &String::from_utf8_lossy(&text))?;
    let constructor = blocks
        .iter()
        .find(|b| b.class.eq_ignore_ascii_case("TSShapeConstructor"))
        .ok_or_else(|| ImportError::MissingSource(path.clone()))?;
    let shape = shape_nodes(&asset(&folder, &constructor.text("baseShape")?.value)?)
        .map_err(|error| ImportError::Inconsistent(format!("{shape_path}: {error}")))?;
    let mut mounts = [mount(&shape, "mount0"), mount(&shape, "mount1")];
    let mut selected: Vec<usize> = mounts.iter().flatten().copied().collect();
    let mut eye = mount(&shape, "eye");
    selected.extend_from_slice(&eye);
    selected.sort_unstable();
    selected.dedup();
    let nodes = selected
        .iter()
        .filter_map(|i| shape.get(*i))
        .map(|node| BindPose {
            rotation: node.rotation,
            translation: node.translation,
        })
        .collect();
    for i in mounts.iter_mut().flatten().chain(&mut eye) {
        *i = selected
            .binary_search(i)
            .map_err(|_| ImportError::Inconsistent(path.clone()))?;
    }
    let mut clips = vec![None; ACTION_NAMES.len()];
    for field in &constructor.fields {
        let Some(index) = field
            .key
            .strip_prefix("sequence")
            .and_then(|n| n.parse::<u16>().ok())
        else {
            continue;
        };
        let Some((file, name)) = field.value.split_once(' ') else {
            continue;
        };
        let Some(action) = ACTION_NAMES
            .iter()
            .position(|n| n.eq_ignore_ascii_case(name.trim()))
        else {
            continue;
        };
        let bytes = asset(&folder, file)?;
        let sequence = clip(
            &bytes,
            index,
            action < 2 || (10..=17).contains(&action),
            &shape,
            &selected,
        )
        .ok_or_else(|| {
            ImportError::Inconsistent(format!("{shape_path}{file}: invalid DSQ sequence"))
        })?;
        if let Some(slot) = clips.get_mut(action) {
            *slot = Some(sequence);
        }
    }
    Ok(PlayerRig {
        nodes,
        mounts,
        eye,
        clips,
    })
}
