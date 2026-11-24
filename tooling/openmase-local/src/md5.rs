//! Pure-Rust RFC 1321 MD5 implementation used to compute Botzin v1.17 uppercase hex password and login hashes.
//!
//! `script:base/mase.cs:295` sends `getStringMD5($Pref::Player::Pass)` and
//! `getStringMD5(strlwr($Pref::Player::Login))` as uppercase 32-character hexadecimal strings, which
//! `Botzin.OpenMASE` compares case-sensitively (`docs/research/openmase-local.md`).

use std::fmt::Write as _;

/// Per-round left-rotation amounts defined by RFC 1321.
const SHIFTS: [u32; 64] = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9,
    14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15,
    21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

/// Sine-derived round constants defined by RFC 1321 (`floor(2^32 * abs(sin(i + 1)))`).
const K: [u32; 64] = [
    0xd76a_a478,
    0xe8c7_b756,
    0x2420_70db,
    0xc1bd_ceee,
    0xf57c_0faf,
    0x4787_c62a,
    0xa830_4613,
    0xfd46_9501,
    0x6980_98d8,
    0x8b44_f7af,
    0xffff_5bb1,
    0x895c_d7be,
    0x6b90_1122,
    0xfd98_7193,
    0xa679_438e,
    0x49b4_0821,
    0xf61e_2562,
    0xc040_b340,
    0x265e_5a51,
    0xe9b6_c7aa,
    0xd62f_105d,
    0x0244_1453,
    0xd8a1_e681,
    0xe7d3_fbc8,
    0x21e1_cde6,
    0xc337_07d6,
    0xf4d5_0d87,
    0x455a_14ed,
    0xa9e3_e905,
    0xfcef_a3f8,
    0x676f_02d9,
    0x8d2a_4c8a,
    0xfffa_3942,
    0x8771_f681,
    0x6d9d_6122,
    0xfde5_380c,
    0xa4be_ea44,
    0x4bde_cfa9,
    0xf6bb_4b60,
    0xbebf_bc70,
    0x289b_7ec6,
    0xeaa1_27fa,
    0xd4ef_3085,
    0x0488_1d05,
    0xd9d4_d039,
    0xe6db_99e5,
    0x1fa2_7cf8,
    0xc4ac_5665,
    0xf429_2244,
    0x432a_ff97,
    0xab94_23a7,
    0xfc93_a039,
    0x655b_59c3,
    0x8f0c_cc92,
    0xffef_f47d,
    0x8584_5dd1,
    0x6fa8_7e4f,
    0xfe2c_e6e0,
    0xa301_4314,
    0x4e08_11a1,
    0xf753_7e82,
    0xbd3a_f235,
    0x2ad7_d2bb,
    0xeb86_d391,
];

/// Computes the 16-byte MD5 digest of `input`.
#[must_use]
pub fn digest(input: &[u8]) -> [u8; 16] {
    let bit_len = (input.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(input.len() + 72);
    padded.extend_from_slice(input);
    padded.push(0x80);
    while padded.len() % 64 != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_le_bytes());

    let mut a0: u32 = 0x6745_2301;
    let mut b0: u32 = 0xefcd_ab89;
    let mut c0: u32 = 0x98ba_dcfe;
    let mut d0: u32 = 0x1032_5476;

    let (chunks, _) = padded.as_chunks::<64>();
    for chunk in chunks {
        let mut words = [0u32; 16];
        let (word_bytes, _) = chunk.as_chunks::<4>();
        for (slot, bytes) in words.iter_mut().zip(word_bytes) {
            *slot = u32::from_le_bytes(*bytes);
        }

        let (mut aa, mut bb, mut cc, mut dd) = (a0, b0, c0, d0);
        for (round, (&shift, &table_k)) in SHIFTS.iter().zip(K.iter()).enumerate() {
            let (mix, word_idx) = match round {
                0..=15 => ((bb & cc) | ((!bb) & dd), round),
                16..=31 => ((dd & bb) | ((!dd) & cc), (5 * round + 1) % 16),
                32..=47 => (bb ^ cc ^ dd, (3 * round + 5) % 16),
                _ => (cc ^ (bb | (!dd)), (7 * round) % 16),
            };
            let word = words.get(word_idx).copied().unwrap_or(0);
            let sum = aa
                .wrapping_add(mix)
                .wrapping_add(table_k)
                .wrapping_add(word)
                .rotate_left(shift);
            aa = dd;
            dd = cc;
            cc = bb;
            bb = bb.wrapping_add(sum);
        }

        a0 = a0.wrapping_add(aa);
        b0 = b0.wrapping_add(bb);
        c0 = c0.wrapping_add(cc);
        d0 = d0.wrapping_add(dd);
    }

    let mut out = [0u8; 16];
    let (out_words, _) = out.as_chunks_mut::<4>();
    for (slot, word) in out_words.iter_mut().zip([a0, b0, c0, d0]) {
        *slot = word.to_le_bytes();
    }
    out
}

/// Returns the uppercase 32-character hexadecimal MD5 digest matching Botzin v1.17 `getStringMD5()`.
#[must_use]
pub fn upper_hex(input: &[u8]) -> String {
    let bytes = digest(input);
    let mut out = String::with_capacity(32);
    for byte in bytes {
        let _ = write!(out, "{byte:02X}");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::upper_hex;

    /// Matches RFC 1321 test vectors and the Botzin v1.17 hashes recorded in `docs/research/openmase-local.md`.
    #[test]
    fn matches_rfc1321_and_botzin_vectors() {
        assert_eq!(upper_hex(b""), "D41D8CD98F00B204E9800998ECF8427E");
        assert_eq!(upper_hex(b"abc"), "900150983CD24FB0D6963F7D28E17F72");
        assert_eq!(upper_hex(b"tester"), "F5D1278E8109EDD94E1E4197E04873B9");
        assert_eq!(upper_hex(b"tester2"), "2E9FCF8E3DF4D415C96BCF288D5CA4BA");
    }
}
