// The water reflection (T-459; reflections.md "Reflections as built"): what a Reflection quality level adds to every
// liquid surface through its reflection hook (`world/liquid-reflection.ts`). `classic` sets no hook, so the water is
// T-205's material exactly. Above it the hook gives the water `F x reflection( R, roughness )`:
//
//  - `sky`: a small cube of the map's own sky (`createSkyCube`: the sky objects rendered by a cube camera on their own
//    layer), sampled along R. The sky phase replaces the source with its sky cube through the same `SkyCubeSource` shape.
//  - `screen`: a reduced-scale pass over the screen intersects each pixel's view ray with the still water plane,
//    reflects it, and marches it linearly through the pre-pass depth; a hit reads last frame's scene colour at the hit,
//    reprojected; the water reads the pass with an occlusion-aware bilinear fetch and falls back to the sky cube.
//  - `screen-hiz`: the same pass walking the min/max depth pyramid (cell-sized steps).
//  - `screen+planar`: as `screen-hiz`, the miss falling back to a reduced-scale planar render (r187 `reflector()`).
//
// The cube, the march pass and the planar render run once a frame at the pipeline's top level, before the scene pass
// draws (`beforeFrame`, T-463; the planar render too since the T-459 wave-B fix: nested in the scene pass it submitted
// destroyed attachments once a temporal resolve rebuilt them), so the pass reads last frame's colour without a copy. The
// CPU twins of both marches are `reflection-march.ts`.
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
import {
  Break,
  clamp,
  cubeTexture,
  dot,
  float,
  floor,
  Fn,
  fract,
  If,
  int,
  interleavedGradientNoise,
  ivec2,
  Loop,
  max,
  min,
  mix,
  normalize,
  perspectiveDepthToViewZ,
  reflector,
  renderGroup,
  screenCoordinate,
  screenUV,
  smoothstep,
  texture,
  textureLoad,
  uniform,
  uv,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  type Camera,
  CubeCamera,
  CubeRenderTarget,
  type CubeTexture,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  NearestFilter,
  Node,
  type NodeFrame,
  NodeMaterial,
  NodeUpdateType,
  type Object3D,
  type PassNode,
  QuadMesh,
  RenderTarget,
  type Scene,
  type Texture,
  type TextureNode,
  Vector2,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import type {
  LiquidReflection,
  ReflectiveSurface
} from '../../world/liquid-reflection.ts';
import type { FrameInputs } from '../frame-setup.ts';

import {
  type MaterialReflectionSource,
  reflectiveMaterialCount,
  setMaterialReflectionSource,
  updateClassUniforms
} from '../material-reflection.ts';
import { withoutScreenAnchored } from './hud-velocity.ts';
import { PYRAMID_MIN_SIDE } from './pyramid-size.ts';
import {
  CLASSIC_REFLECTIONS,
  type ReflectionPlan,
  reflectionPlan,
  type ReflectionSetup,
  reflectionsNeedRebuild,
  reflectionTuning,
  sameReflections
} from './reflection-params.ts';

/** The camera layer the sky objects join so the sky cube's camera sees them and nothing else. */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
export const SKY_CUBE_LAYER = 29;

/**
 * A sky cube the reflection samples along R: T-459 renders the map's Classic sky into one (`createSkyCube`); the sky phase may
 * hand its own (a cube of the Modern sky) with the same shape.
 */
export type SkyCubeSource = {
  readonly describe: () => { readonly size: number };
  readonly dispose: () => void;
  /** Mip levels of the cube, for the roughness lookup. */
  readonly levels: number;
  /** Re-renders the cube from `at` (scene axes); a source that owns its own schedule may ignore it. */
  readonly refresh: (
    renderer: WebGPURenderer,
    scene: Scene,
    at: Vector3
  ) => void;
  readonly texture: Texture;
};

/**
 * The map's sky (the objects given, which join {@link SKY_CUBE_LAYER}) rendered into a half-float cube of `size` texels
 * per face with a box-filtered mip chain (reflections.md, "The sky cube"). Its camera sees only that layer; the scene's
 * background (the fog colour the original clears to) fills what the sky does not cover.
 */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
export const createSkyCube = (size: number, far: number): SkyCubeSource => {
  const target = new CubeRenderTarget(size, {
    generateMipmaps: true,
    magFilter: LinearFilter,
    minFilter: LinearMipmapLinearFilter,
    type: HalfFloatType
  });
  const camera = new CubeCamera(0.1, far, target);

  target.texture.name = 'reflections.sky-cube';
  camera.layers.set(SKY_CUBE_LAYER);

  return {
    /** The face size. */
    describe: () => ({ size }),
    /** Frees the cube. */
    dispose: () => {
      target.dispose();
    },
    levels: Math.floor(Math.log2(size)) + 1,
    /** Renders the six faces from `at`. */
    refresh: (renderer, scene, at) => {
      camera.position.copy(at);
      camera.updateMatrixWorld();
      camera.update(renderer, scene);
    },
    texture: target.texture
  };
};

/**
 * The Modern sky and clouds' cube (the `skyCube` frame input, T-460) as a source: it is the clouds feature's, which
 * renders and disposes it (one face a frame, box-filtered mips, linear scene-referred half float, the same space as the
 * scene pass, before the output curve of ADR 0051); this source only reads it.
 */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
export const publishedSkyCube = (texture: Texture): SkyCubeSource => {
  const size = Math.max(1, texture.width);

  return {
    /** The published face size. */
    describe: () => ({ size }),
    /** Nothing to free: the clouds own the cube. */
    dispose: () => undefined,
    levels: Math.floor(Math.log2(size)) + 1,
    /** Nothing to render: the clouds keep it current. */
    refresh: () => undefined,
    texture
  };
};

/** Puts the sky objects on (or off) the sky cube's layer; the main camera still sees them on layer 0. */
const tagSky = (objects: readonly Object3D[], on: boolean) => {
  for (const root of objects) {
    root.traverse((object) => {
      if (on) object.layers.enable(SKY_CUBE_LAYER);
      else object.layers.disable(SKY_CUBE_LAYER);
    });
  }
};

/** What the feature reads and draws with. */
export type ReflectionContext = {
  readonly camera: Camera;
  readonly inputs: FrameInputs<Node>;
  readonly renderer: WebGPURenderer;
  readonly scene: Scene;
  /** The current scene pass (its colour is last frame's while the water draws). */
  readonly scenePass: () => PassNode;
};

/** One built level: its hook, its once-a-frame update, its resources. */
type ReflectionInstance = {
  /** The once-a-frame work (sky cube, march), run by the pipeline before it renders (T-463). */
  readonly beforeFrame: () => void;
  readonly describe: () => Record<string, unknown>;
  readonly dispose: () => void;
  readonly hook: LiquidReflection;
  readonly materials: MaterialReflectionSource;
  readonly ownedResources: () => number;
  readonly setMaxSteps: (steps: number) => void;
};

/**
 * A node that runs `update` before a material holding it draws, at most once a frame and only while the scene pass is
 * drawing (not in the pre-pass, which builds the same materials and would see this frame's pre-pass half-drawn); its
 * value is 0.
 */
class ReflectionDriverNode extends Node {
  /** The node type name three.js registers nodes under. */
  // eslint-disable-next-line @typescript-eslint/class-literal-property-style -- `Node.type` is an accessor in r187; a field cannot override it
  static get type() {
    return 'ReflectionDriverNode';
  }

  private lastFrame = -1;
  private readonly ready: () => boolean;
  private readonly work: (frame: NodeFrame) => void;

  /** Runs `update` in its `updateBefore` when `ready` says the scene pass is drawing. */
  constructor(update: (frame: NodeFrame) => void, ready: () => boolean) {
    super('float');
    this.work = update;
    this.ready = ready;
    // T-463: no longer run from the scene pass; the pipeline runs the work once a frame before it renders
    // (`beforeFrame`), so the march and the sky cube never draw nested in the scene pass.
    this.updateBeforeType = NodeUpdateType.NONE;
  }

  /** The value: 0 (the node is in the graph only for its update). */
  override setup() {
    return float(0);
  }

  /** The once-a-frame work. */
  override updateBefore(frame: NodeFrame) {
    if (frame.frameId === this.lastFrame || !this.ready()) return undefined;

    this.lastFrame = frame.frameId;
    this.work(frame);

    return undefined;
  }
}

/** The view-space uniforms the march pass reads, written once a frame from the camera. */
const createMarchUniforms = () => ({
  edgeFade: uniform(0.1).setGroup(renderGroup),
  edgeFadeX: uniform(0.03).setGroup(renderGroup),
  far: uniform(1000).setGroup(renderGroup),
  maxDistance: uniform(150).setGroup(renderGroup),
  maxSteps: uniform(16, 'int').setGroup(renderGroup),
  near: uniform(0.1).setGroup(renderGroup),
  /** World up in view space (xyz) and the plane's constant `dot( n, point )` (w). */
  plane: uniform(new Vector3()).setGroup(renderGroup),
  planeConstant: uniform(0).setGroup(renderGroup),
  projection: uniform(new Matrix4()).setGroup(renderGroup),
  projectionInverse: uniform(new Matrix4()).setGroup(renderGroup),
  sceneSize: uniform(new Vector2(1, 1)).setGroup(renderGroup),
  thickness: uniform(0.4).setGroup(renderGroup),
  /** Current view space to last frame's clip space: the hit's reprojection for last frame's colour. */
  viewToPreviousClip: uniform(new Matrix4()).setGroup(renderGroup)
});

/** The march's uniforms. */
type MarchUniforms = ReturnType<typeof createMarchUniforms>;

/** Raw depth of a view point (WebGPU, 0..1). */
const depthOf = (projection: Node<'mat4'>, point: Node<'vec3'>) => {
  const clip = projection.mul(vec4(point, 1));

  return clip.z.div(clip.w);
};

/** Texture-axis uv of a view point (`getScreenPosition`, r187 `PostProcessingUtils.js`). */
const uvOf = (projection: Node<'mat4'>, point: Node<'vec3'>) => {
  const clip = projection.mul(vec4(point, 1));
  const ndc = clip.xy.div(clip.w);

  return vec2(ndc.x.mul(0.5).add(0.5), ndc.y.mul(-0.5).add(0.5));
};

/** View point of a texture-axis uv and raw depth (`getViewPosition`, WebGPU coordinates). */
const viewOf = (
  inverse: Node<'mat4'>,
  at: Node<'vec2'>,
  depth: Node<'float'>
) => {
  const clip = vec4(
    at.x.mul(2).sub(1),
    at.y.oneMinus().mul(2).sub(1),
    depth,
    1
  );
  const view = inverse.mul(clip);

  return view.xyz.div(view.w);
};

/**
 * Builds the march pass's fragment: per pixel, the water plane under the view ray, the reflected ray, the march, and
 * `vec4( last frame's colour at the hit, hit weight )`; alpha -1 where no visible water is (the water's fetch skips it).
 * With `normalNode` (`ultra`), the reflective opaque pixels the pre-pass marks march too, from their own normal.
 */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
const marchFragment = (
  u: MarchUniforms,
  march: 'hiz' | 'linear',
  depthNode: TextureNode,
  pyramidNode: TextureNode | undefined,
  normalNode: TextureNode | undefined,
  previousColour: Texture
) => {
  const previous = texture(previousColour);
  /** Positive view distance of a raw depth. */
  const distanceOf = (raw: Node<'float'>) =>
    perspectiveDepthToViewZ(raw, u.near, u.far).negate();
  /** Whether a ray point at raw depth `ray` hits a surface at raw depth `scene`: behind it, within the thickness. */
  const hitsAt = (
    ray: Node<'float'>,
    scene: Node<'float'>,
    stride: Node<'float'> = float(0)
  ) => {
    const rayDistance = distanceOf(ray);

    return ray
      .greaterThanEqual(scene)
      .and(
        rayDistance
          .sub(distanceOf(scene))
          .lessThanEqual(
            u.thickness.mul(max(1, rayDistance.div(10))).add(stride)
          )
      );
  };
  /** The pre-pass depth at a uv. */
  const sceneDepth = (at: Node<'vec2'>) => depthNode.sample(at).r;

  return Fn(() => {
    const at = uv();
    const result = vec4(0, 0, 0, -1).toVar();
    // The view ray through the pixel and the water plane under it (view space: the camera at the origin).
    const direction = normalize(
      viewOf(u.projectionInverse, at, float(1))
    ).toVar();
    const facing = dot(u.plane, direction).toVar();
    const along = u.planeConstant.div(facing).toVar();
    const opaque = sceneDepth(at).toVar();
    const opaqueZ = perspectiveDepthToViewZ(opaque, u.near, u.far).toVar();
    const water = vec3(0, 0, 0).toVar();
    const ray = vec3(0, 0, 1).toVar();
    const valid = float(0).toVar();

    // Water: the camera is above the plane (constant < 0) and the ray goes down into it, in front of the opaque surface.
    If(
      facing
        .lessThan(-1e-5)
        .and(u.planeConstant.lessThan(0))
        .and(direction.z.mul(along).greaterThan(opaqueZ)),
      () => {
        water.assign(direction.mul(along));
        ray.assign(direction.sub(u.plane.mul(dot(direction, u.plane).mul(2))));
        valid.assign(1);
      }
    );

    if (normalNode !== undefined) {
      // A reflective opaque pixel (the pre-pass normal's alpha, `material-reflection.ts`): its own point and normal,
      // started a little off the surface so the march does not hit the surface it leaves.
      const normal = normalNode.sample(at) as unknown as Node<'vec4'>;

      If(
        valid
          .lessThan(0.5)
          .and(normal.a.greaterThan(0.5))
          .and(opaque.lessThan(1)),
        () => {
          const surface = viewOf(u.projectionInverse, at, opaque).toVar();
          const n = normalize(normal.xyz).toVar();
          const view = normalize(surface);

          ray.assign(view.sub(n.mul(dot(view, n).mul(2))));
          water.assign(
            surface.add(n.mul(max(0.05, surface.z.negate().mul(0.004))))
          );
          valid.assign(1);
        }
      );
    }

    If(valid.greaterThan(0.5), () => {
      const length = u.maxDistance.toVar();

      // A ray coming back toward the camera is cut at the near plane.
      If(ray.z.greaterThan(0), () => {
        length.assign(
          min(length, water.z.negate().sub(u.near.mul(1.01)).div(ray.z))
        );
      });

      const end = water.add(ray.mul(length)).toVar();
      const startUv = uvOf(u.projection, water).toVar();
      const endUv = uvOf(u.projection, end).toVar();
      const startZ = depthOf(u.projection, water).toVar();
      const endZ = depthOf(u.projection, end).toVar();
      const hit = float(0).toVar();
      const hitT = float(1).toVar();

      if (march === 'linear') {
        const steps = float(u.maxSteps);
        const jitter = interleavedGradientNoise(screenCoordinate);
        const before = float(0).toVar();
        // The scene depth under the last sample (1: nothing yet; the start is the water, not in the depth).
        const beforeScene = float(1).toVar();
        // The steps cover only the part of the ray on screen (`onScreenEnd`): no step is spent past the edge.
        const du = endUv.x.sub(startUv.x);
        const dv = endUv.y.sub(startUv.y);
        const span = min(
          min(
            du
              .greaterThan(1e-9)
              .select(
                startUv.x.oneMinus().div(du),
                du.lessThan(-1e-9).select(startUv.x.negate().div(du), float(1))
              ),
            dv
              .greaterThan(1e-9)
              .select(
                startUv.y.oneMinus().div(dv),
                dv.lessThan(-1e-9).select(startUv.y.negate().div(dv), float(1))
              )
          ),
          1
        ).toVar();

        Loop({ end: u.maxSteps, start: int(0), type: 'int' }, ({ i }) => {
          const t = float(i)
            .add(jitter)
            .add(1)
            .div(steps)
            .min(1)
            .mul(span)
            .toVar();
          const point = mix(startUv, endUv, t).toVar();

          If(
            point.x
              .lessThan(0)
              .or(point.x.greaterThan(1))
              .or(point.y.lessThan(0))
              .or(point.y.greaterThan(1)),
            () => {
              Break();
            }
          );

          const rayZ = mix(startZ, endZ, t).toVar();
          // The depth the ray moved since the last sample: a thin surface between two samples still counts.
          const stride = distanceOf(rayZ)
            .sub(distanceOf(mix(startZ, endZ, before)))
            .abs()
            .toVar();
          const here = sceneDepth(point).toVar();

          If(hitsAt(rayZ, here, stride), () => {
            // One bisection between the last miss and the hit.
            const middle = before.add(t).mul(0.5);

            hitT.assign(t);
            If(
              hitsAt(
                mix(startZ, endZ, middle),
                sceneDepth(mix(startUv, endUv, middle)),
                stride.mul(0.5)
              ),
              () => {
                hitT.assign(middle);
              }
            );
            hit.assign(1);
            Break();
          });

          // The silhouette edge (T-459 wave-B defect 2, `marchLinear`): past the depth of the surface under the last
          // sample, over something farther: test the one point where the ray met that depth.
          If(
            rayZ
              .greaterThanEqual(beforeScene)
              .and(endZ.sub(startZ).abs().greaterThan(1e-12)),
            () => {
              const cross = clamp(
                beforeScene.sub(startZ).div(endZ.sub(startZ)),
                before,
                t
              ).toVar();

              If(
                hitsAt(
                  mix(startZ, endZ, cross),
                  sceneDepth(mix(startUv, endUv, cross))
                ),
                () => {
                  hitT.assign(cross);
                  hit.assign(1);
                  Break();
                }
              );
            }
          );

          before.assign(t);
          beforeScene.assign(here);
        });
      } else if (pyramidNode !== undefined) {
        const pyramidTexture = pyramidNode.value;
        const base = vec2(pyramidNode.size(int(0)) as unknown as Node<'ivec2'>);
        // The coarsest level the pyramid builds (`builtPyramidLevels`): the chain stops at a larger side of 8.
        const top = max(
          floor(max(base.x, base.y).div(PYRAMID_MIN_SIDE).log2()),
          0
        )
          .toInt()
          .toVar();
        const du = endUv.x.sub(startUv.x);
        const dv = endUv.y.sub(startUv.y);
        const dz = endZ.sub(startZ);
        /** The parameter at which the ray leaves its cell of a `cells`-sized level at `t`. */
        const exitAt = (cells: Node<'vec2'>, t: Node<'float'>) => {
          const point = vec2(
            startUv.x.add(du.mul(t)),
            startUv.y.add(dv.mul(t))
          );
          const cell = floor(point.mul(cells));
          const bx = du
            .greaterThan(0)
            .select(cell.x.add(1), cell.x)
            .div(cells.x);
          const by = dv
            .greaterThan(0)
            .select(cell.y.add(1), cell.y)
            .div(cells.y);
          const tx = du
            .abs()
            .lessThan(1e-9)
            .select(float(1e9), bx.sub(startUv.x).div(du));
          const ty = dv
            .abs()
            .lessThan(1e-9)
            .select(float(1e9), by.sub(startUv.y).div(dv));

          return min(tx, ty);
        };
        const level = int(0).toVar();
        // Leave the start's own level-0 texel: the start is the water, which the depth does not hold.
        const t = exitAt(base, float(0)).add(1e-5).toVar();

        Loop({ end: u.maxSteps, start: int(0), type: 'int' }, () => {
          const point = vec2(
            startUv.x.add(du.mul(t)),
            startUv.y.add(dv.mul(t))
          ).toVar();

          If(
            t
              .greaterThanEqual(1)
              .or(point.x.lessThan(0))
              .or(point.x.greaterThan(1))
              .or(point.y.lessThan(0))
              .or(point.y.greaterThan(1)),
            () => {
              Break();
            }
          );

          const cells = max(
            floor(base.div(float(level).exp2())),
            vec2(1, 1)
          ).toVar();
          const cell = min(floor(point.mul(cells)), cells.sub(1)).toVar();
          // A plain texture load: r187 `PassTextureNode.clone` drops the uv, the level and the sampler flag, so `load().level()`
          // on the pass texture node reads the wrong texel; the size read above keeps the node (and its update) in the graph.
          const bounds = textureLoad(
            pyramidTexture,
            ivec2(cell),
            level
          ).toVar();
          const exit = min(exitAt(cells, t), 1).toVar();
          const zA = startZ.add(dz.mul(t));
          const zB = startZ.add(dz.mul(exit));
          const rayMin = min(zA, zB).toVar();
          const rayDistance = distanceOf(rayMin);
          const overlap = max(zA, zB)
            .greaterThanEqual(bounds.x)
            .and(
              rayDistance
                .sub(distanceOf(bounds.y))
                .lessThanEqual(u.thickness.mul(max(1, rayDistance.div(10))))
            );

          If(overlap, () => {
            If(level.equal(0), () => {
              hitT.assign(
                dz
                  .abs()
                  .lessThan(1e-12)
                  .select(t, bounds.x.sub(startZ).div(dz).clamp(t, exit))
              );
              hit.assign(1);
              Break();
            });
            level.subAssign(1);
          }).Else(() => {
            t.assign(exit.add(1e-5));
            level.assign(level.add(1).lessThan(top).select(level.add(1), top));
          });
        });
      }

      If(hit.greaterThan(0.5), () => {
        const hitUv = mix(startUv, endUv, hitT).toVar();
        const surface = viewOf(u.projectionInverse, hitUv, sceneDepth(hitUv));
        const before = u.viewToPreviousClip.mul(vec4(surface, 1)).toVar();
        const last = vec2(
          before.x.div(before.w).mul(0.5).add(0.5),
          before.y.div(before.w).mul(-0.5).add(0.5)
        ).toVar();
        const inside = last.x
          .greaterThanEqual(0)
          .and(last.x.lessThanEqual(1))
          .and(last.y.greaterThanEqual(0))
          .and(last.y.lessThanEqual(1))
          .and(before.w.greaterThan(0));
        const texel = ivec2(
          min(floor(last.mul(u.sceneSize)), u.sceneSize.sub(1))
        );
        // Fades: the screen's top and bottom (and, narrower, its sides), where the next pixel is off screen, and the
        // ray's last fifth.
        const edge = smoothstep(0, u.edgeFade, hitUv.y)
          .mul(smoothstep(0, u.edgeFade, hitUv.y.oneMinus()))
          .mul(smoothstep(0, u.edgeFadeX, hitUv.x))
          .mul(smoothstep(0, u.edgeFadeX, hitUv.x.oneMinus()))
          .mul(smoothstep(1, 0.8, hitT));
        const weight = inside.select(edge, float(0));

        result.assign(vec4(previous.load(texel).rgb, weight));
      }).Else(() => {
        result.assign(vec4(0, 0, 0, 0));
      });
    });

    return result;
  })();
};

/**
 * The march's result as the water reads it: an occlusion-aware bilinear fetch of the reduced-scale pass at the
 * fragment (texels without visible water, alpha < 0, are left out and the rest renormalised), mixed over `fallback` by
 * the hit weight.
 */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
const fetchMarch = (
  marchTexture: Texture,
  size: Node<'vec2'>,
  fallback: Node<'vec3'>,
  debugView: Node<'float'>
) =>
  // Inside `Fn`: the sums are variables, which need the builder's stack.
  Fn(() => {
    const source = texture(marchTexture);
    const position = screenUV.mul(size).sub(0.5);
    const base = floor(position);
    const f = fract(position);
    const colour = vec3(0, 0, 0).toVar();
    const weightSum = float(0).toVar();
    const hitSum = float(0).toVar();

    for (const [dx, dy] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1]
    ] as const) {
      const texel = source
        .load(ivec2(base.add(vec2(dx, dy)).clamp(vec2(0, 0), size.sub(1))))
        .toVar();
      const bilinear = (dx === 0 ? f.x.oneMinus() : f.x).mul(
        dy === 0 ? f.y.oneMinus() : f.y
      );
      const w = texel.a.greaterThanEqual(0).select(bilinear, float(0));

      colour.addAssign(texel.rgb.mul(texel.a).mul(w));
      weightSum.addAssign(w);
      hitSum.addAssign(texel.a.mul(w));
    }

    const valid = weightSum.greaterThan(1e-4);
    const hit = valid.select(hitSum.div(weightSum), float(0));
    const mixed = valid.select(
      fallback.mul(hit.oneMinus()).add(colour.div(weightSum)),
      fallback
    );

    // `debugView` (the `reflections.debugView` lever): 1 shows the hits alone, 2 the hit weight.
    return debugView
      .greaterThan(1.5)
      .select(
        vec3(hit),
        debugView
          .greaterThan(0.5)
          .select(valid.select(colour.div(weightSum), vec3(0)), mixed)
      );
  })();

