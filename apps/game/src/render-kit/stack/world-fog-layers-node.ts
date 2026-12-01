// The Modern fog on the GPU (T-455): the layer list of `world-fog-layers.ts` as uniforms, and the scene `fogNode` that
// draws it per fragment with the closed form (`low`) or the short march (`medium`, and `high`/`ultra` until the fog
// fog volume (Volumetrics `high`, `ultra`) replaces this evaluator through the same seam). Every material that three.js fogs gets `c x T + L`
// in linear space, by its blending (fog.md "Blend modes"); the skybox gets the fog of its ray out to the fog's range,
// scaled by `skyAffect`. The sun in-scatter reads the scene lighting's own sun (its direction and colour), so the `sky`
// levers move it. The layer values are uniforms written on a lever, a seed or an underwater switch, never per frame.
// spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
import {
  abs,
  cameraPosition,
  clamp,
  exp,
  float,
  Fn,
  If,
  int,
  Loop,
  max,
  min,
  mix,
  normalize,
  output,
  positionWorld,
  pow,
  property,
  renderGroup,
  select,
  smoothstep,
  uniform,
  vec3,
  vec4
} from 'three/tsl';
import {
  AdditiveBlending,
  type Color,
  CustomBlending,
  type Material,
  MultiplyBlending,
  type Node,
  OneFactor,
  Vector3,
  Vector4
} from 'three/webgpu';

import {
  applyHorizonLayer,
  horizonFarShareNode,
  horizonWeight
} from './horizon-layer.ts';
import { activeLook } from './modern-look.ts';
import {
  type FogLayer,
  HORIZONTAL_DY,
  ISOTROPIC_PHASE,
  MARCH_STEPS_RANGE,
  MAX_FOG_LAYERS,
  SMALL_EXPONENT
} from './world-fog-layers.ts';

/** T-467: the map look's abyss shade (`activeLook.abyssShade`), one shared uniform read each frame. */
const ABYSS_SHADE = uniform(1).onFrameUpdate(() => activeLook.abyssShade);

/**
 * T-517 Part G: 0 while the map look shows the Classic painted sky box (`activeLook.classicSkyBox`), which then takes no
 * Modern fog above the horizon band, as the Classic sky takes only its bans there; 1 otherwise (the atmosphere's share).
 */
const SKY_AFFECT_SCALE = uniform(1).onFrameUpdate(() =>
  activeLook.classicSkyBox ? 0 : 1
);

/** How a material marks itself for the Modern fog: `userData.modernFog` (userData is not in three's material cache key). */
export type ModernFogMark =
  /** Hidden while the Modern fog is on (the Classic sky's fog bans: the layers draw the horizon join instead). */
  | 'classic-only'
  /** Fogged by the scene's fog node while the Modern fog is on, though it fogs itself (or not at all) in Classic. */
  | 'fog'
  /**
   * Fogs itself with the original's haze at every level (a Modern liquid surface, T-517 Part H): the layer fog leaves
   * its colour as it is.
   */
  | 'own-haze'
  /** The skybox: the fog of its ray out to the fog's range, times `skyAffect`. */
  | 'sky'
  /**
   * Hidden in Classic; drawn and fogged as the sky while the Modern fog is on: the backdrop that stands in for the
   * Classic clear colour below the sky box (`sky.ts`, T-455 attempt 3).
   */
  | 'sky-backdrop';

/** The mark of a material, if any. */
export const modernFogMarkOf = (
  material: Material
): ModernFogMark | undefined => {
  const mark: unknown = material.userData.modernFog;

  return mark === 'classic-only' ||
    mark === 'fog' ||
    mark === 'own-haze' ||
    mark === 'sky' ||
    mark === 'sky-backdrop'
    ? mark
    : undefined;
};

/** Marks a material for the Modern fog; Classic ignores the mark (it lives in `userData`). */
// spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
export const markModernFog = <M extends Material>(
  material: M,
  mark: ModernFogMark
): M => {
  material.userData.modernFog = mark;

  return material;
};

/**
 * One layer slot's uniforms; a slot past the list has density 0. `shape` is `( start, density, growth / range,
 * relativeToCamera )`, `heights` `( floor, floorFalloff, ceiling, ceilingFalloff )`, `sun` the sun tint times the sun
 * weight (the light's colour multiplies it in the shader).
 */
