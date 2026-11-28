// The name and health plate over each bot (T-109, T-341), drawn in the WebGPU canvas like the original's `GuiShapeNameHud`:
// a named shape's eye, 0.6 above it, is projected to a screen pixel, and the name, a bar and nothing else are drawn there.
// The placement and visibility follow the original (`docs/research/nameplate-hud.md`): which plates show (range, view cone, line of sight, the
// opacity ramp), the pixel the point is cut to, the Classic frame's scale (`plateScale`, ADR 0023), the black drop shadow and the team colour, text blended in display space.
// T-341: the projection runs on the GPU. The CPU writes one `vec4` per plate each frame (the eye's world position and the
// plate's own opacity, 0 when the bot is hidden, out of range or behind terrain: the terrain march stays on the CPU) and
// nothing else: the vertex stage works out the distance cut, the view cone, the fade, the projection, the cut to a whole
// authored pixel and the quad corners (authored pixels times the scale after the cut). Two batches draw every plate: one
// mesh of health bars, one mesh of shaped name quads into a premultiplied overlay, which
// one full-screen quad composites over the encoded frame (the original's GL blend on its 8-bit framebuffer, `bin:0x463580`,
// `docs/research/gft-fonts.md`). Text is laid out at the current display scale when a name or size changes; a health change updates
// the plate's fill width. `world-labels.ts` is the other layered overlay.
import {
  attribute,
  dot,
  float,
  floor,
  length,
  max,
  mix,
  select,
  texture,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  BufferGeometry,
  type Camera,
  CanvasTexture,
  Color,
  CustomBlending,
  DoubleSide,
  Float32BufferAttribute,
  HalfFloatType,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  NearestFilter,
  type Node,
  type Object3D,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  PerspectiveCamera,
  RenderTarget,
  Scene,
  Vector2,
  Vector3,
  Vector4,
  type WebGPURenderer
} from 'three/webgpu';

import type { OverlayLayer } from '../../../render-kit/stack/overlay-layers.ts';
import type { GuiFont } from './gui-font.ts';

import { scalarUniform } from '../../../render-kit/stack/scalar-uniform.ts';
import { cameraViewInverse } from '../../../renderer/camera-view.ts';
import { createSqrtSlots, sqrtSlot } from '../../../renderer/sqrt-slot.ts';
import {
  CONE_SLACK,
  DAMAGE_RECT,
  healthBar,
  plateBoxOf,
  plateDrawScale,
  SHAPE_NAME_HUD,
  type StageSize,
  teamTextRgb,
  WORLD_1_VISIBLE_DISTANCE
} from './nameplate-rules.ts';
import { drawNameSheet, type NameRow } from './nameplate-text.ts';

/** The drop shadow's reach: the black copy sits one pixel right and down of the colour text (`bin:0x4e5660`). */
const SHADOW = 1;

/** The most plates one layer draws: the bots of a match (T-341). A plate past it is not drawn. */
export const MAX_PLATES = 32;

/** The overlay's tracked inputs before the plates': the view and projection matrices, the camera, the screen and the box. */
const PLATE_INPUTS = 44;

/** What the layer needs from the scene to hide a plate behind terrain; Torque coordinates, z up. */
export type Occlusion = (
  from: readonly [number, number, number],
  to: readonly [number, number, number]
) => boolean;

/** What a plate shows; the match engine writes this from the snapshot each frame. */
export type PlateInput = {
  /** The Object3D the plate follows: the bot's holder, whose `Eye` node anchors the plate when it has one. */
  readonly anchor: Object3D;
  /** The remaining share of health, `1 - damage / maxDamage`. */
  readonly health: number;
  /** The shape's own opacity factor (`bin:0x4e5c88`, `[shape + 0x720]`; `HYPOTHESIS`: the fade value of a spawning or dying shape). */
  readonly opacity: number;
  /** The team (`ShapeBase::setTeamId`), which picks the text colour. */
  readonly team: null | number;
  /** The shape's name (`ShapeBase::setShapeName`, `script:base/server/game.cs:719`: `nameBase @ " (" @ n @ ")"`). */
  readonly text: string;
};

