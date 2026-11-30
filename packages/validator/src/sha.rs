//! A SHA-256 context whose state can be written out and read back (T-530): a stepped validation persists its running
//! input digests and the hash of a half-read document between steps, and a fresh instance resumes them byte for byte.
//! The compression function is `sha2`'s ([`sha2::compress256`]); only the padding and the buffering are here, so the
//! digests equal [`sha2::Sha256`]'s for any split of the input (`sha_tests`).

use sha2::digest::Update;
use sha2::digest::generic_array::GenericArray;

/// The SHA-256 initial hash value (FIPS 180-4, 5.3.3).
const INITIAL: [u32; 8] = [
    0x6a09_e667,
    0xbb67_ae85,
    0x3c6e_f372,
    0xa54f_f53a,
    0x510e_527f,
    0x9b05_688c,
    0x1f83_d9ab,
    0x5be0_cd19,
];

/// Bytes of a block.
const BLOCK: usize = 64;

/// The fixed part of [`ResumableSha256::write`]: the eight state words and the length.
pub const FIXED_BYTES: usize = 32 + 8;

/// A running SHA-256: the chaining state, the bytes of the unfinished block and the length so far.
#[derive(Clone, Debug)]
pub struct ResumableSha256 {
    /// The chaining state after every whole block.
    state: [u32; 8],
    /// The bytes of the unfinished block (the first `length % 64`).
    buffer: [u8; BLOCK],
    /// Bytes fed so far.
    length: u64,
}

impl Default for ResumableSha256 {
    /// An empty context.
    fn default() -> Self {
        Self::new()
    }
}

impl ResumableSha256 {
    /// An empty context.
    #[must_use]
    pub const fn new() -> Self {
        Self {
            state: INITIAL,
            buffer: [0; BLOCK],
            length: 0,
        }
    }

    /// Bytes fed so far.
    #[must_use]
    pub const fn length(&self) -> u64 {
        self.length
    }

    /// Bytes waiting in the unfinished block.
    fn buffered(&self) -> usize {
        usize::try_from(self.length % BLOCK as u64).unwrap_or(0)
    }

    /// Feeds `data`.
    pub fn feed(&mut self, mut data: &[u8]) {
        let mut buffered = self.buffered();

        self.length = self.length.wrapping_add(data.len() as u64);
        if buffered > 0 {
            let take = (BLOCK - buffered).min(data.len());
            let (head, rest) = data.split_at(take);

            if let Some(target) = self.buffer.get_mut(buffered..buffered + take) {
                target.copy_from_slice(head);
            }
            data = rest;
            buffered += take;
            if buffered < BLOCK {
                return;
            }
            sha2::compress256(&mut self.state, &[GenericArray::from(self.buffer)]);
        }
        let (blocks, tail) = data.as_chunks::<BLOCK>();

        for block in blocks {
            sha2::compress256(&mut self.state, &[GenericArray::from(*block)]);
        }
        if let Some(target) = self.buffer.get_mut(..tail.len()) {
            target.copy_from_slice(tail);
        }
    }

    /// The digest of everything fed so far; the context stays as it is (it may be fed on).
    #[must_use]
    pub fn digest(&self) -> [u8; 32] {
        let mut state = self.state;
        let buffered = self.buffered();
        let mut block = [0_u8; BLOCK];

        if let (Some(target), Some(source)) =
            (block.get_mut(..buffered), self.buffer.get(..buffered))
        {
            target.copy_from_slice(source);
        }
        if let Some(marker) = block.get_mut(buffered) {
            *marker = 0x80;
        }
        if buffered >= BLOCK - 8 {
            sha2::compress256(&mut state, &[GenericArray::from(block)]);
            block = [0; BLOCK];
        }
        if let Some(target) = block.get_mut(BLOCK - 8..) {
            target.copy_from_slice(&self.length.wrapping_mul(8).to_be_bytes());
        }
        sha2::compress256(&mut state, &[GenericArray::from(block)]);
        let mut out = [0_u8; 32];

        for (chunk, word) in out.as_chunks_mut::<4>().0.iter_mut().zip(state) {
            *chunk = word.to_be_bytes();
        }
        out
    }

    /// Appends the context to `out`: the eight state words and the length (little-endian), then the
    /// `length % 64` bytes of the unfinished block, so equal contexts write equal bytes.
    pub fn write(&self, out: &mut Vec<u8>) {
        for word in self.state {
            out.extend_from_slice(&word.to_le_bytes());
        }
        out.extend_from_slice(&self.length.to_le_bytes());
        out.extend_from_slice(self.buffer.get(..self.buffered()).unwrap_or(&[]));
    }

    /// Reads a context [`Self::write`] wrote at the front of `bytes`; the context and the bytes after it, or `None`
    /// when `bytes` is too short.
    #[must_use]
    pub fn read(bytes: &[u8]) -> Option<(Self, &[u8])> {
        let fixed = bytes.get(..FIXED_BYTES)?;
        let mut context = Self::new();

        for (word, chunk) in context.state.iter_mut().zip(fixed.as_chunks::<4>().0) {
            *word = u32::from_le_bytes(*chunk);
        }
        context.length = u64::from_le_bytes(fixed.get(32..40)?.try_into().ok()?);
        let buffered = context.buffered();
        let tail = bytes.get(FIXED_BYTES..FIXED_BYTES + buffered)?;

        context.buffer.get_mut(..buffered)?.copy_from_slice(tail);
        Some((context, bytes.get(FIXED_BYTES + buffered..)?))
    }
}

impl Update for ResumableSha256 {
    /// [`ResumableSha256::feed`], so `botzin_sim::net::replay::digest_input` can feed it.
    fn update(&mut self, data: &[u8]) {
        self.feed(data);
    }
}

#[cfg(test)]
mod sha_tests {
    use super::*;
    use sha2::{Digest, Sha256};

    /// Deterministic test bytes.
    fn bytes(len: usize) -> Vec<u8> {
        (0..len)
            .map(|index| u8::try_from((index * 31 + 7) % 251).unwrap())
            .collect()
    }

    #[test]
    /// Every length around the block and padding edges, fed whole or in pieces, digests as `sha2` does; a context
    /// written and read back mid-stream goes on to the same digest.
    fn matches_sha2_for_any_split_and_resume() {
        for len in [0, 1, 27, 55, 56, 63, 64, 65, 119, 120, 128, 1000, 4099] {
            let data = bytes(len);
            let expected: [u8; 32] = Sha256::digest(&data).into();
            let mut whole = ResumableSha256::new();

            whole.feed(&data);
            assert_eq!(whole.digest(), expected, "whole {len}");
            for split in [1, 3, 27, 64, 100] {
                let mut pieces = ResumableSha256::new();

                for piece in data.chunks(split) {
                    let mut written = Vec::new();

                    pieces.write(&mut written);
                    let (read, rest) = ResumableSha256::read(&written).unwrap();

                    let mut again = Vec::new();

                    read.write(&mut again);
                    assert_eq!(rest.len(), 0);
                    assert_eq!(again, written, "round trip {len}/{split}");
                    assert_eq!(read.digest(), pieces.digest(), "round trip {len}/{split}");
                    pieces = read;
                    pieces.feed(piece);
                }
                assert_eq!(pieces.digest(), expected, "pieces {len}/{split}");
            }
        }
        assert!(ResumableSha256::read(&[0; FIXED_BYTES - 1]).is_none());
    }
}
