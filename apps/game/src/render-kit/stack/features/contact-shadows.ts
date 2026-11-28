// Contact shadows (T-454; lighting-shadows.md "4. Contact shadows", "Sun shadows as built"): from each pre-pass pixel, a
// short march toward the sun through the pre-pass depth; a surface in front of the ray means shadow. It reuses r187
// `SSSNode` for its target, its quad and its once-a-frame render (`updateBefore`, `setSize`), and replaces the march:
// r187's steps once per screen pixel along the ray (its cost grows with the ray's screen length, about 1 ms at
// 2560x1440 in the `shadows` scene) and starts on the surface, so on ground seen at a grazing angle a sample one pixel on
// reads a depth a few centimetres nearer and marks a false hit (the grain of T-454's first frames). This march takes a
// fixed number of steps in view space, starts a little off the surface, and counts a hit only when the depth in front of
// the ray exceeds a bias that grows with the view distance (`depthBias x distance`), below the thickness.
//
// The march's result is binary and each pixel's march starts a different fraction of a step along (`interleavedGradientNoise`,
// static from frame to frame), so the edge of every contact zone is a fixed hatch (T-503). `ContactShadowNode.renderNow`
// then denoises the target: two separable passes (horizontal, vertical) of an edge-aware Gaussian, the kernel of
// gkjohnson/three-gpu-pathtracer `src/materials/DenoiseMaterial.js` at tag v0.0.7 (a port of glslSmartDeNoise: a spatial
// Gaussian `sigma` times a value-difference Gaussian `threshold`, over a radius of `kSigma x sigma`), guided by the
// pre-pass depth: a third weight on the relative view-z difference, the way the OIDN denoiser of the same repository
// (`src/webgpu/denoise/OIDNDenoiser.js`, `main`) is guided by auxiliary albedo and normal buffers, so a shadow never
// bleeds across a silhouette. OIDN's network is too heavy for every frame; the guide idea is what is kept.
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
  select,
  texture,
  uniform,
  uv,
  vec2
} from 'three/tsl';
import {
  type Camera,
  type DirectionalLight,
  type Node,
  type NodeFrame,
  NodeMaterial,
  NodeUpdateType,
  QuadMesh,
  RedFormat,
  type Renderer,
  RendererUtils,
  RenderTarget,
  type Texture,
  type TextureNode,
  type UniformNode,
  UnsignedByteType
} from 'three/webgpu';

/** The march's step count: fixed, so the cost does not grow with the ray's length on screen. */
export const CONTACT_STEPS = 12;

/** The denoise's largest radius, texels: the taps per pass are `2 x radius + 1`, so the cost is bounded whatever `sigma`. */
export const DENOISE_RADIUS = 4;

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
  readonly _resolution: UniformNode<'vec2'>;
  readonly _sssRenderTarget: RenderTarget;
  readonly _textureNode: TextureNode;
};

/** The contact shadow pass: r187 `SSSNode`'s target and render, with the fixed-step, distance-biased march above. */
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
export class ContactShadowNode extends SSSNode {
  /** The denoise's depth guide: the relative view-z difference at which a tap's weight has fallen to 61 %. */
  readonly denoiseDepth: UniformNode<'float'> = uniform(0.05);
  /** The denoise's Gaussian sigma, texels; 0 turns it off (the result is the march's own). */
  readonly denoiseSigma: UniformNode<'float'> = uniform(1.5);
  /** The denoise's value-difference threshold (smart-denoise `threshold`), over the 0..1 shadow value. */
  readonly denoiseThreshold: UniformNode<'float'> = uniform(1);
  /** Metres of required depth gap per metre of view distance (the false-hit guard). */
  readonly distanceBias: UniformNode<'float'> = uniform(0.002);
  /** The pass's result as a plain texture (the denoised target), for materials to sample. */
  get output(): Texture {
    return this.denoised.texture;
  }
  /** Whether {@link buildMarch} ran. */
  private built = false;
  private readonly denoised = new RenderTarget(1, 1, {
    depthBuffer: false,
    format: RedFormat,
    type: UnsignedByteType
  });
  private denoiseMaterials: NodeMaterial[] = [];
  private readonly denoiseQuad = new (
    QuadMesh as unknown as new () => QuadMesh
  )();
  /** The frame count {@link renderNow} hands r187's `updateBefore` (its temporal offset, unused here). */
  private frames = 0;
  /** Targets of the two denoise passes (horizontal into `halfDenoised`, vertical into `denoised`), R8, march-sized. */
  private readonly halfDenoised = new RenderTarget(1, 1, {
    depthBuffer: false,
    format: RedFormat,
    type: UnsignedByteType
  });

