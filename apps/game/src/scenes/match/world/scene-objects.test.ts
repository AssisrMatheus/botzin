// T-110 oracle, part 1: every renderable object `world_1.mis` places is accounted for against the port's scene, by
// class. The mission text is parsed here independently of the renderer; the dirigible and `outdoorflash` placements are
// carried through the engine's own transform order on a probe point instead of through the code under test.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AnimationClip,
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Vector3,
  VectorKeyframeTrack,
  type WebGPURenderer
} from 'three/webgpu';

import { selfLitOf } from '../../../render-kit/stack/features/emissive/emissive-output.ts';
import { createSceneLighting } from '../../../render-kit/stack/scene-lighting.ts';
import { placeStatic } from '../../../render-kit/world/static-view.ts';
import { WORLD_1_SUN } from '../../../render-kit/world/world-environment.ts';
import { createMatchSceneObjects } from './match-scene-objects.ts';
import { movieMatrix } from './movie-pose.ts';
import {
  STATIC_SHAPE_AMBIENT,
  WORLD_1_MOVIE,
  WORLD_1_STATIC_SHAPES
} from './world-scene-objects.ts';

const ROOT = join(import.meta.dir, '../../../../../..');
const SCRIPTS = join(ROOT, 'work/scripts/decompiled/base');
const MISSION = join(SCRIPTS, 'data/missions/world_1.mis');
const FXDATA = join(SCRIPTS, 'server/fxdata.cs');
const CONVERTED = join(ROOT, 'work/converted/data');
const present = existsSync(MISSION) && existsSync(FXDATA);

/** One mission object: its class, name and the `key = "value";` fields that follow its header. */
type MissionObject = {
  readonly className: string;
  readonly fields: ReadonlyMap<string, string>;
  readonly line: number;
  readonly name: string;
};

/** Every `new Class(name) {` block of the mission, with the fields of its own body (not its children's). */
const missionObjects = (text: string) => {
  const found: MissionObject[] = [];
  const open: { depth: number; object: MissionObject }[] = [];
  let depth = 0;

  for (const [index, line] of text.split('\n').entries()) {
    const header = /^\s*new (\w+)\((\w*)\)\s*\{/.exec(line);

    if (header?.[1] !== undefined) {
      const object = {
        className: header[1],
        fields: new Map<string, string>(),
        line: index + 1,
        name: header[2] ?? ''
      };

      found.push(object);
      open.push({ depth: depth + 1, object });
      depth += 1;
      continue;
    }

    const field = /^\s+(\w+)\s*=\s*"(.*)";/.exec(line);
    const current = open.at(-1);

    if (field?.[1] !== undefined && field[2] !== undefined && current) {
      if (current.depth === depth) {
        (current.object.fields as Map<string, string>).set(field[1], field[2]);
      }
      continue;
    }

    if (/^\s*\};/.test(line)) {
      if (open.at(-1)?.depth === depth) {
        open.pop();
      }
      depth -= 1;
    }
  }

  return found;
};

