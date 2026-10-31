// The name and health plate over each bot (T-109), drawn in the WebGPU canvas like the original's `GuiShapeNameHud`:
// the engine projects each named shape's eye, one metre-ish above it, to a screen pixel and draws the name, a bar and
// nothing else. Here each plate is one textured quad placed in clip space from whole device pixels: its texels land one
// to one on device pixels with nearest filtering, at the pixel the original truncates to (`nameplate-rules.ts`), so the
// plate moves in whole pixels exactly as it did and its 1 px lines stay hard.
// Rules and evidence: `docs/research/nameplate-hud.md`; the layered approach follows `world-labels.ts`.
import { materialColor, positionGeometry, uniform, vec4 } from 'three/tsl';
import {
  type Camera,
  CanvasTexture,
  Mesh,
  MeshBasicNodeMaterial,
  NearestFilter,
  type Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  Vector4
} from 'three/webgpu';

import {
  DAMAGE_RECT,
  glyphLayout,
  GUI_FONT,
  healthBar,
  plateAnchorPixel,
  plateVisibility,
  SHAPE_NAME_HUD,
  teamTextRgb,
  textOrigin,
  WORLD_1_VISIBLE_DISTANCE
} from './nameplate-rules.ts';

/**
 * The canvas face the plate text is drawn with: the profile's `Arial` (`script:base/client/ui/defaultProfiles.cs:17`);
 * its glyph size and advances come from the original's bitmap font (`GUI_FONT`, `nameplate-rules.ts`). The stack falls
 * back to the metric-compatible faces other platforms ship.
 */
const FONT_FAMILY = 'Arial, "Liberation Sans", Helvetica, sans-serif';

/** The drop shadow's reach: the black copy sits one pixel right and down of the colour text (`bin:0x4e5660`). */
const SHADOW = 1;

/** Margin around the drawing so antialiased edges are not clipped. */
const MARGIN = 3;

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

/**
 * Rasterises one plate in GUI pixels (one texel per device pixel, whatever the window size: the original's GUI is not
 * scaled, `DAMAGE_RECT`): text with its shadow above, the bar below, the projected point at `(pointX, pointY)`.
 */
const drawPlate = (input: PlateInput) => {
  const canvas = document.createElement('canvas');
  const font = `${String(GUI_FONT.emPx)}px ${FONT_FAMILY}`;
  const layout = glyphLayout(input.text);
  const origin = textOrigin(layout.width);
  const above = GUI_FONT.height + 1 + MARGIN;
  const halfWidth =
    Math.max(
      Math.ceil(layout.width / 2) + SHADOW,
      Math.ceil(DAMAGE_RECT.width / 2)
    ) + MARGIN;
  const width = halfWidth * 2;
  const height = above + DAMAGE_RECT.height + MARGIN;

  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext('2d');

  if (context === null) {
    throw new Error('2D canvas is unavailable');
  }

  // Resizing a canvas resets its context state, so the font is set again.
  context.font = font;
  context.textBaseline = 'alphabetic';

  const pointX = halfWidth;
  const pointY = above;
  const glyphs = Array.from(input.text);
  const [red, green, blue] = teamTextRgb(input.team);

  /** Draws the string with its top-left at `(left, top)`, each glyph on its whole-pixel advance. */
  const drawText = (left: number, top: number) => {
    glyphs.forEach((glyph, index) => {
      context.fillText(
        glyph,
        pointX + left + (layout.xs[index] ?? 0),
        pointY + top + GUI_FONT.baseline
      );
    });
  };

  // `bin:0x4e5660`: the black copy at the text's own position, then the colour copy one pixel up and left.
  context.fillStyle = '#000000';
  drawText(origin.shadow.x, origin.shadow.y);
  context.fillStyle = `rgb(${String(red)} ${String(green)} ${String(blue)})`;
  drawText(origin.colour.x, origin.colour.y);

  // `bin:0x4e5410`: the outline in `damageFrameColor`, then the fill in `damageFillColor` one pixel inside.
  const bar = healthBar(DAMAGE_RECT, input.health);
  const [frameR, frameG, frameB] = SHAPE_NAME_HUD.frameRgb;
  const [fillR, fillG, fillB] = SHAPE_NAME_HUD.fillRgb;

  context.fillStyle = `rgb(${String(frameR)} ${String(frameG)} ${String(frameB)})`;
  context.fillRect(pointX + bar.frame.x, pointY, bar.frame.width, 1);
  context.fillRect(
    pointX + bar.frame.x,
    pointY + bar.frame.height - 1,
    bar.frame.width,
    1
  );
  context.fillRect(pointX + bar.frame.x, pointY, 1, bar.frame.height);
  context.fillRect(
    pointX + bar.frame.x + bar.frame.width - 1,
    pointY,
    1,
    bar.frame.height
  );

  if (bar.fill !== null) {
    context.fillStyle = `rgb(${String(fillR)} ${String(fillG)} ${String(fillB)})`;
    context.fillRect(
      pointX + bar.fill.x,
      pointY + bar.fill.y,
      bar.fill.width,
      bar.fill.height
    );
  }

  const texture = new CanvasTexture(canvas);

  texture.colorSpace = SRGBColorSpace;
  texture.generateMipmaps = false;
  // Texels land one to one on device pixels, and `dglDrawRect` draws hard 1 px lines: never blend neighbours.
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;

  return { height, pointX, pointY, texture, width };
};

