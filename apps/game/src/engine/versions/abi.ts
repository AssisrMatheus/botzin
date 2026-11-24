// The layouts this client reads and writes across the boundary with the sim (versions.md, "The ABI check"): the
// fixed binary frame (ADR 0024, `packages/sim/src/frame.rs` `VERSION`) and the input block (ADR 0029,
// `packages/sim/src/input_block.rs` `LAYOUT_VERSION`). The frame reader and the input block import these, so the build
// declares exactly what its code reads; `client.json` and the ABI check list them.

/** The frame layout version the frame reader understands. */
// spec: docs/specs/release/versions.md#the-abi-check
export const FRAME_LAYOUT = 2;

/** The input block layout version the shell writes. */
// spec: docs/specs/release/versions.md#the-abi-check
export const INPUT_LAYOUT = 2;

/** The shell can also write the original 32-byte block with its two view bits clear (ADR 0029). */
export const WRITABLE_INPUT_LAYOUTS = Object.freeze([1, INPUT_LAYOUT]);
