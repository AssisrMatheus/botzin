//! Finds the extent of a PNG embedded in the stream (stock `GBitmap::readPNG` reads through libpng until `IEND`).

use crate::{error::DifError, reader::Reader};

/// The eight-byte PNG signature.
const SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// Takes one whole PNG (signature, chunks up to and including `IEND` and its CRC) and returns its bytes.
///
/// # Errors
/// [`DifError::Png`] when the signature is wrong or the chunk list never reaches `IEND`;
/// [`DifError::Truncated`] when the stream ends first.
pub fn take_png<'a>(reader: &mut Reader<'a>) -> Result<&'a [u8], DifError> {
    let start = reader.position();
    let sig = reader.take(SIGNATURE.len())?;
    if sig != SIGNATURE {
        return Err(DifError::Png {
            offset: start,
            reason: "signature mismatch",
        });
    }
    loop {
        let len_bytes: [u8; 4] = reader.take(4)?.try_into().map_err(|_| DifError::Png {
            offset: start,
            reason: "chunk length",
        })?;
        let len = usize::try_from(u32::from_be_bytes(len_bytes)).map_err(|_| DifError::Png {
            offset: start,
            reason: "chunk length too large",
        })?;
        let kind = reader.take(4)?;
        let is_end = kind == b"IEND";
        let _data = reader.take(len)?;
        let _crc = reader.take(4)?;
        if is_end {
            break;
        }
    }
    Ok(reader.slice(start, reader.position()))
}
