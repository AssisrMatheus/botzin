// The name and health plate over each bot (T-109), drawn in the WebGPU canvas like the original's `GuiShapeNameHud`:
// the engine projects each named shape's eye, one metre-ish above it, to a screen pixel and draws the name, a bar and
// nothing else. The glyph quads and bar are placed in clip space at the authored pixel the original truncates to
// (`nameplate-rules.ts`), drawn at the Classic frame's scale (`plateScale`, ADR 0023): nearest filtering at scale 1,
// bilinear above it, as the original's window stretches its 800x600 frame.
// The text is blended in display space, as the original's GL blend does on its 8-bit framebuffer (`bin:0x463580`,
// `docs/research/gft-fonts.md`): every glyph quad is drawn once into a premultiplied overlay, then one full-screen quad
// composites the overlay over the encoded frame (`render`). Sequential source-over blends compose into one, so this is
// the same result as blending each glyph into the frame in order, with no framebuffer copy (T-115, re-architect).
// Rules and evidence: `docs/research/nameplate-hud.md`; the layered approach follows `world-labels.ts`.
import {
  attribute,
  materialColor,
  mix,
  positionGeometry,
  screenUV,
  texture,
  uniform,
  uv,
  vec3,
  vec4
} from 'three/tsl';
import {
  BufferGeometry,
  type Camera,
  Color,
  ColorManagement,
  CustomBlending,
  DataTexture,
  Float32BufferAttribute,
  HalfFloatType,
  LinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  NearestFilter,
  NoToneMapping,
  type Object3D,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  QuadMesh,
  RenderTarget,
  Scene,
  SRGBColorSpace,
  type Texture,
  Vector2,
  Vector3,
  Vector4,
  type WebGPURenderer,
  ZeroFactor
} from 'three/webgpu';