/** The health a drawing shows, in 1/1024 steps: with the text and the team, everything a plate's drawing reads. */
const healthStep = (input: PlateInput) =>
  // `Math.min(1, Math.max(0, h))` as comparisons (NaN kept): the builtins box in the baseline tiers.
  Math.round(
    (input.health <= 0 ? 0 : input.health > 1 ? 1 : input.health) * 1024
  );

/** Whether the object and every ancestor is visible, so a hidden bot hides its plate. */
const shown = (object: Object3D) => {
  for (let node: null | Object3D = object; node !== null; node = node.parent) {
    if (!node.visible) {
      return false;
    }
  }

  return true;
};

/** Converts the scene position (y up) in `slots[offset..offset + 2]` to Torque's (z up) into `out`. */
const toTorque = (
  slots: Float64Array,
  offset: number,
  out: [number, number, number]
): [number, number, number] => {
  out[0] = slots[offset] ?? 0;
  out[1] = -(slots[offset + 2] ?? 0);
  out[2] = slots[offset + 1] ?? 0;

  return out;
};

/** The attributes of a batch of quads: the corner as an offset from the projected point in authored pixels, and more. */
type QuadBuffers = {
  indices: number[];
  offsets: number[];
  shades: number[];
  slots: number[];
  tints: number[];
  uvs: number[];
};

/** Adds one quad (corners in authored pixels from the projected point, texture rectangle `u0..u1`, `v0` top to `v1` bottom). */
const pushQuad = (
  buffers: QuadBuffers,
  slot: number,
  rect: readonly [number, number, number, number],
  uvRect: readonly [number, number, number, number],
  shade: number,
  tint: readonly [number, number, number]
) => {
  const [left, top, right, bottom] = rect;
  const [u0, v0, u1, v1] = uvRect;
  const base = buffers.slots.length;

  buffers.offsets.push(left, top, left, bottom, right, top, right, bottom);
  buffers.uvs.push(u0, v0, u0, v1, u1, v0, u1, v1);

  for (let corner = 0; corner < 4; corner += 1) {
    buffers.slots.push(slot);
    buffers.shades.push(shade);
    buffers.tints.push(tint[0], tint[1], tint[2]);
  }

  buffers.indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
};

/** A geometry over the attributes of {@link QuadBuffers}; `position` is the origin, so the mesh's own place decides the fog. */
const quadGeometry = (buffers: QuadBuffers) => {
  const geometry = new BufferGeometry();

  geometry.setAttribute(
    'position',
    new Float32BufferAttribute(new Float32Array(buffers.slots.length * 3), 3)
  );
  geometry.setAttribute(
    'offset',
    new Float32BufferAttribute(buffers.offsets, 2)
  );
  geometry.setAttribute('uv', new Float32BufferAttribute(buffers.uvs, 2));
  geometry.setAttribute('shade', new Float32BufferAttribute(buffers.shades, 1));
  geometry.setAttribute('slot', new Float32BufferAttribute(buffers.slots, 1));
  geometry.setAttribute('tint', new Float32BufferAttribute(buffers.tints, 3));
  geometry.setIndex(buffers.indices);

  return geometry;
};

/** The buffers of a batch with no quad yet. */
const emptyBuffers = (): QuadBuffers => ({
  indices: [],
  offsets: [],
  shades: [],
  slots: [],
  tints: [],
  uvs: []
});

/** Each active plate draws its fixed-size health rectangle in the output overlay. */
const barBatchGeometry = (entries: readonly unknown[]) => {
  const buffers = emptyBuffers();
  const halfWidth = DAMAGE_RECT.width / 2;
  for (const [slot, plate] of entries.entries()) {
    if (plate === undefined) continue;
    pushQuad(
      buffers,
      slot,
      [-halfWidth, 0, halfWidth, DAMAGE_RECT.height],
      [0, 0, 1, 1],
      0,
      [1, 1, 1]
    );
  }
  return quadGeometry(buffers);
};

