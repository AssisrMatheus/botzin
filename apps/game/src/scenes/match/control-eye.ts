import type { Object3D } from 'three/webgpu';

/** Refreshes every ancestor in order, including static intermediate nodes below an animated parent. */
const updatePath = (node: Object3D): void => {
  if (node.parent !== null) updatePath(node.parent);
  node.updateWorldMatrix(false, false, true);
};

/** Resolves the current visual's eye once, then updates only its path to the root. */
export const createControlEye = () => {
  let previous: Object3D | undefined;
  let visual: Object3D | undefined;
  let eye: Object3D | undefined;

  return (holder: Object3D): Object3D => {
    if (
      previous !== holder ||
      visual !== holder.children[0] ||
      eye === undefined
    ) {
      previous = holder;
      visual = holder.children[0];
      eye = holder.getObjectByName('Eye') ?? holder;
    }
    updatePath(eye);
    return eye;
  };
};
