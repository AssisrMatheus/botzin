// The static BVH's build thread (T-458, ADR 0027 Decision 2 as amended): builds three-mesh-bvh's `MeshBVH` with
// `indirect: true` over the bake geometry's positions and index, off the main thread, and posts the serialized tree back
// with its buffers transferred. The same steps as the library's `GenerateMeshBVHWorker` (`workers/generateMeshBVH.worker.js`
// at 0.9.18), kept in the app's source so the bundler resolves the worker URL like any module of the app.
// spec: docs/modern-rendering/global-illumination.md#0-the-static-bvh
import { BufferAttribute, BufferGeometry } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

/** The build request: world-space positions (xyz) and a 32-bit triangle index. */
export type BvhRequest = {
  readonly index: Uint32Array;
  readonly position: Float32Array;
};

/** Builds the tree and posts `{ serialized }` (or `{ error }`), transferring the tree's buffers. */
self.addEventListener('message', (event: MessageEvent<BvhRequest>) => {
  const { index, position } = event.data;

  try {
    const geometry = new BufferGeometry();

    geometry.setAttribute('position', new BufferAttribute(position, 3, false));
    geometry.setIndex(new BufferAttribute(index, 1, false));

    const tree = new MeshBVH(geometry, { indirect: true });
    const serialized = MeshBVH.serialize(tree, { cloneBuffers: false });
    const transfer: Transferable[] = [...serialized.roots];

    if (serialized.indirectBuffer !== null) {
      transfer.push(serialized.indirectBuffer.buffer);
    }

    self.postMessage({ serialized }, { transfer });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : String(error)
    });
  }
});
