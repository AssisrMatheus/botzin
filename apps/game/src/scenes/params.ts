// Every scene's params type, by scene name: the only thing one scene knows about another (with `context.navigate`).
// Params are plain data with a `versions` field; each scene's own fields are that scene's contract, added with the
// scene (the match: T-378). Pure: types only.

import type { Versions } from '../engine/versions/versions.ts';

/** What every scene's params carry. */
// spec: docs/specs/game/engine/scene-management.md#scenes-and-their-params
export type BaseSceneParams = { readonly versions: Versions };

/**
 * The match's test knobs, read from the page URL (`?script`, `?aim`, `?idle`, `?shots`, `?lag`, `?clock`). They change
 * how a page drives or times the match, never a rule.
 */
// spec: docs/specs/game/scenes/match.md#params
export type MatchDebugParams = {
  /** `?aim=enemy`: the script turns towards the other bot and brackets its charge. */
  readonly aim: boolean;
  /** `?clock=manual`: the page steps time itself instead of the frame loop. */
  readonly clock: 'manual' | 'real';
  /** `?idle=`: own turns the script leaves to the turn clock before it fires. */
  readonly idle: number;
  /** `?lag=`: milliseconds every outgoing network message is held back. */
  readonly lagMs: number;
  /** `?script=fire`: fire by script instead of waiting for the keyboard. */
  readonly script: boolean;
  /** `?shots=`: shots the script fires per client. */
  readonly shots: number;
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
};

/** Which networked match the page asks for. */
// spec: docs/specs/game/scenes/match.md#params
export type MatchRoomParams = {
  /**
   * The page's `#r=<room>&s=<secret>` fragment, or empty when the page hosts a fresh room. It holds the room's secret:
   * it is never logged, stored or written anywhere but the address bar's fragment (INV-NET-003).
   */
  readonly fragment: string;
  /** `?host`: make a fresh room when the fragment names none. */
  readonly host: boolean;
  /** `?relay=`: a relay URL that replaces the build's transport choice, or null. */
  readonly relay: null | string;
};

/** The lobby's choices for a match: what every peer must start from, so the state hash covers them. */
// spec: docs/specs/game/scenes/match.md#params
export type MatchSetupParams = {
  /** Bots each player controls, 1 or 2 (`serverCmdSelectNumBotz`). */
  readonly botsPerPlayer: number;
  /** The original's room: `$Server::MissionType` 1, 2 or 3 by name. */
  readonly difficulty: 'advanced' | 'novice' | 'pro';
  /** The item keys every bot is given, in equip order. */
  readonly items: readonly string[];
  /** A dev scenario: compact JSON or the name of a file under `apps/game/scenarios/`; null plays the ported start. */
  readonly scenario: null | string;
  /** The match seed, agreed before tick 0: any `u32` pair. */
  readonly seed: readonly [number, number];
};

/** A scene's registry key. */
export type SceneName = keyof SceneParams;

/** Scene name to its params type. */
// spec: docs/specs/game/engine/scene-management.md#scenes-and-their-params
export type SceneParams = { readonly match: MatchParams };
