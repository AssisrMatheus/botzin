// The sky as three/tsl node materials (T-087), after the stock `Sky::render` (`vendor/tge14/$HWNDPARENT/engine/terrain/sky.cc:682`;
// Botzin's own is `bin:0x611d90`, the same order): the viewport clears to the fog colour, the textured faces of a
// camera-centred box (five, or six with `renderBottomTexture`; sides clipped at the lower ban height unless `noRenderBans`)
// draw with the depth test off, then the cloud layers (T-231, `sky-clouds.ts`), then the fog bans blend over them (none with
// `noRenderBans`). world_1's material list has no cloud layer (`work/converted/data/skies/sky_day.json`: seven entries,
// clouds start at the eighth, `sky.cc:1242`).
import {
  attribute,
  bool,
  cameraProjectionMatrixInverse,
  cameraWorldMatrix,
  dFdx,
  dFdy,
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
  vec3,
  vec4
} from 'three/tsl';
import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  OneFactor,
  OneMinusSrcAlphaFactor,
  SphereGeometry,
  SrcAlphaFactor,
  SRGBColorSpace,
  type Texture,
  ZeroFactor
} from 'three/webgpu';

import { classicSurfaceThroughOutput } from './features/liquid-output.ts';
import { LIQUID_COMPENSATION } from './features/output-transform.ts';
import {
  clearHorizonBans,
  HORIZON_LAYER,
  HORIZON_SKY,
  setHorizonBans
} from './horizon-layer.ts';
import { activeLook } from './modern-look.ts';
import { skyCloudParams } from './sky-cloud-params.ts';
import { cloudSpeed, windDirection } from './sky-cloud-rules.ts';
import { createCloudLayer } from './sky-clouds.ts';
import { skyLookParams } from './sky-look.ts';
import { skyBansParams } from './sky-params.ts';
import {
  BAN_VERTEX_CAPACITY,
  type MutableSkyBans,
  skyBanMeshInto,
  skyBansInto,
  skyBox,
  skyFaces,
  type SkyParams
} from './sky-state.ts';
import { markModernFog } from './world-fog-layers-node.ts';

/** Sky meshes draw before everything else: the opaque list sorts by `renderOrder` first. */
const SKY_RENDER_ORDER = -1000;
const BAN_RENDER_ORDER = -990;
/** The Modern fog's backdrop draws first of all, where the Classic frame shows the clear colour. */
const BACKDROP_RENDER_ORDER = -1010;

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

/** One cloud layer of a `.dml` (`cloudHeightPer[i]`, `cloudSpeed<i + 1>`, the layer's texture). */
export type SkyCloudLayer = {
  /** `cloudHeightPer[i]`. */
  readonly heightPer: number;
  /** `cloudSpeed<i + 1>`: texture units per 32 ms tick along the wind. */
  readonly speed: number;
  /** The layer's RGBA texture (repeating, sRGB, not flipped); the caller owns it. */
  readonly texture: Texture;
};

/** What the sky is built from. */
export type SkyOptions = {
  /** The sixth face (`renderBottomTexture`), loaded like the others; the box has no bottom without it. */
  readonly bottom?: Texture;
  /**
   * The cloud layers, in `.dml` order, and the wind's xy that `Sky::initSkyData` normalises into the scroll direction
   * (`bin:0x6108a0`).
   */
  readonly clouds?: {
    readonly layers: readonly SkyCloudLayer[];
    readonly wind: readonly [number, number];
  };
  /** The five face textures, sides 0 to 3 then the top, already loaded (clamped, not flipped). */
  readonly faces: readonly [Texture, Texture, Texture, Texture, Texture];
  readonly fog: readonly [number, number, number];
  /** `noRenderBans`: no fog bans, and the box sides are not clipped at the lower ban (`Sky::renderSkyBox` `bin:0x60c6a0`). */
  readonly noRenderBans?: boolean;
  readonly params: SkyParams;
  /** The face textures' width, which sets the clamp border of the texture coordinates (`sky.cc:1198`). */
  readonly textureSize: number;
};

