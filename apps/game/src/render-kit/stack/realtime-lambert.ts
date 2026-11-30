// The real-time lighting model of the Modern frame (T-453, `lighting.model: "realtime"`; stylized pass T-517):
// diffuse-first Lambert over three.js's own lights, so the sun (one `DirectionalLight`), the ambient (a
// `HemisphereLight`) and every contribution of the `lighting` seam (`getShadow`, `getAO`, `getGI`, `getSunTerm`)
// reach the material the way three.js wires them.
//
// Stylized direct light (T-517, authored Modern look values):
//   - soft wrapped terminator on shapes (not interiors or terrain), preserving the DTS zero-normal mask (`dtsDiffuse`);
//   - tight, low-energy cavity-masked direct sun specular strictly on the metal classes and glass;
//   - subtle lit-side-only sky-tinted rim on bots (`player`, `bot_g202`), masked by N.L, sun visibility and AO;
//   - records `sunVisibility` as a TSL property so `material-reflection.ts` occludes environment reflections in shadow
//     without extra shadow-map taps.
// spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
// spec: docs/modern-rendering/lighting-shadows.md#stylized-direct-lighting-t-517
import {
  BRDF_Lambert,
  diffuseColor,
  dot,
  float,
  max,
  mix,
  normalView,
  positionViewDirection,
  property,
  renderGroup,
  smoothstep,
  uniform,
  vec3
} from 'three/tsl';
import { type Material, type Node, PhongLightingModel } from 'three/webgpu';

import { dtsDiffuse } from './dts-diffuse.ts';
import {
  reflectionTuning,
  specExponentOf
} from './features/reflection-params.ts';
import {
  classCavityMasked,
  isBotMaterial,
  REFLECTIVE_TABLE,
  reflectiveClassOf
} from './features/reflective-materials.ts';

/** What three.js hands a lighting model's `direct` (r187 `LightingModel.js`, `AnalyticLightNode.js` `setupDirect`). */
type DirectInput = Parameters<PhongLightingModel['direct']>[0];

/** What three.js hands a lighting model's `start` and `indirect` (r187 `LightingModel.js`). */
type ModelBuilder = Parameters<PhongLightingModel['indirect']>[0];

/** Linear Rec. 709 luminance weights. */
const LUMA = vec3(0.2126, 0.7152, 0.0722);

/**
 * Shader-scoped sun visibility (`[0, 1]`, combining CSM, contact shadows, micro-shadow, static sun shadow and cloud
 * shadow) written by {@link RealtimeLambertModel.direct} and read by `material-reflection.ts` for shadow specular
 * occlusion. Defaults to `1` via its placeholder when no directional sun ran (e.g., baked materials).
 */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const sunVisibility = property(
  'float',
  'botzinSunVisibility',
  float(1)
) as unknown as Node<'float'>;

/** Live shading uniforms updated once a frame from `reflectionTuning` (zero per-frame allocation). */
const SHAPE_WRAP = uniform(reflectionTuning.shapeWrap)
  .setGroup(renderGroup)
  .onFrameUpdate(() => reflectionTuning.shapeWrap);
const SUN_SPEC_GAIN = uniform(reflectionTuning.sunSpecGain)
  .setGroup(renderGroup)
  .onFrameUpdate(() => reflectionTuning.sunSpecGain);
const CAVITY_MIN = uniform(reflectionTuning.cavityMin)
  .setGroup(renderGroup)
  .onFrameUpdate(() => reflectionTuning.cavityMin);
const CAVITY_MAX = uniform(reflectionTuning.cavityMax)
  .setGroup(renderGroup)
  .onFrameUpdate(() => reflectionTuning.cavityMax);
const BOT_RIM_STRENGTH = uniform(reflectionTuning.botRimStrength)
  .setGroup(renderGroup)
  .onFrameUpdate(() => reflectionTuning.botRimStrength);
const BOT_RIM_POWER = uniform(reflectionTuning.botRimPower)
  .setGroup(renderGroup)
  .onFrameUpdate(() => reflectionTuning.botRimPower);

/** A material's DTS flags (`extras.dts.dtsFlags`), if carried in `userData`. */
const dtsFlagsOf = (material: Material) => {
  const { dts } = material.userData as { dts?: { dtsFlags?: unknown } };

  return typeof dts?.dtsFlags === 'number' ? dts.dtsFlags : undefined;
};

/**
 * Three.js divides diffuse by pi (`BRDF_Lambert`) and does not scale light colours since r155, so a light whose colour is
 * the mission's value lights a white surface with that value only at intensity pi. The real-time sun and ambient use it.
 */
export const REALTIME_LIGHT_INTENSITY = Math.PI;

/** A `lighting` contribution's hook over a light's colour in the direct term (T-460). */
// spec: docs/modern-rendering/clouds.md#8-cloud-shadows
export type SunTermHook = (
  colour: Node<'vec3'>,
  lightNode: object,
  builder: unknown
) => Node<'vec3'>;

/**
 * Stylized Lambert diffuse with DTS zero-normal mask, soft wrap on shapes, cavity-masked direct sun specular on metal
 * classes and glass only, and a subtle lit-side sky-tinted rim on bots (T-517).
 */
// spec: docs/modern-rendering/lighting-shadows.md#stylized-direct-lighting-t-517
export class RealtimeLambertModel extends PhongLightingModel {
  /** Lit-side sun factor (`smoothstep(0, 0.35, N.L) * sunVis * dtsDiffuse`) cached for bot rim in `indirect`. */
  private botLitSide: Node<'float'> | undefined;