/** Batches two quads per shaped name, with the shadow drawn first. Sheet pixels map one-to-one to output pixels. */
export const nameBatchGeometry = (
  rows: readonly NameRow[],
  width: number,
  height: number,
  scale: number,
  baseline: number,
  entries: readonly (undefined | { team: null | number })[]
) => {
  const buffers = emptyBuffers();
  for (const row of rows) {
    const [red, green, blue] = teamTextRgb(entries[row.slot]?.team ?? null);
    const tint = [red / 255, green / 255, blue / 255] as const;
    const w = row.right - row.left;
    const h = row.bottom - row.top;
    // Keep the shadow and the sheet's one-pixel transparent margin above the bar, even for deep descenders.
    const nameBaseline = Math.min(baseline, -SHADOW - row.bottom / scale);
    for (const shade of [0, 1]) {
      const shift = shade === 0 ? SHADOW : 0;
      // The colour copy sits one authored pixel above and left of the centred shadow (bin:0x4e5660).
      const left = row.left / scale - SHADOW + shift;
      const top = nameBaseline + row.top / scale + shift;
      pushQuad(
        buffers,
        row.slot,
        [left, top, left + w / scale, top + h / scale],
        [0, 1 - row.y / height, w / width, 1 - (row.y + h) / height],
        shade,
        tint
      );
    }
  }
  return quadGeometry(buffers);
};

