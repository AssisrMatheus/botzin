//! Bounds-checked readers over a `TSShape` memory buffer (stock `TSShapeAlloc`, `ts/tsShape.cc`): three streams
//! over one buffer, 32-bit words `[0, start16)`, 16-bit words `[start16, start8)` and bytes from `start8`, each
//! with its own cursor.

use crate::error::ShapeError;

/// Bytes per memory-buffer word.
const WORD: usize = 4;

/// A forward cursor over a byte slice.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Cursor<'a> {
    /// The bytes.
    bytes: &'a [u8],
    /// Next unread offset.
    at: usize,
}

impl<'a> Cursor<'a> {
    /// A cursor at the start of `bytes`.
    pub(crate) const fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, at: 0 }
    }

    /// Bytes not yet read.
    pub(crate) const fn remaining(&self) -> usize {
        self.bytes.len().saturating_sub(self.at)
    }

    /// The next `count` bytes.
    pub(crate) fn take(&mut self, count: usize) -> Result<&'a [u8], ShapeError> {
        let end = self.at.checked_add(count).ok_or(ShapeError::Truncated)?;
        let slice = self.bytes.get(self.at..end).ok_or(ShapeError::Truncated)?;

        self.at = end;
        Ok(slice)
    }

    /// The next `N` bytes as an array.
    fn array<const N: usize>(&mut self) -> Result<[u8; N], ShapeError> {
        <[u8; N]>::try_from(self.take(N)?).map_err(|_| ShapeError::Truncated)
    }

    /// A little-endian `u32`.
    pub(crate) fn u32(&mut self) -> Result<u32, ShapeError> {
        Ok(u32::from_le_bytes(self.array()?))
    }

    /// A little-endian `i32`.
    pub(crate) fn i32(&mut self) -> Result<i32, ShapeError> {
        Ok(i32::from_le_bytes(self.array()?))
    }

    /// A little-endian `f32`.
    pub(crate) fn f32(&mut self) -> Result<f32, ShapeError> {
        Ok(f32::from_le_bytes(self.array()?))
    }

    /// A little-endian `i16`.
    pub(crate) fn i16(&mut self) -> Result<i16, ShapeError> {
        Ok(i16::from_le_bytes(self.array()?))
    }

    /// One byte.
    pub(crate) fn u8(&mut self) -> Result<u8, ShapeError> {
        Ok(u8::from_le_bytes(self.array()?))
    }
}

/// The three streams of a shape's memory buffer.
pub(crate) struct Streams<'a> {
    /// 32-bit words.
    words: Cursor<'a>,
    /// 16-bit words.
    shorts: Cursor<'a>,
    /// Bytes.
    bytes: Cursor<'a>,
    /// The next guard value (`TSShapeAlloc::checkGuard`).
    guard: u32,
}

impl<'a> Streams<'a> {
    /// Splits `buffer` at `start16` and `start8` (counted in words).
    pub(crate) fn new(buffer: &'a [u8], start16: usize, start8: usize) -> Result<Self, ShapeError> {
        let cut = |words: usize| {
            words
                .checked_mul(WORD)
                .filter(|offset| *offset <= buffer.len())
                .ok_or(ShapeError::Structure(
                    "stream offset outside the memory buffer",
                ))
        };
        let (mid, end) = (cut(start16)?, cut(start8)?);

        if mid > end {
            return Err(ShapeError::Structure(
                "16-bit stream starts after the byte stream",
            ));
        }
        let split = |from: usize, to: usize| {
            buffer
                .get(from..to)
                .map(Cursor::new)
                .ok_or(ShapeError::Truncated)
        };

        Ok(Self {
            words: split(0, mid)?,
            shorts: split(mid, end)?,
            bytes: split(end, buffer.len())?,
            guard: 0,
        })
    }

    /// A count read from the word stream, checked against what the stream could hold at `elem_bytes` each.
    pub(crate) fn count(&mut self, elem_bytes: usize) -> Result<usize, ShapeError> {
        let value = self.words.i32()?;

        self.check(value, elem_bytes)
    }