  /** Diffuse-first: stock Phong specular stays off; metal/glass highlights run explicitly below. */
  constructor() {
    super(false);
  }

  /** `N.L` (soft-wrapped on shapes) times the light, masked by DTS normals, plus metal/glass sun spec and sunVis. */
  override direct(input: DirectInput, builder?: unknown) {
    const build = builder as
      | undefined
      | {
          readonly context?: { readonly getSunTerm?: SunTermHook };
          readonly material?: Material | null;
        };
    const lightNode = (
      input as {
        readonly lightNode?: {
          readonly baseColorNode?: Node<'vec3'> | null;
          readonly light?: { readonly isDirectionalLight?: boolean };
        };
      }
    ).lightNode;
    // The `lighting` seam's sun-term hook (T-460, the cloud shadow): a contribution may scale a light's colour here,
    // with or without the light's shadow map (`getShadow` runs only for a light that casts).
    const getSunTerm = build?.context?.getSunTerm;
    const rawLightColor = input.lightColor as Node<'vec3'>;
    const lightColor =
      getSunTerm === undefined
        ? rawLightColor
        : getSunTerm(rawLightColor, lightNode ?? {}, builder);
    const lightDirection = input.lightDirection as Node<'vec3'>;
    const reflected = input.reflectedLight as unknown as {
      readonly directDiffuse: Node<'vec3'>;
      readonly directSpecular: Node<'vec3'>;
    };
    const material = build?.material ?? null;
    const isInterior = material !== null && 'lightmap' in material;
    const isSun = lightNode?.light?.isDirectionalLight === true;
    const dts = dtsDiffuse();
    const rawDotNL = normalView.dot(lightDirection);
    const dotNL = isInterior
      ? rawDotNL.clamp()
      : rawDotNL.add(SHAPE_WRAP).div(SHAPE_WRAP.add(1)).clamp();
    const irradiance = lightColor.mul(dotNL.mul(dts));

    reflected.directDiffuse.addAssign(
      irradiance.mul(
        BRDF_Lambert({
          diffuseColor: diffuseColor.rgb
        }) as unknown as Node<'vec3'>
      )
    );

    if (!isSun) return;

    // Combined sun shadow visibility (CSM, contact, micro-shadow, static sun, cloud shadow) without extra taps.
    const baseColor = lightNode.baseColorNode ?? rawLightColor;
    const hasShadowTerm =
      (lightNode.baseColorNode !== undefined &&
        lightNode.baseColorNode !== null) ||
      getSunTerm !== undefined;
    const vis = hasShadowTerm
      ? dot(lightColor, LUMA).div(dot(baseColor, LUMA).max(1e-4)).clamp()
      : float(1);

    (sunVisibility as unknown as { assign: (v: Node<'float'>) => void }).assign(
      vis
    );

    if (material === null) return;

    const cls = reflectiveClassOf(material.name, dtsFlagsOf(material));
    const row = REFLECTIVE_TABLE[cls];
    const dotNLClamped = rawDotNL.clamp();

    // Tight, low-energy direct sun highlight on metal classes and glass only, cavity-masked on metals.
    if (row.specStrength > 0) {
      const halfDir = lightDirection.add(positionViewDirection).normalize();
      const dotNH = normalView.dot(halfDir).clamp();
      const lobe = dotNH.max(1e-4).pow(specExponentOf(row.specRoughness));
      const albedo = diffuseColor.rgb;
      const cavity = classCavityMasked(cls)
        ? smoothstep(CAVITY_MIN, CAVITY_MAX, dot(albedo, LUMA))
        : float(1);
      const tint = cls === 'glass' ? vec3(1) : mix(vec3(1), albedo, float(0.5));
      const spec = lightColor
        .mul(1 / Math.PI)
        .mul(dotNLClamped.mul(dts))
        .mul(lobe)
        .mul(row.specStrength)
        .mul(SUN_SPEC_GAIN)
        .mul(cavity)
        .mul(tint);

      reflected.directSpecular.addAssign(spec);
    }

    if (isBotMaterial(material.name)) {
      this.botLitSide = smoothstep(0, 0.35, dotNLClamped).mul(vis).mul(dts);
    }
  }

  /** Indirect Lambert plus the subtle lit-side-only sky-tinted rim on bots (`player`, `bot_g202`). */
  override indirect(builder: ModelBuilder) {
    super.indirect(builder);

    if (this.botLitSide === undefined) return;

    const { ambientOcclusion, irradiance, reflectedLight } =
      builder.context as {
        readonly ambientOcclusion: Node<'float'>;
        readonly irradiance: Node<'vec3'>;
        readonly reflectedLight: { readonly directSpecular: Node<'vec3'> };
      };
    const dotNV = normalView.dot(positionViewDirection).clamp();
    const rimFresnel = dotNV.oneMinus().max(1e-4).pow(BOT_RIM_POWER);
    // Tint the rim by the map's sky irradiance hue so bots sit inside each map's atmosphere without plastic glow.
    const sky = irradiance.div(Math.PI);
    const skyPeak = max(max(sky.r, sky.g), max(sky.b, 0.08));
    const rimTint = mix(vec3(1), sky.div(skyPeak), float(0.75));
    const rim = rimTint
      .mul(rimFresnel)
      .mul(this.botLitSide)
      .mul(ambientOcclusion)
      .mul(BOT_RIM_STRENGTH);

    reflectedLight.directSpecular.addAssign(rim);
  }

  /** Resets per-build bot rim state, then runs three.js's direct + indirect light accumulation. */
  override start(builder: ModelBuilder) {
    this.botLitSide = undefined;
    super.start(builder);
  }
}