/** The cache key of a drawing: everything `drawPlate` reads. */
const keyOf = (input: PlateInput) =>
  `${input.text}|${String(input.team)}|${String(Math.round(Math.min(1, Math.max(0, input.health)) * 1024))}`;

/** Whether the object and every ancestor is visible, so a hidden bot hides its plate. */
const shown = (object: Object3D) => {
  for (let node: null | Object3D = object; node !== null; node = node.parent) {
    if (!node.visible) {
      return false;
    }
  }

  return true;
};

/** Converts a scene position (y up) to Torque's (z up) into `out`. */
const toTorque = (
  point: Vector3,
  out: [number, number, number]
): [number, number, number] => {
  out[0] = point.x;
  out[1] = -point.z;
  out[2] = point.y;

  return out;
};

/** Creates the plate layer for one scene. */
export const createNameplates = (occluded?: Occlusion) => {
  const plates = new Map<
    string,
    {
      drawn: ReturnType<typeof drawPlate>;
      eye: null | Object3D;
      input: PlateInput;
      key: string;
      mesh: Mesh<PlaneGeometry, MeshBasicNodeMaterial>;
      rect: Vector4;
    }
  >();
  let visible = true;
  // One unit quad serves every plate; the vertex stage places it, so the quad has no world position of its own.
  const quad = new PlaneGeometry(1, 1);
  const screen = uniform(new Vector2(1, 1));

  // Scratch values for the per-frame work: nothing is allocated in `update`.
  const eyeWorld = new Vector3();
  const raised = new Vector3();
  const toEye = new Vector3();
  const forward = new Vector3();
  const cameraWorld = new Vector3();
  const projected = new Vector3();
  const from: [number, number, number] = [0, 0, 0];
  const to: [number, number, number] = [0, 0, 0];

  /** Adds or updates the plate of `id`; the drawing is redone only when what it shows changed. */
  const set = (id: string, input: PlateInput) => {
    const existing = plates.get(id);
    const key = keyOf(input);

    if (existing?.key === key) {
      existing.input = input;

      return;
    }

    const drawn = drawPlate(input);

    if (existing === undefined) {
      // The quad's corners go straight to clip space from whole device pixels (`rect`: left, top, width, height), so the
      // 3D camera's float precision cannot move the plate across a pixel boundary.
      const rect = new Vector4();
      const rectNode = uniform(rect);
      const material = new MeshBasicNodeMaterial({
        depthTest: false,
        depthWrite: false,
        map: drawn.texture,
        transparent: true
      });

      material.colorNode = materialColor;
      material.vertexNode = vec4(
        rectNode.x
          .add(positionGeometry.x.add(0.5).mul(rectNode.z))
          .div(screen.x)
          .mul(2)
          .sub(1),
        rectNode.y
          .add(positionGeometry.y.negate().add(0.5).mul(rectNode.w))
          .div(screen.y)
          .mul(-2)
          .add(1),
        0,
        1
      );

      const mesh = new Mesh(quad, material);

      mesh.renderOrder = 1000;
      mesh.frustumCulled = false;
      mesh.visible = false;
      // The plate belongs to the scene root, not to the bot it follows. The scene's fog stays on the material (every
      // world material carries it, `e2e/materials.ts`), and `update` parks the quad at the camera so the fog has no
      // distance to act on: `HYPOTHESIS`: the original's GUI is drawn after the fogged 3D pass, unfogged.
      input.anchor.parent?.add(mesh);
      plates.set(id, {
        drawn,
        eye: input.anchor.getObjectByName('Eye') ?? null,
        input,
        key,
        mesh,
        rect
      });

      return;
    }

    existing.drawn.texture.dispose();
    existing.drawn = drawn;
    existing.input = input;
    existing.key = key;
    existing.mesh.material.map = drawn.texture;
    existing.mesh.material.needsUpdate = true;
  };

  /** Removes a plate and frees its texture. */
  const remove = (id: string) => {
    const plate = plates.get(id);

    if (plate === undefined) {
      return;
    }

    plate.mesh.removeFromParent();
    plate.mesh.material.dispose();
    plate.drawn.texture.dispose();
    plates.delete(id);
  };

  /** Shows or hides every plate (the HUD's label toggle). */
  const setVisible = (next: boolean) => {
    visible = next;
  };

  /**
   * Places each plate for this frame and decides its opacity, with the rules of `GuiShapeNameHud::onRender`
   * (`bin:0x4e61f0`, `bin:0x4e5ae0`). Per-frame work: it writes into the quads and scratch vectors in place.
   */
  const update = (
    camera: Camera,
    viewportWidth: number,
    viewportHeight: number
  ) => {
    if (!(camera instanceof PerspectiveCamera)) {
      return;
    }

    camera.updateMatrixWorld();
    camera.getWorldPosition(cameraWorld);
    camera.getWorldDirection(forward);

    const horizontalFov =
      (2 *
        Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) *
        180) /
      Math.PI;
    screen.value.set(viewportWidth, viewportHeight);

    for (const plate of plates.values()) {
      const { mesh } = plate;

      mesh.visible = false;

      if (!visible || !shown(plate.input.anchor)) {
        continue;
      }

      const eye = plate.eye ?? plate.input.anchor;

      eye.updateWorldMatrix(true, false);
      eye.getWorldPosition(eyeWorld);
      toEye.copy(eyeWorld).sub(cameraWorld);

      const distance = toEye.length();

      if (distance === 0) {
        continue;
      }

      const dot = toEye.dot(forward) / distance;
      const blocked =
        occluded?.(toTorque(cameraWorld, from), toTorque(eyeWorld, to)) ??
        false;
      const opacity =
        plateVisibility({
          distance,
          dot,
          horizontalFovDegrees: horizontalFov,
          occluded: blocked,
          visibleDistance: WORLD_1_VISIBLE_DISTANCE
        }) * plate.input.opacity;

      if (opacity <= 0) {
        continue;
      }

      // `shapePos.z += verticalOffset`, then project (`bin:0x4e5b8e`, `GuiTSCtrl::project`).
      raised.copy(eyeWorld);
      raised.y += SHAPE_NAME_HUD.verticalOffset;
      projected.copy(raised).project(camera);

      if (projected.z < -1 || projected.z > 1) {
        continue;
      }

      const pixel = plateAnchorPixel(
        projected.x,
        projected.y,
        viewportWidth,
        viewportHeight
      );
      const { drawn } = plate;

      // The drawing's point `(pointX, pointY)` lands on the truncated pixel, as the original's does (`bin:0x4e5d1e`).
      plate.rect.set(
        pixel.x - drawn.pointX,
        pixel.y - drawn.pointY,
        drawn.width,
        drawn.height
      );
      mesh.position.copy(cameraWorld);
      mesh.material.opacity = opacity;
      mesh.visible = true;
    }
  };

  /** Frees every plate. */
  const dispose = () => {
    for (const id of [...plates.keys()]) {
      remove(id);
    }

    quad.dispose();
  };

  return { dispose, remove, set, setVisible, update };
};
