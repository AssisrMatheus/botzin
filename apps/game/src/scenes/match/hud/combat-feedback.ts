import type { EventView, GameEvent } from '@botzin/snapshot/types';
import type { Node, PerspectiveCamera } from 'three/webgpu';

import {
  attribute,
  clamp,
  dot,
  float,
  Fn,
  If,
  ivec2,
  length,
  Loop,
  select,
  textureLoad,
  trunc,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DataArrayTexture,
  DoubleSide,
  DynamicDrawUsage,
  FloatType,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Sphere,
  Vector2,
  Vector3,
  Vector4
} from 'three/webgpu';

import type { HudWire } from '../hud.ts';
import type { CombatFeedbackAtlas } from './combat-feedback-font.ts';

import { cameraViewInverse } from '../../../renderer/camera-view.ts';
import { combatFeedbackLabel } from './combat-feedback-rules.ts';
import { GLYPH_COLUMNS, packGlyphBuckets } from './glyph-buckets.ts';
import { createHudSampler } from './hud-sampler.ts';
import {
  CONE_SLACK,
  plateBoxOf,
  plateDrawScale,
  SHAPE_NAME_HUD
} from './nameplate-rules.ts';

/** Each live message owns a slot of glyph quads. The ring overwrites its oldest slot at capacity. */
const CAPACITY = 128;
/** One rectangle for the text and one for its optional shadow. */
const VERTICES_PER_SLOT = 2 * 6;
const CORNERS = [0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1] as const;