/** How the port covers each class the mission places, with the evidence that decides it. */
const COVERAGE = {
  Actor: {
    module: './match-scene-objects.ts',
    port: 'scene object'
  },
  AudioEmitter: {
    evidence:
      'stock `AudioEmitter::prepRenderImage` draws only while editing (`vendor/tge14/$HWNDPARENT/engine/game/audioEmitter.cc:357 "gEditingMission"`); sound is `apps/game/src/scenes/match/audio.ts`',
    port: 'not drawn'
  },
  fxFoliageReplicator: {
    module: '../../../render-kit/world/foliage.ts',
    port: 'foliage'
  },
  fxSunLight: { module: 'sun-flare.ts', port: 'sun flare' },
  MissionArea: {
    module: '../../../render-kit/world/mission-area-wall.ts',
    port: 'wall'
  },
  Movie: {
    module: './match-scene-objects.ts',
    port: 'scene object'
  },
  MoviePivot: {
    module: './match-scene-objects.ts',
    port: 'pivot of the movie'
  },
  ScriptObject: {
    evidence: 'a data holder, no scene object',
    port: 'not drawn'
  },
  SimGroup: { evidence: 'a container, no scene object', port: 'not drawn' },
  Sky: { module: '../../../render-kit/stack/sky.ts', port: 'sky' },
  SpawnSphere: {
    evidence:
      'stock `MissionMarker::onAdd` adds a marker to the scene only when `gEditingMission` (`vendor/tge14/$HWNDPARENT/engine/game/missionMarker.cc:32`)',
    port: 'not drawn'
  },
  StaticShape: {
    module: './match-scene-objects.ts',
    port: 'scene object'
  },
  Sun: { module: '../../../render-kit/stack/scene-lighting.ts', port: 'light' },
  TerrainBlock: {
    module: '../../../renderer/demo-terrain.ts',
    port: 'terrain'
  },
  Trigger: {
    evidence:
      'stock `Trigger` clears `Ghostable` (`vendor/tge14/$HWNDPARENT/engine/game/trigger.cc:117`), so no client object exists outside the editor (`HYPOTHESIS` for Botzin: the binary was not checked)',
    port: 'not drawn'
  },
  TSStatic: {
    module: '../../../render-kit/world/static-view.ts',
    port: 'statics'
  },
  WaterBlock: { module: '../../../render-kit/world/water.ts', port: 'water' }
} as const satisfies Record<
  string,
  { evidence?: string; module?: string; port: string }
>;

/** Classes the port knowingly does not draw although the original does; each needs its own task. */
const KNOWN_GAPS: string[] = [];

/** The engine's transform of a Torque point by a mission `rotation` (axis, degrees) and `position`, in Torque axes. */
const torqueWorld = (
  rotation: readonly number[],
  position: readonly number[],
  point: readonly number[]
) => {
  const [ax = 0, ay = 0, az = 1, degrees = 0] = rotation;
  const length = Math.hypot(ax, ay, az) || 1;
  const k = [ax / length, ay / length, az / length] as const;
  const [px = 0, py = 0, pz = 0] = point;
  const v = [px, py, pz] as const;
  // Torque turns a positive angle clockwise (`QuatF::setMatrix`), so the right-handed angle is negative.
  const phi = (-degrees * Math.PI) / 180;
  const dot = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  const cross = [
    k[1] * v[2] - k[2] * v[1],
    k[2] * v[0] - k[0] * v[2],
    k[0] * v[1] - k[1] * v[0]
  ] as const;

  return [0, 1, 2].map(
    (axis) =>
      (v[axis] ?? 0) * Math.cos(phi) +
      (cross[axis] ?? 0) * Math.sin(phi) +
      (k[axis] ?? 0) * dot * (1 - Math.cos(phi)) +
      (position[axis] ?? 0)
  );
};

/** A model with one visual node, a collision node, a probe point (converted axes) and a node the clip moves. */
const fakeModel = (probe: readonly number[]) => {
  const model = new Object3D();
  const visual = new Mesh();
  const [x = 0, y = 0, z = 0] = probe;

  visual.userData = { dtsDetailSize: 0, role: 'visual' };
  visual.name = 'visual';
  model.add(visual);

  const collision = new Object3D();

  collision.userData = { role: 'collision' };
  collision.name = 'collision';
  model.add(collision);

  const marker = new Object3D();

  // The converter writes Torque `(x, y, z)` as `(-x, z, y)`.
  marker.position.set(-x, z, y);
  marker.name = 'probe';
  model.add(marker);

  const mover = new Object3D();

  mover.name = 'mover';
  model.add(mover);

  return model;
};

// spec: docs/specs/game/scenes/match.md#world-and-boot
test('each static scenery placement clones the model for its own shape', () => {
  const [first, second] = WORLD_1_STATIC_SHAPES;

  const railing = new Group();
  const sign = new Group();
  railing.name = 'railing mesh';
  sign.name = 'sign mesh';
  const objects = createMatchSceneObjects(
    {
      shapes: new Map([
        ['scene/railing.dts', { clips: [], model: railing }],
        ['scene/sign.dts', { clips: [], model: sign }]
      ])
    },
    {
      actors: [],
      movie: undefined,
      shapes: [
        { ...first, shape: 'scene/railing.dts' },
        { ...second, shape: 'scene/sign.dts' }
      ]
    }
  );

  expect(
    objects.group.children.map((holder) => holder.children[0]?.name)
  ).toEqual(['railing mesh', 'sign mesh']);
  objects.dispose();
});

