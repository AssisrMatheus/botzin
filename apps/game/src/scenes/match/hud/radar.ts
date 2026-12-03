// The Classic HUD's radar (T-160): `GuiRadarCtrl::onRender` (`bin:0x560570`) draws, in the control's rectangle and in this
// order, the `base` bitmap (`radar_base.png`), the centre point and one point per ghosted bot, and the `compass` bitmap
// (`compass.png`) turned by the camera's heading at 0.7 alpha. The rules (what is drawn, where, in what colour) are in
// `shell/hud/radar-rule.ts` with their evidence; this file owns the GPU side: the two bitmaps (dev-only assets,
// spec: docs/specs/release/versions.md#static-release-staging), the instanced point pool and the pass that draws them over the frame after the nameplates, like
// the wind arrow (`wind-arrow.ts`). Nothing is allocated per frame.
import { attribute, clamp, length, texture, uv, vec4 } from 'three/tsl';
import {
  type BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  CustomBlending,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  NearestFilter,
  NoColorSpace,
  NoToneMapping,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  PlaneGeometry,
  RenderTarget,
  Scene,
  SrcAlphaFactor,
  type Texture,
  UnsignedByteType,
  Vector2,
  Vector4,
  type WebGPURenderer
} from 'three/webgpu';

import type { WorldTextures } from '../../../engine/textures/world-textures.ts';
import type { OverlayLayer } from '../../../render-kit/stack/overlay-layers.ts';

import { gameFileUrl } from '../../../engine/assets/game-files.ts';
import { onTexturePixelsReplaced } from '../../../engine/textures/live-textures.ts';
import {
  type ScalarNode,
  scalarUniform
} from '../../../render-kit/stack/scalar-uniform.ts';
import {
  botMarkerFrame,
  createMarkerOffset,
  createRadarFrame,
  RADAR_CENTRE_COLOUR,
  RADAR_TARGET_COLOUR,
  radarCentre,
  radarHeadingFrame,
  radarRect,
  radarTeamColour,
  targetMarkerFrame
} from '../../../shell/hud/radar-rule.ts';
import { radarParams } from './radar-params.ts';

/** The dev routes of the two bitmaps (`apps/game/astro.config.mjs` `HUD_IMAGE_URL`; local only). */
const BASE_ROUTE = gameFileUrl('reviewed-hud/radar_base.ktx2');
const COMPASS_ROUTE = gameFileUrl('reviewed-hud/compass.ktx2');

/** The most bots drawn at once (a match has far fewer ghosted bots; extra ones are dropped). */
const MAX_BOTS = 64;

/** The first slot of the bots in the radar's input signature: the slots before it hold the camera, levers and layout. */
const SIG_BOTS = 17;

/** What the radar reads of a bot: its kind, life, team, id and latest tick position (Torque `x, y, z`). */
export type RadarEntity = {
  readonly curr: { readonly position: readonly [number, number, number] };
  readonly id: number;
  readonly kind: string;
  readonly life: string;
  readonly team: null | number;
};

/** The straight-alpha blend `glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA)` (`HYPOTHESIS`: the GUI's blend state), into a transparent target, so the result is premultiplied. */
const BLEND = {
  blendDst: OneMinusSrcAlphaFactor,
  blendDstAlpha: OneMinusSrcAlphaFactor,
  blending: CustomBlending,
  blendSrc: SrcAlphaFactor,
  blendSrcAlpha: OneFactor,
  depthTest: false,
  depthWrite: false,
  // T-165: one draw for both faces. Every radar quad is flat and drawn once whichever way it faces, so the pixels are the
  // ones three's two-pass default gives (back faces, then front faces, of the same quad), at half the draws.
  forceSinglePass: true,
  side: DoubleSide,
  transparent: true
} as const;

/** Loads one bitmap as a raw, linearly filtered, clamped texture, or the error that stopped it. */
const loadBitmap = async (
  textures: Pick<WorldTextures, 'loadTexture'>,
  url: string
) => {
  const loaded = await textures
    .loadTexture(url, { colorSpace: NoColorSpace })
    .catch((error: unknown) =>
      error instanceof Error ? error : new Error(String(error))
    );
  if (loaded instanceof Error) return loaded;

  loaded.flipY = false;
  loaded.colorSpace = NoColorSpace;
  loaded.generateMipmaps = false;
  loaded.minFilter = LinearFilter;
  loaded.magFilter = LinearFilter;
  loaded.wrapS = ClampToEdgeWrapping;
  loaded.wrapT = ClampToEdgeWrapping;
  loaded.needsUpdate = true;

  return loaded;
};

