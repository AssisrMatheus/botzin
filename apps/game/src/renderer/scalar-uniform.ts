// A float uniform that can be written every frame without allocating. three.js's `UniformNode.value` is one shared
// field for numbers, vectors, matrices and textures (`nodes/core/InputNode.js:42`), so V8 keeps it in a tagged slot and a
// non-Smi number written to it each frame is boxed in a new HeapNumber. A `Vector2` field is a double slot: the number
// is written in place. The shader reads the `x` swizzle of the vector uniform. (Tried: accessors over a `Float64Array`;
// their getters box every number three.js reads, 217 B/frame in the real match, so they are worse.)
import { uniform } from 'three/tsl';
import { Vector2 } from 'three/webgpu';

/** Creates a float uniform with `initial`: write `holder.x`, read the shader value from `node`. */
export const scalarUniform = (initial: number) => {
  const holder = new Vector2(initial, 0);

  return { holder, node: uniform(holder).x };
};

/** The shader node of a {@link scalarUniform}. */
export type ScalarNode = ReturnType<typeof scalarUniform>['node'];
