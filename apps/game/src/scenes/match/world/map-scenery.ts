// A map's scene objects as the port draws them (T-194): the mission's `Movie` (the blimp) and its `StaticShape`s, read
// from the content pack by `readMapEnvironment` (`world_1.mis:1055-1135`, `iceland.mis:659-738`), with each datablock
// resolved to the shape its datablock script names (`script:base/server/fxdata.cs`). The `WORLD_1_*` constants stay the
// cited reference: `map-scenery.test.ts` checks that world_1 read from the content equals them field for field.
//
// Shell only (INV-STRUCTURE-005): it turns mission objects into placements; the pose rule is the Rust movie's.
import type {
  MovieDesc,
  StaticShapeDesc
} from '../../../render-kit/world/map-environment.ts';

import { MOVIE_TICK_MS } from './world-effects.ts';
import {
  WORLD_1_MOVIE,
  WORLD_1_STATIC_SHAPES,
  type WorldStaticShape
} from './world-scene-objects.ts';

/** Indicates that a map places a scene object the port cannot draw. */
export class MapSceneryError extends Error {
  readonly code = 'map-scenery' as const;
  readonly name = 'MapSceneryError';
}

/**
 * The `ActorData` datablocks a `Movie`'s `Actor` may name, and the shape each draws. Both maps use
 * `DirigibleActorData` (`world_1.mis:1067`, `iceland.mis:671`).
 */
export const ACTOR_DATABLOCK_SHAPES: Readonly<Record<string, string>> = {
  /** `script:base/server/fxdata.cs:69 "~/data/shapes/scene/dirigible.dts"`. */
  DirigibleActorData: 'scene/dirigible.dts',
  /** `script:base/server/fxdata.cs:89` (`world_3`'s two whales, `world_3.mis:834-871`, T-236): `whale.dts`. */
  whaleActorData: 'scene/whale.dts'
};

/**
 * The actor datablocks whose movie is an ambient actor, not the blimp: no smoke trail and no engine loop, only the
 * movie's pose and the thread its script keys start (`whale1.mv` tick 0: `playThread(0, "ambient")`).
 */
const AMBIENT_ACTOR_DATABLOCKS: ReadonlySet<string> = new Set([
  'whaleActorData'
]);

/**
 * The legacy content's `outdoorflash` shape when a datablock definition is absent. Both maps place two
 * `outdoorflash` (`world_1.mis:1102`, `:1133`; `iceland.mis:706`, `:737`).
 */
export const STATIC_SHAPE_DATABLOCK_SHAPES: Readonly<Record<string, string>> = {
  /** `script:base/server/fxdata.cs:87 "~/data/shapes/scene/outdoor.dts"`. */
  outdoorflash: 'scene/outdoor.dts'
};

/** A map's `Movie` with the shape of its `Actor`, shaped like `WORLD_1_MOVIE`. */
export type SceneMovie = {
  readonly actor: {
    readonly cyclic: boolean;
    readonly id: number;
    readonly lengthTicks: number;
    readonly shape: string;
  };
  readonly autoPlay: boolean;
  readonly fileName: string;
  readonly name: string;
  readonly pivot: {
    readonly position: readonly [number, number, number];
    readonly rotation: readonly [number, number, number, number];
    readonly scale: readonly [number, number, number];
  };
};

/** What the scene objects draw for a map: its movie (if any) and its static shapes. */
export type SceneScenery = {
  /** The ambient actors (`world_3`'s whales): every `Movie` whose datablock is not the blimp's, in file order (T-236). */
  readonly actors: readonly SceneMovie[];
  /** The blimp's movie (`DirigibleActorData`), or `undefined` on a map with none. */
  readonly movie: SceneMovie | undefined;
  readonly shapes: readonly SceneStaticShape[];
};

/** One `StaticShape` with its shape, shaped like an entry of `WORLD_1_STATIC_SHAPES` (no mission line). */
export type SceneStaticShape = Omit<WorldStaticShape, 'line'> & {
  readonly line?: number;
};

/** world_1's scenery: the constants the port drew before T-194. */
export const WORLD_1_SCENERY: SceneScenery = {
  actors: [],
  movie: WORLD_1_MOVIE,
  shapes: WORLD_1_STATIC_SHAPES
};

/**
 * The scenery a map's environment describes, or the error naming what the port cannot draw: an unknown datablock, or
 * a movie that does not play on its own (`autoPlay 0`; nothing in the scripts starts one, `scene-objects.md`).
 */
