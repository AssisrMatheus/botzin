// T-194 oracle, unit part: each map's `Movie` and `StaticShape`s are read from the content pack and drawn where the
// mission puts them. world_1 read from the content equals its cited constants (`WORLD_1_MOVIE`,
// `WORLD_1_STATIC_SHAPES`), iceland's values equal `iceland.mis:659-738` re-read here, and iceland's blimp follows the
// recovered `Actor::advanceTime` rule (`docs/research/scene-objects.md`): at each key tick it is pivot plus key.
import { loadMovieWasm } from '@botzin/movie/movie-wasm';
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AnimationClip,
  Mesh,
  Object3D,
  Vector3,
  VectorKeyframeTrack
} from 'three/webgpu';

import { readMapEnvironment } from '../../../render-kit/world/map-environment.ts';
import {
  movieJsonRoute,
  movieScriptEvents,
  type MovieScriptKey,
  sceneryOf,
  WORLD_1_SCENERY
} from './map-scenery.ts';
import { createMatchSceneObjects } from './match-scene-objects.ts';
import {
  DIRIGIBLE_EMITTER_ENABLE_TICKS,
  DIRIGIBLE_EMITTER_NODES,
  DIRIGIBLE_SOUND_TICK,
  MOVIE_TICK_MS
} from './world-effects.ts';
import { WORLD_1_MOVIE, WORLD_1_STATIC_SHAPES } from './world-scene-objects.ts';

const ROOT = join(import.meta.dir, '../../../../../..');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
const ICELAND = join(
  ROOT,
  'work/scripts/decompiled/base/data/missions/iceland.mis'
);
const MOVIES = join(ROOT, 'work/converted/data/movies');
const WASM = join(ROOT, 'packages/movie/dist/botzin_movie.wasm');
const content: unknown = JSON.parse(readFileSync(CONTENT, 'utf8'));
const moviesPresent =
  existsSync(join(MOVIES, 'dirigible2.json')) &&
  existsSync(join(MOVIES, 'dirigible8.json'));

/** A map's scenery, which must read. */
const sceneryOfMap = (mapId: string) => {
  const environment = readMapEnvironment(content, mapId);

  if (environment instanceof Error) throw environment;

  const scenery = sceneryOf(environment);

  if (scenery instanceof Error) throw scenery;

  return scenery;
};

/** The fields of the mission block that opens on 1-based line `line`, with numbers parsed for vector fields. */
const blockAt = (lines: readonly string[], line: number) => {
  const fields = new Map<string, string>();

  for (let index = line; index < lines.length; index += 1) {
    const text = lines[index] ?? '';

    if (/^\s*(?:\};|new )/.test(text)) break;

    const field = /^\s+(\w+)\s*=\s*"(.*)";/.exec(text);

    if (field?.[1] !== undefined && field[2] !== undefined) {
      fields.set(field[1], field[2]);
    }
  }

  return {
    /** A field's space-separated numbers. */
    numbers: (key: string) => (fields.get(key) ?? '').split(/\s+/).map(Number),
    /** A field as written. */
    text: (key: string) => fields.get(key)
  };
};

/** The decoded movie's keys of slot 0. */
const movieKeys = (stem: string) => {
  const json = JSON.parse(
    readFileSync(join(MOVIES, `${stem}.json`), 'utf8')
  ) as {
    actors: {
      keys: {
        kind: string;
        position?: number[];
        script?: string;
        tick: number;
      }[];
      slot: number;
    }[];
  };

  return json.actors.find((actor) => actor.slot === 0)?.keys ?? [];
};

/** The script keys of a decoded movie. */
const scriptKeys = (stem: string): MovieScriptKey[] =>
  movieKeys(stem).flatMap((key) =>
    key.kind === 'script' && typeof key.script === 'string'
      ? [{ script: key.script, tick: key.tick }]
      : []
  );

