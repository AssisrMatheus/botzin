import {
  cross,
  dFdx,
  dFdy,
  float,
  floor,
  fract,
  normalize,
  positionWorld,
  select,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  Color,
  DataTexture,
  DoubleSide,
  LinearFilter,
  MeshBasicNodeMaterial,
  NearestFilter,
  type Node,
  type Object3D,
  OrthographicCamera,
  type PerspectiveCamera,
  QuadMesh,
  RedFormat,
  RenderTarget,
  type Scene,
  UnsignedByteType,
  Vector3,
  Vector4,
  type WebGPURenderer
} from 'three/webgpu';

import { revealDetailLevels } from '../../../render-kit/shapes/shape-detail.ts';
import {
  createDetailScale,
  DETAIL_VIEWPORT_WIDTH,
  detailScaleOf
} from '../../../render-kit/shapes/static-detail.ts';
import { type HazeCells } from '../../../render-kit/stack/world-fog-shapes.ts';
import { WORLD_CLOCK_MS } from '../../../render-kit/world/world-view-cells.ts';
import { lookCameraAt } from '../../../renderer/camera-look.ts';
// The original's projected shadows on the GPU (T-216). Stock `Shadow` (`projected-shadow.ts` holds its rules) rasterises the
// caster into a 64 by 64 bit bitmap seen along the sun, blurs it (`BitRender::bitTo8Bit_3`) and draws it as a texture over
// the terrain polygons inside the shadow box, `GL_ZERO, GL_ONE_MINUS_SRC_COLOR`, each vertex coloured `1.3 - y / length` (clamped, read from the capture)
// (`work/t-211/original/snow-pink/calls.txt` 17514740-17514783; `vendor/tge14/$HWNDPARENT/engine/game/shadow.cc`, read,
// nothing copied). The port keeps the same three steps with no per-frame allocation and no CPU polygons:
//
//  1. The caster's meshes (a layer per slot) draw white into a 64 by 64 target from an orthographic camera along the sun
//     (`renderToBitmap`: the stock rasteriser fills every opaque triangle, double sided, no shading).
//  2. One pass blurs every slot's target into a shared atlas: corners 17, sides 34, centre 51 of 255 and a set bit worth 63 (the
//     binary's `bitTable` holds `0x3f`, `bin:0x78c1e0`; the captured bitmap peaks at 63), edge texels 0 (`bitTo8Bit_3`); the
//     32 texel tier copies unblurred, and the generic tier draws the 32 by 32 disk of `generateGenericShadowBitmap`
//     (`180 - 180 d^2`).
//  3. The terrain material multiplies its encoded colour by `1 - tex * (1.3 - y / length) * (1 - fog)` at every fragment inside
//     a slot's box, on a polygon that faces the light by more than `MIN_Y_DOT` (the `DepthSortList` filter). The factor is
//     the one `glBlendFunc(GL_ZERO, GL_ONE_MINUS_SRC_COLOR)` gives, computed in the encoded domain the original blends in.
//
// Differences, all kept to what the 95% look comparison tolerates: the stock polygons are depth-partitioned so a ray's
// second light-facing surface is dropped (the heightfield's first one is the only one the port draws on); the bitmap is
// rendered at the shape's visible detail level, not the stock level 2; it is redrawn on the stock expiry (25 or 100 ms) but
// from the render clock. Interior receivers (`smShadowMask` also holds `InteriorObjectType`) take the same `receiver` node in
// the lightmapped interior material (`interior-materials.ts`, T-324). Presentation only (INV-STRUCTURE-005); it never feeds the simulation.
import {
  BLUR_KERNEL,
  createLightBasis,
  createPrepared,
  GENERIC_SHADOW_DIM,
  GLOBAL_SHADOW_DETAIL,
  hypot3Cells,
  HYPOT_CELLS,
  lightBasisInto,
  MIN_FACING,
  type Prepared,
  prepareShadow,
  SHADOW_BIT_LEVEL,
  SHADOW_VALUE_BASE,
  shadowRadiusCell,
  type ShapeBounds
} from './projected-shadow.ts';

