// The reflective materials' hook (T-459, owner addition 2026-11-20; T-517 shading pass; reflections.md "Reflective
// materials"): shape and interior materials register here, and while a Reflection quality level above `classic` is
// built their lit colour gains a roughness-attenuated, cavity-masked, AO- and shadow-occluded reflection term from the
// class of `reflective-materials.ts`, before the fog. With no source (Classic) `withMaterialReflection` returns the lit
// colour node itself and the cache key suffix is empty, so the Classic shaders are unchanged. The pre-pass's normal
// target carries a marker in its alpha (`reflectiveMarker`) only for classes at or below `SSR_MAX_ROUGHNESS` (`glass`),
// so `ultra` screen-space reflections never turn rough steel plates or bots into mirrors.
// spec: docs/modern-rendering/reflections.md#reflective-materials
import {
  ambientOcclusion,
  cameraPosition,
  diffuseColor,
  dot,
  float,
  mix,
  normalWorld,
  positionWorld,
  reflect,
  renderGroup,
  smoothstep,
  uniform,
  vec3
} from 'three/tsl';
import {
  type Material,
  Node,
  type NodeBuilder,
  type UniformNode
} from 'three/webgpu';

import {
  classTuning,
  type ClassValues,
  reflectionTuning,
  type ReflectionTuning
} from './features/reflection-params.ts';
import {
  classCavityMasked,
  classMarchesScreen,
  MATERIAL_F0,
  REFLECTIVE_CLASSES,
  type ReflectiveClass,
  reflectiveClassOf
} from './features/reflective-materials.ts';
import { sunVisibility } from './realtime-lambert.ts';

/** Linear Rec. 709 luminance weights for the albedo cavity mask. */
const LUMA = vec3(0.2126, 0.7152, 0.0722);

/** What a built Reflection quality level hands the materials. */
export type MaterialReflectionSource = {
  /** Changes with every built instance, so a material's program is rebuilt over the new resources. */
  readonly key: string;
  /** The reflected radiance along `direction` (world axes) at a roughness; `screen` adds the march where it is built. */
  readonly radiance: (
    direction: Node<'vec3'>,
    roughness: Node<'float'>,
    screen: boolean
  ) => Node<'vec3'>;
  /** Whether the opaque materials march this level (`ultra`). */
  readonly screen: boolean;
};

/** Each class's live amount and roughness (the levers write them through `updateClassUniforms`). */
const CLASS_UNIFORMS = Object.fromEntries(
  REFLECTIVE_CLASSES.map((cls) => [
    cls,
    {
      amount: uniform(0).setGroup(renderGroup),
      roughness: uniform(1).setGroup(renderGroup)
    }
  ])
) as unknown as Record<
  ReflectiveClass,
  {
    amount: UniformNode<'float', number>;
    roughness: UniformNode<'float', number>;
  }
>;

/** T-517: live reflection shading uniforms written once a frame from `reflectionTuning`. */
const ALBEDO_TINT = uniform(reflectionTuning.albedoTint).setGroup(renderGroup);
const CAVITY_MIN = uniform(reflectionTuning.cavityMin).setGroup(renderGroup);
const CAVITY_MAX = uniform(reflectionTuning.cavityMax).setGroup(renderGroup);
const SHADOW_OCCLUSION = uniform(reflectionTuning.shadowOcclusion).setGroup(
  renderGroup
);

let source: MaterialReflectionSource | undefined;
const tracked = new Set<Material>();

/** A material's DTS flags (`extras.dts.dtsFlags`, kept in `userData` by the glTF loader), if it has any. */
const dtsFlagsOf = (material: Material) => {
  const { dts } = material.userData as { dts?: { dtsFlags?: unknown } };

  return typeof dts?.dtsFlags === 'number' ? dts.dtsFlags : undefined;
};

/** The class of a material (its name and DTS flags; `reflective-materials.ts`). */
export const classOfMaterial = (material: Material): ReflectiveClass =>
  reflectiveClassOf(material.name, dtsFlagsOf(material));

/**
 * Registers a shape or interior material: a non-matte one is rebuilt whenever the source changes. The registration ends
 * when the material is disposed.
 */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const trackReflectiveMaterial = (material: Material) => {
  if (classOfMaterial(material) === 'matte' || tracked.has(material)) return;

  tracked.add(material);
  material.addEventListener('dispose', function forget() {
    tracked.delete(material);
    material.removeEventListener('dispose', forget);
  });
};

/** The program cache key suffix: empty with no source or for a matte material (Classic keys are unchanged). */
export const materialReflectionKey = (material: Material) =>
  source === undefined || classOfMaterial(material) === 'matte'
    ? ''
    : `:reflect-${source.key}-${classOfMaterial(material)}`;

