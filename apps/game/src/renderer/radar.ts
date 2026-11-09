// The Classic HUD's radar (T-160): `GuiRadarCtrl::onRender` (`bin:0x560570`) draws, in the control's rectangle and in this
// order, the `base` bitmap (`radar_base.png`), the centre point and one point per ghosted bot, and the `compass` bitmap
// (`compass.png`) turned by the camera's heading at 0.7 alpha. The rules (what is drawn, where, in what colour) are in
// `shell/hud/radar-rule.ts` with their evidence; this file owns the GPU side: the two bitmaps (dev-only assets,
// INV-ORIGINALS-002), the instanced point pool and the pass that draws them over the frame after the nameplates, like
// the wind arrow (`wind-arrow.ts`). Nothing is allocated per frame.
import {
  attribute,
  clamp,
  length,
  positionGeometry,
  select,
  texture,
  uniform,
  uv,
  vec2,
  vec4
} from 'three/tsl';
import {
  type BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  ColorManagement,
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
  QuadMesh,
  RenderTarget,
  Scene,
  SrcAlphaFactor,
  Texture,
  UnsignedByteType,
  Vector2,
  Vector4,
  type WebGPURenderer,
  ZeroFactor
} from 'three/webgpu';

import {
  botMarker,
  createMarkerOffset,
  RADAR_CENTRE_COLOUR,
  RADAR_TARGET_COLOUR,
  radarCentre,
  radarHeading,
  radarRadius,
  radarRect,
  radarTeamColour,
  targetMarker
} from '../shell/hud/radar-rule.ts';
import { radarParams } from './radar-params.ts';

/** The dev routes of the two bitmaps (`apps/game/astro.config.mjs` `HUD_IMAGE_URL`; local only). */
const BASE_ROUTE = '/__dev/hud/radar_base.png';
const COMPASS_ROUTE = '/__dev/hud/compass.png';