/** Shadows the receiver and the atlas hold: the match's four bots with room to spare. */
export const MAX_SHADOWS = 8;

/** Texels per side of a caster's bitmap target and of an atlas tile (`smDefaultPixelSizeDetails` row 0). */
export const SHADOW_TILE = 64;

/** The first of the layers the casters' meshes are enabled on, one per slot; the main camera never sees them. */
const SHADOW_LAYER_BASE = 20;

/** How a tile is drawn into the atlas. */
const TILE_OFF = 0;
const TILE_BLURRED = 1;
const TILE_RAW = 2;
const TILE_GENERIC = 3;
/** A bitmap supplied from outside, copied as it is (dev and parity checks only). */
const TILE_SUPPLIED = 4;

/** A `vec4` uniform node. */
type Vec4Uniform = ReturnType<typeof vec4Uniform>;

/** The haze call's cells: the camera's Torque height, the distance, the height difference, then the haze (T-340). */
const HAZE_CELLS = new Float64Array(4);

/** Makes a `vec4` uniform of zeros. */
const vec4Uniform = (x = 0, y = 0, z = 0, w = 0) =>
  uniform(new Vector4(x, y, z, w));

/** The options of the system. */
export type ProjectedShadowOptions = {
  /**
   * The whole haze, volumes included, 0 to 1 (`FogModel.hazeInto`, `SceneState::getHazeAndFog`), raw: the projected shadow
   * takes no 1/64 cut-off (`shadowFogAmount`, `bin:0x4ce51a`).
   */
  readonly haze: HazeCells;
  /** The light's travel direction in Torque axes (the sun's `mDirection`); read every frame so the dev sun moves it. */
  readonly lightDirection: () => readonly [number, number, number];
  readonly renderer: WebGPURenderer;
  readonly scene: Scene;
};

/** What the engine tells the system about a caster. */
export type ShadowCaster = {
  /** The shape's `TSShape::bounds` and `center`. */
  readonly bounds: ShapeBounds;
  /** Writes the travel of the shape's `shadowNode` in the ground plane (shape space, Torque axes). */
  readonly nodeOffset?: (out: [number, number]) => void;
  /** `TSShape::radius`. */
  readonly radius: number;
  /** `TSShape::mSmallestVisibleSize`. */
  readonly smallestVisibleSize: number;
};

/** What a test or the dev panel reads. */
export type ShadowReadout = {
  readonly blur: number;
  readonly bmpDim: number;
  readonly fog: number;
  readonly generic: boolean;
  readonly length: number;
  readonly pixelSize: number;
  readonly radius: number;
};

/** One slot of the system. */
type Slot = {
  active: boolean;
  blur: number;
  bmpDim: number;
  readonly camera: OrthographicCamera;
  caster: ShadowCaster | undefined;
  readonly centre: [number, number, number];
  /** The bitmap is the shared generic disk. */
  generic: boolean;
  holder: Object3D | undefined;
  /** The render clock of the last bitmap, for the stock expiry. */
  lastBitmap: number;
  readonly layer: number;
  readonly offset: [number, number];
  readonly prepared: Prepared;
  readonly target: RenderTarget;
  /** The uniforms the atlas pass reads: x is the tile mode, y the tile's texels per side. */
  readonly tile: Vec4Uniform;
  /** The uniforms the terrain reads. */
  readonly uniforms: {
    readonly axisX: Vec4Uniform;
    readonly axisZ: Vec4Uniform;
    readonly light: Vec4Uniform;
    readonly posR: Vec4Uniform;
  };
  /** The caster's silhouette pass has drawn every detail level once (`update`, T-257). */
  warmed: boolean;
};