export const sceneryOf = (environment: {
  readonly movie: MovieDesc | undefined;
  /** Every `Movie` of the mission (`movie` is the first); absent, `movie` alone. */
  readonly movies?: readonly MovieDesc[];
  readonly staticShapes: readonly StaticShapeDesc[];
}): MapSceneryError | SceneScenery => {
  const movies =
    environment.movies ??
    (environment.movie === undefined ? [] : [environment.movie]);
  const scene: SceneMovie[] = [];

  for (const movie of movies) {
    const actorShape = ACTOR_DATABLOCK_SHAPES[movie.actor.dataBlock];

    if (actorShape === undefined) {
      return new MapSceneryError(
        `Movie ${movie.name}: no shape for the actor datablock ${movie.actor.dataBlock}`
      );
    }
    if (!movie.autoPlay) {
      return new MapSceneryError(
        `Movie ${movie.name}: autoPlay is off; the port plays autoPlay movies only`
      );
    }
    scene.push({
      actor: {
        cyclic: movie.actor.cyclic,
        id: movie.actor.id,
        lengthTicks: movie.actor.lengthTicks,
        shape: actorShape
      },
      autoPlay: movie.autoPlay,
      fileName: movie.fileName,
      name: movie.name,
      pivot: movie.pivot
    });
  }

  /** Whether the movie at `index` plays an ambient actor (a whale), not the blimp. */
  const isAmbient = (movie: SceneMovie, index: number) =>
    AMBIENT_ACTOR_DATABLOCKS.has(movies[index]?.actor.dataBlock ?? '');
  const blimps = scene.filter((movie, index) => !isAmbient(movie, index));

  if (blimps.length > 1) {
    return new MapSceneryError(
      `${String(blimps.length)} blimp movies; the port plays one`
    );
  }

  const shapes: SceneStaticShape[] = [];

  for (const entry of environment.staticShapes) {
    const shape =
      entry.shape === undefined
        ? STATIC_SHAPE_DATABLOCK_SHAPES[entry.dataBlock]
        : /^~\/data\/shapes\/(\w+(?:\/\w+)*\.dts)$/iu.exec(entry.shape)?.[1];

    if (shape === undefined) {
      return new MapSceneryError(
        `StaticShape: no shape for the datablock ${entry.dataBlock}`
      );
    }
    shapes.push({ ...entry, shape });
  }

  return {
    actors: scene.filter((movie, index) => isAmbient(movie, index)),
    movie: blimps[0],
    shapes
  };
};

/**
 * The dev route of a movie's decoded keys: `base/data/movies/dirigible8.mv` is `/movies/dirigible8.json`
 * (`tooling/asset-headers movie` writes `work/converted/data/movies/<stem>.json`). `undefined` for another path.
 */
export const movieJsonRoute = (fileName: string) => {
  const stem = /^base\/data\/movies\/(\w+)\.mv$/i.exec(fileName)?.[1];

  return stem === undefined ? undefined : `/movies/${stem}.json`;
};

/** One script key of a decoded movie: the console text the `Actor` evaluates when its time reaches the tick. */
export type MovieScriptKey = {
  readonly script: string;
  readonly tick: number;
};

/** The profile of the dirigible's engine loop (`script:base/server/audioProfiles.cs:132`). */
const ENGINE_PROFILE = 'SFX_Dirigible';

/**
 * What the port takes from a movie's script keys (`Actor::advanceTime` runs each when the actor's time reaches its
 * tick, `bin:0x473790`): the movie time in ms at which `enableEmitter(slot, true)` first runs for each of `slots`
 * emitter slots (`Infinity` for a slot never enabled), and the time of the first `PlayAudio(_, SFX_Dirigible)`.
 * `dirigible2.mv`: slots 0, 1, 2 at ticks 3, 2, 1, the sound at tick 4; `dirigible8.mv`: every slot at tick 0, the
 * sound at tick 1 (`work/converted/data/movies/*.json`).
 */
export const movieScriptEvents = (
  keys: readonly MovieScriptKey[],
  slots: number
) => {
  const emitterMs = Array.from({ length: slots }, () => Infinity);
  let engineSoundMs: number | undefined;

  for (const { script, tick } of keys) {
    for (const match of script.matchAll(
      /enableEmitter\(\s*(\d+)\s*,\s*(?:true|1)\s*\)/gi
    )) {
      const slot = Number(match[1]);

      if (slot < slots) {
        emitterMs[slot] = Math.min(
          emitterMs[slot] ?? Infinity,
          tick * MOVIE_TICK_MS
        );
      }
    }
    if (
      engineSoundMs === undefined &&
      new RegExp(
        `PlayAudio\\(\\s*\\d+\\s*,\\s*${ENGINE_PROFILE}\\s*\\)`,
        'i'
      ).test(script)
    ) {
      engineSoundMs = tick * MOVIE_TICK_MS;
    }
  }

  return { emitterMs, engineSoundMs };
};