/** A single GPU batch of fixed, server-supplied world anchors in the match's post-resolve overlay. */
// spec: docs/research/damage-counters.md#profiles-and-motion
export const createCombatFeedback = (
  atlas: CombatFeedbackAtlas,
  visibleDistance: number
) => {
  const anchors = Array.from({ length: CAPACITY }, () => new Vector4());
  const timings = Array.from({ length: CAPACITY }, () => new Vector4());
  const world = uniformArray(anchors, 'vec4');
  const animation = uniformArray(timings, 'vec4');
  const clock = uniform(0);
  const view = uniform(new Matrix4());
  const projection = uniform(new Matrix4());
  const eye = uniform(new Vector3());
  const forward = uniform(new Vector3(0, 0, -1));
  const cone = uniform(0);
  const screen = uniform(new Vector2(1, 1));
  const box = uniform(new Vector4(0, 0, 1, 1));

  const layout = new Float32Array(CAPACITY * GLYPH_COLUMNS * 12);
  const table = new DataArrayTexture(layout, GLYPH_COLUMNS, 3, CAPACITY);
  table.type = FloatType;
  table.needsUpdate = true;
  const geometry = new BufferGeometry();
  // The shader places screen-space glyphs. Transparent sorting needs the mesh origin, while CPU
  // bounds computed from the two-component glyph offsets would read a nonexistent Z component.
  geometry.boundingSphere = new Sphere(new Vector3(), 0);
  const offsets = new Float32Array(CAPACITY * VERTICES_PER_SLOT * 2);
  const uvs = new Float32Array(offsets.length);
  const slots = new Float32Array(CAPACITY * VERTICES_PER_SLOT);
  const shades = new Float32Array(slots.length);
  const positions = new BufferAttribute(offsets, 2).setUsage(DynamicDrawUsage);
  const texels = new BufferAttribute(uvs, 2).setUsage(DynamicDrawUsage);
  const ink = new BufferAttribute(shades, 1).setUsage(DynamicDrawUsage);

  for (let slot = 0; slot < CAPACITY; slot += 1) {
    slots.fill(slot, slot * VERTICES_PER_SLOT, (slot + 1) * VERTICES_PER_SLOT);
  }
  geometry.setAttribute('position', positions);
  geometry.setAttribute('uv', texels);
  geometry.setAttribute('slot', new BufferAttribute(slots, 1));
  geometry.setAttribute('ink', ink);

  const slot = attribute('slot', 'float').toInt();
  const anchor = world.element(slot) as unknown as Node<'vec4'>;
  const motion = animation.element(slot) as unknown as Node<'vec4'>;
  const age = clock.sub(motion.x);
  const progress = age.div(motion.y.max(1));
  const toAnchor = anchor.xyz.sub(eye);
  const distance = length(toAnchor);
  const fadeStart = visibleDistance * SHAPE_NAME_HUD.distanceFade;
  const fadeByDistance = clamp(
    float(visibleDistance)
      .sub(distance)
      .div(visibleDistance - fadeStart),
    0,
    1
  );
  const opacity = varying(
    fadeByDistance.mul(clamp(float(1).sub(progress).div(0.2), 0, 1))
  );
  const clip = projection.mul(
    view.mul(vec4(anchor.xyz.add(vec3(0, SHAPE_NAME_HUD.verticalOffset, 0)), 1))
  );
  const ndc = clip.xyz.div(clip.w);
  const offset = attribute('position', 'vec2');
  const pixelX = ndc.x.add(1).mul(0.5).mul(screen.x);
  const pixelY = float(1).sub(ndc.y).mul(0.5).mul(screen.y);
  const pointX = trunc(pixelX.sub(box.x).div(box.z));
  const pointY = trunc(pixelY.sub(box.y).div(box.z));
  const left = pointX.mul(box.z).add(box.x).add(offset.x.mul(box.w));
  const rise = pointY.sub(
    trunc(pointY.sub(motion.w.add(motion.z.mul(progress))))
  );
  const top = pointY.mul(box.z).add(box.y).add(offset.y.sub(rise).mul(box.w));
  const shown = anchor.w
    .greaterThan(0)
    .and(age.greaterThanEqual(0))
    .and(age.lessThan(motion.y))
    .and(distance.greaterThan(0))
    .and(distance.lessThanEqual(visibleDistance))
    .and(dot(toAnchor, forward).greaterThanEqual(distance.mul(cone)))
    .and(clip.w.greaterThan(0))
    .and(ndc.z.greaterThanEqual(0))
    .and(ndc.z.lessThanEqual(1));

  const material = new MeshBasicNodeMaterial({
    blendDst: OneMinusSrcAlphaFactor,
    blendDstAlpha: OneMinusSrcAlphaFactor,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendSrcAlpha: OneFactor,
    depthTest: false,
    depthWrite: false,
    side: DoubleSide,
    transparent: true
  });
  material.vertexNode = select(
    shown,
    vec4(
      left.div(screen.x).mul(2).sub(1),
      top.div(screen.y).mul(-2).add(1),
      0,
      1
    ),
    vec4(2, 2, 2, 1)
  );
  const local = varying(
    offset.sub(vec2(float(1).sub(attribute('ink', 'float'))))
  );
  const column = varying(attribute('uv', 'vec2').x)
    .mul(GLYPH_COLUMNS)
    .floor()
    .clamp(0, GLYPH_COLUMNS - 1)
    .toInt();
  const layer = varying(attribute('slot', 'float')).toInt();
  const [damage, heal, item] = atlas.faces;
  const maps = [
    createHudSampler(damage.texture),
    createHudSampler(heal.texture),
    createHudSampler(item.texture)
  ] as const;
  const [damageMap, healMap, itemMap] = maps;
  const sample = Fn(() => {
    const range = textureLoad(table, ivec2(column, 0)).depth(layer);
    const result = vec4(0).toVar();
    Loop(
      { end: range.y.toInt(), start: range.x.toInt(), type: 'int' },
      ({ i }) => {
        const rect = textureLoad(table, ivec2(i, 1)).depth(layer);
        const xy = local.sub(rect.xy);
        If(
          xy.x
            .greaterThanEqual(0)
            .and(xy.y.greaterThanEqual(0))
            .and(xy.x.lessThan(rect.z))
            .and(xy.y.lessThan(rect.w)),
          () => {
            const origin = textureLoad(table, ivec2(i, 2)).depth(layer);
            const pixel = origin.xy.add(xy);
            const ink = vec4(0).toVar();
            If(origin.z.equal(0), () => {
              ink.assign(
                damageMap.node
                  .sample(pixel.div(vec2(damage.width, damage.height)))
                  .level(float(0))
              );
            })
              .ElseIf(origin.z.equal(1), () => {
                ink.assign(
                  healMap.node
                    .sample(pixel.div(vec2(heal.width, heal.height)))
                    .level(float(0))
                );
              })
              .Else(() => {
                ink.assign(
                  itemMap.node
                    .sample(pixel.div(vec2(item.width, item.height)))
                    .level(float(0))
                );
              });
            const a = ink.a.mul(opacity);
            result.assign(
              vec4(ink.rgb.mul(a), a).add(result.mul(float(1).sub(a)))
            );
          }
        );
      }
    );
    return result;
  })();

  material.fragmentNode = vec4(
    sample.rgb.mul(varying(attribute('ink', 'float'))),
    sample.a
  );

  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.visible = false;

  const clockOrigin = performance.now();
  const viewSize = new Float64Array(2);
  const from: [number, number, number] = [0, 0, 0];
  const to: [number, number, number] = [0, 0, 0];
  const previousEye = new Vector3(Number.NaN, 0, 0);
  let lastEnd = -1;
  let next = 0;
  let used = 0;
  let occlusionDirty = false;

  /** Writes a message's glyphs once into its owned slot and updates the GPU attributes. */
  const push = (event: Extract<GameEvent, { kind: 'combatFeedback' }>) => {
    const label = combatFeedbackLabel(event.feedback, event.amount);
    const face = atlas.faces[label.face];
    maps[label.face].use();
    const bounds = packGlyphBuckets(
      layout,
      next,
      face.metrics,
      0,
      label.text,
      label.face
    );
    table.addLayerUpdate(next);
    table.needsUpdate = true;
    const start = next * VERTICES_PER_SLOT;
    const anchor = anchors[next];
    const timing = timings[next];

    if (anchor === undefined || timing === undefined) return;

    const [x, y, z] = event.position;
    const now = performance.now() - clockOrigin;

    anchor.set(x, z, -y, 1);
    timing.set(
      now,
      label.delay,
      label.travel,
      label.offset + face.metrics.height
    );
    lastEnd = Math.max(now + label.delay, lastEnd);
    occlusionDirty = true;
    let cursor = start;

    for (let shadow = label.shadow ? 1 : 0; shadow >= 0; shadow -= 1) {
      for (let corner = 0; corner < CORNERS.length; corner += 2) {
        const u = CORNERS[corner] ?? 0;
        offsets[cursor * 2] = (u === 0 ? bounds.left : bounds.right) + shadow;
        offsets[cursor * 2 + 1] =
          (CORNERS[corner + 1] === 0 ? bounds.top : bounds.bottom) + shadow;
        uvs[cursor * 2] = u;
        shades[cursor] = 1 - shadow;
        cursor++;
      }
    }
    offsets.fill(0, cursor * 2, (start + VERTICES_PER_SLOT) * 2);

    positions.addUpdateRange(start * 2, VERTICES_PER_SLOT * 2);
    texels.addUpdateRange(start * 2, VERTICES_PER_SLOT * 2);
    ink.addUpdateRange(start, VERTICES_PER_SLOT);
    positions.needsUpdate = true;
    texels.needsUpdate = true;
    ink.needsUpdate = true;
    used = Math.max(used, next + 1);
    next = (next + 1) % CAPACITY;
    geometry.setDrawRange(0, used * VERTICES_PER_SLOT);
  };

  /** Receives one fresh frame event, excluding predicted events during rollback. */
  const pushConfirmed = ({ confirmed, event }: EventView) => {
    if (confirmed && event.kind === 'combatFeedback') push(event);
  };

  /** Clears all live messages when the match restarts. */
  const clear = () => {
    next = 0;
    used = 0;
    lastEnd = -1;
    mesh.visible = false;
    geometry.setDrawRange(0, 0);

    for (const timing of timings) timing.y = 0;
  };

  /** Refreshes the original's terrain/static ray test when the camera or a new anchor moves. */
  const occlusion = (now: number, ray: HudWire['terrainT']) => {
    if (!occlusionDirty && previousEye.equals(eye.value)) return;

    previousEye.copy(eye.value);
    occlusionDirty = false;
    from[0] = eye.value.x;
    from[1] = -eye.value.z;
    from[2] = eye.value.y;

    for (let index = 0; index < used; index += 1) {
      const a = anchors[index];
      const time = timings[index];

      if (a === undefined || time === undefined || now >= time.x + time.y)
        continue;

      to[0] = a.x;
      to[1] = -a.z;
      to[2] = a.y;
      a.w = ray(from, to) < 0 ? 1 : 0;
    }
  };

  /** Hands the active batch its camera and clock. Every glyph's projection, movement and opacity run on the GPU. */
  const update = (
    camera: PerspectiveCamera,
    width: number,
    height: number,
    zoom: number,
    ray?: HudWire['terrainT']
  ) => {
    if (used === 0) return;

    const now = performance.now() - clockOrigin;

    if (now >= lastEnd) {
      clear();

      return;
    }

    mesh.visible = true;

    clock.value = now;
    cameraViewInverse(camera, view.value);
    projection.value = camera.projectionMatrix;
    eye.value.setFromMatrixPosition(camera.matrixWorld);
    forward.value
      .setFromMatrixColumn(camera.matrixWorld, 2)
      .normalize()
      .negate();
    cone.value =
      Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) -
      CONE_SLACK;
    screen.value.set(width, height);
    viewSize[0] = width;
    viewSize[1] = height;
    const classic = plateBoxOf(viewSize);

    box.value.set(
      classic.left,
      classic.top,
      classic.scale,
      plateDrawScale(classic, zoom)
    );
    if (ray !== undefined) occlusion(now, ray);
  };

  return {
    clear,
    /** Frees the layer's geometry, material and owned atlas. */
    dispose: () => {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      table.dispose();
      for (const map of maps) map.dispose();
    },
    mesh,
    pushConfirmed,
    update
  };
};