const createSlot = () => ({
  ambient: uniform(new Vector3()).setGroup(renderGroup),
  anisotropy: uniform(0).setGroup(renderGroup),
  heights: uniform(new Vector4()).setGroup(renderGroup),
  shape: uniform(new Vector4()).setGroup(renderGroup),
  sun: uniform(new Vector3()).setGroup(renderGroup)
});

/** The sun light the in-scatter follows: a three.js `DirectionalLight`'s colour and position (toward the sun). */
export type FogSunLight = Readonly<{ color: Color; position: Vector3 }>;

/**
 * The fog volume's per-fragment read (T-462, `fog-volume.ts` `lookup`): the transmittance and in-scatter to a world point
 * at a distance from the volume's camera, and whether the point is inside the volume's frustum.
 */
export type FogVolumeLookup = (
  point: Node<'vec3'>,
  distance: Node<'float'>
) => Readonly<{
  inside: Node<'bool'>;
  light: Node<'vec3'>;
  transmittance: Node<'float'>;
}>;

/** The evaluator a node is built for: `volume` reads the froxel fog volume (T-462) and takes the closed form outside it. */
export type LayerEvaluator = 'closed-form' | 'march' | 'volume';

/** One slot. */
export type Slot = ReturnType<typeof createSlot>;

/** Writes one layer into a slot. */
const writeSlot = (slot: Slot, layer: FogLayer | undefined, range: number) => {
  if (layer === undefined) {
    slot.shape.value.set(0, 0, 0, 0);

    return;
  }

  slot.shape.value.set(
    Math.max(layer.start, 0),
    Math.max(layer.density, 0),
    layer.growth / Math.max(range, 1e-3),
    layer.relativeToCamera ? 1 : 0
  );
  slot.heights.value.set(
    layer.floor,
    layer.floorFalloff,
    layer.ceiling,
    layer.ceilingFalloff
  );
  slot.ambient.value.set(...layer.ambient);
  slot.sun.value.set(
    layer.sunTint[0] * layer.sunWeight,
    layer.sunTint[1] * layer.sunWeight,
    layer.sunTint[2] * layer.sunWeight
  );
  slot.anisotropy.value = layer.anisotropy;
};

/**
 * `integral p..q of ( alpha + beta r ) exp( E( r ) ) dr` for `E` linear, `E( p ) = ep`, `E( q ) = eq` (both `<= 0`):
 * `world-fog-layers.ts` `integrateLinearExp`, the same branches.
 */
const pieceNode = (
  alpha: Node<'float'>,
  beta: Node<'float'>,
  p: Node<'float'>,
  q: Node<'float'>,
  ep: Node<'float'>,
  eq: Node<'float'>
): Node<'float'> => {
  const length = q.sub(p);
  const k = eq.sub(ep).div(max(length, 1e-6));
  const a = alpha.add(beta.mul(p));
  const kl = k.mul(length);
  const small = abs(kl).lessThan(SMALL_EXPONENT);
  const l2 = length.mul(length);
  const series = exp(ep).mul(
    a
      .mul(length)
      .add(a.mul(k).add(beta).mul(l2).mul(0.5))
      .add(beta.mul(k).add(a.mul(k).mul(k).mul(0.5)).mul(l2).mul(length).div(3))
      .add(beta.mul(k).mul(k).mul(l2).mul(l2).mul(0.125))
  );
  const safeK = select(small, float(1), k);
  const b2 = beta.div(safeK.mul(safeK));
  const closed = exp(eq)
    .mul(a.add(beta.mul(length)).div(safeK).sub(b2))
    .sub(exp(ep).mul(a.div(safeK).sub(b2)));

  return select(length.greaterThan(0), select(small, series, closed), float(0));
};

/** A slot's height exponent at height `h` (`<= 0`). */
export const exponentNode = (
  slot: Slot,
  h: Node<'float'>,
  floorH: Node<'float'>,
  ceilingH: Node<'float'>
) =>
  min(slot.heights.y.mul(h.sub(floorH)), 0).add(
    min(slot.heights.w.negate().mul(h.sub(ceilingH)), 0)
  );

/**
 * A slot's floor and ceiling heights for the current camera; `eyeY` is the camera height (the render's own camera by
 * default; the fog volume's compute passes its camera, T-462).
 */
export const heightsNode = (
  slot: Slot,
  eyeY: Node<'float'> = cameraPosition.y
) => {
  const lift = slot.shape.w.mul(eyeY);

  return {
    ceilingH: slot.heights.z.add(lift),
    floorH: slot.heights.x.add(lift)
  };
};