describe('world_1 read from the content equals its cited constants', () => {
  test('the movie and the two outdoorflash shapes', () => {
    const scenery = sceneryOfMap('world_1');

    expect(scenery.movie).toEqual(WORLD_1_MOVIE);
    expect(scenery.shapes).toEqual(
      // The content pack carries no mission line numbers.
      WORLD_1_STATIC_SHAPES.map((shape) => ({
        dataBlock: shape.dataBlock,
        position: shape.position,
        rotation: shape.rotation,
        scale: shape.scale,
        shape: shape.shape
      }))
    );
    expect(movieJsonRoute(WORLD_1_MOVIE.fileName)).toBe(
      '/movies/dirigible2.json'
    );
    // The default scenery of the scene objects is still world_1's constants.
    expect(WORLD_1_SCENERY.movie).toBe(WORLD_1_MOVIE);
    expect(WORLD_1_SCENERY.shapes).toBe(WORLD_1_STATIC_SHAPES);
  });

  test.skipIf(!moviesPresent)(
    "dirigible2's script keys give the T-110 emitter and engine-sound ticks",
    () => {
      const events = movieScriptEvents(
        scriptKeys('dirigible2'),
        DIRIGIBLE_EMITTER_NODES.length
      );

      expect(events.emitterMs).toEqual(
        DIRIGIBLE_EMITTER_ENABLE_TICKS.map((tick) => tick * MOVIE_TICK_MS)
      );
      expect(events.engineSoundMs).toBe(DIRIGIBLE_SOUND_TICK * MOVIE_TICK_MS);
    }
  );
});

