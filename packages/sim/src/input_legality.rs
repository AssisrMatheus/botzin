//! Original `Move` clamp and unclamp (`bin:0x48c870`, `bin:0x48c7e0`; `research/move-clamp.md`).

use crate::collide::store;

/// Axis clamp and decode. The intermediate calculation uses the original x87 precision.
#[expect(
    clippy::cast_possible_truncation,
    reason = "Move truncates the bounded scaled axis to an integer"
)]
pub(crate) fn axis(value: f32) -> f32 {
    if value.is_nan() {
        return 0.0;
    }
    let bounded = value.clamp(-1.0, 1.0);
    let packed = ((f64::from(bounded) + 1.0) * 16.0) as i32;
    store(f64::from(packed - 16) / 16.0)
}

/// Angle encoding and signed 16-bit decoding, with x87-style rounding at the final store.
#[expect(
    clippy::cast_possible_truncation,
    reason = "Move truncates to an integer and keeps its low 16 bits"
)]
pub(crate) fn angle(value: f32) -> f32 {
    let scaled = f64::from(value) * 10_430.378_350_470_453;
    // The x86 integer conversion yields 0x80000000 for invalid or out-of-range inputs.
    let packed = if scaled.is_finite() && (-2_147_483_648.0..2_147_483_648.0).contains(&scaled) {
        scaled as i32
    } else {
        i32::MIN
    };
    let bytes = packed.to_le_bytes();
    let signed = i16::from_le_bytes([bytes[0], bytes[1]]);
    store(f64::from(signed) * 0.000_095_873_799_242_852_57)
}

#[cfg(test)]
mod tests {
    use super::{angle, axis};

    /// Axis bounds and truncation at both sides of zero match the original packed values.
    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn axes_clamp_and_quantise_to_the_move_lattice() {
        for (input, expected) in [
            (-5.0, -1.0),
            (-0.01, -0.0625),
            (0.01, 0.0),
            (0.1, 0.0625),
            (5.0, 1.0),
        ] {
            assert_eq!(axis(input), expected);
        }
        for index in -16..=16 {
            let value = f64::from(index) / 16.0;
            let value = crate::collide::store(value);
            assert_eq!(axis(value), value);
        }
        assert_eq!(axis(f32::NAN), 0.0);
    }

    /// The signed angle wraps at 16 bits and invalid conversions decode as zero.
    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn angles_quantise_and_wrap() {
        assert_eq!(angle(0.0), 0.0);
        assert_eq!(
            angle(0.1).to_bits(),
            crate::collide::store(1043.0 * 0.000_095_873_799_242_852_57).to_bits()
        );
        assert_eq!(
            angle(-0.1).to_bits(),
            crate::collide::store(-1043.0 * 0.000_095_873_799_242_852_57).to_bits()
        );
        assert_eq!(
            angle(4.0).to_bits(),
            crate::collide::store(-23_815.0 * 0.000_095_873_799_242_852_57).to_bits()
        );
        assert_eq!(angle(f32::INFINITY), 0.0);
        assert_eq!(angle(f32::NAN), 0.0);
    }

    /// Exercise every signed angle code using an input inside its truncation interval.
    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn all_angle_codes_decode_to_the_original_lattice() {
        for code in i16::MIN..=i16::MAX {
            let offset = if code < 0 { -0.25 } else { 0.25 };
            let input = crate::collide::store((f64::from(code) + offset) / 10_430.378_350_470_453);
            let expected = crate::collide::store(f64::from(code) * 0.000_095_873_799_242_852_57);
            assert_eq!(angle(input).to_bits(), expected.to_bits(), "code {code}");
        }
    }
}