/** Creates the system: the receiver node for the terrain, the casters' slots and the per-frame update. */
export const createProjectedShadows = (options: ProjectedShadowOptions) => {
  const { haze, lightDirection, renderer, scene } = options;
  const atlas = new RenderTarget(SHADOW_TILE * MAX_SHADOWS, SHADOW_TILE, {
    depthBuffer: false,
    magFilter: LinearFilter,
    minFilter: LinearFilter,
    type: UnsignedByteType
  });
  const white = new MeshBasicNodeMaterial({
    color: new Color(1, 1, 1),
    depthTest: false,
    depthWrite: false,
    fog: false,
    side: DoubleSide,
    toneMapped: false
  });
  const slots: Slot[] = [];

  for (let index = 0; index < MAX_SHADOWS; index += 1) {
    const target = new RenderTarget(SHADOW_TILE, SHADOW_TILE, {
      depthBuffer: false,
      magFilter: NearestFilter,
      minFilter: NearestFilter,
      type: UnsignedByteType
    });
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 10);

    camera.layers.set(SHADOW_LAYER_BASE + index);
    slots.push({
      active: false,
      blur: 0,
      bmpDim: 0,
      camera,
      caster: undefined,
      centre: [0, 0, 0],
      generic: false,
      holder: undefined,
      lastBitmap: Number.NEGATIVE_INFINITY,
      layer: SHADOW_LAYER_BASE + index,
      offset: [0, 0],
      prepared: createPrepared(),
      target,
      tile: vec4Uniform(TILE_OFF, SHADOW_TILE),
      uniforms: {
        axisX: vec4Uniform(),
        axisZ: vec4Uniform(),
        light: vec4Uniform(),
        posR: vec4Uniform()
      },
      warmed: false
    });
  }

  // --- The receiver: the terrain's multiplier, one slot after another as the original's draws ran. -------------
  /** Scene axes `(x, y, z)` to Torque `(x, -z, y)`. */
  const toTorque = (node: Node<'vec3'>) =>
    vec3(node.x, node.z.negate(), node.y);
  const worldTorque = toTorque(positionWorld);
  // The flat normal of the triangle (the stock polygon's plane), turned up so it faces the sky.
  const flat = toTorque(
    normalize(cross(dFdx(positionWorld), dFdy(positionWorld)))
  );
  const normalUp = flat.mul(select(flat.z.lessThan(0), float(-1), float(1)));
  const atlasTexture = atlas.texture;
  let factor: Node<'float'> = float(1);

  for (const [index, slot] of slots.entries()) {
    const { axisX, axisZ, light, posR } = slot.uniforms;
    const offset = worldTorque.sub(posR.xyz);
    const lx = offset.dot(axisX.xyz);
    const ly = offset.dot(light.xyz);
    const lz = offset.dot(axisZ.xyz);
    const radius = posR.w.max(1e-4);
    const value = float(SHADOW_VALUE_BASE).sub(ly.mul(axisZ.w)).clamp(0, 1);
    const inside = lx
      .abs()
      .lessThan(radius)
      .and(lz.abs().lessThan(radius))
      .and(ly.greaterThan(0))
      .and(ly.mul(axisZ.w).lessThan(1))
      .and(normalUp.dot(light.xyz).lessThan(-MIN_FACING));
    const u = lx.div(radius).mul(0.5).add(0.5);
    // The target's first memory row is the top of the image, which the camera's up (the light's `z`) points to, so the
    // texture row of the original's `t = 0.5 + 0.5 z / r` (rows grow with `z`) is read from the other end.
    const v = float(0.5).sub(lz.div(radius).mul(0.5));
    const grey = texture(
      atlasTexture,
      vec2(u.add(index).div(MAX_SHADOWS), v)
    ).r;
    const shade = select(inside, grey.mul(value).mul(light.w), float(0));

    factor = factor.mul(float(1).sub(shade));
  }

  const receiver = vec3(factor, factor, factor) as Node<'vec3'>;

  // A bitmap supplied from outside for the first slot (the dev seam: parity runs feed the original's captured bitmap).
  const suppliedBytes = new Uint8Array(SHADOW_TILE * SHADOW_TILE);
  const supplied = new DataTexture(
    suppliedBytes,
    SHADOW_TILE,
    SHADOW_TILE,
    RedFormat,
    UnsignedByteType
  );
  let suppliedActive = false;

  // --- The atlas pass: blur, copy or disk, per tile. ----------------------------------------------------------
  const tileCoordinate = uv().x.mul(MAX_SHADOWS);
  const tileIndex = floor(tileCoordinate);
  const localU = fract(tileCoordinate);
  const localV = uv().y;
  const texel = 1 / SHADOW_TILE;
  let atlasValue: Node<'float'> = float(0);

  for (const [index, slot] of slots.entries()) {
    const source = texture(slot.target.texture);
    /** The source's red channel one texel away. */
    const at = (du: number, dv: number) =>
      source.sample(vec2(localU.add(du * texel), localV.add(dv * texel))).r;
    const corners = at(-1, -1).add(at(1, -1)).add(at(-1, 1)).add(at(1, 1));
    const sides = at(0, -1).add(at(-1, 0)).add(at(1, 0)).add(at(0, 1));
    const weights = corners
      .mul(BLUR_KERNEL.corner)
      .add(sides.mul(BLUR_KERNEL.side))
      .add(at(0, 0).mul(BLUR_KERNEL.centre));
    // The Windows tables of `bitTo8Bit_3` with a set bit worth 63 (`blurredTexel`).
    const blurredValue = floor(
      weights.mul(SHADOW_BIT_LEVEL / BLUR_KERNEL.total)
    ).div(255);
    const column = floor(localU.mul(SHADOW_TILE));
    const row = floor(localV.mul(SHADOW_TILE));
    const border = column
      .lessThan(1)
      .or(column.greaterThan(SHADOW_TILE - 2))
      .or(row.lessThan(1))
      .or(row.greaterThan(SHADOW_TILE - 2));
    const blurred = select(border, float(0), blurredValue);
    const dim = slot.tile.y;
    const quantised = vec2(
      floor(localU.mul(dim)).add(0.5).div(dim),
      floor(localV.mul(dim)).add(0.5).div(dim)
    );
    const raw = source.sample(quantised).r.mul(SHADOW_BIT_LEVEL / 255);
    const diskColumn = floor(localU.mul(GENERIC_SHADOW_DIM));
    const diskRow = floor(localV.mul(GENERIC_SHADOW_DIM));
    const centre = GENERIC_SHADOW_DIM >> 1;
    const distance = diskColumn
      .sub(centre)
      .mul(diskColumn.sub(centre))
      .add(diskRow.sub(centre).mul(diskRow.sub(centre)))
      .div(centre * centre);
    const disk = select(
      distance.greaterThan(0.99),
      float(0),
      floor(float(180).sub(distance.mul(180))).div(255)
    );
    const suppliedValue = texture(supplied).sample(vec2(localU, localV)).r;
    const mode = slot.tile.x;
    const picked = select(
      mode.equal(TILE_BLURRED),
      blurred,
      select(
        mode.equal(TILE_RAW),
        raw,
        select(
          mode.equal(TILE_GENERIC),
          disk,
          select(mode.equal(TILE_SUPPLIED), suppliedValue, float(0))
        )
      )
    );

    atlasValue = atlasValue.add(
      select(tileIndex.equal(index), picked, float(0))
    );
  }

  const atlasMaterial = new MeshBasicNodeMaterial({
    depthTest: false,
    depthWrite: false,
    fog: false,
    toneMapped: false
  });

  atlasMaterial.colorNode = vec4(atlasValue, atlasValue, atlasValue, 1);
  const atlasQuad = new QuadMesh(atlasMaterial);

  // --- Per-frame scratch (nothing below allocates in `update`). ------------------------------------------------
  const basis = createLightBasis();
  const light: [number, number, number] = [0, 0, -1];
  const lookAt = new Vector3();
  const up = new Vector3();
  const eye = new Vector3();
  const clear = new Color();
  const scratchPosition = new Vector3();
  const scaleRecord = createDetailScale();
  // The camera the scale was computed for and the clear alpha `update` restores, in fields so no double lives in a
  // local across the slot loop or crosses a call as an argument (a heap number per frame; T-400).
  const frameState = { alpha: 0.5, aspect: 0.5, fov: 0.5 };
  const prepareInput = {
    detail: GLOBAL_SHADOW_DETAIL,
    dist: 0,
    fogAmount: 0,
    lightDir: light,
    pixelsPerUnit: 0.5,
    radius: 0,
    scale: 1,
    shadowRadius: 0,
    shapeSmallestVisible: 0
  };
  let enabled = true;
  let detail = GLOBAL_SHADOW_DETAIL;
  let strength = 1;
  let atlasDirty = false;

  /** Enables the caster's meshes on the slot's layer; the shape-detail `LOD` node is not a mesh and stays out. */
  const enableLayer = (slot: Slot) => (node: Object3D) => {
    if ('isMesh' in node) {
      node.layers.enable(slot.layer);
    }
  };
  const layerCallbacks = slots.map((slot) => enableLayer(slot));

  /** The radius `renderBitmap` draws at, set by its caller: a double argument would be a heap number (T-400). */
  const bitmapInput = { radius: 0.5 };

  /** Draws the caster's silhouette into the slot's target from its light camera, at `bitmapInput.radius`. */
  const renderBitmap = (slot: Slot, holder: Object3D) => {
    const { camera, centre, layer } = slot;
    const { radius } = bitmapInput;

    holder.traverse(
      layerCallbacks[layer - SHADOW_LAYER_BASE] ?? enableLayer(slot)
    );
    if (camera.right !== radius) {
      camera.left = -radius;
      camera.right = radius;
      camera.top = radius;
      camera.bottom = -radius;
      camera.far = 2 * radius + 0.2;
      camera.updateProjectionMatrix();
    }

    // Torque `(x, y, z)` is scene `(x, z, -y)`; the camera looks along the light and its up is the light's `z`.
    lookAt.set(centre[0], centre[2], -centre[1]);
    eye.set(basis.y[0], basis.y[2], -basis.y[1]);
    camera.position.copy(lookAt).addScaledVector(eye, -(radius + 0.1));
    up.set(basis.z[0], basis.z[2], -basis.z[1]);
    camera.up.copy(up);
    lookCameraAt(camera, lookAt);
    camera.updateMatrixWorld();

    renderer.setRenderTarget(slot.target);
    renderer.render(scene, camera);
  };

  /** Prepares one slot's uniforms; returns whether the slot draws a shadow this frame. */
  const prepareSlot = (
    slot: Slot,
    camera: PerspectiveCamera,
    view: Float64Array
  ) => {
    const { caster, holder, offset, prepared, uniforms } = slot;
    // The frame's milliseconds come through the view's cell, not an argument that would be boxed (P4, T-330).
    const now = view[WORLD_CLOCK_MS] ?? 0;

    if (!enabled || caster === undefined || holder?.visible !== true) {
      return false;
    }

    caster.nodeOffset?.(offset);
    // The holder sits under the scene: its position is the world's. Torque `(x, y, z)` is scene `(x, z, -y)`.
    scratchPosition.copy(holder.position);

    const dx = camera.position.x - scratchPosition.x;
    const dy = camera.position.y - scratchPosition.y;
    const dz = camera.position.z - scratchPosition.z;
    // `hypot3` equals `Math.hypot(dx, dy, dz)` bit for bit (T-328) without its allocation; the original code was `Math.hypot` (T-330).
    HYPOT_CELLS[0] = dx;
    HYPOT_CELLS[1] = dy;
    HYPOT_CELLS[2] = dz;
    hypot3Cells();

    const dist = HYPOT_CELLS[0];
    const yaw = holder.rotation.y;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const { center } = caster.bounds;
    const shapeX = center[0] + offset[0];
    const shapeY = center[1] + offset[1];

    // `pos.convolve(mObjScale)`, `getRenderTransform().mulP(pos)`: a rotation about Torque z by the yaw, then the origin.
    slot.centre[0] = scratchPosition.x + shapeX * cos - shapeY * sin;
    slot.centre[1] = -scratchPosition.z + shapeX * sin + shapeY * cos;
    slot.centre[2] = scratchPosition.y + center[2];

    const sun = lightDirection();

    light[0] = sun[0];
    light[1] = sun[1];
    light[2] = sun[2];

    // One input object refilled for every slot (`prepareShadow` reads it and keeps nothing).
    prepareInput.detail = detail;
    prepareInput.dist = dist;
    // The camera's Torque height is scene Y; the origin's height above the camera is `-dy` (`shadowFogAmount`).
    HAZE_CELLS[0] = camera.position.y;
    HAZE_CELLS[1] = dist;
    HAZE_CELLS[2] = -dy;
    haze(HAZE_CELLS);
    prepareInput.fogAmount = HAZE_CELLS[3] ?? 0;
    prepareInput.radius = caster.radius;
    shadowRadiusCell(caster.bounds);
    prepareInput.shadowRadius = HYPOT_CELLS[0];
    prepareInput.shapeSmallestVisible = caster.smallestVisibleSize;

    const drawn = prepareShadow(prepareInput, prepared);

    if (!drawn) {
      return false;
    }

    lightBasisInto(prepared.light, basis);

    const { axisX, axisZ, light: lightUniform, posR } = uniforms;

    // WHY: field stores, not `set(a, b, c, d)`: a call that is not inlined boxes each double argument (T-330).
    const posValue = posR.value;
    const axisXValue = axisX.value;
    const axisZValue = axisZ.value;
    const lightValue = lightUniform.value;

    posValue.x = slot.centre[0];
    posValue.y = slot.centre[1];
    posValue.z = slot.centre[2];
    posValue.w = prepared.radius;
    axisXValue.x = basis.x[0];
    axisXValue.y = basis.x[1];
    axisXValue.z = basis.x[2];
    axisXValue.w = 0;
    axisZValue.x = basis.z[0];
    axisZValue.y = basis.z[1];
    axisZValue.z = basis.z[2];
    axisZValue.w = 1 / Math.max(prepared.length, 1);
    lightValue.x = basis.y[0];
    lightValue.y = basis.y[1];
    lightValue.z = basis.y[2];
    lightValue.w = (1 - prepared.fog) * strength;

    // `Shadow::prepare` step 3: a bitmap is drawn again when it expired or its properties changed.
    const supplies = suppliedActive && slot === slots[0];
    const mode = supplies
      ? TILE_SUPPLIED
      : prepared.generic
        ? TILE_GENERIC
        : prepared.blur === 1
          ? TILE_BLURRED
          : TILE_RAW;
    const propertyChange =
      slot.generic !== prepared.generic ||
      slot.bmpDim !== prepared.bmpDim ||
      slot.blur !== prepared.blur;

    if (
      slot.tile.value.x !== mode ||
      slot.tile.value.y !==
        (prepared.generic ? GENERIC_SHADOW_DIM : prepared.bmpDim)
    ) {
      slot.tile.value.set(
        mode,
        prepared.generic ? GENERIC_SHADOW_DIM : prepared.bmpDim,
        0,
        0
      );
      atlasDirty = true;
    }

    if (
      !supplies &&
      !prepared.generic &&
      (propertyChange || now - slot.lastBitmap > prepared.frameExpiration)
    ) {
      slot.lastBitmap = now;
      slot.bmpDim = prepared.bmpDim;
      slot.blur = prepared.blur;
      bitmapInput.radius = prepared.radius;
      renderBitmap(slot, holder);
      atlasDirty = true;
    }

    slot.generic = prepared.generic;

    return true;
  };

  /** Turns the slot's shadow off. */
  const hide = (slot: Slot) => {
    slot.uniforms.light.value.w = 0;
    slot.uniforms.posR.value.w = 0;

    if (slot.tile.value.x !== TILE_OFF) {
      slot.tile.value.x = TILE_OFF;
      atlasDirty = true;
    }
  };

  /**
   * Draws this frame's bitmaps and fills the atlas; call once before the frame's own render. The projection scale is the
   * original's, `detailScale(800, 800 / aspect, fov)`; `view[WORLD_CLOCK_MS]` is the frame's clock in milliseconds.
   */
  const update = (camera: PerspectiveCamera, view: Float64Array) => {
    // T-400: the scale travels in record fields and `prepareInput`, never as a double argument.
    if (camera.aspect !== frameState.aspect || camera.fov !== frameState.fov) {
      frameState.aspect = camera.aspect;
      frameState.fov = camera.fov;
      scaleRecord.width = DETAIL_VIEWPORT_WIDTH;
      scaleRecord.height = DETAIL_VIEWPORT_WIDTH / camera.aspect;
      scaleRecord.fov = camera.fov;
      detailScaleOf(scaleRecord);
      prepareInput.pixelsPerUnit = scaleRecord.scale;
    }

    let any = false;
    const previousTarget = renderer.getRenderTarget();
    const previousBackground = scene.background;
    const previousOverride = scene.overrideMaterial;

    renderer.getClearColor(clear);
    frameState.alpha = renderer.getClearAlpha();

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
    for (let index = 0; index < slots.length; index += 1) {
      const slot = slots[index];

      if (!slot?.active) {
        continue;
      }

      // The first slot to need a bitmap sets the scene up for the silhouette pass; the last puts it back.
      if (!any) {
        scene.background = null;
        scene.overrideMaterial = white;
        renderer.setClearColor(0x00_00_00, 1);
      }

      // T-257: the silhouette pass makes a render object (and its uniform buffers) for each mesh it draws, so a caster's first
      // pass draws every detail level of it once; otherwise a level's object appears the first time a frame shows that level
      // to this slot, and the count of render objects after a start depends on where the bots and the camera were.
      if (!slot.warmed && slot.holder?.parent != null && slot.caster) {
        const restore = revealDetailLevels(slot.holder);

        try {
          bitmapInput.radius = slot.caster.radius;
          renderBitmap(slot, slot.holder);
        } finally {
          restore();
        }

        slot.warmed = true;
      }

      const drawn = prepareSlot(slot, camera, view);

      any ||= drawn;

      if (!drawn) {
        hide(slot);
      }
    }

    if (atlasDirty) {
      scene.overrideMaterial = previousOverride;
      scene.background = previousBackground;
      renderer.setRenderTarget(atlas);
      atlasQuad.render(renderer);
      atlasDirty = false;
    }

    scene.overrideMaterial = previousOverride;
    scene.background = previousBackground;
    // WHY: a double argument to a call that is not inlined is a heap number; the common alpha 1 goes as the literal (T-400).
    if (frameState.alpha === 1) {
      renderer.setClearColor(clear, 1);
    } else {
      renderer.setClearColor(clear, frameState.alpha);
    }
    renderer.setRenderTarget(previousTarget);
  };

  /** Gives a caster a slot until the handle is released; `undefined` when every slot is taken. */
  const acquire = (holder: Object3D, caster: ShadowCaster) => {
    const slot = slots.find((candidate) => !candidate.active);

    if (slot === undefined) {
      return undefined;
    }

    slot.active = true;
    slot.caster = caster;
    slot.holder = holder;
    slot.lastBitmap = Number.NEGATIVE_INFINITY;
    slot.warmed = false;
    slot.bmpDim = 0;
    slot.blur = 0;
    slot.generic = false;

    return {
      /** The last frame's choices for this caster, for the dev panel and tests. */
      readout: (): ShadowReadout => ({
        blur: slot.prepared.blur,
        bmpDim: slot.prepared.bmpDim,
        fog: slot.prepared.fog,
        generic: slot.prepared.generic,
        length: slot.prepared.length,
        pixelSize: slot.prepared.pixelSize,
        radius: slot.prepared.radius
      }),
      /**
       * Frees the slot and removes its layer from the caster's meshes. `kept`: the caster lives on (a bot view parked for
       * the next bot of its definition, T-552), so its meshes keep their render objects and three.js their pipelines.
       */
      release: (kept = false) => {
        if (slot.holder !== holder) {
          return;
        }

        // The silhouette pass made a render object (with its uniform buffers) for every mesh of the holder. A discarded mesh
        // never gets a `dispose` of its own, so tell the renderer it is gone: it frees them (T-216, MVP step 7).
        holder.traverse((node) => {
          node.layers.disable(slot.layer);

          if (!kept && 'isMesh' in node) {
            node.dispatchEvent({ type: 'dispose' } as never);
          }
        });
        slot.active = false;
        slot.caster = undefined;
        slot.holder = undefined;
        hide(slot);
      }
    };
  };

  return {
    acquire,
    /** Active slots, for the leak check after a match restart. */
    activeCount: () => slots.filter((slot) => slot.active).length,
    /** Frees the targets and materials. */
    dispose: () => {
      for (const slot of slots) {
        slot.target.dispose();
      }

      atlas.dispose();
      // T-390: the supplied-bitmap texture is this view's too.
      supplied.dispose();
      white.dispose();
      atlasMaterial.dispose();
      atlasQuad.geometry.dispose();
    },
    /** Test seam: the atlas as RGBA bytes, `MAX_SHADOWS * SHADOW_TILE` by `SHADOW_TILE`. */
    readAtlas: () =>
      renderer.readRenderTargetPixelsAsync(
        atlas,
        0,
        0,
        SHADOW_TILE * MAX_SHADOWS,
        SHADOW_TILE
      ),
    /** The terrain's multiplier node for `applyTerrainLightmap`. */
    receiver,
    /**
     * Dev and parity seam: replaces the first slot's bitmap with 64 by 64 luminance bytes in the original's order (row 0 is
     * the lowest light `z`), or `undefined` to go back to the shape's own.
     */
    setBitmap: (bytes: Uint8Array | undefined) => {
      suppliedActive = bytes !== undefined;

      if (bytes !== undefined) {
        for (let row = 0; row < SHADOW_TILE; row += 1) {
          suppliedBytes.set(
            bytes.subarray(row * SHADOW_TILE, (row + 1) * SHADOW_TILE),
            (SHADOW_TILE - 1 - row) * SHADOW_TILE
          );
        }

        supplied.needsUpdate = true;
      }

      atlasDirty = true;
    },
    /** Dev levers: the shadow's global detail, 0 to 1; 1 is the original's. */
    setDetail: (next: number) => {
      detail = next;
    },
    /** Dev lever: turns every projected shadow on or off. */
    setEnabled: (next: boolean) => {
      enabled = next;
    },
    /** Dev levers: scales every shadow's darkness; 1 is the original's. */
    setStrength: (next: number) => {
      strength = next;
    },
    /** Test seam: what each active slot chose and where its box is (Torque axes). */
    stats: () =>
      slots
        .filter((slot) => slot.active)
        .map((slot) => ({
          centre: [...slot.centre],
          lightUniform: [
            slot.uniforms.light.value.x,
            slot.uniforms.light.value.y,
            slot.uniforms.light.value.z
          ],
          mode: slot.tile.value.x,
          ...slot.prepared,
          strength: slot.uniforms.light.value.w
        })),
    update
  };
};

/** The system: the success value of {@link createProjectedShadows}. */
export type ProjectedShadows = ReturnType<typeof createProjectedShadows>;
