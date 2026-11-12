// The sky as three/tsl node materials (T-087), after the stock `Sky::render` (`vendor/tge14/$HWNDPARENT/engine/terrain/sky.cc:682`):
// the viewport clears to the fog colour, five textured faces of a camera-centred box (sides clipped at the lower ban
// height) draw with the depth test off, then the fog bans blend over them. world_1's material list has no cloud
// layer (`work/converted/data/skies/sky_day.json`: seven entries, clouds start at the eighth, `sky.cc:1242`).
import {
  attribute,
  cameraProjectionMatrixInverse,
  cameraWorldMatrix,
  Discard,
  float,
  Fn,
  If,
  mix,
  screenUV,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  texture as textureNode,
  uniform,
  vec2,
  vec4
} from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  OneFactor,
  OneMinusSrcAlphaFactor,
  SrcAlphaFactor,
  SRGBColorSpace,
  type Texture,
  ZeroFactor
} from 'three/webgpu';

import { skyBansParams } from './sky-params.ts';
import {
  BAN_VERTEX_CAPACITY,
  skyBanMesh,
  skyBans,
  skyBox,
  skyFaces,
  type SkyParams
} from './sky-state.ts';

/** Sky meshes draw before everything else: the opaque list sorts by `renderOrder` first. */
const SKY_RENDER_ORDER = -1000;
const BAN_RENDER_ORDER = -990;

/** The fog colour in three.js's working space, from the sRGB-encoded values the mission and `glColor3ub` use. */
export const fogColor = (rgb: readonly [number, number, number]) =>
  new Color().setRGB(rgb[0], rgb[1], rgb[2], SRGBColorSpace);

/**
 * `mRealFogColor` (`sky.cc:174`): the fog colour rounded up to 8 bits, which is what the viewport clears to and the
 * bans blend with.
 */
export const realFogColor = (rgb: readonly [number, number, number]) =>
  fogColor([
    Math.ceil(rgb[0] * 255) / 255,
    Math.ceil(rgb[1] * 255) / 255,
    Math.ceil(rgb[2] * 255) / 255
  ]);

/** Converts a Torque position (x, y, z up) to three.js (x, z, -y). */
const toScene = (positions: ArrayLike<number>) => {
  const out = new Float32Array(positions.length);

  for (let index = 0; index < positions.length; index += 3) {
    out[index] = positions[index] ?? 0;
    out[index + 1] = positions[index + 2] ?? 0;
    out[index + 2] = -(positions[index + 1] ?? 0);
  }

  return out;
};

/** What the sky is built from. */
export type SkyOptions = {
  /** The five face textures, sides 0 to 3 then the top, already loaded (clamped, not flipped). */
  readonly faces: readonly [Texture, Texture, Texture, Texture, Texture];
  readonly fog: readonly [number, number, number];
  readonly params: SkyParams;
  /** The face textures' width, which sets the clamp border of the texture coordinates (`sky.cc:1198`). */
  readonly textureSize: number;
};

