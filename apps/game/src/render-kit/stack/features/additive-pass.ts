// The exact 8-bit additive accumulation of the original's particles (ADR 0022, replacing ADR 0021's encoded sum).
//
// The original draws every additive particle with `glBlendFunc(GL_SRC_ALPHA, GL_ONE)` into an 8-bit framebuffer that
// holds sRGB-encoded values (`bin:0x509bad`, stock `particleEngine.cc:972`), so a pixel ends at `min(1, d + S)`: the
// encoded background `d` plus the encoded colours `S` of every particle over it. The port's scene is a linear
// half-float target (ADR 0015), where that sum cannot be formed by blending. This pass draws the additive particle
// layers (moved to their own camera layer, {@link ADDITIVE_LAYER}, so the scene pass skips them while they stay in the
// scene) into their own half-float target cleared to zero, depth-tested against the scene pass's depth (the target
// shares its depth texture and does not clear it), so the target holds `S` exactly; the pipeline's scene stage then
// composites `L(min(1, E(scene) + S))` (`E`, `L`: the sRGB encode and decode). The particle layers keep feeding their
// encoded colour (`particle-layer.ts`, `encodedAdditive` = 1).
import { pass, sRGBTransferEOTF, sRGBTransferOETF, vec4 } from 'three/tsl';
import {
  type Camera,
  Layers,
  type Node,
  type NodeFrame,
  NodeUpdateType,
  type Scene,
  Vector2
} from 'three/webgpu';

/** The camera layer the additive particle layers draw on while the accumulation is on (the scene pass sees layer 0). */
export const ADDITIVE_LAYER = 7;

/** Creates the additive particles' pass and composite; the caller owns and disposes it. */
export const createAdditivePass = ({
  camera,
  samples,
  scene,
  scenePass
}: {
  readonly camera: Camera;
  readonly samples: number;
  readonly scene: Scene;
  readonly scenePass: ReturnType<typeof pass>;
}) => {
  const depthTexture = scenePass.renderTarget.depthTexture ?? undefined;
  const particlePass = pass(scene, camera, {
    autoClearDepth: false,
    depthTexture,
    samples
  });
  const layers = new Layers();

  layers.set(ADDITIVE_LAYER);
  particlePass.setLayers(layers);
  particlePass.updateBeforeType = NodeUpdateType.RENDER;
  particlePass.name = 'additiveParticles';

  // The scene's background is a colour the renderer clears to (`environment.ts`); this target must clear to zero, so the
  // background is lifted for the pass's own render and put back after it. A resize of this target disposes every texture
  // attached to it (`RenderTarget.setSize`), which would destroy the scene pass's depth texture it borrows: the resize is
  // done here first with the depth texture detached, so the pass's own `setSize` finds nothing left to change.
  // The scene pass is sized first (a no-op when it already ran this frame), so the depth texture both targets use is the
  // one of this frame's size whichever pass the node graph updates first. While no additive particle is alive the pass
  // is skipped once its target holds zero.
  const renderPass = particlePass.updateBefore.bind(particlePass);
  const drawing = new Vector2();
  let active = false;
  let cleared = false;
  // The scene target's textures were freed (a resize or a rebuild): this target's attachments must be rebuilt too.
  let sceneFreed = false;
  /** Marks the scene target's textures as freed. */
  const onSceneFreed = () => {
    sceneFreed = true;
  };

  scenePass.renderTarget.addEventListener('dispose', onSceneFreed);

  /** Resizes both targets (this one without its borrowed depth), then renders with the scene's background lifted. */
  particlePass.updateBefore = (frame: NodeFrame) => {
    if (!active && cleared) {
      return undefined;
    }

    const target = particlePass.renderTarget;
    const borrowed = scenePass.renderTarget.depthTexture;

    frame.renderer?.getDrawingBufferSize(drawing);
    scenePass.setSize(drawing.width, drawing.height);
    target.depthTexture = null;
    particlePass.setSize(drawing.width, drawing.height);
    if (sceneFreed) {
      sceneFreed = false;
      target.dispose();
    }
    target.depthTexture = borrowed;
    cleared = !active;

    const background = scene.background;

    scene.background = null;
    try {
      return renderPass(frame);
    } finally {
      scene.background = background;
    }
  };

  const sum = particlePass.getTextureNode();
  let disposed = false;

  return {
    /** The scene colour with the particles' encoded sum added as the original's framebuffer adds it. */
    composite: (previous: Node) => {
      const scene = previous as Node<'vec4'>;
      const encoded = sRGBTransferOETF(scene.rgb.clamp(0, 1)) as Node<'vec3'>;

      const added = sRGBTransferEOTF(
        encoded.add(sum.rgb).min(1)
      ) as Node<'vec3'>;

      return vec4(added, scene.a) as Node;
    },
    /** Frees the pass target (the shared depth texture belongs to the scene pass). */
    dispose: () => {
      if (!disposed) {
        disposed = true;
        scenePass.renderTarget.removeEventListener('dispose', onSceneFreed);
        particlePass.renderTarget.depthTexture = null;
        particlePass.dispose();
      }
    },
    /** Whether any additive particle is alive this frame; the pass is skipped while none is. */
    setActive: (alive: boolean) => {
      active = alive;
    },
    /** Renders once per animation frame (`FRAME`) instead of once per render call, as the scene pass does (T-456). */
    // spec: docs/modern-rendering/temporal-aa.md#as-built-t-456
    setOncePerFrame: (on: boolean) => {
      particlePass.updateBeforeType = on
        ? NodeUpdateType.FRAME
        : NodeUpdateType.RENDER;
    },
    /**
     * Follows the scene pass's render scale and sample count (T-456): the two targets share one depth texture, so they
     * must have one size and one sample count. The scene target's dispose event rebuilds this target's attachments.
     */
    // spec: docs/modern-rendering/dynamic-resolution.md#as-built-t-456
    setScaleAndSamples: (scale: number, samples: number) => {
      particlePass.setResolutionScale(scale);
      (particlePass.options as { samples?: number }).samples = samples;
      particlePass.renderTarget.samples = samples;
    }
  };
};

/** The additive pass: the success value of {@link createAdditivePass}. */
export type AdditivePass = ReturnType<typeof createAdditivePass>;
