// The extra GPU particles (T-465, `particles.gpuExtra`; ADR 0017 item 4: GPU-only particles drawn over the original's
// records): sparks thrown from the live particles of one additive layer (fire, explosions, muzzle flashes). The layer's
// records are already in a storage buffer (`particle-layer.ts`), so one 1D compute dispatch per frame (workgroup 64)
// ages every spark of a fixed pool, lets the dead ones respawn at a hashed live record of the layer with a hashed
// launch velocity, and moves the rest under gravity; one instanced draw stretches each spark along its velocity,
// additive, its colour the source particle's tint fading over its life. The original has no such particles: their
// look values are the `particles` levers. The respawn is a hash of the slot and a frame counter, so equal frames give
// equal sparks. Presentation only (INV-STRUCTURE-005); the pool and its buffers are made once per layer and level.
// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
import {
  cameraPosition,
  cross,
  float,
  floor,
  Fn,
  hash,
  If,
  instanceIndex,
  max,
  normalize,
  positionGeometry,
  select,
  storage,
  uniform,
  varying,
  vec3,
  vec4
} from 'three/tsl';
import {
  AdditiveBlending,
  BufferAttribute,
  DoubleSide,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  StorageBufferAttribute,
  type WebGPURenderer
} from 'three/webgpu';

import type { ParticleMark } from './particle-mark.ts';

import { markModernFog } from '../../world-fog-layers-node.ts';
import { particleTuning } from './particle-params.ts';

/** Sparks per additive layer at `gpuExtra` 1 (a multiple of the workgroup). */
export const EMBERS_PER_LAYER = 1024;

/** The live values every ember system reads (written once a frame by the feature). */
export const emberUniforms = {
  dt: uniform(0),
  frame: uniform(0),
  gravity: uniform(particleTuning.emberGravity),
  life: uniform(particleTuning.emberLife),
  size: uniform(particleTuning.emberSize),
  speed: uniform(particleTuning.emberSpeed)
};

