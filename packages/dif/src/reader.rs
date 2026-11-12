//! A bounds-checked little-endian cursor over the file bytes. Nothing indexes the slice with a file offset.

use crate::error::DifError;

/// A cursor over the bytes of one DIF; every read advances it or fails with the offset.
#[derive(Debug)]
pub struct Reader<'a> {
    /// The whole file.
    data: &'a [u8],
    /// Offset of the next unread byte.
    pos: usize,
}

impl<'a> Reader<'a> {
    /// Starts reading at the first byte.
    #[must_use]
    pub const fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    /// Offset of the next unread byte.
    #[must_use]
    pub const fn position(&self) -> usize {
        self.pos
    }

    /// Bytes not yet read.
    #[must_use]
    pub const fn remaining(&self) -> usize {
        self.data.len().saturating_sub(self.pos)
    }

    /// The bytes from `start` up to `end`, or an empty slice when the range is outside the file.
    #[must_use]
    pub fn slice(&self, start: usize, end: usize) -> &'a [u8] {
        self.data.get(start..end).unwrap_or(&[])
    }

    /// Takes the next `n` bytes.
    ///
    /// # Errors
    /// [`DifError::Truncated`] when fewer than `n` bytes remain.
    pub fn take(&mut self, n: usize) -> Result<&'a [u8], DifError> {
        let left = self.remaining();
        let truncated = DifError::Truncated {
            offset: self.pos,
            wanted: n,
            left,
        };
        let end = self.pos.checked_add(n).ok_or(truncated)?;
        let bytes = self.data.get(self.pos..end).ok_or(DifError::Truncated {
            offset: self.pos,
            wanted: n,
            left,
        })?;
        self.pos = end;
        Ok(bytes)
    }

    /// Takes the next `N` bytes as an array.
    fn array<const N: usize>(&mut self) -> Result<[u8; N], DifError> {
        let offset = self.pos;
        let left = self.remaining();
        self.take(N)?.try_into().map_err(|_| DifError::Truncated {
            offset,
            wanted: N,
            left,
        })
    }

    /// Reads one byte.
    ///
    /// # Errors
    /// [`DifError::Truncated`] at the end of the file.
    pub fn u8(&mut self) -> Result<u8, DifError> {
        Ok(self.array::<1>()?[0])
    }

    /// Reads a one-byte boolean (stock `Stream::read(bool*)`).
    ///
    /// # Errors
    /// [`DifError::Truncated`] at the end of the file.
    pub fn bool(&mut self) -> Result<bool, DifError> {
        Ok(self.u8()? != 0)
    }

    /// Reads a little-endian `u16`.
    ///
    /// # Errors
    /// [`DifError::Truncated`] at the end of the file.
    pub fn u16(&mut self) -> Result<u16, DifError> {
        Ok(u16::from_le_bytes(self.array()?))
    }

    /// Reads a little-endian `u32`.
    ///
    /// # Errors
    /// [`DifError::Truncated`] at the end of the file.
    pub fn u32(&mut self) -> Result<u32, DifError> {
        Ok(u32::from_le_bytes(self.array()?))
    }

    /// Reads a little-endian `f32`.
    ///
    /// # Errors
    /// [`DifError::Truncated`] at the end of the file.
    pub fn f32(&mut self) -> Result<f32, DifError> {
        Ok(f32::from_le_bytes(self.array()?))
    }

    /// Reads three `f32` (stock `mathRead(Point3F)`).
    ///
    /// # Errors
    /// [`DifError::Truncated`] at the end of the file.
    pub fn vec3(&mut self) -> Result<[f32; 3], DifError> {
        Ok([self.f32()?, self.f32()?, self.f32()?])
    }

    /// Reads four `f32` (stock `mathRead(PlaneF)`: x, y, z, d).
    ///
    /// # Errors
    /// [`DifError::Truncated`] at the end of the file.
    pub fn vec4(&mut self) -> Result<[f32; 4], DifError> {
        Ok([self.f32()?, self.f32()?, self.f32()?, self.f32()?])
    }

    /// Reads a one-byte-length string (stock `Stream::readString`), decoding bytes as Latin-1.
    ///
    /// # Errors
    /// [`DifError::Truncated`] at the end of the file.
    pub fn string(&mut self) -> Result<String, DifError> {
        let len = usize::from(self.u8()?);
        Ok(self.take(len)?.iter().map(|&b| char::from(b)).collect())
    }

    /// Reads an element count and checks `count * min_size` bytes could still follow.
    ///
    /// # Errors
    /// [`DifError::CountTooLarge`] when the file is too short to hold that many elements.
    pub fn count(&mut self, min_size: usize) -> Result<usize, DifError> {
        let offset = self.pos;
        let raw = self.u32()?;
        let left = self.remaining();
        let count = usize::try_from(raw).map_err(|_| DifError::CountTooLarge {
            offset,
            count: raw,
            left,
        })?;
        if count.checked_mul(min_size).is_none_or(|need| need > left) {
            return Err(DifError::CountTooLarge {
                offset,
                count: raw,
                left,
            });
        }
        Ok(count)
    }

    /// Reads a counted vector: a `u32` count, then each element with `read`.
    ///
    /// `min_size` is the smallest encoded element, used to reject absurd counts before allocating.
    ///
    /// # Errors
    /// Whatever the count or an element read returns.
    pub fn vector<T>(
        &mut self,
        min_size: usize,
        mut read: impl FnMut(&mut Self) -> Result<T, DifError>,
    ) -> Result<Vec<T>, DifError> {
        let count = self.count(min_size)?;
        let mut out = Vec::with_capacity(count);
        for _ in 0..count {
            out.push(read(self)?);
        }
        Ok(out)
    }

    /// Reads a counted vector of bytes.
    ///
    /// # Errors
    /// Whatever the count or the byte read returns.
    pub fn bytes_vector(&mut self) -> Result<Vec<u8>, DifError> {
        let count = self.count(1)?;
        Ok(self.take(count)?.to_vec())
    }

    /// Fails unless every byte has been read.
    ///
    /// # Errors
    /// [`DifError::Trailing`] when bytes remain.
    pub const fn finish(&self) -> Result<(), DifError> {
        if self.remaining() == 0 {
            Ok(())
        } else {
            Err(DifError::Trailing {
                offset: self.pos,
                unread: self.remaining(),
            })
        }
    }
}
