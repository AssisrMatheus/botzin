// The name and health plate over each bot (T-109, T-341), drawn in the WebGPU canvas like the original's `GuiShapeNameHud`:
// a named shape's eye, 0.6 above it, is projected to a screen pixel, and the name, a bar and nothing else are drawn there.
// The look is the original's (`docs/research/nameplate-hud.md`): which plates show (range, view cone, line of sight, the
// opacity ramp), the pixel the point is cut to, the Classic frame's scale (`plateScale`, ADR 0023: nearest filtering at
// scale 1, bilinear above it), the black drop shadow and the team colour, text blended in display space.
// T-341: the projection runs on the GPU. The CPU writes one `vec4` per plate each frame (the eye's world position and the
// plate's own opacity, 0 when the bot is hidden, out of range or behind terrain: the terrain march stays on the CPU) and
// nothing else: the vertex stage works out the distance cut, the view cone, the fade, the projection, the cut to a whole
// authored pixel and the quad corners (authored pixels times the scale after the cut). Two batches draw every plate: one
// mesh of bar quads over an atlas of bar drawings in the scene, one mesh of glyph quads into a premultiplied overlay, which
// one full-screen quad composites over the encoded frame (the original's GL blend on its 8-bit framebuffer, `bin:0x463580`,
// `docs/research/gft-fonts.md`). Text is laid out only when a plate is added, removed or renamed; a health change rewrites
// that plate's rows of the atlas. `world-labels.ts` is the other layered overlay.
import {
  attribute,
  clamp,
  dot,
  float,
  floor,
  length,
  materialColor,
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
  Color,
  CustomBlending,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  HalfFloatType,
  LinearFilter,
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
  SRGBColorSpace,
  type Texture,
  Vector2,
  Vector3,
  Vector4,
  type WebGPURenderer
} from 'three/webgpu';

import type { OverlayLayer } from '../../../render-kit/stack/overlay-layers.ts';
import type { GuiFont } from './gui-font.ts';

import { markScreenAnchored } from '../../../render-kit/stack/features/hud-velocity.ts';
import { scalarUniform } from '../../../render-kit/stack/scalar-uniform.ts';
import { cameraViewInverse } from '../../../renderer/camera-view.ts';
import { createSqrtSlots, sqrtSlot } from '../../../renderer/sqrt-slot.ts';
import { glyphLayout, glyphOf } from '../../../shell/hud/gui-font-metrics.ts';
import {
  CONE_SLACK,
  DAMAGE_RECT,
  healthBar,
  plateBoxOf,
  plateDrawScale,
  SHAPE_NAME_HUD,
  type StageSize,
  teamTextRgb,
  textOrigin,
  WORLD_1_VISIBLE_DISTANCE
} from './nameplate-rules.ts';

/** The drop shadow's reach: the black copy sits one pixel right and down of the colour text (`bin:0x4e5660`). */
const SHADOW = 1;

/** Margin around a bar drawing so its antialiased edges (bilinear above scale 1) are not clipped. */
const MARGIN = 3;

/** The most plates one layer draws: the bots of a match (T-341). A plate past it is not drawn. */
export const MAX_PLATES = 32;

/** The overlay's tracked inputs before the plates': the view and projection matrices, the camera, the screen and the box. */
const PLATE_INPUTS = 44;

/**
 * One bar drawing in the atlas is this wide, in authored pixels, whatever the plate's name: the quad of a plate covers the
 * part of it the old per-plate drawing covered (the text's width plus the margin, never more than the cell), so the corners
 * the rasteriser snaps are the same as one drawing per plate. A name wider than the cell is clipped there.
 */
const CELL_HALF = 64;
const CELL_WIDTH = CELL_HALF * 2;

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

/**
 * Writes one plate's bar into its cell of the atlas bytes: the outline in `damageFrameColor`, then the fill in
 * `damageFillColor` one pixel inside (`bin:0x4e5410`). The bar is solid integer rectangles, so the pixels are written
 * straight into the texture's own bytes (a 2D canvas source read the canvas back from the GPU, a 170-340 ms stall on every
 * health change, T-158). Rows are bottom first, as the texture is uploaded.
 */