  /** Renderer state saved around the denoise passes (r187 `RendererUtils`), reused every frame. */
  private rendererState: unknown;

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

  /** Frees the march's target and the denoise's. */
  override dispose() {
    this.halfDenoised.dispose();
    this.denoised.dispose();
    for (const material of this.denoiseMaterials) material.dispose();
    super.dispose();
  }

  /** Draws the contact pass now, outside any other pass: the pipeline calls it before the frame's graph. */
  renderNow(renderer: Renderer) {
    if (!this.built) this.buildMarch();
    this.frames += 1;
    SSSNode.prototype.updateBefore.call(this, {
      frameId: this.frames,
      renderer
    } as unknown as NodeFrame);
    this.denoise(renderer);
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
    this.denoisePass(self._sssRenderTarget.texture, [1, 0]);
    this.denoisePass(this.halfDenoised.texture, [0, 1]);
    this.built = true;
  }

  /** The two denoise passes, from the march's target into {@link output}. */
  private denoise(renderer: Renderer) {
    const { _sssRenderTarget: march } = this as unknown as SssInternals;
    const { height, width } = march;

    this.halfDenoised.setSize(width, height);
    this.denoised.setSize(width, height);
    this.rendererState = RendererUtils.resetRendererState(
      renderer,
      this.rendererState as never
    );
    renderer.setRenderTarget(this.halfDenoised);
    this.drawDenoise(renderer, 0);
    renderer.setRenderTarget(this.denoised);
    this.drawDenoise(renderer, 1);
    RendererUtils.restoreRendererState(renderer, this.rendererState as never);
  }

  /**
   * One separable pass of the edge-aware Gaussian: over `2 x DENOISE_RADIUS + 1` taps along `direction`, each weighted by
   * the spatial Gaussian (`denoiseSigma`) x the value difference with the centre (`denoiseThreshold`) x the relative
   * view-z difference of the pre-pass depth (`denoiseDepth`). A background pixel, or `denoiseSigma` 0, keeps its value.
   */
  private denoisePass(source: Texture, direction: readonly [number, number]) {
    const self = this as unknown as SssInternals;
    const at = uv();
    const input = texture(source);
    /** The pre-pass view-space z at `point`. */
    const viewZAt = (point: Node<'vec2'>) =>
      perspectiveDepthToViewZ(
        projectionDepth(
          this.depthNode.sample(point).r,
          self._cameraNear,
          self._cameraFar
        ),
        self._cameraNear,
        self._cameraFar
      );
    const material = new NodeMaterial();

    material.name = 'contact denoise';
    material.fragmentNode = Fn(() => {
      const centre = input.sample(at).r.toConst();
      const centreDepth = projectionDepth(
        this.depthNode.sample(at).r,
        self._cameraNear,
        self._cameraFar
      );
      const centreZ = viewZAt(at).toConst();
      const sigma = this.denoiseSigma.max(0.001).toConst();
      const threshold = this.denoiseThreshold.max(0.001).toConst();
      const depthTolerance = this.denoiseDepth.max(0.0001).toConst();
      const texel = float(1).div(self._resolution).toConst();
      let total: Node<'float'> = float(0);
      let weights: Node<'float'> = float(0);

      for (let tap = -DENOISE_RADIUS; tap <= DENOISE_RADIUS; tap += 1) {
        const point = at.add(
          texel.mul(vec2(direction[0] * tap, direction[1] * tap))
        );
        const value = input.sample(point).r;
        const spatial = float(-(tap * tap))
          .div(sigma.mul(sigma).mul(2))
          .exp();
        const difference = value.sub(centre);
        const valueWeight = difference
          .mul(difference)
          .div(threshold.mul(threshold).mul(2))
          .negate()
          .exp();
        const relative = viewZAt(point).sub(centreZ).abs().div(centreZ.abs());
        const depthWeight = relative
          .div(depthTolerance)
          .pow(2)
          .mul(0.5)
          .negate()
          .exp();
        const weight = spatial.mul(valueWeight).mul(depthWeight);

        total = total.add(weight.mul(value));
        weights = weights.add(weight);
      }

      return select(
        this.denoiseSigma
          .greaterThan(0)
          .and(isBackgroundDepth(centreDepth).not()),
        total.div(weights),
        centre
      );
    })();
    this.denoiseMaterials.push(material);
  }

  /** Draws the denoise pass `index` (0 horizontal, 1 vertical) into the render target now set. */
  private drawDenoise(renderer: Renderer, index: number) {
    const material = this.denoiseMaterials[index];

    if (material === undefined) return;
    this.denoiseQuad.material = material;
    this.denoiseQuad.render(renderer);
  }
}