/** Creates the plate layer using the authored font metrics for its baseline and nominal height. */
export const createNameplates = (
  font: GuiFont,
  occluded?: Occlusion,
  /** The map's `Sky.visibleDistance` (`GuiShapeNameHud::onRender` reads the scene graph's, `bin:0x4e61f0`). */
  visibleDistance = WORLD_1_VISIBLE_DISTANCE
) => {
  type Plate = {
    /** The `Eye` node the plate follows, or null when the holder has none. */
    eye: null | Object3D;
    input: PlateInput;
    /** `healthStep` of the drawing, which with its input's text and team keys it. */
    key: number;
    slot: number;
    /** The team and text drawn: kept here because a caller may refill one input object in place (T-158). */
    team: null | number;
    text: string;
  };
  const plates = new Map<string, Plate>();
  // The same plates by slot (`undefined` for a free one), for the per-frame loop: a Map iterator would be allocated every pass.
  const bySlot: (Plate | undefined)[] = Array.from(
    { length: MAX_PLATES },
    () => undefined
  );
  let count = 0;
  let visible = true;
  // Whether `update` found a plate that may draw; `render` does nothing when it did not.
  let textShown = false;
  // A roster change rebuilds the bar batch and name sheet.
  let rosterDirty = true;

  // Per plate, the eye's world position (scene axes, y up) and its own opacity (0: hidden, out of range or behind terrain).
  // `Vector4` fields are double slots: the numbers are written in place every frame.
  const anchorVectors = Array.from({ length: MAX_PLATES }, () => new Vector4());
  const anchors = uniformArray(anchorVectors, 'vec4');
  const screen = uniform(new Vector2(1, 1));
  // The Classic box: its corner (x, y), the device pixels one authored pixel covers (`plateScale`, ADR 0023: the grid the
  // projected point is cut to), and the device pixels one authored pixel of the plate is drawn at (`plateDrawScale`: the
  // box's scale times the canvas HUD's zoom, ADR 0035 Decision 5).
  const box = uniform(new Vector4(0, 0, 1, 1));
  // spec: docs/specs/game/scenes/match.md#the-hud
  // The canvas HUD's zoom over the 4:3 box, set by the HUD on a change of the user's UI multiplier or the stage.
  let zoom = 1;
  // The box and zoom the drawing scale (`box.w`) was last worked out from.
  let drawnBox: ReturnType<typeof plateBoxOf> | undefined;
  let drawnZoom = 1;
  // The camera, as the vertex stage reads it: the view matrix of this frame (`cameraViewInverse`), the projection matrix, the
  // camera's position and look direction, and the view cone's threshold.
  const viewMatrix = new Matrix4();
  const view = uniform(viewMatrix);
  const projection = uniform(new Matrix4());
  const cameraPosition = uniform(new Vector3());
  const cameraForward = uniform(new Vector3(0, 0, -1));
  const cone = scalarUniform(0);
  // What the overlay's drawing reads, as of its last render (T-374: the target is redrawn only when one changed): the
  // view and projection matrices (32), the camera's position and look (6), the screen and box (6), and per plate its
  // anchor and opacity (4 each). `overlayDirty` also takes the glyph rebuilds and the first frame.
  const drawnInputs = new Float64Array(PLATE_INPUTS + MAX_PLATES * 4);
  let overlayDirty = true;
  let feedbackWasDrawn = false;
  let drawnWidth = 0;
  let drawnHeight = 0;
  /** Writes `value` into input `at` and marks the overlay dirty when it differs from the last drawing's. */
  const track = (at: number, value: number) => {
    if (drawnInputs[at] !== value) {
      drawnInputs[at] = value;
      overlayDirty = true;
    }
  };

  // The vertex stage shared by the bars and the glyphs: per vertex a plate slot and an offset from the projected point in
  // authored pixels. A hidden plate's corners leave the clip volume.
  const slotIndex = attribute('slot', 'float').toInt();
  const data = anchors.element(slotIndex) as unknown as Node<'vec4'>;
  const toEye = data.xyz.sub(cameraPosition);
  const distance = length(toEye);
  const along = dot(toEye, cameraForward).div(distance);
  const fadeDistance = SHAPE_NAME_HUD.distanceFade * visibleDistance;
  // `d < fade ? 1 : 1 - (d - fade) / (visible - fade)` (`bin:0x4e5cd4`), at least 0, times the shape's own factor.
  const ramp = max(
    select(
      distance.lessThan(fadeDistance),
      float(1),
      float(1).sub(
        distance.sub(fadeDistance).div(visibleDistance - fadeDistance)
      )
    ),
    0
  );
  // `0 < d <= visible` (`bin:0x4e5b2c`) and `dot >= radians(fov) / 2 - 0.2` (`bin:0x4e5c02`).
  const opacityNode = select(
    distance
      .greaterThan(0)
      .and(distance.lessThanEqual(visibleDistance))
      .and(along.greaterThanEqual(cone.node)),
    ramp.mul(data.w),
    float(0)
  );
  // `pos.z += verticalOffset`, then `GuiTSCtrl::project` (`bin:0x56d3e0`).
  const clip = projection.mul(
    view.mul(vec4(data.xyz.add(vec3(0, SHAPE_NAME_HUD.verticalOffset, 0)), 1))
  );
  const ndc = clip.xyz.div(clip.w);
  // The plate draws while the point is inside the depth range (`bin:0x4e5d1e` region: `(S32)` after the project).
  const onScreen = opacityNode
    .greaterThan(0)
    .and(ndc.z.greaterThanEqual(-1))
    .and(ndc.z.lessThanEqual(1));
  // The projected point cut to a whole pixel of the authored 800x600 grid that starts at the box's corner, then scaled.
  const pixelX = ndc.x.add(1).div(2).mul(screen.x);
  const pixelY = float(1).sub(ndc.y).div(2).mul(screen.y);
  const pointX = box.x.add(floor(pixelX.sub(box.x).div(box.z)).mul(box.z));
  const pointY = box.y.add(floor(pixelY.sub(box.y).div(box.z)).mul(box.z));
  const offset = attribute('offset', 'vec2');
  // The plate grows about its projected point: its corners are authored pixels at the drawing scale.
  const cornerX = pointX.add(offset.x.mul(box.w));
  const cornerY = pointY.add(offset.y.mul(box.w));
  const vertexNode = select(
    onScreen,
    vec4(
      cornerX.div(screen.x).mul(2).sub(1),
      cornerY.div(screen.y).mul(-2).add(1),
      0,
      1
    ),
    vec4(2, 2, 2, 1)
  );
  const opacity = varying(opacityNode);

  // The text overlay: the glyph quads of every plate, premultiplied, in display values. The vertex stage places the quads in
  // clip space, so the camera is only there for `render`.
  const overlayScene = new Scene();
  const overlayCamera = new OrthographicCamera();
  const overlay = new RenderTarget(1, 1, {
    depthBuffer: false,
    generateMipmaps: false,
    magFilter: NearestFilter,
    minFilter: NearestFilter,
    type: HalfFloatType
  });
  // Scratch state for `render`: nothing is allocated per frame.
  const clearColour = new Color();

  // `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` with the sheet's grey as alpha (`bin:0x463580`), in display values: the colour is
  // the profile's 8-bit `fontColors` entry as written, black for the shadow copy.
  const glyphMaterial = new MeshBasicNodeMaterial({
    blendDst: OneMinusSrcAlphaFactor,
    blendDstAlpha: OneMinusSrcAlphaFactor,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendSrcAlpha: OneFactor,
    depthTest: false,
    depthWrite: false,
    side: DoubleSide,
    transparent: true
  });
  // Both draws composite premultiplied display colours after the scene's AA and dynamic-resolution resolve.
  const barMaterial = glyphMaterial.clone();
  // Snap the two outer edges to the display grid, then measure the same border inward from each.
  // At 1.2x the four authored rows occupy five device rows: one border, three interior, one border.
  /** Rounds a device-space coordinate to the nearest pixel boundary. */
  const snap = (pixel: Node<'float'>) => floor(pixel.add(0.5));
  const barLeft = snap(pointX.sub(box.w.mul(DAMAGE_RECT.width / 2)));
  const barTop = snap(pointY);
  const barSize = varying(
    vec2(
      snap(pointX.add(box.w.mul(DAMAGE_RECT.width / 2))).sub(barLeft),
      snap(pointY.add(box.w.mul(DAMAGE_RECT.height))).sub(barTop)
    )
  );
  const barPixel = floor(uv().mul(barSize));
  const border = max(1, snap(box.w));
  const frame = barPixel.x
    .lessThan(border)
    .or(barPixel.y.lessThan(border))
    .or(barPixel.x.greaterThanEqual(barSize.x.sub(border)))
    .or(barPixel.y.greaterThanEqual(barSize.y.sub(border)));
  const filledWidths = Array<number>(MAX_PLATES).fill(0);
  const widths = uniformArray(filledWidths, 'float');
  const filled = varying(widths.element(slotIndex) as unknown as Node<'float'>);
  const innerWidth = max(0, barSize.x.sub(border.mul(2)));
  const fillPixels = max(
    1,
    snap(innerWidth.mul(filled).div(DAMAGE_RECT.width - 2))
  );
  const ink = frame.or(
    filled.greaterThan(0).and(barPixel.x.lessThan(border.add(fillPixels)))
  );
  const barAlpha = select(ink, opacity, 0);
  const barColour = select(
    frame,
    vec3(...SHAPE_NAME_HUD.frameRgb),
    vec3(...SHAPE_NAME_HUD.fillRgb)
  ).div(255);
  barMaterial.vertexNode = select(
    onScreen,
    vec4(
      snap(cornerX).div(screen.x).mul(2).sub(1),
      snap(cornerY).div(screen.y).mul(-2).add(1),
      0,
      1
    ),
    vec4(2, 2, 2, 1)
  );
  barMaterial.fragmentNode = vec4(barColour.mul(barAlpha), barAlpha);
  const barMesh = new Mesh(quadGeometry(emptyBuffers()), barMaterial);
  barMesh.frustumCulled = false;
  barMesh.renderOrder = -1;

  const nameTexture = new CanvasTexture();
  nameTexture.generateMipmaps = false;
  nameTexture.minFilter = NearestFilter;
  nameTexture.magFilter = NearestFilter;
  const coverage = texture(nameTexture, uv()).a.mul(opacity);

  glyphMaterial.vertexNode = vertexNode;
  glyphMaterial.fragmentNode = vec4(
    mix(
      vec3(0, 0, 0),
      attribute('tint', 'vec3'),
      attribute('shade', 'float')
    ).mul(coverage),
    coverage
  );

  // One bar mesh and one glyph mesh live for the match; swapping `.geometry` and disposing the old one frees its GPU
  // attributes while keeping the same RenderObject (and its uniform buffers and pipeline) across roster changes (T-504).
  const glyphMesh = new Mesh(quadGeometry(emptyBuffers()), glyphMaterial);
  glyphMesh.frustumCulled = false;
  glyphMesh.visible = false;

  overlayScene.add(glyphMesh);
  let namesDirty = true;
  let nameScale = 0;

  /** Refreshes the bar batch and invalidates the name sheet after a roster change. */
  const rebuildBars = () => {
    rosterDirty = false;

    namesDirty = true;
    const previous = barMesh.geometry;
    barMesh.geometry = barBatchGeometry(bySlot);
    previous.dispose();
    if (barMesh.parent !== overlayScene) {
      overlayScene.add(barMesh);
    }
  };

  // Scratch values for the per-frame work: nothing is allocated in `update`.
  // The camera position (0..2), its look direction (3..5) and the plate's eye (6..8); typed-array cells, not vector fields.
  const n = new Float64Array(9);
  const from: [number, number, number] = [0, 0, 0];
  const to: [number, number, number] = [0, 0, 0];
  // The viewport size of the frame, in an array: it crosses calls here without being boxed.
  const viewportSize: StageSize = new Float64Array(2);
  // What the cone threshold was last worked out from: the field of view and the aspect ratio.
  const coneInput = new Float64Array(2).fill(Number.NaN);
  const root = createSqrtSlots();
  const visibleSquared = visibleDistance * visibleDistance;

  /** Adds or updates the plate of `id`; the drawing is redone only when what it shows changed. */
  const set = (id: string, input: PlateInput) => {
    const existing = plates.get(id);
    const key = healthStep(input);

    // The key is compared field by field: a string built per plate per frame would be garbage (T-158).
    if (
      existing?.key === key &&
      existing.text === input.text &&
      existing.team === input.team
    ) {
      existing.input = input;

      return;
    }

    if (existing === undefined) {
      const slot = bySlot.indexOf(undefined);

      if (slot < 0) {
        return;
      }

      const plate: Plate = {
        eye: input.anchor.getObjectByName('Eye') ?? null,
        input,
        key,
        slot,
        team: input.team,
        text: input.text
      };

      bySlot[slot] = plate;
      plates.set(id, plate);
      count += 1;
      filledWidths[slot] =
        healthBar(DAMAGE_RECT, input.health).fill?.width ?? 0;
      rosterDirty = true;

      return;
    }

    // A health change updates the bar's filled width; only another name or team lays the text out again.
    if (existing.text !== input.text || existing.team !== input.team) {
      rosterDirty = true;
    }

    if (existing.key !== key) {
      overlayDirty = true;
      filledWidths[existing.slot] =
        healthBar(DAMAGE_RECT, input.health).fill?.width ?? 0;
    }

    existing.input = input;
    existing.key = key;
    existing.team = input.team;
    existing.text = input.text;
  };

  /** Removes a plate and frees its slot. */
  const remove = (id: string) => {
    const plate = plates.get(id);

    if (plate === undefined) {
      return;
    }

    anchorVectors[plate.slot]?.set(0, 0, 0, 0);
    bySlot[plate.slot] = undefined;
    plates.delete(id);
    count -= 1;
    rosterDirty = true;
  };

  /** Shows or hides every plate (the HUD's label toggle). */
  const setVisible = (next: boolean) => {
    visible = next;
  };

  /**
   * Gives the vertex stage this frame's inputs: the camera, the viewport and, per plate, the eye's position and opacity. The
   * rules of `GuiShapeNameHud::onRender` (`bin:0x4e61f0`, `bin:0x4e5ae0`) that need the terrain (the line of sight) run here;
   * the rest (range, view cone, fade, projection, pixel) run in the vertex stage. Per-frame work: it writes into vectors in place.
   */
  const update = (
    camera: Camera,
    viewportWidth: number,
    viewportHeight: number
  ) => {
    if (!(camera instanceof PerspectiveCamera)) {
      return;
    }

    if (rosterDirty) {
      rebuildBars();
      overlayDirty = true;
    }

    textShown = false;
    barMesh.visible = count > 0;

    if (count === 0) {
      return;
    }

    cameraViewInverse(camera, viewMatrix);

    if (projection.value !== camera.projectionMatrix) {
      projection.value = camera.projectionMatrix;
    }

    const world = camera.matrixWorld.elements;

    // The camera's position, and its look direction: `setFromMatrixColumn(m, 2).normalize().negate()`.
    n[0] = world[12];
    n[1] = world[13];
    n[2] = world[14];
    root[0] = world[8] * world[8] + world[9] * world[9] + world[10] * world[10];
    sqrtSlot(root);

    const length3 = root[1] ?? 0;
    const inverse = 1 / (length3 > 0 ? length3 : 1);

    n[3] = -(world[8] * inverse);
    n[4] = -(world[9] * inverse);
    n[5] = -(world[10] * inverse);
    cameraPosition.value.x = n[0];
    cameraPosition.value.y = n[1];
    cameraPosition.value.z = n[2];
    cameraForward.value.x = n[3];
    cameraForward.value.y = n[4];
    cameraForward.value.z = n[5];

    // The view cone's threshold depends on the field of view and the aspect ratio only.
    if (coneInput[0] !== camera.fov || coneInput[1] !== camera.aspect) {
      coneInput[0] = camera.fov;
      coneInput[1] = camera.aspect;

      const horizontalFov =
        (2 *
          Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) *
          180) /
        Math.PI;

      cone.holder.x = (horizontalFov * Math.PI) / 180 / 2 - CONE_SLACK;
    }

    viewportSize[0] = viewportWidth;
    viewportSize[1] = viewportHeight;
    screen.value.x = viewportWidth;
    screen.value.y = viewportHeight;

    const classic = plateBoxOf(viewportSize);

    box.value.x = classic.left;
    box.value.y = classic.top;
    box.value.z = classic.scale;

    // The drawing scale changes with the box or the zoom only: worked out then, not every frame.
    if (classic !== drawnBox || zoom !== drawnZoom) {
      drawnBox = classic;
      drawnZoom = zoom;
      box.value.w = plateDrawScale(classic, zoom);
    }

    for (let slot = 0; slot < MAX_PLATES; slot += 1) {
      const plate = bySlot[slot];
      const vector = anchorVectors[slot];

      if (plate === undefined || vector === undefined) {
        continue;
      }

      vector.w = 0;

      if (!visible || !shown(plate.input.anchor)) {
        continue;
      }

      const eye = plate.eye ?? plate.input.anchor;

      eye.updateWorldMatrix(true, false);

      const e = eye.matrixWorld.elements;

      n[6] = e[12];
      n[7] = e[13];
      n[8] = e[14];
      vector.x = n[6];
      vector.y = n[7];
      vector.z = n[8];

      const dx = n[6] - n[0];
      const dy = n[7] - n[1];
      const dz = n[8] - n[2];
      const squared = dx * dx + dy * dy + dz * dz;

      // The range, and the view cone's cheap half: a plate behind the camera cannot pass the cone (its threshold is above 0
      // at any ordinary field of view), so the line of sight is not worked out for it. The vertex stage decides the rest.
      if (
        squared === 0 ||
        squared > visibleSquared ||
        (dx * n[3] + dy * n[4] + dz * n[5] < 0 && cone.holder.x > 0)
      ) {
        continue;
      }

      // `castRay(cameraPos, eyePos, 12)`: terrain and interiors hide a plate (`bin:0x4e5c44`).
      if (occluded?.(toTorque(n, 0, from), toTorque(n, 6, to)) === true) {
        continue;
      }

      vector.w = plate.input.opacity;
      textShown = true;
    }

    // What the drawing reads, against the last drawing's (indexed loops: no iterator per frame).
    const view = viewMatrix.elements;
    const projected = camera.projectionMatrix.elements;

    for (let index = 0; index < 16; index += 1) {
      track(index, view[index] ?? 0);
      track(16 + index, projected[index] ?? 0);
    }

    for (let index = 0; index < 6; index += 1) {
      track(32 + index, n[index] ?? 0);
    }

    track(38, screen.value.x);
    track(39, screen.value.y);
    track(40, box.value.x);
    track(41, box.value.y);
    track(42, box.value.z);
    track(43, box.value.w);

    for (let slot = 0; slot < MAX_PLATES; slot += 1) {
      const vector = anchorVectors[slot];

      if (vector !== undefined) {
        const at = PLATE_INPUTS + slot * 4;

        track(at, vector.x);
        track(at + 1, vector.y);
        track(at + 2, vector.z);
        track(at + 3, vector.w);
      }
    }
  };

  /**
   * Draws the glyph quads into the overlay target at `width` by `height` device pixels (the output it will be shown
   * over: the canvas, or a read-back target), and shows it on `layer` over the whole output, where the output stage
   * composites it over the encoded frame (premultiplied source-over, display values; T-374). Call it before the
   * pipeline's `render`; with no text it hides the layer and draws nothing.
   */
  const render = (
    renderer: WebGPURenderer,
    layer: OverlayLayer,
    width: number,
    height: number,
    feedback?: Object3D
  ) => {
    if (feedback !== undefined && feedback.parent !== overlayScene) {
      overlayScene.add(feedback);
    }
    const feedbackDrawn = feedback?.visible === true;
    overlayDirty ||= feedbackDrawn || feedbackWasDrawn;
    feedbackWasDrawn = feedbackDrawn;

    if (!textShown && !feedbackDrawn) {
      layer.hide();

      return;
    }

    // Rebuild the coverage only when the strings or their output pixel size change.
    const scale = (box.value.w * height) / screen.value.y;
    if (count > 0 && (namesDirty || nameScale !== scale)) {
      const { canvas, rows } = drawNameSheet(
        bySlot,
        font.metrics.height * scale
      );
      nameTexture.dispose();
      nameTexture.image = canvas;
      nameTexture.needsUpdate = true;
      const previous = glyphMesh.geometry;
      glyphMesh.geometry = nameBatchGeometry(
        rows,
        canvas.width,
        canvas.height,
        scale,
        font.metrics.baseline - font.metrics.height - SHADOW,
        bySlot
      );
      previous.dispose();
      if (glyphMesh.parent !== overlayScene) {
        overlayScene.add(glyphMesh);
      }
      namesDirty = false;
      nameScale = scale;
      overlayDirty = true;
    }
    glyphMesh.visible = count > 0;

    // The target keeps the last drawing: it is redrawn only when an input changed or the output's size did (T-374).
    if (!overlayDirty && width === drawnWidth && height === drawnHeight) {
      layer.show(overlay.texture, 0, 0, width, height);

      return;
    }

    overlayDirty = false;
    drawnWidth = width;
    drawnHeight = height;
    overlay.setSize(width, height);

    const destination = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    const clearAlpha = renderer.getClearAlpha();

    renderer.getClearColor(clearColour);
    renderer.setClearColor(0x00_00_00, 0);
    renderer.autoClear = true;
    renderer.setRenderTarget(overlay);
    renderer.render(overlayScene, overlayCamera);
    renderer.setRenderTarget(destination);
    renderer.autoClear = autoClear;
    renderer.setClearColor(clearColour, clearAlpha);
    layer.show(overlay.texture, 0, 0, width, height);
  };

  /**
   * Draws the text overlay once with every plate culled, over the frame just rendered, so the glyph and composite pipelines
   * are built in the warm-up and not when a plate first shows (a bot fades in at the turn's start, seconds into the match;
   * T-158). A match without a plate draws nothing.
   */
  const warm = (
    renderer: WebGPURenderer,
    layer: OverlayLayer,
    width: number,
    height: number
  ) => {
    if (count === 0) {
      return;
    }

    if (rosterDirty) {
      rebuildBars();
    }

    textShown = true;
    overlayDirty = true;

    try {
      render(renderer, layer, width, height);
    } finally {
      textShown = false;
      // The warm drawing has every plate culled: the next frame must draw its own.
      overlayDirty = true;
    }
  };

  /** Frees every plate and the overlay. */
  const dispose = () => {
    barMesh.removeFromParent();
    barMesh.geometry.dispose();
    barMaterial.dispose();
    glyphMesh.removeFromParent();
    glyphMesh.geometry.dispose();
    glyphMaterial.dispose();
    nameTexture.dispose();
    namesDirty = true;
    overlay.dispose();
    plates.clear();
    bySlot.fill(undefined);
    count = 0;
    textShown = false;
  };

  /**
   * Sets the canvas HUD's zoom (`classicZoom` of the stage and the user's UI multiplier): every plate's text and bar grow
   * or shrink about its projected point from the next `update`. Call it on a change only.
   */
  const setZoom = (value: number) => {
    zoom = value > 0 && Number.isFinite(value) ? value : 1;
  };

  return { dispose, remove, render, set, setVisible, setZoom, update, warm };
};