/** One slot's optical depth from the camera along unit `d` for `t` metres: `world-fog-layers.ts` `layerDepth`. */
const layerDepthNode = (
  slot: Slot,
  d: Node<'vec3'>,
  t: Node<'float'>
): Node<'float'> => {
  const oy = cameraPosition.y;
  const r0 = slot.shape.x;
  const r1 = max(t, r0);
  const { ceilingH, floorH } = heightsNode(slot);
  const dy = select(
    abs(d.y).lessThan(HORIZONTAL_DY),
    select(d.y.lessThan(0), float(-HORIZONTAL_DY), float(HORIZONTAL_DY)),
    d.y
  );
  const atFloor = clamp(floorH.sub(oy).div(dy), r0, r1);
  const atCeiling = clamp(ceilingH.sub(oy).div(dy), r0, r1);
  const b1 = min(atFloor, atCeiling);
  const b2 = max(atFloor, atCeiling);
  const alpha = slot.shape.y;
  const beta = slot.shape.y.mul(slot.shape.z);
  /** The exponent at distance `r`. */
  const at = (r: Node<'float'>) =>
    exponentNode(slot, oy.add(r.mul(d.y)), floorH, ceilingH);
  const e0 = at(r0);
  const e1 = at(b1);
  const e2 = at(b2);
  const e3 = at(r1);

  return pieceNode(alpha, beta, r0, b1, e0, e1)
    .add(pieceNode(alpha, beta, b1, b2, e1, e2))
    .add(pieceNode(alpha, beta, b2, r1, e2, e3));
};

/** Henyey-Greenstein phase on nodes (`world-fog-layers.ts` `henyeyGreenstein`). */
export const phaseNode = (mu: Node<'float'>, g: Node<'float'>) => {
  const g2 = g.mul(g);

  return float(1)
    .sub(g2)
    .div(pow(float(1).add(g2).sub(g.mul(2).mul(mu)), 1.5).mul(4 * Math.PI));
};

/** A slot's in-scatter colour for a ray at cosine `mu` to the sun. */
export const colourNode = (
  slot: Slot,
  sunColour: Node<'vec3'>,
  mu: Node<'float'>
) =>
  max(
    vec3(slot.ambient).add(
      vec3(slot.sun)
        .mul(sunColour)
        .mul(phaseNode(mu, slot.anisotropy).sub(ISOTROPIC_PHASE))
    ),
    vec3(0)
  );

/**
 * Creates the Modern fog's uniforms over a map's look: {@link MAX_FOG_LAYERS} slots, the range, `skyAffect` and the
 * march's step count. `node` builds a scene fog node for an evaluator and a layer cap; the uniforms stay shared, so a
 * look change (a lever, the underwater switch) writes values and never rebuilds a shader.
 */
// spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
export const createLayerFogUniforms = () => {
  const slots: Slot[] = Array.from({ length: MAX_FOG_LAYERS }, createSlot);
  // WHY: the render group, not three's default object group. r187's `NodeMaterialObserver.needsRefresh` skips the
  // object-group upload of a material with no node properties of its own (a plain `MeshBasicNodeMaterial`) once its
  // properties stop changing, and the scene's fog node is not the material's: a lever write then never reached such a
  // material (measured on the `fog` feature scene's probe panels, T-455). The render group uploads once per render.
  const range = uniform(500).setGroup(renderGroup);
  const skyAffect = uniform(0.35).setGroup(renderGroup);
  const horizonBlend = uniform(0.2).setGroup(renderGroup);
  const marchSteps = uniform(12, 'int').setGroup(renderGroup);

  return {
    /** The number of layers the current list holds (the node unrolls at most this many, capped by the level). */
    count: 0,
    horizonBlend,
    marchSteps,
    range,
    /** Writes a layer list and its range into the slots (unused slots get density 0). */
    setLayers(layers: readonly FogLayer[], fogRange: number) {
      range.value = fogRange;
      this.count = Math.min(layers.length, MAX_FOG_LAYERS);
      for (let index = 0; index < MAX_FOG_LAYERS; index += 1) {
        const slot = slots[index];

        if (slot !== undefined) writeSlot(slot, layers[index], fogRange);
      }
    },
    /** Sets the march's steps, clamped to {@link MARCH_STEPS_RANGE}. */
    setMarchSteps(steps: number) {
      marchSteps.value = Math.round(
        Math.min(MARCH_STEPS_RANGE[1], Math.max(MARCH_STEPS_RANGE[0], steps))
      );
    },
    skyAffect,
    slots
  };
};

