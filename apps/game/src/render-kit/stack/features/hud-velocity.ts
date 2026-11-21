// Screen-anchored draws inside the scene pass (the world-space HUD: name tags, health bars) write no motion (T-457).
// Their vertices are placed on the screen by their own vertex nodes (a billboard, a bar quad at the camera), which
// three.js's `VelocityNode` does not follow (it projects `positionLocal` through the model matrices, r187
// `VelocityNode.js:171-183`), so their velocity was wrong even on a still frame, and motion blur smeared a name tag into
// an opaque box. While the scene pass writes MRT `velocity`, each registered material overrides that output with
// `vec4(0, 0, 0, alpha)`: under its alpha blending the covered pixels end at zero motion, so motion blur (and a temporal
// resolve) leaves them sharp, and their transparent parts keep the velocity drawn behind them. Classic writes no
// velocity, and then no material carries the override, so its programs are the ones it had.
// spec: docs/modern-rendering/lens-effects.md#motion-blur-motion-blur-amount
import { mrt, output, vec4 } from 'three/tsl';
import { type Material, type NodeMaterial } from 'three/webgpu';

/** The registered materials. */
const still = new Set<NodeMaterial>();
/** The same materials in an array, walked by index on the per-frame path (no iterator, T-466). */
const stillList: NodeMaterial[] = [];
/** Whether the scene pass writes MRT `velocity` now. */
let writing = false;
/** The override, made once: the material's own colour as `output`, and zero motion weighted by its alpha. */
let override: null | ReturnType<typeof mrt> = null;

/** The override node (built on first use). */
const overrideNode = () => {
  override ??= mrt({ output, velocity: vec4(0, 0, 0, output.a) });

  return override;
};

/** Puts the override on one material, or takes it off, and recompiles it when that changed. */
const apply = (material: NodeMaterial) => {
  const next = writing ? overrideNode() : null;

  if (material.mrtNode !== next) {
    material.mrtNode = next;
    material.needsUpdate = true;
  }
};

/**
 * Registers a screen-anchored material; it leaves the registry when it is disposed. Registering again is a no-op, so an
 * owner that keeps drawing a material after disposing it (the nameplates' restart clear) registers it again on reuse
 * (T-466: the dropped bar material reached the planar reflection with its override and compiled an empty output struct).
 */
// spec: docs/modern-rendering/lens-effects.md#motion-blur-motion-blur-amount
export const markScreenAnchored = (material: NodeMaterial) => {
  if (still.has(material)) return;
  still.add(material);
  stillList.push(material);
  apply(material);
  material.addEventListener('dispose', function forget(this: Material) {
    still.delete(material);
    stillList.splice(stillList.indexOf(material), 1);
    material.removeEventListener('dispose', forget);
  });
};

/** Called by the pipeline when the scene pass starts or stops writing MRT `velocity` (a frame boundary). */
// spec: docs/modern-rendering/lens-effects.md#motion-blur-motion-blur-amount
export const setVelocityWritten = (on: boolean) => {
  if (on === writing) return;
  writing = on;
  // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop makes no iterator on the frame path (T-466)
  for (let index = 0; index < stillList.length; index += 1) {
    const material = stillList[index];

    if (material !== undefined) apply(material);
  }
};

/** Each registered material's visibility before {@link withoutScreenAnchored} hid it, by its index (reused). */
const wasVisible: boolean[] = [];

/**
 * Runs `draw` with every screen-anchored material hidden, then restores each one's visibility. A draw from another
 * camera (the planar reflection, T-459) must not draw them: they are placed on this camera's screen, and their velocity
 * override names an MRT output (`output`) its single unnamed target does not have, which compiles to an empty WGSL
 * output struct (T-459 wave-B fix).
 */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
export const withoutScreenAnchored = (draw: () => void) => {
  const count = stillList.length;

  for (let index = 0; index < count; index += 1) {
    const material = stillList[index];

    if (material === undefined) continue;
    wasVisible[index] = material.visible;
    material.visible = false;
  }

  try {
    draw();
  } finally {
    for (let index = 0; index < count; index += 1) {
      const material = stillList[index];

      if (material !== undefined) material.visible = wasVisible[index] ?? true;
    }
  }
};

/** The registered materials now (tests). */
export const screenAnchoredCount = () => still.size;