/** Creates the sky: a group at the camera that `follow` keeps centred and re-fogs for the camera's height. */
export const createSky = ({ faces, fog, params, textureSize }: SkyOptions) => {
  const { half } = skyBox(params.visibleDistance);
  const [first] = faces;
  const boxData = skyFaces(half, textureSize);
  const geometry = new BufferGeometry();

  geometry.setAttribute(
    'position',
    new BufferAttribute(toScene(boxData.positions), 3)
  );
  geometry.setAttribute('uv', new BufferAttribute(boxData.uvs, 2));
  geometry.setAttribute('face', new BufferAttribute(boxData.faces, 1));

  const lower = uniform(0);
  const face = attribute('face', 'float');
  const boxMaterial = new MeshBasicNodeMaterial();

  // The view ray through the fragment, rebuilt from the screen position: the interpolated box UVs distort on the T-211
  // wall-angle cameras even though its vertices and world matrix match the recorded GL draw (T-218). The bans use the
  // same ray, because the box and the bans are both centred on the camera (T-245).
  const coord = vec2(screenUV.x.mul(2).sub(1), screenUV.y.mul(-2).add(1));
  const view = cameraProjectionMatrixInverse.mul(vec4(coord, 1, 1));
  const direction = cameraWorldMatrix.mul(vec4(view.xyz, 0)).xyz;
  const sideAxis = direction.x.abs().max(direction.z.abs());

  // The box face a ray leaves through: sides 0 to 3 are the box planes z = +half, x = +half, z = -half and x = -half in
  // scene axes (`skyFaces`), 4 the top, 5 the bottom (not drawn: `renderBottomTexture` is off).
  const rayFace = direction.y
    .abs()
    .greaterThan(sideAxis)
    .select(
      direction.y.greaterThan(0).select(float(4), float(5)),
      direction.x
        .abs()
        .greaterThanEqual(direction.z.abs())
        .select(
          direction.x.greaterThan(0).select(float(1), float(3)),
          direction.z.greaterThan(0).select(float(0), float(2))
        )
    );

  /**
   * The box's texel for a face index along the fragment's ray, with a validity flag in `a`: 0 where the original draws no
   * box (a side below the lower ban, which `sgUtil_clipToPlane` removes, `sky.cc:861`, or the bottom), so the
   * viewport still holds the clear colour.
   */
  const skyTexel = Fn(([faceIndex]: [Node<'float'>]) => {
    const isTop = faceIndex.greaterThan(3.5);
    const axis = isTop.select(direction.y.abs(), sideAxis);
    const uDir = faceIndex
      .lessThan(0.5)
      .select(
        direction.x,
        faceIndex
          .lessThan(1.5)
          .select(
            direction.z.negate(),
            faceIndex
              .lessThan(2.5)
              .select(
                direction.x.negate(),
                faceIndex.lessThan(3.5).select(direction.z, direction.x)
              )
          )
      );
    const vDir = isTop.select(direction.z, direction.y.negate());
    const lo = 0.5 / textureSize;
    const hi = 1 - lo;
    const vBottom = (2 * half) / Math.floor(2 * half);
    const vMax = isTop.select(hi, vBottom);
    const coords = vec2(
      uDir
        .div(axis)
        .mul(0.5)
        .add(0.5)
        .mul(hi - lo)
        .add(lo),
      vDir.div(axis).mul(0.5).add(0.5).mul(vMax.sub(lo)).add(lo)
    );

    /** Samples one face at its camera-ray intersection. */
    const sample = (index: number) =>
      textureNode(faces[index] ?? first, coords);
    const picked = faceIndex
      .lessThan(0.5)
      .select(
        sample(0),
        faceIndex
          .lessThan(1.5)
          .select(
            sample(1),
            faceIndex
              .lessThan(2.5)
              .select(
                sample(2),
                faceIndex.lessThan(3.5).select(sample(3), sample(4))
              )
          )
      );
    const drawn = faceIndex
      .lessThan(4.5)
      .and(
        faceIndex
          .greaterThan(3.5)
          .or(direction.y.mul(half).div(sideAxis).greaterThanEqual(lower))
      );

    return vec4(picked.rgb, drawn.select(float(1), float(0)));
  });

  // One draw for five faces.
  boxMaterial.colorNode = Fn(() => {
    const texel = skyTexel(face);

    If(texel.a.lessThan(0.5), () => {
      Discard();
    });

    return vec4(texel.rgb, 1);
  })();
  boxMaterial.depthTest = false;
  boxMaterial.depthWrite = false;
  boxMaterial.fog = false;
  boxMaterial.side = DoubleSide;
  boxMaterial.toneMapped = false;

  const box = new Mesh(geometry, boxMaterial);

  box.name = 'sky:box';
  box.renderOrder = SKY_RENDER_ORDER;
  box.frustumCulled = false;

  // The bans: fog colour with a per-vertex alpha, `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` (`sky.cc:733`), on the colour
  // only. The original's back buffer has no alpha (`CreatePixelFormat`, `bin:0x5c9f30`, writes `cAlphaBits = 0` as stock
  // `platformWin32/winWindow.cc:936`), so a blend never changes it; the alpha term keeps the destination's (T-200).
  // three's `renderOutput` treats the frame as premultiplied (r186 `RenderOutputNode.js` `setup`: unpremultiply,
  // encode, premultiply), so a frame alpha below 1 there darkened the haze band (iceland (960, 300): 171, original 195).
  const banGeometry = new BufferGeometry();
  const banPositions = new BufferAttribute(
    new Float32Array(BAN_VERTEX_CAPACITY * 3),
    3
  );
  const banAlphas = new BufferAttribute(
    new Float32Array(BAN_VERTEX_CAPACITY),
    1
  );

  banPositions.setUsage(DynamicDrawUsage);
  banAlphas.setUsage(DynamicDrawUsage);
  banGeometry.setAttribute('position', banPositions);
  banGeometry.setAttribute('alpha', banAlphas);

  const banMaterial = new MeshBasicNodeMaterial();
  const color = uniform(realFogColor(fog));

  // T-245: the original blends the bans into its 8-bit framebuffer of sRGB-encoded bytes (`glBlendFunc(0x302, 0x303)`,
  // `Sky::render` `bin:0x611d90`), where the scene target here is linear. The bans draw right after the box with the
  // depth test off, so what lies under a ban fragment is the box texel along its ray (the clear colour where no box is
  // drawn): the material recomputes it, mixes the encoded values and writes the decoded result with alpha 1, which the
  // unchanged `SrcAlpha, OneMinusSrcAlpha` state turns into a plain write of the colour (`blendDstAlpha One` keeps the
  // frame's alpha, T-200). With the lever off it returns the fog colour and the ban alpha as before.
  const encodedBlend = uniform(1);
  const banAlpha = attribute('alpha', 'float');
  const banTexel = skyTexel(rayFace);
  const backdrop = mix(color, banTexel.rgb, banTexel.a);
  const encodedColor = sRGBTransferEOTF(
    mix(
      sRGBTransferOETF(backdrop) as Node<'vec3'>,
      sRGBTransferOETF(color) as Node<'vec3'>,
      banAlpha
    )
  ) as Node<'vec3'>;

  banMaterial.colorNode = vec4(
    mix(color, encodedColor, encodedBlend),
    mix(banAlpha, float(1), encodedBlend)
  );
  banMaterial.blending = CustomBlending;
  banMaterial.blendSrc = SrcAlphaFactor;
  banMaterial.blendDst = OneMinusSrcAlphaFactor;
  banMaterial.blendSrcAlpha = ZeroFactor;
  banMaterial.blendDstAlpha = OneFactor;
  banMaterial.depthTest = false;
  banMaterial.depthWrite = false;
  banMaterial.fog = false;
  banMaterial.side = DoubleSide;
  banMaterial.toneMapped = false;

  const bans = new Mesh(banGeometry, banMaterial);

  bans.name = 'sky:bans';
  bans.renderOrder = BAN_RENDER_ORDER;
  bans.frustumCulled = false;

  // Dev inspector switches: a layer the inspector hides stays hidden whatever the camera height says.
  const layers = { bans: true, box: true };
  const group = new Group();

  group.name = 'sky';
  group.add(box, bans);

  let lastKey = '';

  /**
   * Applies the state for a camera at Torque height `torqueZ` and rebuilds the ban triangles when it changed their
   * heights or alphas. The ban buffers are mutated in place: this runs every frame and holds a few hundred floats.
   */
  const setCameraHeight = (torqueZ: number) => {
    const state = skyBans(params, torqueZ);
    const key = `${String(state.lower)}|${String(state.upper)}|${String(state.alphaLower)}|${String(state.alphaUpper)}`;

    encodedBlend.value = skyBansParams.encodedBlend ? 1 : 0;
    box.visible = state.drawBox && layers.box;
    bans.visible = state.drawBans && layers.bans;
    lower.value = state.lower;

    if (key === lastKey) {
      return;
    }

    lastKey = key;

    const mesh = skyBanMesh(params, state);

    banPositions.array.set(toScene(mesh.positions));
    banAlphas.array.set(mesh.alphas);
    banPositions.needsUpdate = true;
    banAlphas.needsUpdate = true;
    banGeometry.setDrawRange(0, mesh.alphas.length);
  };

  // Above every fog volume until the first frame names the camera.
  setCameraHeight(Number.MAX_SAFE_INTEGER);

  return {
    /** The fog-coloured bans' colour uniform (a `Color`); the inspector moves it with the fog colour. */
    banColor: color,
    /** Releases the geometry and materials; the textures belong to the caller. */
    dispose: () => {
      geometry.dispose();
      banGeometry.dispose();
      boxMaterial.dispose();
      banMaterial.dispose();
    },
    /** Centres the sky on the camera (three.js coordinates, so the Torque height is `y`) and re-fogs for its height. */
    follow: (position: { x: number; y: number; z: number }) => {
      group.position.set(position.x, position.y, position.z);
      setCameraHeight(position.y);
    },
    group,
    /** Dev inspector switches for the sky box and the bans. */
    layers,
    /** The lower and upper limits the last `follow` computed, for read-outs. */
    state: () => ({ lower: lower.value })
  };
};