/** Creates the radar, or the error that stopped loading a bitmap. */
export const createRadar = async (
  texturesLoader?: Pick<WorldTextures, 'loadTexture'>
) => {
  if (!texturesLoader) return new Error('radar needs the scene texture loader');
  const [base, compass] = await Promise.all([
    loadBitmap(texturesLoader, BASE_ROUTE),
    loadBitmap(texturesLoader, COMPASS_ROUTE)
  ]);

  if (base instanceof Error || compass instanceof Error) {
    for (const loaded of [base, compass]) {
      if (!(loaded instanceof Error)) {
        loaded.dispose();
      }
    }

    return base instanceof Error ? base : (compass as Error);
  }

  const scene = new Scene();
  // The control's pixels, y down, in device pixels: the camera maps (0, 0) to the canvas's top-left.
  const camera = new OrthographicCamera(0, 1, 0, 1, 0.1, 10);
  const compassAlpha = scalarUniform(0.7);
  const textures: Texture[] = [base, compass];
  const materials: MeshBasicNodeMaterial[] = [];
  const geometries: BufferGeometry[] = [];

  camera.position.z = 1;
  camera.updateMatrixWorld();

  /** A quad textured with one bitmap, drawn at `opacity` times the bitmap's alpha. */
  const bitmapQuad = (map: Texture, opacity: ScalarNode) => {
    const geometry = new PlaneGeometry(1, 1);
    const material = new MeshBasicNodeMaterial({
      ...BLEND,
      blendSrc: OneFactor
    });
    const sample = texture(map, uv());

    // Straight-alpha blending written as premultiplied output: `rgb * a`, factor one (`GL_SRC_ALPHA` on straight texels).
    const alpha = sample.a.mul(opacity);

    material.fragmentNode = vec4(sample.rgb.mul(alpha), alpha);
    geometries.push(geometry);
    materials.push(material);

    const mesh = new Mesh(geometry, material);

    mesh.frustumCulled = false;
    scene.add(mesh);

    return mesh;
  };

  /** A pool of smooth round points: GL_POINT_SMOOTH's disc of `size` pixels, coloured per instance. */
  const pointPool = (capacity: number, size: ScalarNode) => {
    const geometry = new PlaneGeometry(1, 1);
    const colours = new Float32Array(capacity * 3);
    const material = new MeshBasicNodeMaterial(BLEND);
    // The quad is `size + 2` pixels wide so the disc's edge keeps its anti-aliasing ring.
    const distance = length(uv().sub(0.5)).mul(size.add(2));
    const coverage = clamp(size.mul(0.5).sub(distance).add(0.5), 0, 1);

    geometry.setAttribute('aColour', new InstancedBufferAttribute(colours, 3));
    material.fragmentNode = vec4(attribute('aColour', 'vec3'), coverage);
    geometries.push(geometry);
    materials.push(material);

    const mesh = new InstancedMesh(geometry, material, capacity);

    mesh.frustumCulled = false;
    mesh.count = 0;
    scene.add(mesh);

    return { colours, mesh };
  };

  const baseQuad = bitmapQuad(base, scalarUniform(1).node);
  const compassQuad = bitmapQuad(compass, compassAlpha.node);
  const botSize = scalarUniform(3);
  const targetSize = scalarUniform(6);
  const bots = pointPool(MAX_BOTS + 1, botSize.node);
  const targetPoint = pointPool(1, targetSize.node);

  // The original's order: base, points, compass.
  baseQuad.renderOrder = 0;
  // The compass turns every frame: its matrix is written by `render` (see there), not composed from `rotation`.
  compassQuad.matrixAutoUpdate = false;
  bots.mesh.renderOrder = 1;
  targetPoint.mesh.renderOrder = 2;
  compassQuad.renderOrder = 3;

  // The overlay target and its composite over the frame (`wind-arrow.ts`): no samples, the points are anti-aliased in the shader.
  const target = new RenderTarget(1, 1, {
    depthBuffer: true,
    generateMipmaps: false,
    magFilter: NearestFilter,
    minFilter: NearestFilter,
    samples: 4,
    type: UnsignedByteType
  });

  target.texture.colorSpace = NoColorSpace;

  // The control's box in device pixels of the output: the target is exactly this big, and the output stage shows it
  // there (`render-kit/stack/overlay-layers.ts`, T-374).
  const box = { value: new Vector4() };
  const clearColour = new Color();

  // Scratch state: nothing is allocated per frame.
  const place = new Matrix4();
  const centre = createMarkerOffset();
  const cameraPosition: [number, number] = [0, 0];
  const botPosition: [number, number] = [0, 0];
  const drawingSize = new Vector2();
  let css = radarRect(1, 1);
  let stageWidth = 0;
  let stageHeight = 0;
  // The compass's turn about z in radians (what `rotation.z` held).
  const turn = new Float64Array(1);
  let compassScaleX = 1;
  let compassScaleY = 1;
  let layoutScale = 0;
  // spec: docs/specs/game/scenes/match.md#the-hud
  // The canvas HUD's zoom over the 4:3 box (`classicZoom`, ADR 0035 Decision 5): set by the HUD when the user's UI
  // multiplier or the stage changes, never read per frame from the bus. 1 draws the control as the 800x600 frame has it.
  let zoom = 1;
  let layoutZoom = 1;
  let layoutDrawingWidth = 0;
  let layoutDrawingHeight = 0;
  let bx = 0;
  let by = 0;
  let cx = 0;
  let cy = 0;
  let width = 0;
  /** Whether the target holds a drawing yet (the first call always draws). */
  let drawn = false;
  /** Redraws the cached overlay on the next frame after either map changes. */
  const invalidate = () => {
    drawn = false;
  };
  const detach = textures.map((map) =>
    onTexturePixelsReplaced(map, invalidate)
  );
  let height = 0;
  let disposed = false;

  // The point being placed: x, y and the side in pixels. Numbers cross `setPoint` in this array, not as arguments: a double
  // passed to a function that is not inlined is boxed in a new HeapNumber.
  const point = new Float64Array(3);
  // The frame's heading, range and radius and the marker scratch (`radar-rule.ts` `RadarFrame`).
  const frame = createRadarFrame();
  // A float32 slot: `Math.fround` without the call.
  const single = new Float32Array(1);

  // `place` is `Matrix4.set(side, 0, 0, x, 0, side, 0, y, 0, 0, 1, 0, 0, 0, 0, 1)`: only these four elements change.
  place.identity();

  /** Puts instance `index` of a pool at `point` (x, y, side) with the colour. */
  const setPoint = (
    pool: { colours: Float32Array; mesh: InstancedMesh },
    index: number,
    colour: readonly [number, number, number]
  ) => {
    const te = place.elements;

    te[0] = point[2] ?? 0;
    te[5] = point[2] ?? 0;
    te[12] = point[0] ?? 0;
    te[13] = point[1] ?? 0;
    pool.mesh.setMatrixAt(index, place);
    pool.colours[index * 3] = colour[0] / 255;
    pool.colours[index * 3 + 1] = colour[1] / 255;
    pool.colours[index * 3 + 2] = colour[2] / 255;
  };

  // What `build` last read, as unboxed numbers: the camera's heading and position elements, the levers, the aim, the layout
  // scale and zoom, then per drawn bot its x, y and team. `build` is a function of these alone, so a frame whose inputs equal them
  // keeps the points it has (the overlay target is still cleared and drawn each frame).
  const radarSig = new Float64Array(SIG_BOTS + (MAX_BOTS + 1) * 3);
  let radarSigCount = -1;
  let radarSigBots = 0;

  /** Compares one value with its saved slot and saves it; true when it differed. */
  const differs = (slot: number, value: number) => {
    if (radarSig[slot] === value) {
      return false;
    }

    radarSig[slot] = value;

    return true;
  };

  /** Whether any input of `build` differs from the last call's (the new values are saved either way). */
  const changed = (
    cameraElements: ArrayLike<number>,
    entities: readonly RadarEntity[],
    controlId: null | number,
    scale: number,
    aim: null | readonly [number, number]
  ) => {
    const params = radarParams;
    let moved = false;

    moved = differs(0, cameraElements[2] ?? 0) || moved;
    moved = differs(1, cameraElements[10] ?? 0) || moved;
    moved = differs(2, cameraElements[12] ?? 0) || moved;
    moved = differs(3, cameraElements[14] ?? 0) || moved;
    moved = differs(4, params.show ? 1 : 0) || moved;
    moved = differs(5, params.range) || moved;
    moved = differs(6, params.radiusScale) || moved;
    moved = differs(7, params.compassAlpha) || moved;
    moved = differs(8, params.botPointSize) || moved;
    moved = differs(9, params.targetPointSize) || moved;
    moved = differs(10, scale) || moved;
    moved = differs(11, css.width) || moved;
    moved = differs(12, aim === null ? Number.NaN : aim[0]) || moved;
    moved = differs(13, aim === null ? Number.NaN : aim[1]) || moved;
    moved = differs(14, bx * 65_536 + by) || moved;
    moved = differs(15, cx * 65_536 + cy) || moved;
    moved = differs(16, zoom) || moved;

    let bots = 0;

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop: `for...of` allocates an iterator and a result object per step in V8's baseline optimising tier (`work/t-327/bench`).
    for (let index = 0; index < entities.length; index += 1) {
      const entity = entities[index];

      if (
        entity?.kind !== 'bot' ||
        entity.id === controlId ||
        (entity.life !== 'alive' && entity.life !== 'dead')
      ) {
        continue;
      }

      if (bots <= MAX_BOTS) {
        const slot = SIG_BOTS + bots * 3;

        moved = differs(slot, entity.curr.position[0]) || moved;
        moved = differs(slot + 1, entity.curr.position[1]) || moved;
        moved = differs(slot + 2, entity.team ?? Number.NaN) || moved;
      }

      bots += 1;
    }

    if (bots !== radarSigBots || radarSigCount < 0) {
      radarSigBots = bots;
      radarSigCount = 0;
      moved = true;
    }

    return moved;
  };

  /** Builds the points (the compass turn, the centre, the bots and the target) for one set of inputs. */
  const build = (
    cameraElements: ArrayLike<number>,
    entities: readonly RadarEntity[],
    controlId: null | number,
    scale: number,
    aim: null | readonly [number, number]
  ) => {
    const params = radarParams;
    // three column-major elements: right = (0, 1, 2), back = (8, 9, 10), translation = (12, 13, 14); Torque
    // `(tx, ty, tz) = (sx, -sz, sy)`, so the matrix row 1 is `(right.y, forward.y) = (-e[2], e[10])`
    // (`wind-arrow-pose.ts` `torqueAxesOfCamera`).
    // `radarHeading(-e[2], e[10])` is `radarAngle(e[2], -e[10])`: the numbers cross the calls in `frame`, not as
    // arguments or results (a double passed to a function that is not inlined is boxed).
    frame[3] = cameraElements[2] ?? 0;
    frame[4] = -(cameraElements[10] ?? 0);
    radarHeadingFrame(frame);
    // `radarRadius(css.width, radiusScale)`: `fround(fround(width * 0.5) * scale)` (`bin:0x5606dd-0x5606ff`).
    frame[1] = params.range;
    single[0] = css.width * 0.5;
    single[0] = single[0] * params.radiusScale;
    frame[2] = single[0];

    cameraPosition[0] = cameraElements[12] ?? 0;
    cameraPosition[1] = -(cameraElements[14] ?? 0);

    baseQuad.visible = params.show;
    // `glRotatef(-heading, 0, 0, 1)` in the y-down GUI projection is the same rotation as this mesh's in its local axes.
    // Written as `Object3D.updateMatrix` would (`compose` of the position, the quaternion of an Euler turn about z, and the
    // scale; three r186 `Matrix4.compose`, `Quaternion.setFromEuler`), so the matrix is the same without the Euler and
    // quaternion callbacks running every frame.
    turn[0] = (-(frame[0] ?? 0) * Math.PI) / 180;

    const half = turn[0] * 0.5;
    const qz = Math.sin(half);
    const qw = Math.cos(half);
    const qz2 = qz + qz;
    const zz = qz * qz2;
    const wz = qw * qz2;
    const compass = compassQuad.matrix.elements;

    compass[0] = (1 - zz) * compassScaleX;
    compass[1] = wz * compassScaleX;
    compass[4] = -wz * compassScaleY;
    compass[5] = (1 - zz) * compassScaleY;
    compassQuad.matrixWorldNeedsUpdate = true;
    compassAlpha.holder.x = params.compassAlpha;
    // The points grow with the control at the HUD's zoom (1 leaves them at the lever's size).
    botSize.holder.x = params.botPointSize * scale * zoom;
    targetSize.holder.x = params.targetPointSize * scale * zoom;

    // The centre point first, then the bots (`bin:0x560d60-0x560f71`).
    let count = 0;

    if (params.show) {
      point[0] = cx;
      point[1] = cy;
      point[2] = botSize.holder.x + 2;
      setPoint(bots, count, RADAR_CENTRE_COLOUR);
      count += 1;

      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop: `for...of` allocates an iterator and a result object per step in V8's baseline optimising tier (`work/t-327/bench`).
      for (let index = 0; index < entities.length; index += 1) {
        const entity = entities[index];

        if (
          entity === undefined ||
          count > MAX_BOTS ||
          entity.kind !== 'bot' ||
          entity.id === controlId ||
          (entity.life !== 'alive' && entity.life !== 'dead')
        ) {
          continue;
        }

        botPosition[0] = entity.curr.position[0];
        botPosition[1] = entity.curr.position[1];

        if (!botMarkerFrame(frame, cameraPosition, botPosition)) {
          continue;
        }

        const colour = radarTeamColour(entity.team);

        point[0] = (centre.x + (frame[6] ?? 0)) * scale - bx;
        point[1] = (centre.y + (frame[7] ?? 0)) * scale - by;
        point[2] = botSize.holder.x + 2;
        setPoint(bots, count, colour);
        count += 1;
      }
    }

    bots.mesh.count = count;
    bots.mesh.instanceMatrix.needsUpdate = true;
    (
      bots.mesh.geometry.getAttribute('aColour') as InstancedBufferAttribute
    ).needsUpdate = true;

    // The control vehicle's target point (`bin:0x560fab`), drawn only when a target is given.
    targetPoint.mesh.count = 0;

    if (
      params.show &&
      aim !== null &&
      targetMarkerFrame(frame, cameraPosition, aim)
    ) {
      point[0] = (centre.x + (frame[6] ?? 0)) * scale - bx;
      point[1] = (centre.y + (frame[7] ?? 0)) * scale - by;
      point[2] = targetSize.holder.x + 2;
      setPoint(targetPoint, 0, RADAR_TARGET_COLOUR);
      targetPoint.mesh.count = 1;
      targetPoint.mesh.instanceMatrix.needsUpdate = true;
      (
        targetPoint.mesh.geometry.getAttribute(
          'aColour'
        ) as InstancedBufferAttribute
      ).needsUpdate = true;
    }
  };

  /**
   * Draws the radar over the frame just rendered into the current target, in the control's rectangle. `cameraElements`
   * is the match camera's `matrixWorld.elements` (the original's control camera, `getControlCameraTransform`),
   * `entities` the snapshot's, `controlId` the bot the camera belongs to (the control object, skipped), and the stage
   * the CSS size the HUD lays its rectangles out in. Call it after the wind arrow; nothing is drawn when the stage is empty.
   */
  const render = (
    renderer: WebGPURenderer,
    layer: OverlayLayer,
    cameraElements: ArrayLike<number>,
    entities: readonly RadarEntity[],
    controlId: null | number,
    stage: { readonly cssHeight: number; readonly cssWidth: number },
    aim: null | readonly [number, number] = null
  ) => {
    if (disposed || stage.cssWidth <= 0 || stage.cssHeight <= 0) {
      layer.hide();

      return;
    }

    const destination = renderer.getRenderTarget();

    if (destination === null) {
      renderer.getDrawingBufferSize(drawingSize);
    } else {
      drawingSize.set(destination.width, destination.height);
    }

    const scale = drawingSize.x / stage.cssWidth;

    // The layout (the control's box in device pixels, the centre and the two quads' placement) depends only on the stage,
    // the drawing size and the scale: it is rebuilt when one changes, not every frame.
    if (
      stage.cssWidth !== stageWidth ||
      stage.cssHeight !== stageHeight ||
      scale !== layoutScale ||
      zoom !== layoutZoom ||
      drawingSize.x !== layoutDrawingWidth ||
      drawingSize.y !== layoutDrawingHeight
    ) {
      stageWidth = stage.cssWidth;
      stageHeight = stage.cssHeight;
      layoutScale = scale;
      layoutZoom = zoom;
      layoutDrawingWidth = drawingSize.x;
      layoutDrawingHeight = drawingSize.y;
      css = radarRect(stageWidth, stageHeight, zoom);
      // The control's box in device pixels: the overlay target is exactly this big, and points are placed inside it.
      bx = Math.round(css.left * scale);
      by = Math.round(css.top * scale);
      box.value.set(
        bx,
        by,
        Math.max(1, Math.round(css.width * scale)),
        Math.max(1, Math.round(css.height * scale))
      );
      radarCentre(css, centre);
      cx = centre.x * scale - bx;
      cy = centre.y * scale - by;
      baseQuad.position.set(cx, cy, 0);
      baseQuad.scale.set(css.width * scale, css.height * scale, 1);
      compassScaleX = css.width * scale;
      compassScaleY = css.height * scale;
      compassQuad.matrix.elements[12] = cx;
      compassQuad.matrix.elements[13] = cy;
    }

    const resized = box.value.z !== width || box.value.w !== height;

    if (resized) {
      width = box.value.z;
      height = box.value.w;
      target.setSize(width, height);
      camera.right = width;
      camera.bottom = height;
      camera.updateProjectionMatrix();
    }

    const moved = changed(cameraElements, entities, controlId, scale, aim);

    if (moved) {
      build(cameraElements, entities, controlId, scale, aim);
    }

    // The target keeps the last drawing: it is redrawn only when an input of `build` changed or it was resized (T-374:
    // a render call allocates inside three.js, and the radar is still on most frames of a turn).
    if (moved || resized || !drawn) {
      draw(renderer);
      drawn = true;
    }

    layer.show(
      target.texture,
      box.value.x,
      box.value.y,
      box.value.z,
      box.value.w
    );
  };

  /** Draws the radar's scene into its target, leaving the renderer's state as it found it. */
  const draw = (renderer: WebGPURenderer) => {
    const destination = renderer.getRenderTarget();

    const autoClear = renderer.autoClear;
    const toneMapping = renderer.toneMapping;
    const clearAlpha = renderer.getClearAlpha();

    renderer.getClearColor(clearColour);
    // The overlay goes into its own transparent target (blended in display space, as the original's 8-bit GL blend does);
    // the output stage puts it over the frame with a premultiplied source-over, like the wind arrow and the nameplates.
    renderer.setClearColor(0x00_00_00, 0);
    renderer.autoClear = true;
    renderer.toneMapping = NoToneMapping;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(destination);
    renderer.toneMapping = toneMapping;
    renderer.autoClear = autoClear;
    renderer.setClearColor(clearColour, clearAlpha);
  };

  /** Frees the bitmaps, the geometry, the materials and the point pools. */
  const dispose = () => {
    disposed = true;
    for (const remove of detach) remove();
    bots.mesh.dispose();
    targetPoint.mesh.dispose();
    target.dispose();

    for (const geometry of geometries) {
      geometry.dispose();
    }

    for (const material of materials) {
      material.dispose();
    }

    for (const map of textures) {
      map.dispose();
    }

    geometries.length = 0;
    materials.length = 0;
    textures.length = 0;
    scene.clear();
  };

  return {
    dispose,
    /** The last frame's draws, for tests and the debug probe: the heading and how many points were drawn. */
    last: () => ({
      botPoints: bots.mesh.count,
      compassRotation: turn[0],
      rect: css
    }),
    render,
    /**
     * Sets the canvas HUD's zoom (`classicZoom` of the stage and the user's UI multiplier): the control grows or shrinks
     * about its corner of the box (`RADAR_SITE`) on the next frame. Call it on a change only.
     */
    setZoom: (value: number) => {
      zoom = value > 0 && Number.isFinite(value) ? value : 1;
    }
  };
};

/** The radar: the success value of {@link createRadar}. */
export type Radar = Exclude<Awaited<ReturnType<typeof createRadar>>, Error>;