import { glyphLayout, glyphOf, type GuiFont } from './gui-font.ts';
import {
  DAMAGE_RECT,
  healthBar,
  plateAnchorScaled,
  plateScale,
  plateVisibility,
  SHAPE_NAME_HUD,
  teamTextRgb,
  textOrigin,
  WORLD_1_VISIBLE_DISTANCE
} from './nameplate-rules.ts';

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
 * Rasterises one plate in GUI pixels (one texel per authored 800x600 pixel; `update` scales the quad by `plateScale`,
 * ADR 0023, as the original's window scales its frame): text with its shadow above, the bar below, the projected point at `(pointX, pointY)`.
 */
const drawPlate = (font: GuiFont, input: PlateInput, reuse?: DataTexture) => {
  const { height: fontHeight } = font.metrics;
  const layout = glyphLayout(font.metrics, input.text);
  const above = fontHeight + 1 + MARGIN;
  const halfWidth =
    Math.max(
      Math.ceil(layout.width / 2) + SHADOW,
      Math.ceil(DAMAGE_RECT.width / 2)
    ) + MARGIN;
  const width = halfWidth * 2;
  const height = above + DAMAGE_RECT.height + MARGIN;
  // The bar is solid integer rectangles, so the pixels are written straight into a texture's own bytes. A 2D canvas
  // source made `copyExternalImageToTexture` read the canvas back from the GPU, a 170-340 ms stall on every health
  // change and the first plate (T-158). Rows are written bottom first: the canvas path flipped them on upload.
  const reusable =
    reuse?.image.width === width && reuse.image.height === height
      ? reuse
      : undefined;
  const bytes =
    reusable === undefined
      ? new Uint8Array(width * height * 4)
      : (reusable.image.data as Uint8Array);

  bytes.fill(0);

  /** Fills one opaque rectangle given in canvas coordinates (top row first). */
  const fillRect = (
    left: number,
    top: number,
    rectWidth: number,
    rectHeight: number,
    [red, green, blue]: readonly [number, number, number]
  ) => {
    for (let y = top; y < top + rectHeight; y += 1) {
      const row = (height - 1 - y) * width;

      for (let x = left; x < left + rectWidth; x += 1) {
        const at = (row + x) * 4;

        bytes[at] = red;
        bytes[at + 1] = green;
        bytes[at + 2] = blue;
        bytes[at + 3] = 255;
      }
    }
  };

  const pointX = halfWidth;
  const pointY = above;
  // `bin:0x4e5410`: the outline in `damageFrameColor`, then the fill in `damageFillColor` one pixel inside.
  const bar = healthBar(DAMAGE_RECT, input.health);
  const frame = SHAPE_NAME_HUD.frameRgb;

  fillRect(pointX + bar.frame.x, pointY, bar.frame.width, 1, frame);
  fillRect(
    pointX + bar.frame.x,
    pointY + bar.frame.height - 1,
    bar.frame.width,
    1,
    frame
  );
  fillRect(pointX + bar.frame.x, pointY, 1, bar.frame.height, frame);
  fillRect(
    pointX + bar.frame.x + bar.frame.width - 1,
    pointY,
    1,
    bar.frame.height,
    frame
  );

  if (bar.fill !== null) {
    fillRect(
      pointX + bar.fill.x,
      pointY + bar.fill.y,
      bar.fill.width,
      bar.fill.height,
      SHAPE_NAME_HUD.fillRgb
    );
  }

  if (reusable !== undefined) {
    reusable.needsUpdate = true;

    return { height, pointX, pointY, texture: reusable, width };
  }

  const texture = new DataTexture(bytes, width, height);

  texture.colorSpace = SRGBColorSpace;
  texture.generateMipmaps = false;
  // Texels land one to one on device pixels, and `dglDrawRect` draws hard 1 px lines: never blend neighbours.
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.needsUpdate = true;

  return { height, pointX, pointY, texture, width };
};

/**
 * Builds one plate's text as a single geometry, in the original's draw order (`bin:0x4e5660`): every glyph of the black
 * copy, then every glyph of the colour copy one pixel up and left. The `shade` attribute is 0 for the black copy and 1
 * for the colour. One draw keeps that order, because WebGPU blends the primitives of a draw in submission order, so
 * overlapping glyphs need no extra batch.
 */
export const glyphGeometry = (
  font: GuiFont,
  text: string,
  pointX: number,
  pointY: number
) => {
  const positions: number[] = [];
  const uvs: number[] = [];
  const shades: number[] = [];
  const indices: number[] = [];
  const layout = glyphLayout(font.metrics, text);
  const origin = textOrigin(layout.width, font.metrics.height).colour;
  const characters = Array.from(text);

  for (const shade of [0, 1]) {
    // `textOrigin`: the black copy is one pixel right and down of the colour copy.
    const offset = shade === 0 ? SHADOW : 0;

    for (const [index, character] of characters.entries()) {
      const glyph = glyphOf(font.metrics, character.codePointAt(0) ?? 0);

      if (
        glyph === undefined ||
        glyph.sheet < 0 ||
        glyph.width === 0 ||
        glyph.height === 0
      )
        continue;

      const left =
        pointX + origin.x + (layout.xs[index] ?? 0) + glyph.xOrigin + offset;
      const top =
        pointY + origin.y + font.metrics.baseline - glyph.yOrigin + offset;
      const right = left + glyph.width;
      const bottom = top + glyph.height;
      const u0 = glyph.x / font.width;
      const u1 = (glyph.x + glyph.width) / font.width;
      const v0 = 1 - glyph.y / font.height;
      const v1 = 1 - (glyph.y + glyph.height) / font.height;
      const base = positions.length / 3;

      positions.push(
        left,
        top,
        0,
        left,
        bottom,
        0,
        right,
        top,
        0,
        right,
        bottom,
        0
      );
      uvs.push(u0, v0, u0, v1, u1, v0, u1, v1);
      shades.push(shade, shade, shade, shade);
      indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    }
  }

  const geometry = new BufferGeometry();

  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('shade', new Float32BufferAttribute(shades, 1));
  geometry.setIndex(indices);

  return geometry;
};

/** The health a drawing shows, in 1/1024 steps: with the text and the team, everything `drawPlate` reads. */
const healthStep = (input: PlateInput) =>
  Math.round(Math.min(1, Math.max(0, input.health)) * 1024);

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

/** Creates the plate layer for one scene. The caller owns `font` and disposes it after the layer (plates only borrow it). */
export const createNameplates = (
  font: GuiFont,
  occluded?: Occlusion,
  /** The map's `Sky.visibleDistance` (`GuiShapeNameHud::onRender` reads the scene graph's, `bin:0x4e61f0`). */
  visibleDistance = WORLD_1_VISIBLE_DISTANCE
) => {
  const plates = new Map<
    string,
    {
      drawn: ReturnType<typeof drawPlate>;
      eye: null | Object3D;
      glyphs: ReturnType<typeof makeGlyphs>;
      input: PlateInput;
      /** `healthStep` of the drawing, which with its input's text and team keys the cache. */
      key: number;
      mesh: Mesh<PlaneGeometry, MeshBasicNodeMaterial>;
      order: number;
      rect: Vector4;
      /** The team and text drawn: kept here because a caller may refill one input object in place (T-158). */
      team: null | number;
      text: string;
    }
  >();
  let visible = true;
  let nextOrder = 1000;
  // Whether `update` placed any text this frame; `render` does nothing when it did not.
  let textShown = false;
  // One unit quad serves every plate; the vertex stage places it, so the quad has no world position of its own.
  const quad = new PlaneGeometry(1, 1);
  const screen = uniform(new Vector2(1, 1));
  // Device pixels per authored GUI pixel (`plateScale`, ADR 0023): the plates are drawn at the 800x600 frame's size and
  // scaled with it. Texels are GUI pixels, so a plate's quad is `texels x scale` device pixels.
  const guiScale = uniform(1);
  // Whether the textures are filtered smooth: the original's frame stretch is bilinear, nearest at scale 1 (ADR 0023 Decision 3).
  let smooth = false;

  /** Sets one texture's filter for the frame's scale; a change takes effect once the texture is re-uploaded. */
  const filterTexture = (target: Texture) => {
    const filter = smooth ? LinearFilter : NearestFilter;

    if (target.magFilter !== filter) {
      target.magFilter = filter;
      target.minFilter = filter;
      target.needsUpdate = true;
    }
  };

  // The text overlay: the glyph quads of every plate, premultiplied, in display values. The vertex stages place the
  // quads in clip space, so the camera is only there for `render`.
  const overlayScene = new Scene();
  const overlayCamera = new OrthographicCamera();
  const overlay = new RenderTarget(1, 1, {
    depthBuffer: false,
    generateMipmaps: false,
    magFilter: NearestFilter,
    minFilter: NearestFilter,
    type: HalfFloatType
  });
  // Source-over of the premultiplied overlay on the encoded frame, which keeps its own alpha.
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

  // The union of this frame's plate rectangles, in device pixels (left, top, width, height): the composite covers
  // only it, so a frame shades the text's few hundred pixels, not the whole screen.
  const textBox = uniform(new Vector4());

  // The quad's big triangle (-1..3) puts its -1..1 square on the box; the part outside reads a clear overlay.
  compositeMaterial.vertexNode = vec4(
    textBox.x
      .add(positionGeometry.x.mul(0.5).add(0.5).mul(textBox.z))
      .div(screen.x)
      .mul(2)
      .sub(1),
    textBox.y
      .add(positionGeometry.y.negate().mul(0.5).add(0.5).mul(textBox.w))
      .div(screen.y)
      .mul(-2)
      .add(1),
    0,
    1
  );
  compositeMaterial.fragmentNode = texture(overlay.texture, screenUV);

  const composite = new QuadMesh(compositeMaterial);
  // Scratch state for `render`: nothing is allocated per frame.
  const clearColour = new Color();
  const targetSize = new Vector2();
  // Scratch state for `update`: the visibility test refilled per plate (T-158).
  const test = {
    distance: 0,
    dot: 0,
    horizontalFovDegrees: 0,
    occluded: false,
    visibleDistance
  };

  /** Builds the text mesh of one plate: both copies in one draw, written premultiplied into the overlay. */
  const makeGlyphs = (
    input: PlateInput,
    drawn: ReturnType<typeof drawPlate>,
    rect: Vector4,
    order: number
  ) => {
    const geometry = glyphGeometry(
      font,
      input.text,
      drawn.pointX,
      drawn.pointY
    );
    const rectNode = uniform(rect);
    const opacity = uniform(1);
    const [red, green, blue] = teamTextRgb(input.team);
    const material = new MeshBasicNodeMaterial({
      blendDst: OneMinusSrcAlphaFactor,
      blendDstAlpha: OneMinusSrcAlphaFactor,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendSrcAlpha: OneFactor,
      depthTest: false,
      depthWrite: false,
      transparent: true
    });

    material.colorNode = materialColor;
    material.vertexNode = vec4(
      rectNode.x
        .add(positionGeometry.x.mul(guiScale))
        .div(screen.x)
        .mul(2)
        .sub(1),
      rectNode.y
        .add(positionGeometry.y.mul(guiScale))
        .div(screen.y)
        .mul(-2)
        .add(1),
      0,
      1
    );

    // `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` with the sheet's grey as alpha (`bin:0x463580`), in display values: the
    // colour is the profile's 8-bit `fontColors` entry as written, black for the shadow copy.
    const coverage = texture(font.texture, uv()).a.mul(opacity);
    const colour = mix(
      vec3(0, 0, 0),
      vec3(red / 255, green / 255, blue / 255),
      attribute('shade', 'float')
    );

    material.fragmentNode = vec4(colour.mul(coverage), coverage);

    const mesh = new Mesh(geometry, material);

    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = order;
    overlayScene.add(mesh);

    return { geometry, material, mesh, opacity };
  };

  /** Releases the mesh, material and geometry of one plate's text. */
  const disposeGlyphs = (glyphs: ReturnType<typeof makeGlyphs>) => {
    glyphs.mesh.removeFromParent();
    glyphs.material.dispose();
    glyphs.geometry.dispose();
  };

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

    const drawn = drawPlate(font, input, existing?.drawn.texture);

    filterTexture(drawn.texture);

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
      const order = nextOrder;
      nextOrder += 3;
      const glyphs = makeGlyphs(input, drawn, rect, order);

      mesh.renderOrder = order + 2;
      mesh.frustumCulled = false;
      mesh.visible = false;
      // The plate belongs to the scene root, not to the bot it follows. The scene's fog stays on the material (every
      // world material carries it, `e2e/materials.ts`), and `update` parks the quad at the camera so the fog has no
      // distance to act on: `HYPOTHESIS`: the original's GUI is drawn after the fogged 3D pass, unfogged.
      input.anchor.parent?.add(mesh);
      plates.set(id, {
        drawn,
        eye: input.anchor.getObjectByName('Eye') ?? null,
        glyphs,
        input,
        key,
        mesh,
        order,
        rect,
        team: input.team,
        text: input.text
      });

      return;
    }

    // A health change redraws the bar into the same texture and keeps the text; only another name or team rebuilds it.
    if (existing.text !== input.text || existing.team !== input.team) {
      disposeGlyphs(existing.glyphs);
      existing.glyphs = makeGlyphs(input, drawn, existing.rect, existing.order);
    }

    if (drawn.texture !== existing.drawn.texture) {
      existing.drawn.texture.dispose();
      existing.mesh.material.map = drawn.texture;
      existing.mesh.material.needsUpdate = true;
    }

    existing.drawn = drawn;
    existing.input = input;
    existing.key = key;
    existing.team = input.team;
    existing.text = input.text;
  };

  /** Removes a plate and frees its texture. */
  const remove = (id: string) => {
    const plate = plates.get(id);

    if (plate === undefined) {
      return;
    }

    disposeGlyphs(plate.glyphs);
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
    textShown = false;

    const scale = plateScale(viewportWidth, viewportHeight);
    const wantSmooth = Math.abs(scale - 1) > 1e-6;

    guiScale.value = scale;

    if (wantSmooth !== smooth) {
      smooth = wantSmooth;
      filterTexture(font.texture);

      for (const plate of plates.values()) {
        filterTexture(plate.drawn.texture);
      }
    }

    let left = Number.POSITIVE_INFINITY;
    let top = Number.POSITIVE_INFINITY;
    let right = Number.NEGATIVE_INFINITY;
    let bottom = Number.NEGATIVE_INFINITY;

    for (const plate of plates.values()) {
      const { mesh } = plate;

      mesh.visible = false;
      plate.glyphs.mesh.visible = false;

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
      test.distance = distance;
      test.dot = dot;
      test.horizontalFovDegrees = horizontalFov;
      test.occluded = blocked;
      const opacity = plateVisibility(test) * plate.input.opacity;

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

      const pixel = plateAnchorScaled(
        projected.x,
        projected.y,
        viewportWidth,
        viewportHeight
      );
      const { drawn } = plate;

      // The drawing's point `(pointX, pointY)` lands on the truncated pixel, as the original's does (`bin:0x4e5d1e`).
      plate.rect.set(
        pixel.x - drawn.pointX * scale,
        pixel.y - drawn.pointY * scale,
        drawn.width * scale,
        drawn.height * scale
      );
      mesh.position.copy(cameraWorld);
      mesh.material.opacity = opacity;
      plate.glyphs.opacity.value = opacity;
      plate.glyphs.mesh.visible = true;
      mesh.visible = true;
      textShown = true;
      left = Math.min(left, plate.rect.x);
      top = Math.min(top, plate.rect.y);
      right = Math.max(right, plate.rect.x + plate.rect.z);
      bottom = Math.max(bottom, plate.rect.y + plate.rect.w);
    }

    if (textShown) {
      textBox.value.set(left, top, right - left, bottom - top);
    }
  };

  /**
   * Draws the text over the frame just rendered into the current target (the canvas, or a readback target): the
   * glyph quads into the overlay, then the overlay over the frame. Call it after the pipeline's `render`, with the same
   * render target set; it costs nothing on a frame with no text.
   */
  const render = (renderer: WebGPURenderer) => {
    if (!textShown) {
      return;
    }

    const destination = renderer.getRenderTarget();

    if (destination === null) {
      renderer.getDrawingBufferSize(targetSize);
    } else {
      targetSize.set(destination.width, destination.height);
    }

    overlay.setSize(targetSize.x, targetSize.y);

    const autoClear = renderer.autoClear;
    const clearAlpha = renderer.getClearAlpha();
    const toneMapping = renderer.toneMapping;
    const outputColorSpace = renderer.outputColorSpace;

    renderer.getClearColor(clearColour);
    renderer.setClearColor(0x00_00_00, 0);
    renderer.autoClear = true;
    renderer.setRenderTarget(overlay);
    renderer.render(overlayScene, overlayCamera);
    renderer.setRenderTarget(destination);
    // As `RenderPipeline.render` does (r186): no tone mapping and the working colour space, so the composite draws
    // straight into the canvas, which already holds display values, without the renderer's framebuffer target.
    renderer.autoClear = false;
    renderer.toneMapping = NoToneMapping;
    renderer.outputColorSpace = ColorManagement.workingColorSpace;
    // `render` on the quad itself, not `QuadMesh.render`, which would swap in its full-screen vertex stage; the quad
    // still draws as a full-screen pass (r186 `Renderer`: `fullscreenPass`, no MSAA), straight into the target.
    renderer.render(composite, overlayCamera);
    renderer.outputColorSpace = outputColorSpace;
    renderer.toneMapping = toneMapping;
    renderer.autoClear = autoClear;
    renderer.setClearColor(clearColour, clearAlpha);
  };

  /**
   * Draws the first plate's text once, fully transparent and one pixel big, over the frame just rendered, so the glyph and
   * composite pipelines are built in the warm-up and not when a plate first shows (a bot fades in at the turn's start,
   * seconds into the match; T-158). A match without a plate draws nothing.
   */
  const warm = (renderer: WebGPURenderer) => {
    const first = plates.values().next().value;

    if (first === undefined) {
      return;
    }

    first.glyphs.opacity.value = 0;
    first.glyphs.mesh.visible = true;
    first.rect.set(0, 0, 1, 1);
    textBox.value.set(0, 0, 1, 1);
    textShown = true;

    try {
      render(renderer);
    } finally {
      textShown = false;
      first.glyphs.mesh.visible = false;
    }
  };

  /** Frees every plate and the overlay. */
  const dispose = () => {
    for (const id of [...plates.keys()]) {
      remove(id);
    }

    quad.dispose();
    overlay.dispose();
    compositeMaterial.dispose();
    nextOrder = 1000;
    textShown = false;
  };

  return { dispose, remove, render, set, setVisible, update, warm };
};
