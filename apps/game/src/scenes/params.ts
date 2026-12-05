// Every scene's params type, by scene name: the only thing one scene knows about another (with `context.navigate`).
// Params are plain data with a `versions` field; each scene's own fields are that scene's contract, added with the
// scene (the match: T-378). Pure: types only.

import type { Versions } from '../engine/versions/versions.ts';
import type { MatchRoster } from './match/sim/match-setup.ts';

/** What every scene's params carry. */
// spec: docs/specs/game/engine/scene-management.md#scenes-and-their-params
export type BaseSceneParams = { readonly versions: Versions };

/**
 * Which validation scene a debug page asks for (T-452): the kitchen sink of the match's map, or one feature scene by its
 * registry name. Plain data.
 */
// spec: docs/specs/game/scenes/validation.md#routing
export type DevSceneRequest =
  | { readonly kind: 'feature'; readonly name: string }
  | { readonly kind: 'sink' };

/**
 * The match's test knobs and debug switches. The page reads them from its URL and passes them here: nothing in the
 * match, the render kit or the engine reads the URL. They change how a page drives, times or inspects the match,
 * never a rule.
 */
// spec: docs/specs/game/scenes/match.md#params
export type MatchDebugParams = {
  /** `?aim=enemy`: the script turns towards the other bot and brackets its charge. */
  readonly aim: boolean;
  /** `?camera=`: a frozen dev camera, as the text the dev camera parses; null leaves the match's camera. */
  readonly camera: null | string;
  /** `?clock=manual`: the page steps time itself instead of the frame loop. */
  readonly clock: 'manual' | 'real';
  /**
   * `?sink` or `?feature=<name>` with `?debug`: draw a validation scene (the kitchen sink on `map`, or a feature scene)
   * instead of playing the match (T-452). Absent plays the match. A debug build only; the page reads the URL.
   */
  readonly devScene?: DevSceneRequest;
  /** `?fogstart=<distance>`: where the haze starts, a dev override; null leaves the map's. */
  readonly fogStart: null | number;
  /** `?terrainlod=off`: draw the terrain at full detail everywhere. */
  readonly fullTerrain: boolean;
  /** `?idle=`: own turns the script leaves to the turn clock before it fires. */
  readonly idle: number;
  /** `?inspector`: attach the three.js Inspector. */
  readonly inspector: boolean;
  /** `?interiorhazeonly`: draw interiors black under the haze (a readout). */
  readonly interiorHazeOnly: boolean;
  /** `?labels`: show the debug labels from the start. */
  readonly labels: boolean;
  /** `?jitter=`: extra uniform milliseconds, `0..jitter`, each held rollback frame waits (T-516). */
  readonly lagJitterMs: number;
  /** `?loss=`: fraction of rollback frames dropped, 0 to 1 (T-516). */
  readonly lagLoss: number;
  /** `?lag=`: milliseconds every received rollback frame is held back. */
  readonly lagMs: number;
  /** `?leak=<kind>`: plant a known leak for the restart and allocation controls; null plants none. */
  readonly leak: null | string;
  /** `?debug`: the debug session (performance marks, the dev camera and pose, the dev fog and terrain switches). */
  readonly performance: boolean;
  /** `?pose=`: a frozen dev pose, as the text the dev pose parses; null leaves the animation. */
  readonly pose: null | string;
  /** `?preset=`: the graphics preset the page asks for; null is the default. */
  readonly preset: null | string;
  /** `?script=fire`: fire by script instead of waiting for the keyboard. */
  readonly script: boolean;
  /** `?shots=`: shots the script fires per client. */
  readonly shots: number;
  /** The `skyClouds.preview` value of `?levers=`: cloud layers to load before the lever registry installs; 0 is none. */
  readonly skyCloudPreview: number;
};

/** The match scene's params. */
// spec: docs/specs/game/scenes/match.md#params
export type MatchParams = BaseSceneParams & {
  readonly debug: MatchDebugParams;
  /** The mission stem of the map (`world_1`, `iceland`): the port's `$Game::Mission.file`. */
  readonly map: string;
  /** The room to host or join, or null for a local hot-seat match. */
  readonly room: MatchRoomParams | null;
  readonly setup: MatchSetupParams;
  /** Granted by the Classic directory handoff for a lone sandbox host. The URL parser never sets it. */
  readonly soloRoomSandbox?: true;
  /** Explicit start mode for a local or shared sandbox. Absent on ordinary matches. */
  readonly type?: 'sandbox';
};

/** Which networked match the page asks for. */
// spec: docs/specs/game/scenes/match.md#params
export type MatchRoomParams = {
  /**
   * The page's `#r=<room>&s=<secret>` fragment, or empty when the page hosts a fresh room. It holds the room's secret:
   * it is never logged or written anywhere but the address bar's fragment and the device-local rejoin entry
   * (INV-NET-003).
   */
  readonly fragment: string;
  /** `?host`: make a fresh room when the fragment names none. */
  readonly host: boolean;
  /** `?relay=`: a relay URL that replaces the build's transport choice, or null. */
  readonly relay: null | string;
  /** Assigned player slot for an agreed lobby roster. */
  readonly slot?: number;
};

/** The lobby's choices for a match: what every peer must start from, so the state hash covers them. */
// spec: docs/specs/game/scenes/match.md#params
export type MatchSetupParams = {
  /** The local player's saved allocation (offline and solo matches), from the history entry, never the URL; validated by `resolve` (INV-NET-008). */
  readonly attributes?: unknown;
  /** Bots each player controls, 1 or 2 (`serverCmdSelectNumBotz`). */
  readonly botsPerPlayer: number;
  /** The original's room: `$Server::MissionType` 1, 2 or 3 by name. */
  readonly difficulty: 'advanced' | 'g2' | 'novice' | 'pro';
  /** The item keys every bot is given, in equip order. */
  readonly items: readonly string[];
  /** Classic client kits or ordered lobby bot keys. A single bot key equips both seats. */
  readonly roster?: MatchRoster;
  /** A dev scenario: compact JSON or the name of a file under `apps/game/scenarios/`; null plays the ported start. */
  readonly scenario: null | string;
  /** The match seed, agreed before tick 0: any `u32` pair. */
  readonly seed: readonly [number, number];
  /** Original host turn clock selection in milliseconds. */
  readonly turnTimeMs?: number;
  /** Original host wind switch. */
  readonly windEnabled?: boolean;
};

/** A scene's registry key. */
export type SceneName = keyof SceneParams;

/** Scene name to its params type. */
// spec: docs/specs/game/engine/scene-management.md#scenes-and-their-params
export type SceneParams = { readonly match: MatchParams };