describe.skipIf(!existsSync(ICELAND))('iceland reads from the content', () => {
  const lines = readFileSync(ICELAND, 'utf8').split('\n');
  const scenery = sceneryOfMap('iceland');

  test('the movie equals iceland.mis:659-676', () => {
    expect(lines[658]?.trim()).toBe('new Movie(dirigible8) {');
    const movie = blockAt(lines, 659);
    const pivot = blockAt(lines, 662);
    const actor = blockAt(lines, 667);

    const readMovie: unknown = scenery.movie;

    expect(readMovie).toEqual({
      actor: {
        cyclic: actor.text('cyclic') === '1',
        id: Number(actor.text('id')),
        lengthTicks: Number(actor.text('length')),
        // `DirigibleActorData` (`iceland.mis:671`), `script:base/server/fxdata.cs:69`.
        shape: 'scene/dirigible.dts'
      },
      autoPlay: movie.text('autoPlay') === '1',
      fileName: movie.text('fileName'),
      name: 'dirigible8',
      pivot: {
        position: pivot.numbers('position'),
        rotation: pivot.numbers('rotation'),
        scale: pivot.numbers('scale')
      }
    });
    expect(actor.text('dataBlock')).toBe('DirigibleActorData');
    expect(scenery.movie?.pivot.position).toEqual([76.4639, -227.085, 59.2075]);
    expect(scenery.movie?.actor).toMatchObject({
      cyclic: true,
      id: 0,
      lengthTicks: 1200
    });
    expect(movieJsonRoute(scenery.movie?.fileName ?? '')).toBe(
      '/movies/dirigible8.json'
    );
  });

  test('the two outdoorflash shapes equal iceland.mis:702 and :733', () => {
    const expected = [702, 733].map((line) => {
      expect(lines[line - 1]?.trim()).toBe('new StaticShape() {');
      const block = blockAt(lines, line);

      return {
        dataBlock: block.text('dataBlock'),
        position: block.numbers('position'),
        rotation: block.numbers('rotation'),
        scale: block.numbers('scale'),
        // `script:base/server/fxdata.cs:87`.
        shape: 'scene/outdoor.dts'
      };
    });

    const readShapes: unknown = scenery.shapes;

    expect(readShapes).toEqual(expected);
    expect(scenery.shapes.map((shape) => shape.position)).toEqual([
      [112.675, -375.667, 110],
      [-117.649, -150.242, 110]
    ]);
  });

  test.skipIf(!moviesPresent)(
    "dirigible8's script keys enable every emitter at tick 0 and start the engine sound at tick 1",
    () => {
      const events = movieScriptEvents(
        scriptKeys('dirigible8'),
        DIRIGIBLE_EMITTER_NODES.length
      );

      expect(events.emitterMs).toEqual([0, 0, 0]);
      expect(events.engineSoundMs).toBe(MOVIE_TICK_MS);
    }
  );

  test.skipIf(!moviesPresent || !existsSync(WASM))(
    'the Rust movie puts the blimp at pivot plus key at every key tick, and loops',
    async () => {
      const wasm = await loadMovieWasm(readFileSync(WASM));

      if (wasm instanceof Error) throw wasm;

      const movieDesc = scenery.movie;

      if (movieDesc === undefined) throw new Error('iceland has no movie');

      const transforms = movieKeys('dirigible8').filter(
        (key) => key.kind === 'transform'
      );
      const movie = wasm.createMovie({
        cyclic: movieDesc.actor.cyclic,
        keys: transforms as never,
        lengthTicks: movieDesc.actor.lengthTicks,
        pivot: {
          axis: [
            movieDesc.pivot.rotation[0],
            movieDesc.pivot.rotation[1],
            movieDesc.pivot.rotation[2]
          ],
          degrees: movieDesc.pivot.rotation[3],
          position: movieDesc.pivot.position
        }
      });

      if (movie instanceof Error) throw movie;

      expect(transforms).toHaveLength(9);
      expect(movie.durationMs).toBe(1200 * MOVIE_TICK_MS);

      for (const key of transforms) {
        const pose = movie.pose(key.tick * MOVIE_TICK_MS);

        if (pose instanceof Error) throw pose;

        const [kx = 0, ky = 0, kz = 0] = key.position ?? [];
        const [px, py, pz] = movieDesc.pivot.position;

        expect(pose.position[0]).toBeCloseTo(px + kx, 3);
        expect(pose.position[1]).toBeCloseTo(py + ky, 3);
        expect(pose.position[2]).toBeCloseTo(pz + kz, 3);
      }

      // One loop later the pose is the same (`cyclic 1`, `bin:0x473d8e`).
      const early = movie.pose(5000);
      const later = movie.pose(5000 + movie.durationMs);

      if (early instanceof Error || later instanceof Error) {
        throw new Error('pose refused');
      }
      for (const axis of [0, 1, 2] as const) {
        expect(later.position[axis]).toBeCloseTo(early.position[axis], 3);
      }
      movie.dispose();
    }
  );

  test('the scene puts the blimp and both panels where iceland places them', () => {
    /** A model with a visual mesh and a probe at the shape's origin. */
    const model = () => {
      const root = new Object3D();
      const visual = new Mesh();

      visual.userData = { role: 'visual' };
      root.add(visual);

      return root;
    };
    const objects = createMatchSceneObjects(
      {
        blimp: { clips: [], model: model() },
        movie: {
          emitterMs: [0, 0, 0],
          /** A movie that always answers the same pose. */
          pose: () => ({
            position: [1, 2, 3],
            rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1]
          })
        },
        shapes: new Map([['scene/outdoor.dts', { clips: [], model: model() }]])
      },
      scenery
    );

    objects.update(0);
    expect(objects.group.children.map((child) => child.name)).toEqual([
      'dirigible8',
      'outdoorflash',
      'outdoorflash'
    ]);

    const described = objects.describe();

    // Torque (x, y, z) is scene (x, z, -y).
    expect(described[0]?.worldPosition).toEqual([1, 3, -2]);
    expect(described[0]?.shape).toBe('scene/dirigible.dts');
    for (const [index, shape] of scenery.shapes.entries()) {
      const [x, y, z] = shape.position;
      const at = objects.group.children[index + 1]?.getWorldPosition(
        new Vector3()
      );

      expect(at?.x).toBeCloseTo(x, 5);
      expect(at?.y).toBeCloseTo(z, 5);
      expect(at?.z).toBeCloseTo(-y, 5);
    }
    // A Torque rotation of 45 degrees about -Z (`iceland.mis:704`) is clockwise about -Z: the panel's +X turns to +Y.
    const holder = objects.group.children[1];
    const turned = new Vector3(1, 0, 0).applyQuaternion(
      holder?.quaternion ?? new Object3D().quaternion
    );

    // Torque +Y is scene -Z: +X turned 45 degrees toward +Y is scene (cos 45, 0, -sin 45).
    expect(turned.x).toBeCloseTo(Math.SQRT1_2, 5);
    expect(turned.z).toBeCloseTo(-Math.SQRT1_2, 5);
    expect(objects.blimpPosition()).toEqual([1, 2, 3]);
    objects.dispose();
  });
});