/** The uniforms: the success value of {@link createLayerFogUniforms}. */
export type LayerFogUniforms = ReturnType<typeof createLayerFogUniforms>;

/**
 * The layer fog's transmittance at the fragment, assigned by the fog node of {@link layerFogNode} (T-463): the emissive
 * attachment multiplies by it so a distant glow blooms through the fog as much as it shows (emissives.md, pitfall 1).
 * Read it only in a material the layer fog fogs ({@link isLayerFogNode}); elsewhere it is never assigned.
 */
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
export const layerFogTransmittance = property('float', 'layerFogTransmittance');

/** The fog nodes {@link layerFogNode} made (a material's fog is the layer fog when its builder's `fogNode` is one). */
const LAYER_FOG_NODES = new WeakSet<object>();

/** Whether a builder's fog node is the layer fog (T-463). */
export const isLayerFogNode = (node: unknown) =>
  typeof node === 'object' && node !== null && LAYER_FOG_NODES.has(node);

/**
 * Builds the scene fog node of the layer fog: per fragment, the transmittance `T` and in-scatter `L` from the camera to
 * the fragment (the skybox: to the fog's range) with the chosen evaluator over the first `layers` slots, then the
 * fogged output by the material's blending: `c x T + L` (normal), `c x T` (additive: the in-scatter is already in what
 * lies behind), `( c - 1 ) x T + 1` (multiplicative). The material is read when three.js builds its shader, so each
 * material gets its own blend.
 */
