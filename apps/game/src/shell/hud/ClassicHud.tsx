// Container for the Classic HUD: reads the match and the stage size from the bus (T-141).
import { memo } from 'react';

import type { GameBus } from '../game-bus.ts';

import { classicSame } from '../hud-same.ts';
import { useGameState, useGameStateWhere } from '../use-game-state.ts';
import { PureClassicHud } from './PureClassicHud.tsx';

/** Mounts the Classic HUD for one bus; skipped while its parent (the dev panel, 4 Hz) re-renders for other reasons. */
export const ClassicHud = memo(({ bus }: { readonly bus: GameBus }) => {
  // The match changes every tick; the HUD renders only when something it draws changes (T-158).
  const match = useGameStateWhere(bus, (state) => state.match, classicSame);
  const height = useGameState(bus, (state) => state.viewport.cssHeight);
  const width = useGameState(bus, (state) => state.viewport.cssWidth);

  return <PureClassicHud match={match} stage={{ height, width }} />;
});