describe('scenery the port cannot draw is an error', () => {
  const environment = readMapEnvironment(content, 'iceland');

  test('an unknown datablock or a movie that does not play', () => {
    if (environment instanceof Error) throw environment;

    const movie = environment.movie;

    if (movie === undefined) throw new Error('iceland has no movie');

    expect(
      sceneryOf({
        movie: {
          ...movie,
          actor: { ...movie.actor, dataBlock: 'TurretActorData' }
        },
        staticShapes: []
      })
    ).toBeInstanceOf(Error);
    expect(
      sceneryOf({ movie: { ...movie, autoPlay: false }, staticShapes: [] })
    ).toBeInstanceOf(Error);
    expect(
      sceneryOf({
        movie: undefined,
        staticShapes: [
          {
            dataBlock: 'Turret',
            position: [0, 0, 0],
            rotation: [1, 0, 0, 0],
            scale: [1, 1, 1]
          }
        ]
      })
    ).toBeInstanceOf(Error);
    expect(movieJsonRoute('base/data/other/x.mv')).toBeUndefined();
  });
});

describe('world_3 scenery (T-236)', () => {
  const environment = readMapEnvironment(content, 'world_3');

  test('two whale movies are ambient actors, and no blimp is drawn', () => {
    if (environment instanceof Error) throw environment;

    // `world_3.mis:834-871`: `Movie(whale1)` and `Movie(whale2)`, both on `whaleActorData` (`fxdata.cs:89`, `whale.dts`).
    expect(environment.movies.map((movie) => movie.name)).toEqual([
      'whale1',
      'whale2'
    ]);
    const scenery = sceneryOf(environment);

    if (scenery instanceof Error) throw scenery;

    expect(scenery.movie).toBeUndefined();
    expect(scenery.actors.map((actor) => actor.name)).toEqual([
      'whale1',
      'whale2'
    ]);
    expect(scenery.actors.map((actor) => actor.actor.shape)).toEqual([
      'scene/whale.dts',
      'scene/whale.dts'
    ]);
    expect(scenery.actors.map((actor) => actor.actor.lengthTicks)).toEqual([
      1471, 1271
    ]);
    expect(scenery.shapes).toHaveLength(2);
  });

  test('a blimp map keeps its one movie and has no ambient actors', () => {
    const iceland = readMapEnvironment(content, 'iceland');

    if (iceland instanceof Error) throw iceland;

    const scenery = sceneryOf(iceland);

    if (scenery instanceof Error) throw scenery;

    expect(scenery.actors).toEqual([]);
    expect(scenery.movie?.name).toBe('dirigible8');
  });

  test('the scene draws each whale at its own movie pose, the largest detail, with the ambient clip running', () => {
    if (environment instanceof Error) throw environment;

    const whales = sceneryOf(environment);

    if (whales instanceof Error) throw whales;

    /** A whale stand-in: four detail levels (`whale.dts`: 240, 120, 64, 32) under one root. */
    const model = () => {
      const root = new Object3D();

      for (const size of [240, 120, 64, 32]) {
        const visual = new Mesh();

        visual.userData = { dtsDetailSize: size, role: 'visual' };
        root.add(visual);
      }

      return root;
    };
    const ambient = new AnimationClip('ambient', 1, [
      new VectorKeyframeTrack('.position', [0, 1], [0, 0, 0, 0, 0, 0])
    ]);
    const objects = createMatchSceneObjects(
      {
        actors: [10, 20].map((x) => ({
          movie: {
            /** A pose at `x` along the scene's x axis. */
            pose: () => ({
              position: [x, 0, 5],
              rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1]
            })
          },
          shape: { clips: [ambient], model: model() },
          threads: ['ambient']
        })),
        shapes: new Map([['scene/outdoor.dts', { clips: [], model: model() }]])
      },
      whales
    );

    objects.update(0.5);
    expect(objects.group.children.map((child) => child.name)).toEqual([
      'whale1',
      'whale2',
      'outdoorflash',
      'outdoorflash'
    ]);
    const described = objects.describe();

    // Torque (x, y, z) is scene (x, z, -y).
    expect(described.slice(0, 2).map((entry) => entry.worldPosition)).toEqual([
      [10, 5, -0],
      [20, 5, -0]
    ]);
    expect(described[0]?.shape).toBe('scene/whale.dts');
    expect(described[0]?.class).toBe('Actor');
    // Only the 240 level shows.
    const holder = objects.group.children[0];
    const shown: number[] = [];

    holder?.traverse((node) => {
      const size = (node.userData as { dtsDetailSize?: number }).dtsDetailSize;

      if (size !== undefined && node.visible) shown.push(size);
    });
    expect(shown).toEqual([240]);
    expect(objects.failure()).toBeUndefined();
    objects.dispose();
  });
});