describe.skipIf(!present)('world_1.mis objects against the port scene', () => {
  // Bun runs a skipped describe's body too, so the read waits for the data to be there.
  const mission = present ? missionObjects(readFileSync(MISSION, 'utf8')) : [];
  const probe = [1.5, -2.25, 3.75] as const;

  test('the mission places the 17 classes the coverage table knows, and nothing else', () => {
    const classes = [...new Set(mission.map((entry) => entry.className))];

    expect(classes.toSorted()).toEqual(
      [
        'Actor',
        'AudioEmitter',
        'fxFoliageReplicator',
        'fxSunLight',
        'MissionArea',
        'Movie',
        'MoviePivot',
        'ScriptObject',
        'SimGroup',
        'Sky',
        'SpawnSphere',
        'StaticShape',
        'Sun',
        'TerrainBlock',
        'Trigger',
        'TSStatic',
        'WaterBlock'
      ].toSorted()
    );
    expect(
      mission.filter((entry) => entry.className === 'TSStatic')
    ).toHaveLength(34);
    expect(
      mission.filter((entry) => entry.className === 'StaticShape')
    ).toHaveLength(2);
    expect(mission.filter((entry) => entry.className === 'Movie')).toHaveLength(
      1
    );
  });

  test('every class is drawn by a module of the port, or has evidence it is not drawn, or is a listed gap', () => {
    const missing: string[] = [];

    for (const className of new Set(mission.map((entry) => entry.className))) {
      const coverage: { evidence?: string; module?: string; port: string } =
        COVERAGE[className as keyof typeof COVERAGE];

      if (coverage.port === 'MISSING') {
        missing.push(className);
        continue;
      }

      if (coverage.module !== undefined) {
        expect(existsSync(join(import.meta.dir, coverage.module))).toBe(true);
      } else {
        expect(coverage.evidence).toBeDefined();
      }
    }

    // Zero missing: every class is drawn by a module or evidenced as not drawn (T-110 attempt 2 drew the sun flare).
    expect(missing).toEqual(KNOWN_GAPS);
  });

  test('the movie constants equal the mission and the datablock script', () => {
    const [movie] = mission.filter((entry) => entry.className === 'Movie');
    const [pivot] = mission.filter((entry) => entry.className === 'MoviePivot');
    const [actor] = mission.filter((entry) => entry.className === 'Actor');
    /** Parses a space-separated list of numbers. */
    const numbers = (value: string | undefined) =>
      (value ?? '').split(/\s+/).map(Number);

    expect(movie?.name).toBe(WORLD_1_MOVIE.name);
    expect(movie?.fields.get('fileName')).toBe(WORLD_1_MOVIE.fileName);
    expect(movie?.fields.get('autoPlay') === '1').toBe(WORLD_1_MOVIE.autoPlay);
    expect(numbers(pivot?.fields.get('position'))).toEqual([
      ...WORLD_1_MOVIE.pivot.position
    ]);
    expect(numbers(pivot?.fields.get('rotation'))).toEqual([
      ...WORLD_1_MOVIE.pivot.rotation
    ]);
    expect(numbers(pivot?.fields.get('scale'))).toEqual([
      ...WORLD_1_MOVIE.pivot.scale
    ]);
    expect(Number(actor?.fields.get('id'))).toBe(WORLD_1_MOVIE.actor.id);
    expect(Number(actor?.fields.get('length'))).toBe(
      WORLD_1_MOVIE.actor.lengthTicks
    );
    expect(actor?.fields.get('cyclic') === '1').toBe(
      WORLD_1_MOVIE.actor.cyclic
    );
    expect(actor?.fields.get('dataBlock')).toBe('DirigibleActorData');

    const script = readFileSync(FXDATA, 'utf8');
    const datablock =
      /datablock ActorData\(DirigibleActorData\) \{\s*shapeFile = "([^"]+)"/.exec(
        script
      );

    expect(datablock?.[1]?.replace('~/data/shapes/', '')).toBe(
      WORLD_1_MOVIE.actor.shape
    );
    expect(script).toContain('function Movie::play(%this)');
    expect(script).toContain('%obj.setTimeScale("1")');
  });

  test('the static shape constants equal the mission and the datablock script', () => {
    const shapes = mission.filter((entry) => entry.className === 'StaticShape');
    const script = readFileSync(FXDATA, 'utf8');
    /** Parses a space-separated list of numbers. */
    const numbers = (value: string | undefined) =>
      (value ?? '').split(/\s+/).map(Number);

    expect(shapes).toHaveLength(WORLD_1_STATIC_SHAPES.length);

    for (const [index, entry] of WORLD_1_STATIC_SHAPES.entries()) {
      const mine = shapes[index];

      expect(mine?.line).toBe(entry.line);
      expect(mine?.fields.get('dataBlock')).toBe(entry.dataBlock);
      expect(numbers(mine?.fields.get('position'))).toEqual([
        ...entry.position
      ]);
      expect(numbers(mine?.fields.get('rotation'))).toEqual([
        ...entry.rotation
      ]);
      expect(numbers(mine?.fields.get('scale'))).toEqual([...entry.scale]);
    }

    expect(
      /datablock StaticShapeData\(outdoorflash\) \{[^}]*shapeFile = "~\/data\/shapes\/scene\/outdoor\.dts"/s.test(
        script
      )
    ).toBe(true);
    expect(script).toContain(
      `function StaticShapeData::onAdd(%this, %obj) {\n\n\n\n  %obj.playThread("0", "${STATIC_SHAPE_AMBIENT}");`
    );
  });

  test('the scene holds the dirigible actor and both outdoorflash shapes at their mission transforms', () => {
    const clip = new AnimationClip(STATIC_SHAPE_AMBIENT, 1, [
      new VectorKeyframeTrack('mover.position', [0, 1], [0, 0, 0, 10, 0, 0])
    ]);
    const objects = createMatchSceneObjects({
      blimp: { clips: [], model: fakeModel(probe) },
      movie: {
        /** A movie that always answers the same pose. */
        pose: () => ({
          position: [10, 20, 30],
          rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1]
        })
      },
      shapes: new Map([
        ['scene/outdoor.dts', { clips: [clip], model: fakeModel(probe) }]
      ])
    });

    objects.group.updateMatrixWorld(true);
    expect(objects.group.children.map((child) => child.name)).toEqual([
      WORLD_1_MOVIE.name,
      'outdoorflash',
      'outdoorflash'
    ]);

    const shapes = mission.filter((entry) => entry.className === 'StaticShape');
    const problems: string[] = [];

    for (const [index, expected] of shapes.entries()) {
      const holder = objects.group.children[index + 1];
      const marker = holder?.getObjectByName('probe');
      /** Parses a space-separated list of numbers. */
      const numbers = (key: string) =>
        (expected.fields.get(key) ?? '').split(/\s+/).map(Number);

      if (marker === undefined) {
        problems.push(
          `outdoorflash (world_1.mis:${String(expected.line)}): missing`
        );
        continue;
      }

      const [wx = 0, wy = 0, wz = 0] = torqueWorld(
        numbers('rotation'),
        numbers('position'),
        probe
      );
      const at = marker.getWorldPosition(new Vector3());
      // The scene is `(x, z, -y)` of Torque.
      const error = Math.hypot(at.x - wx, at.y - wz, at.z + wy);

      if (!(error < 2e-3)) {
        problems.push(
          `outdoorflash (world_1.mis:${String(expected.line)}): probe ${at.toArray().join(',')} vs torque ${[wx, wy, wz].join(',')}`
        );
      }

      // Only the visual mesh draws: the collision node is hidden.
      expect(holder?.getObjectByName('collision')?.visible).toBe(false);
      expect(holder?.getObjectByName('visual')?.visible).toBe(true);
    }

    expect(problems).toEqual([]);

    // `StaticShapeData::onAdd` plays `ambient`: after half a second the clip's node is half way.
    objects.update(0);
    objects.update(0.5);
    expect(
      objects.group.children[1]?.getObjectByName('mover')?.position.x
    ).toBeCloseTo(5, 5);

    // The blimp holder takes the movie's pose: Torque (10, 20, 30) is scene (10, 30, -20).
    expect(objects.describe()[0]?.worldPosition).toEqual([10, 30, -20]);
    expect(objects.failure()).toBeUndefined();
    objects.dispose();
  });

  test('updateFrom reads the clock from the cell it is given, as update reads its number', () => {
    const clip = new AnimationClip(STATIC_SHAPE_AMBIENT, 1, [
      new VectorKeyframeTrack('mover.position', [0, 1], [0, 0, 0, 10, 0, 0])
    ]);
    /** A scene whose outdoor clip moves a node 10 units in a second. */
    const sceneAt = () =>
      createMatchSceneObjects({
        blimp: { clips: [], model: fakeModel(probe) },
        movie: {
          /** A movie that always answers the same pose. */
          pose: () => ({
            position: [10, 20, 30],
            rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1]
          })
        },
        shapes: new Map([
          ['scene/outdoor.dts', { clips: [clip], model: fakeModel(probe) }]
        ])
      });
    /** The mover node's x of the first outdoorflash shape. */
    const moverX = (objects: ReturnType<typeof sceneAt>) =>
      objects.group.children[1]?.getObjectByName('mover')?.position.x;
    const byCell = sceneAt();
    const byNumber = sceneAt();
    // The clock sits in cell 2 of a larger block, as the world's view cells do.
    const cells = new Float64Array([99, 98, 0, 97]);

    byCell.updateFrom(cells, 2);
    byNumber.update(0);
    cells[2] = 0.5;
    byCell.updateFrom(cells, 2);
    byNumber.update(0.5);
    expect(moverX(byCell)).toBeCloseTo(5, 5);
    expect(moverX(byCell)).toBe(moverX(byNumber));
    byCell.dispose();
    byNumber.dispose();
  });

  test.skipIf(!existsSync(CONVERTED))(
    'the scene objects the original draws and the converted assets for them are in the pack',
    () => {
      for (const file of [
        'shapes/scene/dirigible.ktx2.glb',
        'shapes/scene/outdoor.ktx2.glb',
        'movies/dirigible2.json'
      ]) {
        expect([file, existsSync(join(CONVERTED, file))]).toEqual([file, true]);
      }
    }
  );
});

