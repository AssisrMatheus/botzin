//! The sequence table following the DTS memory buffer (TGE `Sequence::read`, v22–24).

use super::{Cursor, ShapeError, Tables};

/// Reads a nonnegative index or count.
fn index(reader: &mut Cursor<'_>) -> Result<usize, ShapeError> {
    usize::try_from(reader.i32()?).map_err(|_| ShapeError::Structure("negative sequence index"))
}

/// Reads a `TSIntegerSet` in ascending node order.
fn members(reader: &mut Cursor<'_>) -> Result<Vec<usize>, ShapeError> {
    let _ = reader.take(4)?;
    let words = index(reader)?;
    if words > 64 {
        return Err(ShapeError::Structure("oversized sequence membership set"));
    }
    let mut nodes = Vec::new();
    for word in 0..words {
        let mut bits = reader.u32()?;
        while bits != 0 {
            nodes.push(word * 32 + bits.trailing_zeros() as usize);
            bits &= bits - 1;
        }
    }
    Ok(nodes)
}

/// Each member owns a contiguous run of keys starting at the sequence's base.
fn apply_keys<T: Copy>(
    pose: &mut [T],
    keys: &[T],
    base: usize,
    frames: usize,
    key: usize,
    nodes: &[usize],
) -> Result<(), ShapeError> {
    let mut tracks = keys
        .get(base..)
        .ok_or(ShapeError::Truncated)?
        .chunks(frames);
    for &node in nodes {
        *pose
            .get_mut(node)
            .ok_or(ShapeError::Structure("unknown sequence node"))? = *tracks
            .next()
            .and_then(|track| track.get(key))
            .ok_or(ShapeError::Truncated)?;
    }
    Ok(())
}

/// Selects the held key of an authored state sequence. Leaving a cyclic sequence stops it at
/// key zero (bin:0x4d4b98..0x4d4bed). An absent binding retains the preceding pose.
pub(super) fn apply_end(
    mut reader: Cursor<'_>,
    tables: &Tables,
    wanted: &str,
    pose_rotations: &mut [[i16; 4]],
    pose_translations: &mut [[f32; 3]],
) -> Result<(), ShapeError> {
    for _ in 0..index(&mut reader)? {
        let name = index(&mut reader)?;
        let flags = reader.u32()?;
        let frames = index(&mut reader)?;
        let _ = reader.take(16)?; // duration, priority, first ground frame and ground frame count
        let rotations = index(&mut reader)?;
        let translations = index(&mut reader)?;
        let _ = reader.take(24)?; // scale, object and decal bases, trigger range and tool begin
        let rotated = members(&mut reader)?;
        let translated = members(&mut reader)?;
        let scaled = members(&mut reader)?;
        for _ in 0..5 {
            let _ = members(&mut reader)?; // decal, IFL, visibility, frame and material frame
        }
        if tables
            .names
            .get(name)
            .is_some_and(|n| n.eq_ignore_ascii_case(wanted))
        {
            if frames == 0 || flags & 8 != 0 || !scaled.is_empty() {
                return Err(ShapeError::Structure("unsupported deployed image sequence"));
            }
            let key = if flags & 16 == 0 { frames - 1 } else { 0 };
            pose_rotations.copy_from_slice(&tables.default_rotations);
            pose_translations.copy_from_slice(&tables.default_translations);
            apply_keys(
                pose_rotations,
                &tables.rotations,
                rotations,
                frames,
                key,
                &rotated,
            )?;
            apply_keys(
                pose_translations,
                &tables.translations,
                translations,
                frames,
                key,
                &translated,
            )?;
            break;
        }
    }
    Ok(())
}
