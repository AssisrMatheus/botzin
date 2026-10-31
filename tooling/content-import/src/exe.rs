//! Reading constants from the unpacked executable by virtual address (Windows PE, 32-bit).
//!
//! Only what the importer needs: the section table, to turn a `bin:0x<va>` citation into a file offset,
//! and little-endian `f32` and `f64` reads. All reads are bounds checked.

/// Why a constant could not be read from the executable.
#[derive(Debug, Eq, PartialEq, thiserror::Error)]
pub enum ExeError {
    /// The file is not a 32-bit PE image, or a header field is out of range.
    #[error("not a readable 32-bit PE image: {0}")]
    Format(&'static str),
    /// The virtual address lies in no section's file-backed bytes.
    #[error("virtual address {0:#x} is not backed by the file")]
    Unmapped(u32),
}

/// A section's place in memory and in the file.
#[derive(Clone, Copy, Debug)]
struct Section {
    /// Relative virtual address of the first byte.
    rva: u32,
    /// Bytes backed by the file.
    raw_size: u32,
    /// File offset of the first byte.
    raw_offset: u32,
}

/// A parsed PE image: the bytes and the map from virtual addresses to file offsets.
#[derive(Debug)]
pub struct Exe<'a> {
    /// The whole file.
    bytes: &'a [u8],
    /// Preferred load address.
    image_base: u32,
    /// Section table.
    sections: Vec<Section>,
}

/// Reads a little-endian `u16` at `offset`.
fn u16_at(bytes: &[u8], offset: usize) -> Result<u16, ExeError> {
    let raw = bytes
        .get(offset..offset.saturating_add(2))
        .and_then(|part| <[u8; 2]>::try_from(part).ok())
        .ok_or(ExeError::Format("header truncated"))?;
    Ok(u16::from_le_bytes(raw))
}

/// Reads a little-endian `u32` at `offset`.
fn u32_at(bytes: &[u8], offset: usize) -> Result<u32, ExeError> {
    let raw = bytes
        .get(offset..offset.saturating_add(4))
        .and_then(|part| <[u8; 4]>::try_from(part).ok())
        .ok_or(ExeError::Format("header truncated"))?;
    Ok(u32::from_le_bytes(raw))
}

impl<'a> Exe<'a> {
    /// Parses the DOS and PE headers and the section table of `bytes`.
    ///
    /// # Errors
    ///
    /// If the headers are missing, truncated or not PE32.
    pub fn parse(bytes: &'a [u8]) -> Result<Self, ExeError> {
        if bytes.get(..2) != Some(b"MZ".as_slice()) {
            return Err(ExeError::Format("no MZ signature"));
        }
        let pe = usize::try_from(u32_at(bytes, 0x3c)?)
            .map_err(|_| ExeError::Format("e_lfanew too large"))?;
        if bytes.get(pe..pe.saturating_add(4)) != Some(b"PE\0\0".as_slice()) {
            return Err(ExeError::Format("no PE signature"));
        }
        let count = usize::from(u16_at(bytes, pe + 6)?);
        let optional_size = usize::from(u16_at(bytes, pe + 20)?);
        if u16_at(bytes, pe + 24)? != 0x10b {
            return Err(ExeError::Format("not PE32"));
        }
        let image_base = u32_at(bytes, pe + 24 + 28)?;
        let table = pe + 24 + optional_size;
        let mut sections = Vec::with_capacity(count);
        for index in 0..count {
            let header = table + index * 40;
            sections.push(Section {
                raw_size: u32_at(bytes, header + 16)?,
                rva: u32_at(bytes, header + 12)?,
                raw_offset: u32_at(bytes, header + 20)?,
            });
        }
        Ok(Self {
            bytes,
            image_base,
            sections,
        })
    }

    /// The `len` bytes at virtual address `va`.
    fn at(&self, va: u32, len: usize) -> Result<&'a [u8], ExeError> {
        let rva = va
            .checked_sub(self.image_base)
            .ok_or(ExeError::Unmapped(va))?;
        let section = self
            .sections
            .iter()
            .find(|s| rva >= s.rva && rva - s.rva < s.raw_size)
            .ok_or(ExeError::Unmapped(va))?;
        let start = usize::try_from(section.raw_offset + (rva - section.rva))
            .map_err(|_| ExeError::Unmapped(va))?;
        self.bytes
            .get(start..start.saturating_add(len))
            .ok_or(ExeError::Unmapped(va))
    }

    /// The little-endian `f32` at virtual address `va`.
    ///
    /// # Errors
    ///
    /// If the address is not backed by the file.
    pub fn f32_at(&self, va: u32) -> Result<f32, ExeError> {
        let raw = <[u8; 4]>::try_from(self.at(va, 4)?).map_err(|_| ExeError::Unmapped(va))?;
        Ok(f32::from_le_bytes(raw))
    }

    /// The little-endian `f64` at virtual address `va`.
    ///
    /// # Errors
    ///
    /// If the address is not backed by the file.
    pub fn f64_at(&self, va: u32) -> Result<f64, ExeError> {
        let raw = <[u8; 8]>::try_from(self.at(va, 8)?).map_err(|_| ExeError::Unmapped(va))?;
        Ok(f64::from_le_bytes(raw))
    }
}
