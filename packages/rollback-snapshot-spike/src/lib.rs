//! Deterministic integer workload for the snapshot cost experiment.

/// Advances one word in every `block_stride`-th 256-byte block of the synthetic Rust state per tick.
///
/// `mark` receives the word index just before that word is written, so a caller can track
/// the write (a software write barrier). A `block_stride` of 0 is treated as 1.
pub fn advance(state: &mut [u32], tick: u32, block_stride: usize, mut mark: impl FnMut(usize)) {
    for (index, word) in state
        .iter_mut()
        .enumerate()
        .step_by(64 * block_stride.max(1))
    {
        mark(index);
        // Wrapping conversion keeps the operation defined for all slice lengths.
        let position = u32::try_from(index).unwrap_or(u32::MAX);
        *word = word.rotate_left(5).wrapping_add(tick ^ position);
    }
}

#[cfg(test)]
mod tests {
    //! Checks the deterministic workload.
    use super::advance;

    /// The same initial data and tick must produce the same result.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn deterministic() {
        let mut left = [1, 2, 3];
        let mut right = left;
        advance(&mut left, 7, 1, |_| {});
        advance(&mut right, 7, 1, |_| {});
        assert_eq!(left, right);
        assert_ne!(left, [1, 2, 3]);
    }

    /// The write barrier sees exactly the words that change, one per selected block.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn marks_selected_blocks() {
        let mut state = [1_u32; 64 * 5];
        let mut marked = Vec::new();
        advance(&mut state, 3, 2, |index| marked.push(index));
        assert_eq!(marked, [0, 128, 256]);
        let changed: Vec<usize> = state
            .iter()
            .enumerate()
            .filter(|(_, word)| **word != 1)
            .map(|(index, _)| index)
            .collect();
        assert_eq!(changed, marked);
    }
}

/// Exposes the scalar C ABI boundary to the linked C++ workload.
pub mod ffi;