// spec: docs/modern-rendering/emissives.md#outdoor-panel
test('outdoor rays animate without shadow casting while the panel frame casts and its light stays fixed', () => {
  const model = new Group();
  for (const name of [
    'checkpoints',
    'advertise',
    'ray_left',
    'ray_right',
    'fxscan'
  ]) {
    const material = new MeshBasicMaterial({
      transparent: name !== 'checkpoints'
    });
    material.name = name.startsWith('ray_') ? 'ray_01' : name;
    const mesh = new Mesh(new BoxGeometry(10, 5, 1), material);
    mesh.name = name;
    model.add(mesh);
  }
  const clip = new AnimationClip(STATIC_SHAPE_AMBIENT, 1, [
    new VectorKeyframeTrack('ray_left.position', [0, 1], [0, 0, 0, 10, 0, 0])
  ]);
  const objects = createMatchSceneObjects({
    shapes: new Map([['scene/outdoor.dts', { clips: [clip], model }]])
  });
  const renderer = { shadowMap: { enabled: false } } as WebGPURenderer;
  const lighting = createSceneLighting(renderer, WORLD_1_SUN);
  const frame = objects.group.getObjectByName('checkpoints');
  const ray = objects.group.getObjectByName('ray_left');
  const positions = objects.staticEmitters.map(
    ({ position }) => [...position] as const
  );

  lighting.register(objects.group, { cast: true, receive: true });
  for (const enabled of [true, false, true]) {
    lighting.setShadows(enabled);
    expect(frame?.castShadow).toBe(enabled);
    for (const effect of ['advertise', 'ray_left', 'ray_right', 'fxscan']) {
      expect(objects.group.getObjectByName(effect)?.castShadow).toBe(false);
    }
  }
  objects.update(0);
  const firstX = ray?.position.x;
  objects.update(0.5);
  expect(ray?.position.x).not.toBe(firstX);
  for (const effect of ['ray_left', 'ray_right', 'fxscan']) {
    const mesh = objects.group.getObjectByName(effect) as Mesh;

    expect(selfLitOf(mesh.material as MeshBasicMaterial)).toBe(0);
    expect(mesh.visible).toBe(true);
  }
  expect(objects.staticEmitters).toHaveLength(WORLD_1_STATIC_SHAPES.length);
  expect(objects.staticEmitters.map(({ position }) => position)).toEqual(
    positions
  );
  expect(
    objects.staticEmitters.every(
      ({ cutoff, intensity }) => intensity > 0 && cutoff > 0
    )
  ).toBe(true);
  objects.dispose();
  lighting.dispose();
});

