// Contact shadows (T-454; lighting-shadows.md "4. Contact shadows", "Sun shadows as built"): from each pre-pass pixel, a
// short march toward the sun through the pre-pass depth; a surface in front of the ray means shadow. It reuses r187
// `SSSNode` for its target, its quad and its once-a-frame render (`updateBefore`, `setSize`), and replaces the march:
// r187's steps once per screen pixel along the ray (its cost grows with the ray's screen length, about 1 ms at
// 2560x1440 in the `shadows` scene) and starts on the surface, so on ground seen at a grazing angle a sample one pixel on
// reads a depth a few centimetres nearer and marks a false hit (the grain of T-454's first frames). This march takes a
// fixed number of steps in view space, starts a little off the surface, and counts a hit only when the depth in front of
// the ray exceeds a bias that grows with the view distance (`depthBias x distance`), below the thickness.
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
import SSSNode from 'three/addons/tsl/display/SSSNode.js';
import {
  Break,
  context,
  float,
  Fn,
  getScreenPosition,
  getViewPosition,
  If,
  interleavedGradientNoise,
  isBackgroundDepth,
  lightPosition,
  lightTargetPosition,
  Loop,
  perspectiveDepthToViewZ,
  projectionDepth,
  screenCoordinate,
  uniform,
  uv
} from 'three/tsl';
import {
  type Camera,
  type DirectionalLight,
  type Node,
  type NodeFrame,
  NodeUpdateType,
  type Renderer,
  type Texture,
  type TextureNode,
  type UniformNode
} from 'three/webgpu';

/** The march's step count: fixed, so the cost does not grow with the ray's length on screen. */
export const CONTACT_STEPS = 12;

/** r187 `SSSNode`'s private parts this subclass reads (not in the type definitions). */
type SssInternals = {
  readonly _cameraFar: Node<'float'>;
  readonly _cameraNear: Node<'float'>;
  readonly _cameraProjectionMatrix: Node<'mat4'>;
  readonly _cameraProjectionMatrixInverse: Node<'mat4'>;
  readonly _cameraViewMatrix: Node<'mat4'>;
  readonly _mainLight: DirectionalLight;
  readonly _material: {
    contextNode: unknown;
    fragmentNode: unknown;
    needsUpdate: boolean;
  };
  readonly _textureNode: TextureNode;
};

/** The contact shadow pass: r187 `SSSNode`'s target and render, with the fixed-step, distance-biased march above. */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
export class ContactShadowNode extends SSSNode {
  /** Metres of required depth gap per metre of view distance (the false-hit guard). */
  readonly distanceBias: UniformNode<'float'> = uniform(0.002);
  /** The pass's result as a plain texture (r187 `SSSNode._sssRenderTarget`), for materials to sample. */
  get output(): Texture {
    return (
      this as unknown as {
        readonly _sssRenderTarget: { readonly texture: Texture };
      }
    )._sssRenderTarget.texture;
  }
  /** Whether {@link buildMarch} ran. */
  private built = false;

  /** The frame count {@link renderNow} hands r187's `updateBefore` (its temporal offset, unused here). */
  private frames = 0;

  /**
   * The pass draws only through {@link renderNow}, before the frame's graph, never from a material: r187 `SSSNode`
   * draws from its texture node's `updateBefore` when a scene-pass material reading it is drawn, so its quad, and the
   * pre-pass its depth input draws, ran nested inside the scene pass. The pre-pass renders the same scene with the same
   * camera, so it rebuilt the render list the scene pass was iterating; on world_4's `liquid` view at `ultra` the scene
   * pass then threw (`renderList[i]` undefined), skipped restoring the render target, and every later frame drew the
   * output quad into the scene pass's own target, a WebGPU usage conflict that left the canvas blank (T-454 attempt 2).
   * Materials read {@link output} instead, a plain texture with no `updateBefore`.
   */
  constructor(depthNode: TextureNode, camera: Camera, sun: DirectionalLight) {
    super(depthNode, camera, sun);
    this.updateBeforeType = NodeUpdateType.NONE;
  }

  /** Draws the contact pass now, outside any other pass: the pipeline calls it before the frame's graph. */
  renderNow(renderer: Renderer) {
    if (!this.built) this.buildMarch();
    this.frames += 1;
    SSSNode.prototype.updateBefore.call(this, {
      frameId: this.frames,
      renderer
    } as unknown as NodeFrame);
  }

  /** Nothing to build in a graph: no graph holds this node (materials read {@link output}); the march is built once. */
  override setup() {
    return (this as unknown as SssInternals)._textureNode;
  }

  /** Builds the march into the pass's material (r187 `SSSNode.setup` does this in a graph's build). */
  private buildMarch() {
    const self = this as unknown as SssInternals & SSSNode;
    const at = uv();
    /** The pre-pass depth at `point`, as a perspective depth (r187 `projectionDepth`, as `SSSNode`). */
    const sampleDepth = (point: Node<'vec2'>) =>
      projectionDepth(
        this.depthNode.sample(point).r,
        self._cameraNear,
        self._cameraFar
      );
    const march = Fn(() => {
      const depth = sampleDepth(at).toVar();

      isBackgroundDepth(depth).discard();

      const start = getViewPosition(
        at,
        depth,
        self._cameraProjectionMatrixInverse
      ).toVar();
      const toSun = self._cameraViewMatrix
        .transformDirection(
          lightPosition(self._mainLight).sub(
            lightTargetPosition(self._mainLight)
          )
        )
        .normalize()
        .toConst();
      const distance = start.z.negate();
      const bias = distance.mul(this.distanceBias).add(0.005).toConst();
      const step = this.maxDistance.div(CONTACT_STEPS).toConst();
      const jitter = interleavedGradientNoise(screenCoordinate).toConst();
      const occlusion = float(0).toVar();

      Loop(CONTACT_STEPS, ({ i }) => {
        // Off the surface by the bias, then one step per iteration, jittered per pixel.
        const along = float(i).add(jitter).mul(step).add(bias);
        const point = start.add(toSun.mul(along));
        const screen = getScreenPosition(
          point,
          self._cameraProjectionMatrix
        ).toVar();

        If(
          screen.x
            .lessThan(0)
            .or(screen.x.greaterThan(1))
            .or(screen.y.lessThan(0))
            .or(screen.y.greaterThan(1)),
          () => {
            Break();
          }
        );

        const sceneZ = perspectiveDepthToViewZ(
          sampleDepth(screen),
          self._cameraNear,
          self._cameraFar
        );
        // Positive when the surface in the depth buffer is in front of the ray point (view z is negative).
        const gap = sceneZ.sub(point.z);

        If(gap.greaterThan(bias).and(gap.lessThan(this.thickness)), () => {
          occlusion.assign(this.shadowIntensity);
          Break();
        });
      });

      return occlusion.oneMinus();
    });

    self._material.contextNode = context({});
    self._material.fragmentNode = march();
    self._material.needsUpdate = true;
    this.built = true;
  }
}
