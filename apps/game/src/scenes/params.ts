// Every scene's params type, by scene name: the only thing one scene knows about another (with `context.navigate`).
// Params are plain data with a `versions` field; each scene's own fields are that scene's contract, added with the
// scene (T-370 adds the match). Pure: types, and the constants the shell needs to build a scene's params.

import type { Versions } from '../engine/versions/versions.ts';

/**
 * The map a match without `?map=` plays (the port's only map before T-189). Here, not in the render kit, because the
 * shell reads it and reaches scenes only through this file and the registry (T-377).
 */
// spec: docs/specs/game/engine/file-layout.md#what-each-top-level-folder-may-import
export const DEFAULT_MAP_ID = 'world_1';

/** What every scene's params carry. */
// spec: docs/specs/game/engine/scene-management.md#scenes-and-their-params
export type BaseSceneParams = { readonly versions: Versions };

/** A scene's registry key. */
// eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents -- `never` until the first scene lands (T-370)
export type SceneName = keyof SceneParams & string;

/** Scene name to its params type. Empty until the first scene lands (the match, T-370). */
// spec: docs/specs/game/engine/scene-management.md#scenes-and-their-params
// eslint-disable-next-line @typescript-eslint/no-generated-empty-object-type -- empty until the first scene lands (T-370)
export type SceneParams = Record<never, BaseSceneParams>;