// spec: docs/modern-rendering/fog.md#applying-it
export const layerFogNode = (
  fog: LayerFogUniforms,
  sun: FogSunLight,
  evaluator: LayerEvaluator,
  layers: number,
  volume?: FogVolumeLookup
): Node<'vec4'> => {
  // The light's own colour object, read by reference: a `sky` lever write reaches the fog with no copy. A `color` uniform
  // is a `vec3` in the shader; the types keep the two apart.
  const sunColour = uniform(sun.color).setGroup(
    renderGroup
  ) as unknown as Node<'vec3'>;
  const sunPosition = uniform(sun.position).setGroup(renderGroup);
  const active = fog.slots.slice(
    0,
    Math.max(1, Math.min(layers, MAX_FOG_LAYERS))
  );

  const node = Fn((builder: { readonly material: Material }) => {
    const material = builder.material;
    const mark = modernFogMarkOf(material);

    if (mark === 'own-haze') {
      // T-517 Part H: a Modern liquid surface carries the original's haze in its colour; the layers add nothing.
      // spec: docs/modern-rendering/water.md#the-liquid-surface-keeps-the-originals-haze-t-517-part-h
      layerFogTransmittance.assign(float(1));

      return output;
    }

    const sky = mark === 'sky' || mark === 'sky-backdrop';
    const toPoint = positionWorld.sub(cameraPosition);
    const distance = toPoint.length();
    const d = toPoint.div(max(distance, 1e-6)).toVar();
    const t = sky ? fog.range : distance;
    const mu = d.dot(normalize(sunPosition));
    const transmittance = float(1).toVar();
    const light = vec3(0).toVar();

    /** The closed form over the active slots, into `transmittance` and `light`. */
    const closedForm = () => {
      const depth = float(0).toVar();
      const weighted = vec3(0).toVar();

      for (const slot of active) {
        const tau = layerDepthNode(slot, d, t);

        depth.addAssign(tau);
        weighted.addAssign(colourNode(slot, sunColour, mu).mul(tau));
      }

      transmittance.assign(exp(depth.negate()));
      light.assign(
        weighted.mul(float(1).sub(transmittance).div(max(depth, 1e-6)))
      );
    };

    if (evaluator === 'volume' && volume !== undefined) {
      // The volume covers the camera's frustum out to its range; a point outside it (another camera's render: a cube
      // face, a mirror) takes the closed form (T-462).
      const point = sky ? cameraPosition.add(d.mul(fog.range)) : positionWorld;
      const read = volume(point, t);

      If(read.inside, () => {
        transmittance.assign(read.transmittance);
        light.assign(read.light);
      }).Else(closedForm);
    } else if (evaluator === 'closed-form') {
      closedForm();
    } else {
      const length = t.div(fog.marchSteps.toFloat());
      const colours = active.map((slot) =>
        colourNode(slot, sunColour, mu).toVar()
      );

      Loop(
        { condition: '<', end: fog.marchSteps, start: int(0), type: 'int' },
        ({ i }: { i: Node<'int'> }) => {
          const p = i.toFloat().mul(length);
          const mid = p.add(length.mul(0.5));
          const h = cameraPosition.y.add(mid.mul(d.y));
          const sigma = float(0).toVar();
          const source = vec3(0).toVar();

          active.forEach((slot, index) => {
            const { ceilingH, floorH } = heightsNode(slot);
            // The share of the segment past the layer's start: a hard start costs no extra step.
            const covered = clamp(
              p.add(length).sub(slot.shape.x).div(length),
              0,
              1
            );
            const s = covered
              .mul(slot.shape.y)
              .mul(float(1).add(slot.shape.z.mul(mid)))
              .mul(exp(exponentNode(slot, h, floorH, ceilingH)));

            sigma.addAssign(s);
            const colour = colours[index];

            if (colour !== undefined) source.addAssign(colour.mul(s));
          });

          const segment = exp(sigma.negate().mul(length));
          const factor = select(
            sigma.greaterThan(1e-9),
            transmittance.mul(float(1).sub(segment)).div(max(sigma, 1e-9)),
            transmittance.mul(length)
          );

          light.addAssign(source.mul(factor));
          transmittance.mulAssign(segment);
        }
      );
    }

    // T-463: the emissive attachment reads the transmittance (emissives.md, pitfall 1).
    layerFogTransmittance.assign(transmittance);

    // T-467: the map look's abyss. A ray looking down into the void under the map (metalworld_2's acid abyss) gathers
    // less sky light in its haze: the in-scatter darkens toward the nadir by `abyssShade`, sky and far geometry alike,
    // so the view below the platforms reads as depth, brightest at the horizon band, with the platforms below as
    // silhouettes against it.
    const abyss = mix(float(1), ABYSS_SHADE, smoothstep(0, 0.5, d.y.negate()));
    const scattered = light.mul(abyss);

    const colour = vec3(output.rgb);
    // A premultiplied surface (`ONE, ONE_MINUS_SRC_ALPHA`: the water) carries its coverage in the colour, so its
    // in-scatter is `L x alpha`: the fog of what lies behind it is already in the frame (T-455 attempt 2: the swamp water
    // drew `L` over a fogged floor and came out lighter than the sky above the horizon).
    const premultiplied =
      material.blending === CustomBlending && material.blendSrc === OneFactor;
    const fogged =
      material.blending === AdditiveBlending
        ? colour.mul(transmittance)
        : material.blending === MultiplyBlending
          ? colour.sub(1).mul(transmittance).add(1)
          : premultiplied
            ? colour.mul(transmittance).add(scattered.mul(output.a))
            : colour.mul(transmittance).add(scattered);

    // The sky's share of the fog (`world-fog-layers.ts` `skyFogWeight`): all of it at the horizon, so ground and sky
    // meet in the same fog, easing to `skyAffect` above.
    const skyWeight = mix(
      float(1),
      fog.skyAffect.mul(SKY_AFFECT_SCALE),
      smoothstep(0, max(fog.horizonBlend, 1e-3), d.y)
    );

    // T-517 Part I: the horizon layer, the original's fog bans (the mission's colour as Classic displays it, whole at
    // and below the lower ban and fading up the box), over the sky and over geometry by the original's linear fog ramp
    // (fog distance to visible distance), so the near gameplay fog stays Modern. Additive and multiplicative blends add no colour of their own: no layer.
    // spec: docs/modern-rendering/fog.md#the-horizon-layer-t-517-part-i
    const skyColour = sky ? mix(colour, fogged, skyWeight) : fogged;
    const lightOnly =
      material.blending === AdditiveBlending ||
      material.blending === MultiplyBlending;

    if (lightOnly) return vec4(skyColour, output.a);

    const horizon = horizonWeight(d).mul(
      sky ? float(1) : horizonFarShareNode(distance)
    );
    // A premultiplied surface's layer colour is weighted by its coverage, as its in-scatter is.
    const layered = premultiplied
      ? applyHorizonLayer(
          skyColour.div(max(output.a, 1e-4)),
          horizon,
          !sky
        ).mul(output.a)
      : applyHorizonLayer(skyColour, horizon, !sky);

    return vec4(layered, output.a);
  })();

  LAYER_FOG_NODES.add(node);

  return node;
};
