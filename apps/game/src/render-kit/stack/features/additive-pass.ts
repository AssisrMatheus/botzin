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
//
// Modern (T-463, emissives.md "Weapons' projectiles and explosions"): the sum is the particles' bloom input as well
// (`bloomInput`: its linear light over a threshold, no second target), and the composite may compress the sum's
// luminance before it is added (`additiveKnee`, hue-preserving), so stacked fire keeps its orange body instead of
// clipping per channel to white. At 0 (every Classic mix) the composite is the original's `min(1, d + S)` exactly.
import {
  float,
  luminance,
  max,
  mix,
  pass,
  select,
  smoothstep,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  vec3,
  vec4
} from 'three/tsl';
import {
  type Camera,
  Layers,
  type Node,
  type NodeFrame,
  NodeUpdateType,
  type Scene,
  Vector2
} from 'three/webgpu';

import { emissionTuningNodes } from './emissive/emissive-output.ts';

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
  let fresh = true;
  // The half-resolution mode (T-450 final validator) and the scene pass's render scale it halves.
  let half = false;
  let scale = 1;
  let samplesNow = samples;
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
    // One draw per pipeline render (T-463): bloom's own quads read the pass's sum (`bloomInput`), and three.js runs a
    // `RENDER` pass again for every `renderer.render` that reads it (measured: two draws a frame with bloom on). The
    // pipeline marks it fresh before each of its renders (`markFresh`), as the scene pass.
    if (!fresh) return undefined;
    fresh = false;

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
    // Half resolution has no depth attachment: the soft fade against the pre-pass depth hides an occluded fragment.
    target.depthTexture = half ? null : borrowed;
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
  const tuning = emissionTuningNodes();

  /**
   * The Modern knee of the encoded sum (T-463): below `knee` the sum is unchanged; above, its luminance rolls off towards
   * 1 and its chroma is kept (the colour is scaled, not clipped per channel); a very dense core turns towards white over
   * 4 to 16 knees, as an overexposed fire core does. `knee` 0 returns the sum as it is.
   */
  const kneed = (encodedSum: Node<'vec3'>): Node<'vec3'> => {
    const knee = tuning.additiveKnee;
    const lum = luminance(encodedSum);
    const over = max(lum.sub(knee), 0);
    const room = float(1).sub(knee).max(1e-3);
    const rolled = knee.add(
      room.mul(float(1).sub(over.div(room).negate().exp()))
    );
    const scaled = encodedSum.mul(rolled.div(lum.max(1e-4)));
    const core = smoothstep(knee.mul(8), knee.mul(32), lum).mul(0.35);
    const kneedSum = mix(scaled, vec3(rolled), core);

    return select(
      knee.greaterThan(0).and(lum.greaterThan(knee)),
      kneedSum,
      encodedSum
    );
  };

  return {
    /**
     * The particles' bloom input (T-463): the linear light of the kneed sum over `emissive.additiveThreshold`, times
     * `emissive.additiveGain`; read by bloom beside the scene pass's `emissive` attachment. No second target.
     */
    // spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
    bloomInput: (): Node<'vec4'> => {
      const light = sRGBTransferEOTF(kneed(sum.rgb).min(1)) as Node<'vec3'>;
      const over = max(light.sub(tuning.additiveThreshold), 0).mul(
        tuning.additiveGain
      );

      return vec4(over, 1);
    },
    /** The scene colour with the particles' encoded sum added as the original's framebuffer adds it. */
    composite: (previous: Node) => {
      const scene = previous as Node<'vec4'>;
      const encoded = sRGBTransferOETF(scene.rgb.clamp(0, 1)) as Node<'vec3'>;

      const total = encoded.add(kneed(sum.rgb));
      // Modern: past 1 the colour is scaled down by its largest channel, so the hue survives; Classic clips per channel.
      const capped = select(
        tuning.additiveKnee.greaterThan(0),
        total.div(max(total.x, max(total.y, total.z)).max(1)),
        total.min(1)
      );
      const added = sRGBTransferEOTF(capped) as Node<'vec3'>;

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
    /** Lets the next render draw the pass (once); the pipeline calls it before each of its renders (T-463). */
    // spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
    markFresh: () => {
      fresh = true;
    },
    /** Whether any additive particle is alive this frame; the pass is skipped while none is. */
    setActive: (alive: boolean) => {
      active = alive;
    },
    /**
     * Draws the sum at half the scene pass's resolution, with no depth attachment and no multisampling (T-450 final
     * validator: the held explosion's additive layers cost 1.8 to 3.4 ms at 2560x1440, the frame's costliest pass). Only
     * while the particles fade against the pre-pass depth (`particles.halfAdditive`, Particle quality `high` and up), so
     * an occluded fragment still adds nothing, and additive sums are order-independent and write no depth. Classic never
     * turns it on: its sum stays the exact full-resolution accumulation. A change rebuilds the target's attachments.
     */
    // spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
    setHalf: (on: boolean) => {
      if (on === half) return;
      half = on;

      const target = particlePass.renderTarget;
      const borrowedNow = target.depthTexture;

      particlePass.setResolutionScale(half ? scale * 0.5 : scale);
      (particlePass.options as { samples?: number }).samples = half
        ? 0
        : samplesNow;
      target.samples = half ? 0 : samplesNow;
      target.depthBuffer = !half;
      // Freed with the borrowed depth detached (it belongs to the scene pass); the next draw rebuilds the attachments.
      target.depthTexture = null;
      target.dispose();
      target.depthTexture = half
        ? null
        : (borrowedNow ?? scenePass.renderTarget.depthTexture);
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
    setScaleAndSamples: (nextScale: number, nextSamples: number) => {
      scale = nextScale;
      samplesNow = nextSamples;
      particlePass.setResolutionScale(half ? nextScale * 0.5 : nextScale);
      (particlePass.options as { samples?: number }).samples = half
        ? 0
        : nextSamples;
      particlePass.renderTarget.samples = half ? 0 : nextSamples;
    },
    /** The encoded sum (the `particleEmissive` frame view). */
    sum: () => sum
  };
};

/** The additive pass: the success value of {@link createAdditivePass}. */
export type AdditivePass = ReturnType<typeof createAdditivePass>;
