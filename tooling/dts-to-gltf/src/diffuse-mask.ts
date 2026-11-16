/** Vectors shorter than this are zero normals, below the precision the glTF validator accepts as unit length. */
export const MIN_NORMAL_LENGTH = 1e-4;

/** The custom vertex attribute that carries the diffuse mask (glTF allows application attributes with a leading underscore). */
export const DIFFUSE_ATTRIBUTE = '_DTS_DIFFUSE';

/**
 * The per-vertex diffuse mask of a mesh (T-301): 0 where the stored normal is zero (shorter than {@link MIN_NORMAL_LENGTH}),
 * else 1; `undefined` when no vertex is zero, so a mesh without zero normals gets no attribute.
 *
 * The original draws the stored normal array (`glNormalPointer` at `bin:0x63a63d`, fed by `getNormals` `bin:0x638a60`: the float array unless the mesh flag `0x10000000` is set; it draws with `GL_NORMALIZE` off, read live: `work/t-301/original4`
 * to `original8` draw state, `0xba1` disabled), so the fixed pipeline's `N.L` of a zero normal is 0: that vertex takes only
 * the ambient light. The glTF export has to give those vertices a unit normal to stay valid (`repairNormals`), so the zero
 * is kept here.
 */
export const diffuseMask = (normals: Float32Array, vertexCount: number) => {
  const mask = new Float32Array(vertexCount);
  let zero = 0;

  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const length = Math.hypot(
      normals[vertex * 3] ?? 0,
      normals[vertex * 3 + 1] ?? 0,
      normals[vertex * 3 + 2] ?? 0
    );
    const lit = length >= MIN_NORMAL_LENGTH;

    mask[vertex] = lit ? 1 : 0;

    if (!lit) zero += 1;
  }

  return zero === 0 ? undefined : mask;
};
