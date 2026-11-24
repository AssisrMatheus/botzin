//! Option increments from base/client/optionsMenuGui.cs, expressed in hundredths.

/// Applies `updateGammaCorrection` (0), `OptionVolumeChange` (1), or `OptMiscSetMouse` (2).
#[expect(unsafe_code, reason = "stable WebAssembly export for the menu shell")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_classic_menu_step_option(kind: u32, value: i32, increase: u32) -> i32 {
    let (min, step) = match kind {
        0 => (0, 5),
        1 => (0, 10),
        2 => (10, 10),
        _ => return value,
    };
    value
        .saturating_add(if increase == 0 { -step } else { step })
        .clamp(min, 100)
}

#[cfg(test)]
mod tests {
    use super::botzin_classic_menu_step_option as step;

    #[test]
    fn source_steps_and_bounds() {
        assert_eq!(step(0, 50, 0), 45);
        assert_eq!(step(1, 95, 1), 100);
        assert_eq!(step(1, 0, 0), 0);
        assert_eq!(step(2, 10, 0), 10);
        assert_eq!(step(2, 10, 1), 20);
    }
}