    /// `value` as a count whose elements (`elem_bytes` each) must fit in the stream that holds them.
    fn check(&self, value: i32, elem_bytes: usize) -> Result<usize, ShapeError> {
        let count = usize::try_from(value).map_err(|_| ShapeError::Structure("negative count"))?;
        let needed = count
            .checked_mul(elem_bytes)
            .ok_or(ShapeError::Structure("count overflows"))?;

        // Every element lives in one of the three streams; the buffer is the bound.
        let room = self.words.remaining() + self.shorts.remaining() + self.bytes.remaining();

        if needed > room {
            return Err(ShapeError::Structure("count larger than the buffer"));
        }
        Ok(count)
    }

    /// An `i32` from the word stream.
    pub(crate) fn i32(&mut self) -> Result<i32, ShapeError> {
        self.words.i32()
    }

    /// `count` `i32` values from the word stream.
    pub(crate) fn ints(&mut self, count: usize) -> Result<Vec<i32>, ShapeError> {
        self.fill(count, WORD, Cursor::i32, Which::Words)
    }

    /// `count` `f32` values from the word stream.
    pub(crate) fn floats(&mut self, count: usize) -> Result<Vec<f32>, ShapeError> {
        self.fill(count, WORD, Cursor::f32, Which::Words)
    }

    /// `count` `i16` values from the 16-bit stream.
    pub(crate) fn shorts(&mut self, count: usize) -> Result<Vec<i16>, ShapeError> {
        self.fill(count, 2, Cursor::i16, Which::Shorts)
    }

    /// Reads `count` values from one stream, refusing a count the stream cannot hold.
    fn fill<T>(
        &mut self,
        count: usize,
        width: usize,
        read: fn(&mut Cursor<'a>) -> Result<T, ShapeError>,
        which: Which,
    ) -> Result<Vec<T>, ShapeError> {
        let cursor = match which {
            Which::Words => &mut self.words,
            Which::Shorts => &mut self.shorts,
        };
        let needed = count.checked_mul(width).ok_or(ShapeError::Truncated)?;

        if needed > cursor.remaining() {
            return Err(ShapeError::Truncated);
        }
        (0..count).map(|_| read(cursor)).collect()
    }

    /// One byte from the byte stream.
    pub(crate) fn byte(&mut self) -> Result<u8, ShapeError> {
        self.bytes.u8()
    }

    /// Skips `count` bytes of the byte stream.
    pub(crate) fn skip_bytes(&mut self, count: usize) -> Result<(), ShapeError> {
        self.bytes.take(count).map(|_| ())
    }

    /// Skips 32-bit values in a mesh stream without allocating.
    pub(crate) fn skip_words(&mut self, count: usize) -> Result<(), ShapeError> {
        let _ = self
            .words
            .take(count.checked_mul(4).ok_or(ShapeError::Truncated)?)?;
        Ok(())
    }

    /// Reads and checks the guard of all three streams (`checkGuard`: `S32`, `S16` and `S8` of one counter).
    pub(crate) fn guard(&mut self) -> Result<(), ShapeError> {
        let want = self.guard;
        let word = self.words.u32()?;
        let short = self.shorts.i16()?;
        let byte = self.bytes.u8()?;

        // The 16- and 8-bit guards are stored narrowed, so they wrap.
        let narrow16 = u16::try_from(want & 0xffff).map_err(|_| ShapeError::Guard(want))?;
        let narrow8 = u8::try_from(want & 0xff).map_err(|_| ShapeError::Guard(want))?;

        if word != want || short.cast_unsigned() != narrow16 || byte != narrow8 {
            return Err(ShapeError::Guard(want));
        }
        self.guard = want.wrapping_add(1);
        Ok(())
    }
}

/// Which stream [`Streams::fill`] reads.
#[derive(Clone, Copy)]
enum Which {
    /// The 32-bit stream.
    Words,
    /// The 16-bit stream.
    Shorts,
}