const writeBar = (
  bytes: Uint8Array,
  slot: number,
  health: number,
  cell: { readonly height: number; readonly pointY: number }
) => {
  const first = slot * cell.height;

  // The cell's rows, all columns, cleared.
  bytes.fill(0, first * CELL_WIDTH * 4, (first + cell.height) * CELL_WIDTH * 4);

  /** Fills one opaque rectangle given in cell coordinates (top row first). */
  const fillRect = (
    left: number,
    top: number,
    rectWidth: number,
    rectHeight: number,
    rgb: readonly [number, number, number]
  ) => {
    for (let y = top; y < top + rectHeight; y += 1) {
      const row = first + (cell.height - 1 - y);

      for (let x = left; x < left + rectWidth; x += 1) {
        const at = (row * CELL_WIDTH + x) * 4;

        bytes[at] = rgb[0];
        bytes[at + 1] = rgb[1];
        bytes[at + 2] = rgb[2];
        bytes[at + 3] = 255;
      }
    }
  };

  const bar = healthBar(DAMAGE_RECT, health);
  const frame = SHAPE_NAME_HUD.frameRgb;

  fillRect(CELL_HALF + bar.frame.x, cell.pointY, bar.frame.width, 1, frame);
  fillRect(
    CELL_HALF + bar.frame.x,
    cell.pointY + bar.frame.height - 1,
    bar.frame.width,
    1,
    frame
  );
  fillRect(CELL_HALF + bar.frame.x, cell.pointY, 1, bar.frame.height, frame);
  fillRect(
    CELL_HALF + bar.frame.x + bar.frame.width - 1,
    cell.pointY,
    1,
    bar.frame.height,
    frame
  );

  if (bar.fill !== null) {
    fillRect(
      CELL_HALF + bar.fill.x,
      cell.pointY + bar.fill.y,
      bar.fill.width,
      bar.fill.height,
      SHAPE_NAME_HUD.fillRgb
    );
  }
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

/**
 * The bar quads of the plates (the entry at index `slot` owns cell `slot` of the atlas): each covers what the old per-plate
 * drawing covered, the text's width plus the margin on both sides (`2 * (max(ceil(width / 2) + shadow, ceil(bar / 2)) + margin)`)
 * by the text rows above the point, the bar and the margin below, with the matching part of the cell's texels.
 */
export const barBatchGeometry = (
  font: GuiFont,
  entries: readonly (undefined | { text: string })[],
  cell: { readonly height: number; readonly pointY: number }
) => {
  const buffers = emptyBuffers();

  for (const [slot, plate] of entries.entries()) {
    if (plate === undefined) {
      continue;
    }

    const layout = glyphLayout(font.metrics, plate.text);
    const half = Math.min(
      CELL_HALF,
      Math.max(
        Math.ceil(layout.width / 2) + SHADOW,
        Math.ceil(DAMAGE_RECT.width / 2)
      ) + MARGIN
    );
    const total = cell.height * entries.length;

    pushQuad(
      buffers,
      slot,
      [-half, -cell.pointY, half, cell.height - cell.pointY],
      [
        (CELL_HALF - half) / CELL_WIDTH,
        ((slot + 1) * cell.height) / total,
        (CELL_HALF + half) / CELL_WIDTH,
        (slot * cell.height) / total
      ],
      0,
      [1, 1, 1]
    );
  }

  return quadGeometry(buffers);
};

/**
 * Lays the plates' text out as one geometry, in the original's draw order (`bin:0x4e5660`): per plate (the entry at index
 * `slot`) every glyph of the black copy, then every glyph of the colour copy one pixel up and left. One draw keeps that
 * order, because WebGPU blends the primitives of a draw in submission order, so overlapping glyphs need no extra batch. The
 * quads' corners are offsets from the plate's projected point in authored pixels (the `offset` attribute). Runs on a change only.
 */
export const glyphBatchGeometry = (
  font: GuiFont,
  entries: readonly (undefined | { team: null | number; text: string })[]
) => {
  const buffers = emptyBuffers();

  for (const [slot, plate] of entries.entries()) {
    if (plate === undefined) {
      continue;
    }

    const layout = glyphLayout(font.metrics, plate.text);
    const origin = textOrigin(layout.width, font.metrics.height).colour;
    const [red, green, blue] = teamTextRgb(plate.team);
    const tint = [red / 255, green / 255, blue / 255] as const;
    const characters = Array.from(plate.text);

    for (const shade of [0, 1]) {
      // `textOrigin`: the black copy is one pixel right and down of the colour copy.
      const shift = shade === 0 ? SHADOW : 0;

      for (const [index, character] of characters.entries()) {
        const glyph = glyphOf(font.metrics, character.codePointAt(0) ?? 0);

        if (
          glyph === undefined ||
          glyph.sheet < 0 ||
          glyph.width === 0 ||
          glyph.height === 0
        )
          continue;

        const left = origin.x + (layout.xs[index] ?? 0) + glyph.xOrigin + shift;
        const top = origin.y + font.metrics.baseline - glyph.yOrigin + shift;

        pushQuad(
          buffers,
          slot,
          [left, top, left + glyph.width, top + glyph.height],
          [
            glyph.x / font.width,
            1 - glyph.y / font.height,
            (glyph.x + glyph.width) / font.width,
            1 - (glyph.y + glyph.height) / font.height
          ],
          shade,
          tint
        );
      }
    }
  }

  return quadGeometry(buffers);
};

/** Creates the plate layer for one scene. The caller owns `font` and disposes it after the layer (plates only borrow it). */
export const createNameplates = (
  font: GuiFont,
  occluded?: Occlusion,
  /** The map's `Sky.visibleDistance` (`GuiShapeNameHud::onRender` reads the scene graph's, `bin:0x4e61f0`). */
  visibleDistance = WORLD_1_VISIBLE_DISTANCE
) => {
  // Rows from a plate's top to the projected point: the text above it (`drawPlate` of T-109).
  const above = font.metrics.height + 1 + MARGIN;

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
  // The glyph quads of every plate, rebuilt when a plate is added, removed or renamed.
  let glyphsDirty = true;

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
  // Whether the textures are filtered smooth: the original's frame stretch is bilinear, nearest at scale 1 (ADR 0023 Decision 3).
  let smooth = false;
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

  /** Sets one texture's filter for the frame's scale; a change takes effect once the texture is re-uploaded. */
  const filterTexture = (target: Texture) => {
    const filter = smooth ? LinearFilter : NearestFilter;

    if (target.magFilter !== filter) {
      target.magFilter = filter;
      target.minFilter = filter;
      target.needsUpdate = true;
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

  // The bar drawings: one cell per slot, stacked. A cell holds the plate's whole old drawing, text rows included (blank), so the
  // bar sits at the same texel distances from the cell's edges as it did in a per-plate texture.
  const cell = {
    height: above + DAMAGE_RECT.height + MARGIN,
    pointY: above
  };
  const barBytes = new Uint8Array(CELL_WIDTH * cell.height * MAX_PLATES * 4);
  const atlas = new DataTexture(barBytes, CELL_WIDTH, cell.height * MAX_PLATES);

  atlas.colorSpace = SRGBColorSpace;
  atlas.generateMipmaps = false;
  // Texels land one to one on device pixels at scale 1, and `dglDrawRect` draws hard 1 px lines: never blend neighbours.
  atlas.magFilter = NearestFilter;
  atlas.minFilter = NearestFilter;
  atlas.needsUpdate = true;

  // The default `materialColor` (the atlas as `map`) and the opacity through `opacityNode`, so the scene's material audit
  // (`e2e/materials.ts`) sees an ordinary fogged world material, as it did the old per-plate quads.
  const barMaterial = new MeshBasicNodeMaterial({
    depthTest: false,
    depthWrite: false,
    map: atlas,
    side: DoubleSide,
    transparent: true
  });

  barMaterial.vertexNode = vertexNode;
  barMaterial.colorNode = materialColor;
  barMaterial.opacityNode = opacity;
  // Screen-anchored: no motion in the velocity attachment, so motion blur leaves the bars sharp (T-457).
  markScreenAnchored(barMaterial);

  /**
   * A bar mesh over `geometry`. A new mesh takes the place of the old one when the plates change (never a new geometry on a
   * mesh already drawn: three.js keeps its render object on the geometry it first saw, which a replaced geometry disposes).
   */
  const makeBarMesh = (geometry: BufferGeometry) => {
    const mesh = new Mesh(geometry, barMaterial);

    // A restart's clear disposes the layer (`dispose`) and the layer is used again: the material is registered again with
    // every new bar mesh (a no-op while it is registered), so the velocity override never reaches a pass that cannot
    // hide it (T-466).
    markScreenAnchored(barMaterial);

    mesh.renderOrder = 1002;
    mesh.frustumCulled = false;
    // The mesh sits at the camera (`update` writes its matrix), so the scene's fog, which every world material carries
    // (`e2e/materials.ts`), has no distance to act on: `HYPOTHESIS`: the original's GUI is drawn after the fogged 3D pass, unfogged.
    mesh.matrixAutoUpdate = false;
    mesh.visible = false;

    return mesh;
  };
  let barMesh = makeBarMesh(quadGeometry(emptyBuffers()));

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
  // Hold the glyph's coverage at each texel centre and blend across a one-device-pixel band at its edges.
  // Below native size the range is zero, preserving the sheet's ordinary minification filter.
  const sheetSize = vec2(font.width, font.height);
  const sheetPixel = uv().mul(sheetSize);
  const sheetTexel = floor(sheetPixel);
  const sheetCentre = sheetPixel.sub(sheetTexel).sub(0.5);
  const sheetScale = max(box.w, 1);
  const sheetRange = float(0.5).sub(float(0.5).div(sheetScale));
  const sheetFraction = sheetCentre
    .sub(clamp(sheetCentre, sheetRange.negate(), sheetRange))
    .mul(sheetScale)
    .add(0.5);
  const sharpUv = sheetTexel.add(sheetFraction).div(sheetSize);
  const coverage = texture(font.texture, sharpUv).a.mul(opacity);

  glyphMaterial.vertexNode = vertexNode;
  glyphMaterial.fragmentNode = vec4(
    mix(
      vec3(0, 0, 0),
      attribute('tint', 'vec3'),
      attribute('shade', 'float')
    ).mul(coverage),
    coverage
  );

  /** A glyph mesh over `geometry` (a new one per layout, as {@link makeBarMesh}). */
  const makeGlyphMesh = (geometry: BufferGeometry) => {
    const mesh = new Mesh(geometry, glyphMaterial);

    mesh.frustumCulled = false;
    mesh.visible = false;

    return mesh;
  };
  let glyphMesh = makeGlyphMesh(new BufferGeometry());

  overlayScene.add(glyphMesh);

  /** Lays every plate's text out again (a plate was added, removed or renamed). */
  const rebuildGlyphs = () => {
    glyphsDirty = false;

    const parent = barMesh.parent;

    glyphMesh.removeFromParent();
    glyphMesh.geometry.dispose();
    glyphMesh = makeGlyphMesh(glyphBatchGeometry(font, bySlot));
    glyphMesh.visible = count > 0;
    overlayScene.add(glyphMesh);
    barMesh.removeFromParent();
    barMesh.geometry.dispose();
    barMesh = makeBarMesh(barBatchGeometry(font, bySlot, cell));
    parent?.add(barMesh);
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
      writeBar(barBytes, slot, input.health, cell);
      atlas.needsUpdate = true;
      glyphsDirty = true;

      return;
    }

    // A health change redraws the bar into its cell and keeps the text; only another name or team lays the text out again.
    if (existing.text !== input.text || existing.team !== input.team) {
      glyphsDirty = true;
    }

    if (existing.key !== key) {
      writeBar(barBytes, existing.slot, input.health, cell);
      atlas.needsUpdate = true;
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
    glyphsDirty = true;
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

    if (glyphsDirty) {
      rebuildGlyphs();
      overlayDirty = true;
    }

    textShown = false;
    barMesh.visible = count > 0;

    if (count === 0) {
      return;
    }

    // The bar mesh belongs to the scene root, not to the bots the plates follow. A match restart (`scene/reset`) takes it out
    // of the scene with everything else it clears, so it is put back whenever it has no parent (T-341, restart check).
    if (barMesh.parent === null) {
      for (const plate of bySlot) {
        if (plate?.input.anchor.parent) {
          plate.input.anchor.parent.add(barMesh);

          break;
        }
      }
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

    const wantSmooth = box.value.w > 1 + 1e-6 || box.value.w < 1 - 1e-6;

    if (wantSmooth !== smooth) {
      smooth = wantSmooth;
      filterTexture(font.texture);
      filterTexture(atlas);
    }

    // The bar mesh sits at the camera so the fog has no distance to act on.
    barMesh.matrix.elements[12] = n[0];
    barMesh.matrix.elements[13] = n[1];
    barMesh.matrix.elements[14] = n[2];
    barMesh.matrixWorldNeedsUpdate = true;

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

    if (glyphsDirty) {
      rebuildGlyphs();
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
    atlas.dispose();
    glyphMesh.removeFromParent();
    glyphMesh.geometry.dispose();
    glyphMaterial.dispose();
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