/** Creates the sky: a group at the camera that `follow` keeps centred and re-fogs for the camera's height. */
export const createSky = ({
  bottom,
  clouds,
  faces,
  fog,
  noRenderBans = false,
  params,
  textureSize
}: SkyOptions) => {
  const { half, radius, sphereHeight } = skyBox(params.visibleDistance);
  const [first] = faces;
  const boxData = skyFaces(half, textureSize, bottom !== undefined);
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
  // Variables, so the matrix products run once per fragment: as plain expressions every use below would repeat them.
  const direction = cameraWorldMatrix
    .mul(vec4(view.xyz, 0))
    .xyz.toVar('skyDirection');
  const sideAxis = direction.x
    .abs()
    .max(direction.z.abs())
    .toVar('skySideAxis');
  // The same ray in Torque axes (x, y forward, z up), which the cloud layers' points use.
  const torqueDirection = vec3(direction.x, direction.z.negate(), direction.y);

  // The box face a ray leaves through: sides 0 to 3 are the box planes z = +half, x = +half, z = -half and x = -half in
  // scene axes (`skyFaces`), 4 the top, 5 the bottom (drawn only with `renderBottomTexture`).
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

  // The cloud layers (T-231) and their blend domain: the original blends them on its 8-bit framebuffer.
  const cloudLayers = (clouds?.layers ?? []).map((layer) =>
    createCloudLayer({
      heightPer: layer.heightPer,
      radius,
      speed: cloudSpeed(
        windDirection(clouds?.wind[0] ?? 0, clouds?.wind[1] ?? 0),
        layer.speed
      ),
      texture: layer.texture
    })
  );
  const cloudEncoded = uniform(1);
  // A ray's cloud clip: the four planes of `Sky::render` keep a point where `z >= lower / half * max(|x|, |y|)`.
  const cloudKeep = direction.y.mul(half).div(sideAxis).greaterThanEqual(lower);

  /**
   * The box's texel for a face index along the fragment's ray, with the cloud layers drawn over it, and a validity flag in
   * `a`: 0 where the original draws no box (a side below the lower ban, which `sgUtil_clipToPlane` removes, `sky.cc:861`,
   * or the bottom without `renderBottomTexture`), so the viewport still holds the clear colour. `gate` lets a caller skip the
   * cloud cast for fragments it will discard.
   */
  /**
   * Whether the original draws a ray's face: sides are clipped at the lower ban unless `noRenderBans` (`bin:0x60c6a0`:
   * `sgUtil_clipToPlane` only while `Sky+0xecc` is 0); the top always; the bottom only with its texture. Cheap, so the box
   * discards before it fetches any texel (the fragments below the lower ban are most of a frame).
   */
  const drawnFace = (faceIndex: Node<'float'>) =>
    faceIndex
      .greaterThan(3.5)
      .select(
        faceIndex.lessThan(4.5).or(bool(bottom !== undefined)),
        noRenderBans ? bool(true) : cloudKeep
      );

  /**
   * The sky texel function along the fragment's ray. `analytic` samples with exact gradients (the bans, whose face is picked
   * per fragment); otherwise the implicit derivatives (the box, one face per primitive).
   */
  const makeSkyTexel = (analytic: boolean) =>
    Fn(([faceIndex, gate]: [Node<'float'>, Node<'bool'>]) => {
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
      // The top runs `v` along scene z, the bottom against it (`P[5], P[6], P[7], P[8]` take texture (0, 0), (1, 0), (1, 1), (0, 1)).
      const vDir = isTop.select(
        faceIndex.greaterThan(4.5).select(direction.z.negate(), direction.z),
        direction.y.negate()
      );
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
      ).toVar('skyCoords');

      // The ban path picks the face per fragment (`rayFace`), so a pixel quad can straddle a box edge, where the implicit
      // derivatives of `coords` jump between two faces' mappings and the mip level (and so the pixel) is not stable from
      // frame to frame (T-274: eight pixels of one column differed between two identical captures). The gradients below are
      // the exact derivatives of this face's mapping along the ray, which is smooth across the quad, so the level is the one
      // the box draw (one face per fragment, implicit derivatives) selects.
      /** The change of the mapping's `(u, v)` along one screen axis, for the ray direction's change `d` along it. */
      const slope = (d: Node<'vec3'>) => {
        const uChange = faceIndex
          .lessThan(0.5)
          .select(
            d.x,
            faceIndex
              .lessThan(1.5)
              .select(
                d.z.negate(),
                faceIndex
                  .lessThan(2.5)
                  .select(
                    d.x.negate(),
                    faceIndex.lessThan(3.5).select(d.z, d.x)
                  )
              )
          );
        const vChange = isTop.select(
          faceIndex.greaterThan(4.5).select(d.z.negate(), d.z),
          d.y.negate()
        );
        const sideComponent = faceIndex
          .lessThan(0.5)
          .or(faceIndex.greaterThan(1.5).and(faceIndex.lessThan(2.5)))
          .select(direction.z.sign().mul(d.z), direction.x.sign().mul(d.x));
        const axisChange = isTop.select(
          direction.y.sign().mul(d.y),
          sideComponent
        );
        const squared = axis.mul(axis);

        return vec2(
          uChange
            .mul(axis)
            .sub(uDir.mul(axisChange))
            .div(squared)
            .mul(0.5 * (hi - lo)),
          vChange
            .mul(axis)
            .sub(vDir.mul(axisChange))
            .div(squared)
            .mul(0.5)
            .mul(vMax.sub(lo))
        );
      };
      const gradX = slope(dFdx(direction));
      const gradY = slope(dFdy(direction));
      /** Samples one face at its camera-ray intersection. */
      const sample = (index: number) => {
        const node = textureNode(
          (index === 5 ? bottom : faces[index]) ?? first,
          coords
        );

        return analytic ? node.grad(gradX, gradY) : node;
      };
      const picked = vec4(0, 0, 0, 1).toVar();

      if (analytic) {
        // Explicit gradients need no quad neighbours, so one fetch per fragment: the selects below fetch all six faces.
        /** Assigns one face's texel. */
        const take = (index: number) => () => {
          picked.assign(sample(index));
        };

        If(faceIndex.lessThan(0.5), take(0))
          .ElseIf(faceIndex.lessThan(1.5), take(1))
          .ElseIf(faceIndex.lessThan(2.5), take(2))
          .ElseIf(faceIndex.lessThan(3.5), take(3))
          .ElseIf(faceIndex.lessThan(4.5), take(4))
          .Else(take(5));
      } else {
        picked.assign(
          faceIndex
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
                      faceIndex
                        .lessThan(3.5)
                        .select(
                          sample(3),
                          faceIndex.lessThan(4.5).select(sample(4), sample(5))
                        )
                    )
                )
            )
        );
      }
      const drawn = drawnFace(faceIndex);
      const boxed = picked.rgb;
      const clouded = cloudLayers.reduce(
        (destination, layer) =>
          layer.composite(
            destination,
            torqueDirection,
            cloudKeep,
            gate,
            cloudEncoded
          ),
        boxed
      );

      return vec4(clouded, drawn.select(float(1), float(0)));
    });
  /** The box draws one face per fragment, so its implicit derivatives are exact. */
  const skyTexel = makeSkyTexel(false);
  /** The bans pick the face per fragment (`rayFace`): analytic gradients, stable across box edges. */
  const banSkyTexel = makeSkyTexel(true);

  /** The box's colour node; `throughModern` hands the Modern curve and grade the colour they show as Classic does. */
  const boxColour = (throughModern: boolean) =>
    Fn(() => {
      // Clipped fragments leave before any fetch, as the stock draw's clip plane does (T-274: the fetches first cost a third of the frame).
      If(drawnFace(face).not(), () => {
        Discard();
      });

      const texel = skyTexel(face, bool(true));

      return vec4(
        throughModern
          ? classicSurfaceThroughOutput(texel.rgb, float(1))
          : texel.rgb,
        1
      );
    })();
  // One draw for five faces. The Classic node stays the material's while no Modern grade is mounted (Classic's program
  // and frame unchanged).
  const classicBoxColour = boxColour(false);
  // T-517 Part G: a map look that keeps the Classic painted box under the Modern clouds shows it as Classic does.
  let modernBoxColour: typeof classicBoxColour | undefined;

  boxMaterial.colorNode = classicBoxColour;
  /** Puts the Modern box colour on while a Modern grade is mounted and the map look shows the Classic box. */
  const syncBoxColour = () => {
    const modern = LIQUID_COMPENSATION.value === 1 && activeLook.classicSkyBox;

    modernBoxColour ??= modern ? boxColour(true) : undefined;

    const next = modern ? modernBoxColour : classicBoxColour;

    if (next !== undefined && boxMaterial.colorNode !== next) {
      boxMaterial.colorNode = next;
      boxMaterial.needsUpdate = true;
    }
  };
  boxMaterial.depthTest = false;
  boxMaterial.depthWrite = false;
  boxMaterial.fog = false;
  // T-455: under the Modern fog the box takes the fog of its ray out to the fog's range, times `skyAffect`.
  markModernFog(boxMaterial, 'sky');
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
  // T-231: a ban fragment of alpha 0 leaves the destination as it is (`dst * 1 + fog * 0`), so it is discarded and the cloud
  // cast runs only where a ban shows (the top fan and the upper strip are alpha 0 on a clear camera).
  /**
   * The bans' colour node. `throughModern` hands the blended colour through the Modern output's inverse, as the box does
   * (`boxColour`), so under a mounted grade the bans show the Classic colour they show under the Classic output; the
   * Classic node is the one the material keeps while no Modern output is mounted (Classic's program unchanged).
   */
  const banColour = (throughModern: boolean) =>
    Fn(() => {
      If(banAlpha.lessThanEqual(0), () => {
        Discard();
      });

      const banTexel = banSkyTexel(rayFace, banAlpha.greaterThan(0));
      const backdrop = mix(color, banTexel.rgb, banTexel.a);
      const encodedColor = sRGBTransferEOTF(
        mix(
          sRGBTransferOETF(backdrop) as Node<'vec3'>,
          sRGBTransferOETF(color) as Node<'vec3'>,
          banAlpha
        )
      ) as Node<'vec3'>;
      const blended = mix(color, encodedColor, encodedBlend);

      return vec4(
        throughModern
          ? classicSurfaceThroughOutput(blended, float(1))
          : blended,
        mix(banAlpha, float(1), encodedBlend)
      );
    })();
  const classicBanColour = banColour(false);
  // The Modern-output variant, built on first use (the Modern output is mounted by any setting above `classic`).
  let modernBanColour: typeof classicBanColour | undefined;

  banMaterial.colorNode = classicBanColour;
  /** Puts the bans' Modern-output colour on while the Modern output is mounted, the Classic colour otherwise. */
  const syncBanColour = () => {
    const modern = LIQUID_COMPENSATION.value === 1;
    const next = modern
      ? (modernBanColour ??= banColour(true))
      : classicBanColour;

    if (banMaterial.colorNode !== next) {
      banMaterial.colorNode = next;
      banMaterial.needsUpdate = true;
    }
  };
  banMaterial.blending = CustomBlending;
  banMaterial.blendSrc = SrcAlphaFactor;
  banMaterial.blendDst = OneMinusSrcAlphaFactor;
  banMaterial.blendSrcAlpha = ZeroFactor;
  banMaterial.blendDstAlpha = OneFactor;
  banMaterial.depthTest = false;
  banMaterial.depthWrite = false;
  banMaterial.fog = false;
  // T-517 Part I: under the Modern fog the bans are hidden and the horizon layer draws their profile in the mission's
  // colour as Classic displays it, inside the sky's and the fog's own nodes (`horizon-layer.ts`), so the band no longer
  // goes through the Modern grade uncompensated (world_5's amber band read maroon) and every Modern sky (box,
  // atmosphere, clouds) takes it alike. (T-455 had the bans take the layer fog as the box does.)
  // spec: docs/modern-rendering/fog.md#the-horizon-layer-t-517-part-i
  markModernFog(banMaterial, 'classic-only');
  // The layer reads this colour object itself: the inspector's fog colour moves it with the bans'.
  HORIZON_LAYER.colour.value = color.value;
  banMaterial.side = DoubleSide;
  banMaterial.toneMapped = false;

  const bans = new Mesh(banGeometry, banMaterial);

  bans.name = 'sky:bans';
  bans.renderOrder = BAN_RENDER_ORDER;
  bans.frustumCulled = false;

  // Dev inspector switches: a layer the inspector hides stays hidden whatever the camera height says.
  const layers = { bans: true, box: true, clouds: true };
  // T-455 attempt 3: the backdrop. The original clears to the fog colour and draws the box without a bottom (five faces,
  // clipped at the bans' lower limit), so below the bans the frame is the clear colour (`scene.background`). Under the
  // Modern fog that clear colour stayed the mission's `fogColor` while the fogged ground and the fogged bans just above
  // took the layer fog: world_4's horizon stepped from (169, 92, 31) above to (166, 86, 0) below at every level
  // (`work/gaps/before`). The backdrop is that clear colour as a sphere around the camera, hidden in Classic (nothing
  // in the Classic frame changes) and fogged as the sky by the Modern fog (`sky-backdrop`), so what lies below the box
  // takes the same `c x T + L` of its ray as the bans and the far ground.
  // spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
  const backdropGeometry = new SphereGeometry(half, 32, 16);
  const backdropMaterial = new MeshBasicNodeMaterial();

  // T-517: the clear colour as Classic displays it, through the inverse of the Modern output (0 compensation under the
  // Classic output), as the liquid surfaces and the horizon layer take it.
  backdropMaterial.colorNode = vec4(
    classicSurfaceThroughOutput(color as unknown as Node<'vec3'>, float(1)),
    1
  );
  backdropMaterial.depthTest = false;
  backdropMaterial.depthWrite = false;
  backdropMaterial.fog = false;
  backdropMaterial.side = BackSide;
  backdropMaterial.toneMapped = false;
  backdropMaterial.visible = false;
  markModernFog(backdropMaterial, 'sky-backdrop');

  const backdrop = new Mesh(backdropGeometry, backdropMaterial);

  backdrop.name = 'sky:backdrop';
  backdrop.renderOrder = BACKDROP_RENDER_ORDER;
  backdrop.frustumCulled = false;

  /** True while this sky showed the backdrop for the Modern output alone (no Modern fog marked it). */
  let backdropForced = false;
  const group = new Group();

  group.name = 'sky';
  group.add(backdrop, box, bans);

  // The last ban values the mesh was built for (NaN until the first build); the mesh is rebuilt on a change only.
  let lastLower = Number.NaN;
  let lastUpper = Number.NaN;
  let lastAlphaLower = Number.NaN;
  let lastAlphaUpper = Number.NaN;
  const bansScratch: MutableSkyBans = {
    alphaLower: 0,
    alphaUpper: 0,
    depthInFog: 0,
    drawBans: false,
    drawBox: false,
    lower: 0,
    upper: 0
  };
  /** Whether the last camera height draws the cloud layers (`alphaBan[1] < 1 || depthInFog < 0`). */
  let drawClouds = false;

  /**
   * Applies the state for a camera at Torque height `camera.y` (the scene's up axis) and rebuilds the ban triangles when it changed their
   * heights or alphas. The ban buffers are mutated in place: this runs every frame and holds a few hundred floats.
   */
  const setCameraHeight = (camera: { readonly y: number }) => {
    const state = skyBansInto(params, camera, bansScratch);

    // The horizon layer's profile: the bans this camera height draws (written on a change only).
    setHorizonBans(state, half, sphereHeight);

    // T-517: under the Modern output with the Classic fog (Volumetrics `classic`, another setting above it) nothing
    // marks the backdrop, and the uncompensated clear colour showed as a dark band between the far plane's edge and the
    // sky box (world_4: (128, 40, 0) against the lava's haze, `work/look-pass/band`). The backdrop covers it there too.
    // spec: docs/modern-rendering/fog.md#the-backdrop-under-the-modern-output-t-517
    const output = LIQUID_COMPENSATION.value === 1;

    if (output && !backdropMaterial.visible) {
      backdropMaterial.visible = true;
      backdropForced = true;
    } else if (!output && backdropForced) {
      // The Modern fog owns the flag while it marks the material (`features/fog.ts` sets `fog`).
      if (!backdropMaterial.fog) backdropMaterial.visible = false;
      backdropForced = false;
    }

    syncBoxColour();
    syncBanColour();
    encodedBlend.value = skyBansParams.encodedBlend ? 1 : 0;
    cloudEncoded.value = skyCloudParams.encodedBlend ? 1 : 0;
    box.visible = state.drawBox && layers.box;
    // The Modern sky draws the bans' profile itself while it is on screen (`horizon-layer.ts` `HORIZON_SKY`).
    // spec: docs/modern-rendering/fog.md#the-bans-under-the-modern-sky
    bans.visible =
      state.drawBans && layers.bans && !noRenderBans && !HORIZON_SKY.drawn;
    drawClouds = state.drawBans;

    // `Sky::render` draws layers `0 .. min(smNumCloudsOn, mNumCloudLayers)` while `smCloudsOn` holds.
    for (let index = 0; index < cloudLayers.length; index += 1) {
      const layer = cloudLayers[index];

      if (layer !== undefined) {
        layer.enabled.value =
          skyCloudParams.enabled &&
          layers.clouds &&
          index < skyCloudParams.maxLayers
            ? // spec: docs/specs/game/scenes/validation.md#render-levers
              // The `sky.cloudCover` lever scales the layer's alpha; its default 1 is the original's draw (T-452).
              skyLookParams.cloudCover
            : 0;
      }
    }

    if (
      state.lower === lastLower &&
      state.upper === lastUpper &&
      state.alphaLower === lastAlphaLower &&
      state.alphaUpper === lastAlphaUpper
    ) {
      return;
    }

    lastLower = state.lower;
    // Only when it changed: a double stored into a node's tagged `value` is a new heap number per store (T-340).
    lower.value = state.lower;
    lastUpper = state.upper;
    lastAlphaLower = state.alphaLower;
    lastAlphaUpper = state.alphaUpper;

    const count = skyBanMeshInto(
      params,
      state,
      banPositions.array as Float32Array,
      banAlphas.array as Float32Array
    );

    banPositions.needsUpdate = true;
    banAlphas.needsUpdate = true;
    banGeometry.setDrawRange(0, count);
  };

  // Above every fog volume until the first frame names the camera.
  setCameraHeight({ y: Number.MAX_SAFE_INTEGER });

  return {
    /** The fog-coloured bans' colour uniform (a `Color`); the inspector moves it with the fog colour. */
    banColor: color,
    /** Releases the geometry and materials; the textures belong to the caller. */
    dispose: () => {
      geometry.dispose();
      banGeometry.dispose();
      backdropGeometry.dispose();
      boxMaterial.dispose();
      banMaterial.dispose();
      backdropMaterial.dispose();
      clearHorizonBans();
    },
    /**
     * Centres the sky on the camera (three.js coordinates, so the Torque height is `y`) and re-fogs for its height. With the
     * clock `clock.seconds` (an object, so no double is boxed for the call, T-340) it also scrolls the cloud layers a layer that draws this frame (`Cloud::render` then `updateCoord`).
     */
    follow: (
      position: { x: number; y: number; z: number },
      clock?: { readonly seconds: number }
    ) => {
      // Field stores: `set(x, y, z)` is a call that boxes its doubles when not inlined (T-340).
      group.position.x = position.x;
      group.position.y = position.y;
      group.position.z = position.z;
      // The position itself, not `position.y`: a double passed to a call that is not inlined is boxed (T-360, P5).
      setCameraHeight(position);

      if (clock !== undefined && drawClouds && skyCloudParams.enabled) {
        // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
        for (let index = 0; index < cloudLayers.length; index += 1) {
          cloudLayers[index]?.step(clock);
        }
      }
    },
    group,
    /** Dev inspector switches for the sky box and the bans. */
    layers,
    /** The lower and upper limits the last `follow` computed, for read-outs. */
    state: () => ({ lower: lower.value })
  };
};