/** Creates the sparks of one additive layer at a pool size (a multiple of 64). */
export const createEmbers = (mark: ParticleMark, count: number) => {
  // pos.xyz + age, vel.xyz + life, tint.rgb + size: three vec4 per spark; life 0 starts every spark dead.
  const position = new StorageBufferAttribute(new Float32Array(count * 4), 4);
  const motion = new StorageBufferAttribute(new Float32Array(count * 4), 4);
  const look = new StorageBufferAttribute(new Float32Array(count * 4), 4);
  const live = uniform(0);
  const records = storage(
    mark.records,
    'float',
    mark.records.count
  ).toReadOnly();
  const positions = storage(position, 'vec4', count);
  const motions = storage(motion, 'vec4', count);
  const looks = storage(look, 'vec4', count);
  const u = emberUniforms;

  const step = Fn(() => {
    const p = positions.element(instanceIndex);
    const m = motions.element(instanceIndex);
    const c = looks.element(instanceIndex);
    const age = p.w.add(u.dt).toVar();
    const key = float(instanceIndex).add(u.frame.mul(count)).mul(8);
    /** The `n`th hashed draw of this slot and frame, in [0, 1). */
    const draw = (n: number) => hash(key.add(n));

    If(age.greaterThanEqual(m.w), () => {
      If(live.greaterThan(0).and(draw(0).lessThan(u.dt.mul(6))), () => {
        // A hashed live record: its centre (Torque x, y, z to scene x, z, -y), size and tint.
        const at = floor(draw(1).mul(live)).mul(mark.stride);
        const centre = vec3(
          records.element(at),
          records.element(at.add(2)),
          records.element(at.add(1)).negate()
        );
        const size = records.element(at.add(3));
        const direction = normalize(
          vec3(
            draw(2).mul(2).sub(1),
            draw(3).mul(1.2).add(0.2),
            draw(4).mul(2).sub(1)
          )
        );
        const speed = u.speed.mul(draw(5).mul(0.7).add(0.3));

        p.assign(vec4(centre.add(direction.mul(size.mul(0.3))), 0));
        m.assign(
          vec4(direction.mul(speed), u.life.mul(draw(6).mul(0.6).add(0.4)))
        );
        c.assign(
          vec4(
            records.element(at.add(4)),
            records.element(at.add(5)),
            records.element(at.add(6)),
            size.mul(u.size)
          )
        );
      }).Else(() => {
        p.w.assign(age);
      });
    }).Else(() => {
      const velocity = m.xyz
        .sub(vec3(0, u.gravity.mul(u.dt), 0))
        .mul(float(1).sub(u.dt.mul(0.8)));

      m.assign(vec4(velocity, m.w));
      p.assign(vec4(p.xyz.add(velocity.mul(u.dt)), age));
    });
  })().compute(count, [64]);

  step.name = 'particles: embers';

  const geometry = new InstancedBufferGeometry();

  geometry.setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
      3
    )
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.instanceCount = count;
  // The pool rides on the geometry so its disposer frees the buffers (as `smoke-trail.ts` does).
  geometry.setAttribute('emberPosition', position);
  geometry.setAttribute('emberMotion', motion);
  geometry.setAttribute('emberLook', look);

  const drawnP = storage(position, 'vec4', count).toReadOnly();
  const drawnM = storage(motion, 'vec4', count).toReadOnly();
  const drawnC = storage(look, 'vec4', count).toReadOnly();
  const sp = drawnP.element(instanceIndex);
  const sm = drawnM.element(instanceIndex);
  const sc = drawnC.element(instanceIndex);
  const alive = sp.w.lessThan(sm.w);
  const fade = select(alive, float(1).sub(sp.w.div(max(sm.w, 1e-3))), float(0));
  const speed = sm.xyz.length();
  const direction = select(
    speed.greaterThan(1e-3),
    sm.xyz.div(max(speed, 1e-3)),
    vec3(0, 1, 0)
  );
  const width = select(alive, sc.w.mul(0.5), float(0));
  // The streak is the spark's motion over 1/30 s, at least its width.
  const length = max(speed.mul(1 / 30), sc.w);
  const side = normalize(cross(sp.xyz.sub(cameraPosition), direction));
  const corner = positionGeometry.xy;
  const material = new MeshBasicNodeMaterial();

  material.positionNode = sp.xyz
    .add(direction.mul(corner.y.mul(length).mul(0.5)))
    .add(side.mul(corner.x.mul(width)));

  // The fragment stage has no instance index: the spark's colour and fade cross as varyings (as `particle-layer.ts`).
  const shade = varying(vec4(sc.xyz, fade));
  // A round spark: the quad's corner distance fades it to nothing at the edge.
  const round = float(1).sub(positionGeometry.xy.length()).max(0);
  const colour = shade.xyz.mul(shade.w).mul(shade.w).mul(round);

  material.colorNode = vec4(colour, shade.w.mul(round));
  // Bloom input: the local lights phase's emissive output marks emitting materials (`markEmittedColour`); this branch predates it, so
  // the sparks join bloom at the merge, not through an MRT node of their own (an `mrtNode` here met a pass without
  // that attachment and three emitted an empty fragment output: a WGSL error that dropped the frame).
  material.transparent = true;
  material.blending = AdditiveBlending;
  material.depthWrite = false;
  material.depthTest = true;
  material.side = DoubleSide;
  material.fog = false;
  markModernFog(material, 'fog');

  const mesh = new Mesh(geometry, material);

  mesh.name = 'particles:embers';
  mesh.frustumCulled = false;
  mesh.renderOrder = 996;

  const computeList = [step];

  return {
    count,
    /** Frees what this part created. */
    dispose: () => {
      geometry.dispose();
      material.dispose();
      step.dispose();
    },
    /** Reads the layer's live count and dispatches the step. */
    frame: (renderer: WebGPURenderer) => {
      live.value = mark.count();
      void renderer.compute(computeList);
    },
    mesh
  };
};

/** One layer's sparks. */
export type Embers = ReturnType<typeof createEmbers>;
