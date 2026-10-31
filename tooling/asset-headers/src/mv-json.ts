import { MS_PER_TICK, type MvTrack } from './mv.ts';

/** Version of the JSON written for the port (`apps/game` reads it through `@botzin/movie`). */
export const MOVIE_JSON_VERSION = 1;

/** The decoded movie as JSON: every actor record with its transform keys and script keys, ticks kept as ticks. */
export const movieToJson = (tracks: readonly MvTrack[], source: string) => ({
  actors: tracks.map((track) => ({
    keys: track.keys,
    slot: track.slot
  })),
  format: 'botzin-movie',
  msPerTick: MS_PER_TICK,
  source,
  version: MOVIE_JSON_VERSION
});