/** The most bots drawn at once (a match has far fewer ghosted bots; extra ones are dropped). */
const MAX_BOTS = 64;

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
const loadBitmap = async (url: string) => {
  // Decoded as the file holds it: no colour conversion and no premultiplication (as `gui-font.ts` reads its sheet).
  const bitmap = await fetch(url)
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`${url}: ${String(response.status)}`);
      }

      return createImageBitmap(await response.blob(), {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none'
      });
    })
    .catch((error: unknown) =>
      error instanceof Error ? error : new Error(String(error))
    );

  if (bitmap instanceof Error) {
    return bitmap;
  }

  const loaded = new Texture(bitmap);

  // GL texture coordinates start at the bitmap's first row (Torque loads rows top first): no flip, no colour conversion.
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
export const createRadar = async () => {
  const [base, compass] = await Promise.all([
    loadBitmap(BASE_ROUTE),
    loadBitmap(COMPASS_ROUTE)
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
  const compassAlpha = uniform(0.7);
  /** A scalar the shaders read: a uniform float. */
  type FloatUniform = typeof compassAlpha;
  const textures: Texture[] = [base, compass];
  const materials: MeshBasicNodeMaterial[] = [];
  const geometries: BufferGeometry[] = [];

  camera.position.z = 1;
  camera.updateMatrixWorld();

  /** A quad textured with one bitmap, drawn at `opacity` times the bitmap's alpha. */
  const bitmapQuad = (map: Texture, opacity: FloatUniform) => {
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
  const pointPool = (capacity: number, size: FloatUniform) => {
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

  const baseQuad = bitmapQuad(base, uniform(1));
  const compassQuad = bitmapQuad(compass, compassAlpha);
  const botSize = uniform(3);
  const targetSize = uniform(6);
  const bots = pointPool(MAX_BOTS + 1, botSize);
  const targetPoint = pointPool(1, targetSize);

  // The original's order: base, points, compass.
  baseQuad.renderOrder = 0;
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
  const clearColour = new Color();

  // Scratch state: nothing is allocated per frame.
  const place = new Matrix4();
  const offset = createMarkerOffset();
  const centre = createMarkerOffset();
  const cameraPosition: [number, number] = [0, 0];
  const botPosition: [number, number] = [0, 0];
  const drawingSize = new Vector2();
  let css = radarRect(1, 1);
  let stageWidth = 0;
  let stageHeight = 0;
  let width = 0;
  let height = 0;
  let disposed = false;

  /** Puts instance `index` of a pool at the pixel `(x, y)` with the colour. */
  const setPoint = (
    pool: { colours: Float32Array; mesh: InstancedMesh },
    index: number,
    x: number,
    y: number,
    side: number,
    colour: readonly [number, number, number]
  ) => {
    place.set(side, 0, 0, x, 0, side, 0, y, 0, 0, 1, 0, 0, 0, 0, 1);
    pool.mesh.setMatrixAt(index, place);
    pool.colours[index * 3] = colour[0] / 255;
    pool.colours[index * 3 + 1] = colour[1] / 255;
    pool.colours[index * 3 + 2] = colour[2] / 255;
  };

  /**
   * Draws the radar over the frame just rendered into the current target, in the control's rectangle. `cameraElements`
   * is the match camera's `matrixWorld.elements` (the original's control camera, `getControlCameraTransform`),
   * `entities` the snapshot's, `controlId` the bot the camera belongs to (the control object, skipped), and the stage
   * the CSS size the HUD lays its rectangles out in. Call it after the wind arrow; nothing is drawn when the stage is empty.
   */
  const render = (
    renderer: WebGPURenderer,
    cameraElements: ArrayLike<number>,
    entities: readonly RadarEntity[],
    controlId: null | number,
    stage: { readonly cssHeight: number; readonly cssWidth: number },
    aim: null | readonly [number, number] = null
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
      css = radarRect(stageWidth, stageHeight);
    }

    // The control's box in device pixels: the overlay target is exactly this big, and points are placed inside it.
    const bx = Math.round(css.left * scale);
    const by = Math.round(css.top * scale);

    box.value.set(
      bx,
      by,
      Math.max(1, Math.round(css.width * scale)),
      Math.max(1, Math.round(css.height * scale))
    );
    screen.value.copy(drawingSize);

    if (box.value.z !== width || box.value.w !== height) {
      width = box.value.z;
      height = box.value.w;
      target.setSize(width, height);
      camera.right = width;
      camera.bottom = height;
      camera.updateProjectionMatrix();
    }

    const params = radarParams;
    // three column-major elements: right = (0, 1, 2), back = (8, 9, 10), translation = (12, 13, 14); Torque
    // `(tx, ty, tz) = (sx, -sz, sy)`, so the matrix row 1 is `(right.y, forward.y) = (-e[2], e[10])`
    // (`wind-arrow-pose.ts` `torqueAxesOfCamera`).
    const heading = radarHeading(
      -(cameraElements[2] ?? 0),
      cameraElements[10] ?? 0
    );
    const radius = radarRadius(css.width, params.radiusScale);

    radarCentre(css, centre);
    cameraPosition[0] = cameraElements[12] ?? 0;
    cameraPosition[1] = -(cameraElements[14] ?? 0);

    const cx = centre.x * scale - bx;
    const cy = centre.y * scale - by;

    baseQuad.visible = params.show;
    baseQuad.position.set(cx, cy, 0);
    baseQuad.scale.set(css.width * scale, css.height * scale, 1);
    compassQuad.position.set(cx, cy, 0);
    compassQuad.scale.set(css.width * scale, css.height * scale, 1);
    // `glRotatef(-heading, 0, 0, 1)` in the y-down GUI projection is the same rotation as this mesh's in its local axes.
    compassQuad.rotation.z = (-heading * Math.PI) / 180;
    compassAlpha.value = params.compassAlpha;
    botSize.value = params.botPointSize * scale;
    targetSize.value = params.targetPointSize * scale;

    // The centre point first, then the bots (`bin:0x560d60-0x560f71`).
    let count = 0;

    if (params.show) {
      setPoint(bots, count, cx, cy, botSize.value + 2, RADAR_CENTRE_COLOUR);
      count += 1;

      for (const entity of entities) {
        if (
          count > MAX_BOTS ||
          entity.kind !== 'bot' ||
          entity.id === controlId ||
          (entity.life !== 'alive' && entity.life !== 'dead')
        ) {
          continue;
        }

        botPosition[0] = entity.curr.position[0];
        botPosition[1] = entity.curr.position[1];

        if (
          !botMarker(
            offset,
            heading,
            cameraPosition,
            botPosition,
            params.range,
            radius
          )
        ) {
          continue;
        }

        const colour = radarTeamColour(entity.team);

        setPoint(
          bots,
          count,
          (centre.x + offset.x) * scale - bx,
          (centre.y + offset.y) * scale - by,
          botSize.value + 2,
          colour
        );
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
      targetMarker(offset, heading, cameraPosition, aim, params.range, radius)
    ) {
      setPoint(
        targetPoint,
        0,
        (centre.x + offset.x) * scale - bx,
        (centre.y + offset.y) * scale - by,
        targetSize.value + 2,
        RADAR_TARGET_COLOUR
      );
      targetPoint.mesh.count = 1;
      targetPoint.mesh.instanceMatrix.needsUpdate = true;
      (
        targetPoint.mesh.geometry.getAttribute(
          'aColour'
        ) as InstancedBufferAttribute
      ).needsUpdate = true;
    }

    const autoClear = renderer.autoClear;
    const toneMapping = renderer.toneMapping;
    const outputColorSpace = renderer.outputColorSpace;
    const clearAlpha = renderer.getClearAlpha();

    renderer.getClearColor(clearColour);
    // The overlay goes into its own transparent target (blended in display space, as the original's 8-bit GL blend does),
    // then over the frame with a premultiplied source-over, like the wind arrow and the nameplates.
    renderer.setClearColor(0x00_00_00, 0);
    renderer.autoClear = true;
    renderer.toneMapping = NoToneMapping;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(destination);
    renderer.autoClear = false;
    renderer.outputColorSpace = ColorManagement.workingColorSpace;
    renderer.render(composite, compositeCamera);
    renderer.outputColorSpace = outputColorSpace;
    renderer.toneMapping = toneMapping;
    renderer.autoClear = autoClear;
    renderer.setClearColor(clearColour, clearAlpha);
  };

  /** Frees the bitmaps, the geometry, the materials and the point pools. */
  const dispose = () => {
    disposed = true;
    bots.mesh.dispose();
    targetPoint.mesh.dispose();
    target.dispose();
    composite.geometry.dispose();
    compositeMaterial.dispose();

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
      compassRotation: compassQuad.rotation.z,
      rect: css
    }),
    render
  };
};

/** The radar: the success value of {@link createRadar}. */
export type Radar = Exclude<Awaited<ReturnType<typeof createRadar>>, Error>;