/** Built instances, for the materials' program keys. */
let instanceCount = 0;

/** Builds one level's resources and hook. */
const createInstance = (
  context: ReflectionContext,
  setup: ReflectionSetup,
  plan: ReflectionPlan,
  sky: readonly Object3D[],
  planeY: { value: number },
  surfaces: () => readonly ReflectiveSurface[]
): Error | ReflectionInstance => {
  const { camera, inputs, renderer, scene } = context;
  const depthInput =
    plan.march === null ? undefined : inputs.require('prePassDepth');

  if (depthInput instanceof Error) return depthInput;

  const pyramidInput =
    plan.march === 'hiz' ? inputs.require('depthPyramid') : undefined;

  if (pyramidInput instanceof Error) return pyramidInput;

  const normalInput = plan.materialsMarch
    ? inputs.require('prePassNormal')
    : undefined;

  if (normalInput instanceof Error) return normalInput;

  const far =
    'far' in camera && typeof camera.far === 'number' ? camera.far : 6000;
  // The sky: the Modern sky and clouds' published cube (T-460) while Clouds quality is above `classic`, else a cube of
  // the map's painted sky rendered here.
  let cube: SkyCubeSource;

  if (setup.skySource === 'modern') {
    const published = inputs.require('skyCube');

    if (published instanceof Error) return published;
    cube = publishedSkyCube((published as TextureNode).value);
  } else {
    cube = createSkyCube(setup.skyCubeSize ?? 64, far);
  }

  const f0 = uniform(reflectionTuning.fresnelF0).setGroup(renderGroup);
  const roughness = uniform(reflectionTuning.roughness).setGroup(renderGroup);
  const debugView = uniform(reflectionTuning.debugView).setGroup(renderGroup);
  const u = createMarchUniforms();
  const marchSize = uniform(new Vector2(1, 1)).setGroup(renderGroup);
  const scenePass = context.scenePass();
  const marchTarget =
    plan.march === null
      ? undefined
      : new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });

  if (marchTarget !== undefined) {
    marchTarget.texture.name = 'reflections.march';
    marchTarget.texture.minFilter = NearestFilter;
    marchTarget.texture.magFilter = NearestFilter;
  }

  const marchMaterial =
    marchTarget === undefined || plan.march === null
      ? undefined
      : new NodeMaterial();
  const quad =
    marchMaterial === undefined ? undefined : new QuadMesh(marchMaterial);

  // Named for the Inspector's per-pass timestamps (`perf.snapshot().gpu.passes`).
  if (quad !== undefined)
    quad.name = `reflections: march ${String(plan.march)}`;

  if (marchMaterial !== undefined && plan.march !== null) {
    marchMaterial.name = `reflections.march.${plan.march}`;
    marchMaterial.fragmentNode = marchFragment(
      u,
      plan.march,
      depthInput as TextureNode,
      pyramidInput as TextureNode | undefined,
      normalInput as TextureNode | undefined,
      scenePass.getTexture('output')
    );
  }

  const planar =
    plan.planar && setup.planarScale !== null
      ? reflector({ bounces: false, resolutionScale: setup.planarScale })
      : undefined;

  // The planar render is top-level work like the march (T-463): r187's reflector renders the mirrored scene from its
  // `updateBefore`, which runs nested in the scene pass while a water material draws. Nested there, it re-rendered every
  // material against the scene pass's own attachments; once the temporal resolve rebuilt those attachments (MSAA off,
  // MRT velocity) the nested render kept submitting the destroyed colour texture and every frame failed validation
  // (black scene, T-459 wave-B defect 1). Here it renders in `update`, before the scene pass, with every liquid surface
  // hidden (the reflector itself hid only the material that triggered it).
  if (planar !== undefined)
    planar.reflector.updateBeforeType = NodeUpdateType.NONE;

  /** What the reflector's `updateBefore` hides while it renders: nothing here; the surfaces are hidden around it. */
  const planarHolder = { visible: true };
  const planarFrame = {
    camera,
    material: planarHolder,
    renderer,
    scene
  } as unknown as NodeFrame;
  /** The reflector's own render of the mirrored scene (made once: no closure per frame). */
  const drawPlanar = () => {
    planar?.reflector.updateBefore(planarFrame);
  };
  /** Each surface's visibility before the planar render hid it (reused every frame). */
  const wasVisible: boolean[] = [];
  /** Renders the planar reflection with every liquid surface hidden (top level, before the scene pass). */
  const renderPlanar = () => {
    if (planar === undefined) return;

    const hidden = surfaces();

    for (let index = 0; index < hidden.length; index += 1) {
      const object = hidden[index]?.object;

      wasVisible[index] = object?.visible === true;
      if (object !== undefined) object.visible = false;
    }

    try {
      withoutScreenAnchored(drawPlanar);
    } finally {
      for (let index = 0; index < hidden.length; index += 1) {
        const object = hidden[index]?.object;

        if (object !== undefined) object.visible = wasVisible[index] === true;
      }
    }
  };
  const previousViewProjection = new Matrix4();
  const viewProjection = new Matrix4();
  const at = new Vector3();
  const up = new Vector3();
  const onPlane = new Vector3();
  let frames = 0;
  let firstFrame = true;
  let refreshes = 0;

  u.maxSteps.value = setup.maxSteps ?? 16;

  /** The once-a-frame work: the tuning, the sky cube when due, the march pass. */
  const update = () => {
    updateClassUniforms(reflectionTuning);
    f0.value = reflectionTuning.fresnelF0;
    roughness.value = reflectionTuning.roughness;
    debugView.value = reflectionTuning.debugView;
    u.edgeFade.value = reflectionTuning.edgeFade;
    u.edgeFadeX.value = reflectionTuning.edgeFadeX;
    u.maxDistance.value = reflectionTuning.maxDistance;
    u.thickness.value = reflectionTuning.thickness;

    if (planar !== undefined) {
      planar.target.position.set(0, planeY.value, 0);
      planar.target.rotation.set(-Math.PI / 2, 0, 0);
      planar.target.updateMatrixWorld();
      renderPlanar();
    }

    const every = Math.floor(reflectionTuning.skyRefreshFrames);

    if (frames === 0 || (every > 0 && frames % every === 0)) {
      camera.getWorldPosition(at);
      cube.refresh(renderer, scene, at);
      refreshes += 1;
    }

    frames += 1;

    if (quad === undefined || marchTarget === undefined) return;

    const target = scenePass.renderTarget;
    const width = Math.max(1, Math.round(target.width * (setup.scale ?? 0.5)));
    const height = Math.max(
      1,
      Math.round(target.height * (setup.scale ?? 0.5))
    );

    marchTarget.setSize(width, height);
    marchSize.value.x = width;
    marchSize.value.y = height;
    u.sceneSize.value.x = target.width;
    u.sceneSize.value.y = target.height;

    camera.updateMatrixWorld();
    u.projection.value.copy(camera.projectionMatrix);
    u.projectionInverse.value.copy(camera.projectionMatrixInverse);
    if ('near' in camera && typeof camera.near === 'number')
      u.near.value = camera.near;
    if ('far' in camera && typeof camera.far === 'number')
      u.far.value = camera.far;
    // The plane y = planeY in view space: its normal and constant.
    up.set(0, 1, 0).transformDirection(camera.matrixWorldInverse);
    onPlane.set(0, planeY.value, 0).applyMatrix4(camera.matrixWorldInverse);
    u.plane.value.copy(up);
    u.planeConstant.value = up.dot(onPlane);
    viewProjection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse
    );
    if (firstFrame) previousViewProjection.copy(viewProjection);
    u.viewToPreviousClip.value.multiplyMatrices(
      previousViewProjection,
      camera.matrixWorld
    );
    previousViewProjection.copy(viewProjection);
    firstFrame = false;

    const currentTarget = renderer.getRenderTarget();
    const currentMrt = renderer.getMRT();
    const currentAutoClear = renderer.autoClear;

    renderer.setMRT(null);
    renderer.setRenderTarget(marchTarget);
    renderer.autoClear = false;
    quad.render(renderer);
    renderer.setRenderTarget(currentTarget);
    renderer.setMRT(currentMrt);
    renderer.autoClear = currentAutoClear;
  };
  const driver = new ReflectionDriverNode(
    update,
    /** The scene pass is the render target now. */
    () => renderer.getRenderTarget() === context.scenePass().renderTarget
  );
  /** The driver as a float node (its value is 0; it is in the graph for its update). */
  const driverValue = driver as unknown as Node<'float'>;
  const hook: LiquidReflection = {
    fresnelF0: f0,
    /** The reflected radiance along `direction` (world axes). */
    radiance: (direction, rough) => {
      const sky = cubeTexture(cube.texture as CubeTexture, direction)
        .level(rough.mul(cube.levels - 1))
        .rgb.add(vec3(driverValue));
      const fallback =
        planar === undefined ? sky : planar.rgb.add(vec3(driverValue));

      return marchTarget === undefined
        ? fallback
        : fetchMarch(marchTarget.texture, marchSize, fallback, debugView);
    },
    roughness
  };

  /** The reflective materials' source: the sky cube, and on `ultra` the shared march over it. */
  const materials: MaterialReflectionSource = {
    key: `${setup.technique}-${String((instanceCount += 1))}`,
    /** The sky cube along `direction`, and on `ultra` the shared march over it. */
    radiance: (direction, rough, screen) => {
      const skyColour = cubeTexture(cube.texture as CubeTexture, direction)
        .level(rough.mul(cube.levels - 1))
        .rgb.add(vec3(driverValue));

      return screen && marchTarget !== undefined
        ? fetchMarch(marchTarget.texture, marchSize, skyColour, debugView)
        : skyColour;
    },
    screen: plan.materialsMarch
  };

  if (setup.skySource === 'classic') tagSky(sky, true);

  return {
    beforeFrame: update,
    /** The built pieces and their sizes. */
    describe: () => ({
      march: plan.march,
      marchSize:
        marchTarget === undefined
          ? null
          : [marchTarget.width, marchTarget.height],
      maxSteps: u.maxSteps.value,
      planar: planar === undefined ? null : { scale: setup.planarScale },
      planeY: planeY.value,
      skyCube: { ...cube.describe(), source: setup.skySource },
      skyObjects: sky.length,
      skyRefreshes: refreshes,
      technique: setup.technique
    }),
    /** Frees the cube, the march target and material, the planar targets and the driver. */
    dispose: () => {
      if (setup.skySource === 'classic') tagSky(sky, false);
      cube.dispose();
      marchTarget?.dispose();
      marchMaterial?.dispose();
      quad?.dispose();
      planar?.dispose();
      driver.dispose();
    },
    hook,
    materials,
    /** Render targets owned: the cube, the march target, the planar target. */
    ownedResources: () =>
      1 + (marchTarget === undefined ? 0 : 1) + (planar === undefined ? 0 : 1),
    /** The step cap (live). */
    setMaxSteps: (steps) => {
      u.maxSteps.value = steps;
    }
  };
};

