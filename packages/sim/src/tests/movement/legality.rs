//! T-133 integration check for the speed-hack input.

use super::{GROUND, Rig};

/// A forged forward axis and its legal maximum produce exactly the same 30-tick movement.
#[test]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
fn forward_five_moves_exactly_as_far_as_one() {
    let mut legal = Rig::new([0.0, 0.0, GROUND]);
    let mut forged = Rig::new([0.0, 0.0, GROUND]);
    for _ in 0..3 {
        legal.step([0.0; 3], false);
        forged.step([0.0; 3], false);
    }
    let start = legal.bot().position;
    for _ in 0..30 {
        legal.step([0.0, 1.0, 0.0], false);
        forged.step([0.0, 5.0, 0.0], false);
    }
    assert_ne!(legal.bot().position, start);
    assert_eq!(legal.bot().position, forged.bot().position);
    assert_eq!(legal.bot().velocity, forged.bot().velocity);
}
