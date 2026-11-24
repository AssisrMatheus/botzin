// spec: docs/specs/ui/classic-menu.md#match-return
import { createContext } from 'solid-js';

import type { GameBus, MatchHud } from '../game-bus.ts';

/** The match supplies its HUD bus while mounted. The menu listens for a verdict and reads result rows once. */
export type ClassicMatchOwner = {
  readonly attach: (bus: GameBus) => () => void;
  readonly escape: () => void;
  readonly scores: () => MatchHud | null;
};

/** The page playing a room through the menu owns Esc and the return to that room. */
export const ClassicMatchContext = createContext<ClassicMatchOwner | null>(
  null
);
