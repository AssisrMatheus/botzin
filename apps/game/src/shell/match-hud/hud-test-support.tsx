// spec: docs/specs/ui/testing.md#the-game-wrapper
// spec: docs/specs/ui/hud.md#containers
// The match HUD containers' tests share this: the game frame of `@botzin/ui-testing` with `@botzin/ui`'s root and
// messages, a real bus, and a match as the feed writes it. Test-only (`*.dom.test.tsx` on the DOM preload).
import { scaleAttrs, uiScale } from '@botzin/ui-behaviours/scale';
import { createGameRender } from '@botzin/ui-testing/game';
import { MessagesContext } from '@botzin/ui/messages';
import { GameRoot } from '@botzin/ui/root';

import {
  type AimValues,
  createGameBus,
  type GameBus,
  type MatchHud
} from '../game-bus.ts';

/** `render(ui, options)` inside the game frame, as the HUD layer gives its elements. */
export const renderHud = createGameRender({
  GameRoot,
  MessagesContext,
  /**
   * The scale layer's attributes for a user multiplier on a base of 1.
   * @param user the multiplier
   * @returns the attributes
   */
  scaleAttrs: (user) => scaleAttrs(uiScale({ base: 1, user }), user)
});

/**
 * A match's HUD values at a turn's start, as the match feed writes them, with `changes` over them.
 * @param changes the fields that differ
 * @returns the values
 */
export const matchAt = (changes: Partial<MatchHud> = {}): MatchHud => ({
  ammo: 100,
  clients: [
    {
      connected: true,
      id: 0,
      isAdmin: true,
      kills: 0,
      name: 'Player',
      numPlayers: 1,
      order: 0,
      score: 0,
      team: 2
    }
  ],
  clockRemainingMs: 15_000,
  health: [],
  lastEvent: null,
  phase: 'active',
  playerList: true,
  power: 0,
  roundNum: 1,
  simMs: 1000,
  teamScores: [0, 0],
  tick: 31,
  tray: [{ ammo: 100, item: 'SingleCannon', mounted: false }],
  turnClient: 0,
  turnNum: 1,
  weapon: 'SingleCannon',
  windDirection: [0, 0, 0],
  windSpeed: 0,
  ...changes
});

/**
 * A bus with a match on it, as after the feed's first tick.
 * @param changes the match's fields that differ from {@link matchAt}
 * @param aim the active bot's aim the feed reported (level, heading pi)
 * @returns the bus
 */
export const busInMatch = (
  changes: Partial<MatchHud> = {},
  aim: AimValues = { pitch: 0, yaw: Math.PI }
): GameBus => {
  const bus = createGameBus();

  bus.dispatch({ aim, match: matchAt(changes), type: 'match/update' });

  return bus;
};
