// Pure geometry for a Torque terrain block (T-014): turns the raw heights Rust parsed into vertex arrays. It
// does not touch three.js or the GPU, so it runs under Bun's test runner.

/** Samples per side of one terrain block (`TerrainBlock::BlockSize`, `terrData.h`). */
export const BLOCK_SIZE = 256;

/** Raw heights are 11.5 fixed point: world height is `raw * 0.03125` (`fixedToFloat`, `terrData.h`). */
export const HEIGHT_SCALE = 0.03125;

/**
 * Builds the vertex arrays of one block, wrapped so the block closes on itself (the field is periodic:
 * `getHeight` masks coordinates with `BlockMask`). Torque is Z-up with Y north; the arrays are in three.js
 * Y-up space, `(x, z, -y)`, relative to the block's own corner. Triangles are counter-clockwise seen from above.
 *
 * Each square is split along the diagonal the engine's collision uses, so a body that stands on the simulation's
 * ground stands on this surface: a square with `((x ^ y) & 1) == 0` is `Split45` (diagonal from its corner `(x, y)`
 * to `(x + 1, y + 1)`), any other square is split from `(x + 1, y)` to `(x, y + 1)` (`terrData.cc:1552`, the rule
 * `packages/sim/src/terrain_world.rs` implements and the T-042 golden impacts confirm).
 */
export const buildTerrainGeometry = (
  heights: Uint16Array,
  squareSize: number
) => {
  const side = BLOCK_SIZE + 1;
  const positions = new Float32Array(side * side * 3);
  const uvs = new Float32Array(side * side * 2);

  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const vertex = y * side + x;
      const height = heights[(y % BLOCK_SIZE) * BLOCK_SIZE + (x % BLOCK_SIZE)];

      positions.set(
        [x * squareSize, (height ?? 0) * HEIGHT_SCALE, -y * squareSize],
        vertex * 3
      );
      // Texel centres, so the alpha maps (one texel per grid point) line up with the vertices.
      uvs.set([(x + 0.5) / BLOCK_SIZE, (y + 0.5) / BLOCK_SIZE], vertex * 2);
    }
  }

  const indices = new Uint32Array(BLOCK_SIZE * BLOCK_SIZE * 6);

  for (let y = 0; y < BLOCK_SIZE; y += 1) {
    for (let x = 0; x < BLOCK_SIZE; x += 1) {
      const a = y * side + x;
      const b = a + 1;
      const c = a + side;
      const d = c + 1;

      indices.set(
        (x ^ y) & 1 ? [a, b, c, b, d, c] : [a, b, d, a, d, c],
        (y * BLOCK_SIZE + x) * 6
      );
    }
  }

  return { indices, positions, uvs };
};
