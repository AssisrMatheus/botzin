// T-230: the replicated shapes draw as one `InstancedMesh` per shape and material, each instance the matrix the static
// draw would give the same placement, and a restart frees the instance buffers.
import { describe, expect, test } from 'bun:test';
import {
  BoxGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Quaternion,
  Vector3
} from 'three/webgpu';

import { placeStatic } from '../../../render-kit/world/static-view.ts';
import {
  createReplicatedShapes,
  REPLICA_FLOATS,
  replicaMatrix,
  ReplicatedShapesError
} from './replicated-shapes.ts';

/** A Torque object-to-world matrix from the mission's axis-angle (`AngAxisF::setMatrix`): a clockwise turn, rows on columns. */
const torqueRows = (
  axis: readonly [number, number, number],
  degrees: number,
  position: readonly [number, number, number]
) => {
  const half = (degrees * Math.PI) / 360;
  const [ax, ay, az] = axis;
  const x = ax * Math.sin(half);
  const y = ay * Math.sin(half);
  const z = az * Math.sin(half);
  const w = Math.cos(half);

  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y + w * z),
    2 * (x * z - w * y),
    position[0],
    2 * (x * y - w * z),
    1 - 2 * (x * x + z * z),
    2 * (y * z + w * x),
    position[1],
    2 * (x * z + w * y),
    2 * (y * z - w * x),
    1 - 2 * (x * x + y * y),
    position[2]
  ];
};

/** One record of the simulation's flat layout. */
const record = (
  replicator: number,
  rows: readonly number[],
  scale: readonly [number, number, number]
) => [replicator, ...rows, ...scale, 0];

/** The matrix the static draw gives a mission placement: translation, rotation, scale of `placeStatic`. */
const staticMatrix = (
  position: readonly [number, number, number],
  axis: readonly [number, number, number],
  degrees: number,
  scale: readonly [number, number, number]
) => {
  const placed = placeStatic({
    name: undefined,
    position,
    rotation: [...axis, degrees],
    scale,
    shape: 'scene/x.dts'
  });
  const quaternion = new Quaternion().setFromAxisAngle(
    new Vector3(...placed.axis).normalize(),
    placed.angle
  );

  return new Matrix4().compose(
    new Vector3(...placed.position),
    quaternion,
    new Vector3(...placed.scale)
  );
};

/** A model like a converted shape: a root with two detail levels of one mesh each, and a collision node. */
const model = () => {
  const root = new Object3D();
  const material = new MeshBasicMaterial();
  /** One mesh of a detail level, tagged the way the converted models are. */
  const make = (size: number, role: string) => {
    const mesh = new Mesh(new BoxGeometry(size, size, size), material);

    mesh.userData = { dtsDetailSize: size, role };

    return mesh;
  };

  root.add(make(64, 'visual'), make(16, 'visual'), make(-1, 'collision'));

  return root;
};

describe('replica matrices', () => {
  test('equal the static draw for the same placement', () => {
    const cases = [
      {
        axis: [0, 0, 1],
        degrees: 30,
        position: [155.93, -105.183, 100.5],
        scale: [1, 2, 3]
      },
      {
        axis: [1, 0, 0],
        degrees: 0,
        position: [-5, 7, 11],
        scale: [0.5, 0.5, 0.5]
      },
      {
        axis: [0.6, 0, 0.8],
        degrees: 117,
        position: [3, 4, 5],
        scale: [1, 1, 1]
      }
    ] as const;

    for (const { axis, degrees, position, scale } of cases) {
      const floats = new Float32Array(
        record(0, torqueRows(axis, degrees, position), scale)
      );
      const got = replicaMatrix(floats, 0, new Matrix4()).elements;
      const want = staticMatrix(position, axis, degrees, scale).elements;

      for (const [index, value] of want.entries()) {
        expect(got[index]).toBeCloseTo(value, 4);
      }
    }
  });
});

describe('instanced replicated shapes', () => {
  /** A quarter-turn-ish placement at `x` along the ground. */
  const rows = (x: number) => torqueRows([0, 0, 1], 45, [x, 0, 1]);
  const floats = new Float32Array([
    ...record(0, rows(1), [1, 1, 1]),
    ...record(1, rows(2), [2, 2, 2]),
    ...record(0, rows(3), [0.5, 0.5, 0.5])
  ]);
  const replicators = [
    { shape: 'Rocks/Rock1/rock1.dts' },
    { shape: 'Rocks/Rock2/rock2.dts' }
  ];

  test('draw once per shape and material, with the largest detail only', () => {
    const models = new Map([
      ['Rocks/Rock1/rock1.dts', model()],
      ['Rocks/Rock2/rock2.dts', model()]
    ]);
    const built = createReplicatedShapes(replicators, floats, models);

    if (built instanceof Error) throw built;
    expect(built.batches).toHaveLength(2);
    expect(built.batches.map((batch) => batch.count)).toEqual([2, 1]);
    expect(built.group.children).toHaveLength(2);
    for (const batch of built.batches) {
      expect(batch).toBeInstanceOf(InstancedMesh);
      expect((batch.geometry as BoxGeometry).parameters.width).toBe(64);
    }
  });

  test('place each instance where the replica record says, behind the models half turn', () => {
    const models = new Map([
      ['Rocks/Rock1/rock1.dts', model()],
      ['Rocks/Rock2/rock2.dts', model()]
    ]);
    const built = createReplicatedShapes(replicators, floats, models);

    if (built instanceof Error) throw built;
    const [first] = built.batches;
    const slot = new Matrix4();

    first?.getMatrixAt(1, slot);
    const want = replicaMatrix(floats, 2, new Matrix4()).multiply(
      new Matrix4().makeRotationY(Math.PI)
    );

    for (const [index, value] of want.elements.entries()) {
      expect(slot.elements[index]).toBeCloseTo(value, 5);
    }
  });

  test('free the instance buffers and leave the shared model alone', () => {
    const shared = model();
    const models = new Map([
      ['Rocks/Rock1/rock1.dts', shared],
      ['Rocks/Rock2/rock2.dts', model()]
    ]);
    const built = createReplicatedShapes(replicators, floats, models);

    if (built instanceof Error) throw built;
    const world = new Group();

    world.add(built.group);
    let freed = 0;

    for (const batch of built.batches) {
      batch.addEventListener('dispose', () => {
        freed += 1;
      });
    }
    built.dispose();
    expect(freed).toBe(2);
    expect(built.group.children).toHaveLength(0);
    expect(shared.children).toHaveLength(3);
  });

  test('refuse records that do not fit the content', () => {
    const models = new Map([['Rocks/Rock1/rock1.dts', model()]]);

    expect(
      createReplicatedShapes(replicators, floats.slice(1), models)
    ).toBeInstanceOf(ReplicatedShapesError);
    expect(createReplicatedShapes([], floats, models)).toBeInstanceOf(
      ReplicatedShapesError
    );
    expect(createReplicatedShapes(replicators, floats, models)).toBeInstanceOf(
      ReplicatedShapesError
    );
    expect(REPLICA_FLOATS).toBe(17);
  });
});