/**
 * The reflection feature of a pipeline: the liquid surfaces and the sky objects a scene attaches, and the level built
 * now. A level change builds the new instance, hands every reflecting surface its hook (Classic: none, so the material
 * is T-205's exactly) and retires the old instance, which the pipeline frees after a frame has drawn without it.
 */
// spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
export const createReflections = (
  context: ReflectionContext,
  retire: (old: { readonly dispose: () => void }) => void
) => {
  let setup: ReflectionSetup = CLASSIC_REFLECTIONS;
  let instance: ReflectionInstance | undefined;
  let surfaces: readonly ReflectiveSurface[] = [];
  let sky: readonly Object3D[] = [];
  const planeY = { value: 0 };

  /** Hands every surface the current hook (or none). */
  const applyHooks = () => {
    for (const surface of surfaces) {
      surface.setReflection(surface.reflects ? instance?.hook : undefined);
    }

    setMaterialReflectionSource(instance?.materials);
  };
  /** Builds `next` (or nothing for Classic), applies the hooks, retires the old instance. */
  const rebuild = (next: ReflectionSetup): Error | undefined => {
    const plan = reflectionPlan(next);
    const built = plan.sky
      ? createInstance(context, next, plan, sky, planeY, () => surfaces)
      : undefined;

    if (built instanceof Error) return built;

    const old = instance;

    instance = built;
    setup = next;
    applyHooks();
    if (old !== undefined) retire(old);

    return undefined;
  };

  return {
    /** Whether a level above `classic` is built. */
    active: () => instance !== undefined,
    /**
     * Attaches a scene's liquid surfaces and sky objects (a map's world, a feature scene); the level built now is applied
     * to them. Returns the detach, which takes the hooks off and forgets them.
     */
    attach: (parts: {
      readonly sky: readonly Object3D[];
      readonly surfaces: readonly ReflectiveSurface[];
    }) => {
      const reflecting = parts.surfaces.find((surface) => surface.reflects);

      surfaces = parts.surfaces;
      sky = parts.sky;
      planeY.value = reflecting?.height ?? 0;
      // The cube is rendered from the sky objects: a built level is rebuilt over the new ones.
      if (instance !== undefined) rebuild(setup);

      return () => {
        for (const surface of parts.surfaces) surface.setReflection(undefined);
        if (surfaces === parts.surfaces) {
          surfaces = [];
          if (instance !== undefined) tagSky(sky, false);
          sky = [];
        }
      };
    },
    /**
     * The built level's once-a-frame work (the sky cube when due, the march pass), at the top level before the pipeline
     * renders and before the scene pass draws, so the march reads last frame's scene colour and never draws nested in
     * the scene pass (T-463, the nested-draw fault of the light buffer: lighting-shadows.md "Local lights as built").
     */
    // spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
    beforeFrame: () => {
      instance?.beforeFrame();
    },
    /** The level built now and its pieces. */
    describe: () => ({
      ...(instance?.describe() ?? { technique: setup.technique }),
      reflecting: surfaces.filter((surface) => surface.reflects).length,
      reflectiveMaterials: reflectiveMaterialCount(),
      surfaces: surfaces.length
    }),
    /** Takes the hooks off and frees the instance. */
    dispose: () => {
      for (const surface of surfaces) surface.setReflection(undefined);
      if (instance !== undefined) setMaterialReflectionSource(undefined);
      instance?.dispose();
      instance = undefined;
      setup = CLASSIC_REFLECTIONS;
    },
    /** Render targets the built level owns. */
    ownedResources: () => instance?.ownedResources() ?? 0,
    /**
     * Applies a resolved Reflection quality level at a frame boundary: the same setup changes nothing, a new step cap is
     * live, anything else rebuilds (the old instance freed after a frame).
     */
    set: (next: ReflectionSetup): Error | undefined => {
      if (sameReflections(next, setup)) return undefined;

      if (instance !== undefined && !reflectionsNeedRebuild(setup, next)) {
        setup = next;
        instance.setMaxSteps(next.maxSteps ?? 16);

        return undefined;
      }

      return rebuild(next);
    },
    /** The setup built now. */
    setup: () => setup
  };
};

/** A pipeline's reflection feature: the success value of {@link createReflections}. */
export type Reflections = ReturnType<typeof createReflections>;
