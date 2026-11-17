// The Classic HUD's wind arrow (T-157): the original's `GuiWindHud` draws `windarrow.dts` in a small 3D view at the
// control's rectangle. The pose rules (a fixed tilted camera, the arrow turned by the wind in the player camera's
// frame) are in `wind-arrow-pose.ts` with their evidence. This file owns the GPU side: the converted shape (a dev-only
// asset, INV-ORIGINALS-002), a small render target the shape is drawn into, and the pass that lays that target over the
// frame in the control's rectangle, like the nameplates' text overlay (`nameplate.ts`). Nothing is allocated per frame.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  dot,
  max,
  min,
  normalWorld,
  positionGeometry,
  select,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  type BufferGeometry,
  Color,
  ColorManagement,
  CustomBlending,
  Group,
  type Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  NearestFilter,
  NoColorSpace,
  NoToneMapping,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  PerspectiveCamera,
  QuadMesh,
  RenderTarget,
  Scene,
  type Texture,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  type WebGPURenderer,
  ZeroFactor
} from 'three/webgpu';

import { windArrowRect } from '../shell/hud/classic-layout.ts';
import { scalarUniform } from './scalar-uniform.ts';
import {
  WIND_ARROW_FAR,
  WIND_ARROW_NEAR,
  windArrowParams
} from './wind-arrow-params.ts';
import {
  createAxes,
  createHudCamera,
  createWindArrowPose,
  hudCamera,
  poseWindArrow,
  torqueAxesOfCamera,
  type Vec3
} from './wind-arrow-pose.ts';

/** The dev route of the converted shape (`dts-to-gltf convert work/assets/data/shapes/markers/windarrow.dts`). */
const SHAPE_ROUTE = '/__dev/windarrow.glb';

/** Samples of the arrow's own target (the canvas has four; this keeps the edges as smooth as the 3D view's). */
const SAMPLES = 4;

/** The camera matrix elements `torqueAxesOfCamera` reads (`wind-arrow-pose.ts`). */
const POSE_ELEMENTS = [0, 1, 2, 4, 5, 6, 8, 9, 10] as const;

/** Converts a Torque vector to the scene's axes: `(x, y, z)` to `(x, z, -y)` (`match-engine.ts` `toScene`). */
const toScene = (v: Vec3, out: Vector3) => {
  // Field stores, not `Vector3.set(...)`: a double passed to a call V8 does not inline is boxed (docs/research/hud-allocation.md).
  out.x = v[0];
  out.y = v[2];
  out.z = -v[1];

  return out;
};

/** The Torque rotation `(i, j, k)` as a three.js basis: columns `S i`, `S k`, `-S j` (the same map on both sides). */
const setBasis = (
  matrix: Matrix4,
  x: Vec3,
  y: Vec3,
  z: Vec3,
  scratch: readonly [Vector3, Vector3, Vector3]
) => {
  const sx = scratch[0];
  const sy = scratch[1];
  const sz = scratch[2];

  toScene(x, sx);
  toScene(z, sy);
  toScene(y, sz);
  sz.x = -sz.x;
  sz.y = -sz.y;
  sz.z = -sz.z;

  // `Matrix4.makeBasis` written out: its 16-argument `set` boxes every double when V8 does not inline it
  // (docs/research/hud-allocation.md); the elements are the same.
  const e = matrix.elements;

  e[0] = sx.x;
  e[1] = sx.y;
  e[2] = sx.z;
  e[3] = 0;
  e[4] = sy.x;
  e[5] = sy.y;
  e[6] = sy.z;
  e[7] = 0;
  e[8] = sz.x;
  e[9] = sz.y;
  e[10] = sz.z;
  e[11] = 0;
  e[12] = 0;
  e[13] = 0;
  e[14] = 0;
  e[15] = 1;

  return matrix;
};