describe('movie poses in scene axes', () => {
  test('a Torque rotation about Z of d degrees equals the static placement of the same rotation', () => {
    for (const degrees of [30, 90, 237.457, -75]) {
      const radians = (degrees * Math.PI) / 180;
      // Torque's `QuatF::setMatrix` for a quaternion about Z (`mMath_C.cc` `m_quatF_set_matF_C`): row 0 is
      // `(cos, sin, 0)`, row 1 `(-sin, cos, 0)`, a clockwise turn for positive angles.
      const matrix = movieMatrix({
        position: [1, 2, 3],
        rotation: [
          Math.cos(radians),
          Math.sin(radians),
          0,
          -Math.sin(radians),
          Math.cos(radians),
          0,
          0,
          0,
          1
        ]
      });
      const placement = placeStatic({
        name: undefined,
        position: [1, 2, 3],
        rotation: [0, 0, 1, degrees],
        scale: [1, 1, 1],
        shape: 'scene/x.dts'
      });
      const holder = new Object3D();

      holder.position.set(...placement.position);
      holder.quaternion.setFromAxisAngle(
        new Vector3(...placement.axis).normalize(),
        placement.angle
      );
      holder.updateMatrix();

      for (const [index, value] of matrix.elements.entries()) {
        expect(value).toBeCloseTo(holder.matrix.elements[index] ?? NaN, 5);
      }
    }
  });

  // spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
  test('the loaded models are freed with the objects: the blimp, the outdoor shape and every actor', () => {
    const freed: string[] = [];
    /** A one-mesh model whose geometry and material report their disposal under `name`. */
    const model = (name: string) => {
      const root = new Group();
      const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial());

      mesh.geometry.addEventListener('dispose', () =>
        freed.push(name + ' geometry')
      );
      mesh.material.addEventListener('dispose', () =>
        freed.push(name + ' material')
      );
      root.add(mesh);

      return root;
    };
    const movie = {
      /** A fixed pose. */
      pose: () => ({
        position: [0, 0, 0] as [number, number, number],
        rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1] as [
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number,
          number
        ]
      })
    };
    const objects = createMatchSceneObjects({
      actors: [
        { movie, shape: { clips: [], model: model('actor') }, threads: [] }
      ],
      blimp: { clips: [], model: model('blimp') },
      movie,
      shapes: new Map([
        ['scene/outdoor.dts', { clips: [], model: model('outdoor') }]
      ])
    });

    expect(freed).toEqual([]);
    objects.dispose();
    expect(freed.sort()).toEqual([
      'actor geometry',
      'actor material',
      'blimp geometry',
      'blimp material',
      'outdoor geometry',
      'outdoor material'
    ]);
  });
});