/**
 * The lit colour (linear) with the material's reflection added, or the lit node itself when no level is built or the
 * material is matte. `visibility` scales the term (the per-vertex haze's `1 - haze` of a self-fogging material).
 *
 * T-517: uses Lagarde roughness-attenuated Schlick Fresnel, an albedo-luminance cavity mask on non-glass surfaces
 * (no normalisation dividing out painted seams), Lagarde specular AO (`ambientOcclusion`), sun-shadow occlusion
 * (`sunVisibility`), and gates screen-space reflections strictly to classes with `roughness <= SSR_MAX_ROUGHNESS`
 * (`glass`).
 */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const withMaterialReflection = (
  material: Material,
  lit: Node<'vec3'>,
  visibility?: Node<'float'>
): Node<'vec3'> => {
  const cls = classOfMaterial(material);

  if (source === undefined || cls === 'matte') return lit;

  const { amount, roughness } = CLASS_UNIFORMS[cls];
  const view = positionWorld.sub(cameraPosition).normalize();
  const direction = reflect(view, normalWorld);
  const cosTheta = dot(view.negate(), normalWorld).max(0);
  // Lagarde roughness-attenuated Fresnel: caps grazing reflectance at `max(1 - roughness, F0)`.
  const f0 = float(MATERIAL_F0);
  const f90 = roughness.oneMinus().max(f0);
  const fresnel = f0.add(f90.sub(f0).mul(cosTheta.oneMinus().max(1e-4).pow(5)));
  const albedo = diffuseColor.rgb;
  const cavityMasked = classCavityMasked(cls);
  const cavity = cavityMasked
    ? smoothstep(CAVITY_MIN, CAVITY_MAX, dot(albedo, LUMA))
    : float(1);
  // Non-glass surfaces tint gently by linear albedo (keeping darkness); smooth glass reflects neutral sky light.
  const tint = cavityMasked ? mix(vec3(1), albedo, ALBEDO_TINT) : vec3(1);
  // Lagarde specular AO (`PhysicalLightingModel.js:908-913`) multiplied by sun shadow occlusion.
  const aoExp = roughness.mul(-16).sub(1).exp2();
  const specAo = cosTheta
    .add(ambientOcclusion)
    .max(1e-4)
    .pow(aoExp)
    .sub(1)
    .add(ambientOcclusion)
    .clamp();
  const shadowOcc = mix(SHADOW_OCCLUSION.oneMinus(), float(1), sunVisibility);
  const useScreen = source.screen && classMarchesScreen(cls);
  const term = source
    .radiance(direction, roughness, useScreen)
    .mul(tint)
    .mul(fresnel.mul(amount).mul(cavity).mul(specAo).mul(shadowOcc));

  return lit.add(visibility === undefined ? term : term.mul(visibility));
};

/** Hands the materials a level's source (or none, for Classic) and rebuilds every registered one. */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const setMaterialReflectionSource = (
  next: MaterialReflectionSource | undefined
) => {
  if (next === source) return;
  source = next;
  for (const material of tracked) material.needsUpdate = true;
};

/** Copies the live class tuning into the class uniforms (once a frame while a level is built). */
export const updateClassUniforms = (tuning: Readonly<ReflectionTuning>) => {
  // An index loop and one scratch record: this runs every frame.
  // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
  for (let index = 0; index < REFLECTIVE_CLASSES.length; index += 1) {
    const cls = REFLECTIVE_CLASSES[index];

    if (cls === undefined) continue;

    const values = classTuning(tuning, cls, scratch);
    const target = CLASS_UNIFORMS[cls];

    target.amount.value = values.amount;
    target.roughness.value = values.roughness;
  }
  ALBEDO_TINT.value = tuning.albedoTint;
  CAVITY_MIN.value = tuning.cavityMin;
  CAVITY_MAX.value = tuning.cavityMax;
  SHADOW_OCCLUSION.value = tuning.shadowOcclusion;
};

/** The scratch record of {@link updateClassUniforms}. */
const scratch: ClassValues = { amount: 0, roughness: 1 };

/** How many materials are registered (read-outs). */
export const reflectiveMaterialCount = () => tracked.size;

/**
 * The pre-pass normal target's alpha: 1 for a material the `ultra` march should march (`classMarchesScreen`: glass
 * only, roughness <= 0.20), else 0. Read once per material build: the material's cache key carries the source, so it
 * is rebuilt.
 */
// spec: docs/modern-rendering/reflections.md#reflective-materials
class ReflectiveMarkerNode extends Node {
  /** The node type name three.js registers nodes under. */
  // eslint-disable-next-line @typescript-eslint/class-literal-property-style -- `Node.type` is an accessor in r187; a field cannot override it
  static get type() {
    return 'ReflectiveMarkerNode';
  }

  /** A float. */
  constructor() {
    super('float');
  }

  /** 1 or 0 for the material being built. */
  override setup(builder: NodeBuilder) {
    const material = (builder as unknown as { material: Material | null })
      .material;
    const marches =
      material !== null &&
      source?.screen === true &&
      classMarchesScreen(classOfMaterial(material));

    return float(marches ? 1 : 0);
  }
}

/** The marker node the pre-pass writes into its normal target's alpha. */
export const reflectiveMarker =
  new ReflectiveMarkerNode() as unknown as Node<'float'>;