/** Creates the wind arrow, or the error that stopped loading the shape. */
export const createWindArrow = async () => {
  const gltf = await new GLTFLoader()
    .loadAsync(SHAPE_ROUTE)
    .catch((error: unknown) =>
      error instanceof Error ? error : new Error(String(error))
    );

  if (gltf instanceof Error) {
    return gltf;
  }

  // The arrow's own view: a scene holding the shape, and the perspective camera of `processCameraQuery`.
  const scene = new Scene();
  const camera = new PerspectiveCamera(50, 1, WIND_ARROW_NEAR, WIND_ARROW_FAR);
  // `orient` carries the wind-turned matrix; `holder` turns the converter's glTF axes into the scene's (a half turn about
  // Y: Torque `(x, y, z)` to glTF `(-x, z, y)` to scene `(x, z, -y)`).
  const orient = new Group();
  const holder = new Group();

  orient.matrixAutoUpdate = false;
  holder.rotation.y = Math.PI;
  holder.add(gltf.scene);
  orient.add(holder);
  scene.add(orient);
  camera.matrixAutoUpdate = false;

  // The fixed-function light of the original: `GL_COMBINE` modulate with `GL_RGB_SCALE`, `2 * texel * lit`, where
  // `lit = ambient + diffuse * max(0, N . -L)`; the colours are display values, so the target holds them as they are.
  const towardLight = uniform(new Vector3());
  const lightColor = scalarUniform(0);
  const ambient = scalarUniform(0);
  const rgbScale = scalarUniform(2);
  const materials = new Set<MeshBasicNodeMaterial>();
  const maps = new Set<Texture>();

  gltf.scene.traverse((node) => {
    if (!(node instanceof Mesh)) {
      return;
    }

    const source: unknown = node.material;
    const map =
      typeof source === 'object' &&
      source !== null &&
      'map' in source &&
      source.map !== null &&
      typeof source.map === 'object' &&
      'isTexture' in source.map
        ? (source.map as Texture)
        : undefined;
    const material = new MeshBasicNodeMaterial();

    if (map !== undefined) {
      map.colorSpace = NoColorSpace;
      maps.add(map);
    }

    const texel = map === undefined ? vec3(1, 1, 1) : texture(map, uv()).rgb;
    const lit = ambient.node.add(
      lightColor.node.mul(max(dot(normalWorld, towardLight), 0))
    );

    material.colorNode = vec4(min(texel.mul(rgbScale.node).mul(lit), 1), 1);
    materials.add(material);
    node.material = material;
    node.frustumCulled = false;
  });

  const target = new RenderTarget(1, 1, {
    depthBuffer: true,
    generateMipmaps: false,
    magFilter: NearestFilter,
    minFilter: NearestFilter,
    samples: SAMPLES,
    type: UnsignedByteType
  });

  target.texture.colorSpace = NoColorSpace;

  // The composite: the target over the frame, premultiplied source-over, covering only the control's rectangle (the
  // quad's big triangle puts its -1..1 square on the box, and the fragment is clear outside that square).
  const box = uniform(new Vector4());
  const screen = uniform(new Vector2(1, 1));
  const compositeMaterial = new MeshBasicNodeMaterial({
    blendDst: OneMinusSrcAlphaFactor,
    blendDstAlpha: OneFactor,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendSrcAlpha: ZeroFactor,
    depthTest: false,
    depthWrite: false,
    transparent: true
  });

  compositeMaterial.vertexNode = vec4(
    box.x
      .add(positionGeometry.x.mul(0.5).add(0.5).mul(box.z))
      .div(screen.x)
      .mul(2)
      .sub(1),
    box.y
      .add(positionGeometry.y.negate().mul(0.5).add(0.5).mul(box.w))
      .div(screen.y)
      .mul(-2)
      .add(1),
    0,
    1
  );

  // The target's first row is its top (WebGPU), so the sample's v runs down from the box's top edge.
  const local = positionGeometry.xy.mul(0.5).add(0.5);
  const inside = local.x
    .greaterThanEqual(0)
    .and(local.x.lessThanEqual(1))
    .and(local.y.greaterThanEqual(0))
    .and(local.y.lessThanEqual(1));

  compositeMaterial.fragmentNode = select(
    inside,
    texture(target.texture, vec2(local.x, local.y.oneMinus())),
    vec4(0, 0, 0, 0)
  );

  const composite = new QuadMesh(compositeMaterial);
  const compositeCamera = new OrthographicCamera();
  // Scratch state: nothing is allocated per frame.
  const pose = createWindArrowPose();
  const control = createAxes();
  const view = createHudCamera();
  const eye = new Vector3();
  const scratch = [new Vector3(), new Vector3(), new Vector3()] as const;
  const drawingSize = new Vector2();
  const clearColour = new Color();
  // The lever values the camera and the light were last built from (`NaN` forces the first build): both depend only on
  // `windArrowParams`, so a frame rebuilds them only when a lever moved.
  const built = {
    cameraDist: Number.NaN,
    cameraPitch: Number.NaN,
    cameraRoll: Number.NaN,
    fov: Number.NaN,
    lightX: Number.NaN,
    lightY: Number.NaN,
    lightZ: Number.NaN
  };
  // The camera elements and wind the pose was last built from (`NaN`: none yet).
  const lastElements = new Float64Array(POSE_ELEMENTS.length).fill(Number.NaN);
  const lastWind: [number, number, number] = [
    Number.NaN,
    Number.NaN,
    Number.NaN
  ];
  // The control's rectangle in CSS pixels, recomputed only when the stage size changes.
  let css = windArrowRect(1, 1);
  let stageWidth = 0;
  let stageHeight = 0;
  let width = 0;
  let height = 0;
  let disposed = false;

  /** Poses the camera and the arrow, and loads the light, for this frame's camera and wind. */
  const pose3d = (cameraElements: ArrayLike<number>, wind: Vec3) => {
    const params = windArrowParams;

    if (
      params.cameraPitch !== built.cameraPitch ||
      params.cameraRoll !== built.cameraRoll ||
      params.cameraDist !== built.cameraDist ||
      params.fov !== built.fov
    ) {
      built.cameraPitch = params.cameraPitch;
      built.cameraRoll = params.cameraRoll;
      built.cameraDist = params.cameraDist;
      built.fov = params.fov;
      hudCamera(params.cameraPitch, params.cameraRoll, params.cameraDist, view);
      setBasis(
        camera.matrix,
        view.axes.x,
        view.axes.y,
        view.axes.z,
        scratch
      ).setPosition(toScene(view.position, eye));
      camera.matrixWorld.copy(camera.matrix);
      camera.matrixWorldInverse.copy(camera.matrix).invert();
      camera.fov = (params.fov * 180) / Math.PI;
      camera.updateProjectionMatrix();
    }

    // The arrow's pose is a pure function of the camera's rotation (the elements `torqueAxesOfCamera` reads) and the
    // wind, so a frame where neither moved keeps the matrices it has.
    let moved = false;

    for (let index = 0; index < POSE_ELEMENTS.length; index += 1) {
      const element = cameraElements[POSE_ELEMENTS[index] ?? 0] ?? 0;

      if (element !== lastElements[index]) {
        lastElements[index] = element;
        moved = true;
      }
    }

    if (
      wind[0] !== lastWind[0] ||
      wind[1] !== lastWind[1] ||
      wind[2] !== lastWind[2]
    ) {
      lastWind[0] = wind[0];
      lastWind[1] = wind[1];
      lastWind[2] = wind[2];
      moved = true;
    }

    if (moved) {
      torqueAxesOfCamera(cameraElements, control);
      poseWindArrow(control, wind, pose);
      setBasis(orient.matrix, pose.axes.x, pose.axes.y, pose.axes.z, scratch);
      orient.matrixWorldNeedsUpdate = true;
      orient.updateMatrixWorld(true);
    }

    // The light's direction vector is normalised (`m_point3F_normalize`, `bin:0x4e9095`); the surface is lit by the
    // vector toward the light, the negation.
    if (
      params.lightX !== built.lightX ||
      params.lightY !== built.lightY ||
      params.lightZ !== built.lightZ
    ) {
      built.lightX = params.lightX;
      built.lightY = params.lightY;
      built.lightZ = params.lightZ;
      eye
        .set(params.lightX, params.lightZ, -params.lightY)
        .negate()
        .normalize();
      towardLight.value.copy(eye);
    }

    lightColor.holder.x = params.lightColor;
    ambient.holder.x = params.ambient;
    rgbScale.holder.x = params.rgbScale;
  };

  /**
   * Draws the arrow over the frame just rendered into the current target, in the control's rectangle. `cameraElements` is
   * the match camera's `matrixWorld.elements`, `wind` the sky's wind velocity (direction times speed) in Torque space,
   * and the stage the CSS size the HUD lays its rectangles out in. Call it after the nameplates; nothing is drawn when
   * the wind is zero (`clientCmdSetWind`: `WindDirection.visible = %ST > 0`, `script:base/client/game.cs:54`).
   */
  const render = (
    renderer: WebGPURenderer,
    cameraElements: ArrayLike<number>,
    wind: Vec3,
    stage: { readonly cssHeight: number; readonly cssWidth: number }
  ) => {
    if (disposed || stage.cssWidth <= 0 || stage.cssHeight <= 0) {
      return;
    }

    const destination = renderer.getRenderTarget();

    if (destination === null) {
      renderer.getDrawingBufferSize(drawingSize);
    } else {
      drawingSize.set(destination.width, destination.height);
    }

    const scale = drawingSize.x / stage.cssWidth;
    if (stage.cssWidth !== stageWidth || stage.cssHeight !== stageHeight) {
      stageWidth = stage.cssWidth;
      stageHeight = stage.cssHeight;
      css = windArrowRect(stageWidth, stageHeight);
    }

    box.value.set(
      Math.round(css.left * scale),
      Math.round(css.top * scale),
      Math.max(1, Math.round(css.width * scale)),
      Math.max(1, Math.round(css.height * scale))
    );
    screen.value.copy(drawingSize);

    const w = box.value.z;
    const h = box.value.w;

    if (w !== width || h !== height) {
      width = w;
      height = h;
      target.setSize(w, h);
    }

    pose3d(cameraElements, wind);

    const autoClear = renderer.autoClear;
    const toneMapping = renderer.toneMapping;
    const outputColorSpace = renderer.outputColorSpace;
    const clearAlpha = renderer.getClearAlpha();

    renderer.getClearColor(clearColour);
    renderer.setClearColor(0x00_00_00, 0);
    renderer.autoClear = true;
    renderer.toneMapping = NoToneMapping;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(destination);
    // As `RenderPipeline.render` does (r186) and the nameplates' composite: no tone mapping and the working colour space,
    // so the quad draws straight into the canvas, which already holds display values.
    renderer.autoClear = false;
    renderer.outputColorSpace = ColorManagement.workingColorSpace;
    renderer.render(composite, compositeCamera);
    renderer.outputColorSpace = outputColorSpace;
    renderer.toneMapping = toneMapping;
    renderer.autoClear = autoClear;
    renderer.setClearColor(clearColour, clearAlpha);
  };

  /** Frees the shape's geometry, the materials, the target and the composite. */
  const dispose = () => {
    disposed = true;
    gltf.scene.traverse((node) => {
      if (node instanceof Mesh) {
        (node.geometry as BufferGeometry).dispose();
      }
    });

    for (const material of materials) {
      material.dispose();
    }

    for (const map of maps) {
      map.dispose();
    }

    materials.clear();
    maps.clear();
    target.dispose();
    composite.geometry.dispose();
    compositeMaterial.dispose();
  };

  return {
    dispose,
    /** The pose of the last frame, for tests and the debug probe: the direction in the camera frame and the columns. */
    last: () => ({
      axes: pose.axes,
      direction: [...pose.direction] as Vec3
    }),
    render
  };
};

/** The wind arrow: the success value of {@link createWindArrow}. */
export type WindArrow = Exclude<
  Awaited<ReturnType<typeof createWindArrow>>,
  Error
>;
