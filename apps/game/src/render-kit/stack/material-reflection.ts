// The reflective materials' hook (T-459, owner addition 2026-11-20; reflections.md "Reflective materials"): shape and
// interior materials register here, and while a Reflection quality level above `classic` is built their lit colour
// gains `F x amount x reflection( R, roughness )` from the class of `reflective-materials.ts`, before the fog. With no
// source (Classic) `withMaterialReflection` returns the lit colour node itself and the cache key suffix is empty, so the
// Classic shaders are the ones built today. The pre-pass's normal target carries a marker in its alpha
// (`reflectiveMarker`) so the `ultra` march knows which opaque pixels to march.
// spec: docs/modern-rendering/reflections.md#reflective-materials
import {
  cameraPosition,
  diffuseColor,
  dot,
  float,
  max,
  mix,
  normalWorld,
  positionWorld,
  reflect,
  renderGroup,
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
  type ReflectionTuning
} from './features/reflection-params.ts';
import {
  MATERIAL_F0,
  REFLECTIVE_CLASSES,
  type ReflectiveClass,
  reflectiveClassOf
} from './features/reflective-materials.ts';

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

/** T-467: the share of the albedo's hue every material reflection takes (`reflections.albedoTint`). */
const ALBEDO_TINT = uniform(0.7).setGroup(renderGroup);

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
  const fresnel = float(MATERIAL_F0).add(
    float(1 - MATERIAL_F0).mul(cosTheta.oneMinus().pow(5))
  );
  // T-467: the reflection takes the albedo's hue by `albedoTint` (the albedo over its brightest channel, so the paint's
  // colour without its darkness), as painted and plated metal reflect in their own colour rather than a grey sheen.
  const albedo = diffuseColor.rgb;
  const hue = albedo.div(max(max(albedo.r, albedo.g), max(albedo.b, 0.05)));
  const term = source
    .radiance(direction, roughness, source.screen)
    .mul(mix(vec3(1), hue, ALBEDO_TINT))
    .mul(fresnel.mul(amount));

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
};

/** The scratch record of {@link updateClassUniforms}. */
const scratch: ClassValues = { amount: 0, roughness: 1 };

/** How many materials are registered (read-outs). */
export const reflectiveMaterialCount = () => tracked.size;

/**
 * The pre-pass normal target's alpha: 1 for a material the `ultra` march should march (non-matte, a source that marches
 * materials), else 0. Read once per material build: the material's cache key carries the source, so it is rebuilt.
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
      classOfMaterial(material) !== 'matte';

    return float(marches ? 1 : 0);
  }
}

/** The marker node the pre-pass writes into its normal target's alpha. */
export const reflectiveMarker =
  new ReflectiveMarkerNode() as unknown as Node<'float'>;
