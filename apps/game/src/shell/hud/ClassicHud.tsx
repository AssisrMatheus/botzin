// Container for the Classic HUD: reads the match and the stage size from the bus (T-141).
import type { GameBus } from '../game-bus.ts';

import { useGameState } from '../use-game-state.ts';
import { PureClassicHud } from './PureClassicHud.tsx';

/** Mounts the Classic HUD for one bus. */
export const ClassicHud = ({ bus }: { readonly bus: GameBus }) => {
  const match = useGameState(bus, (state) => state.match);
  const height = useGameState(bus, (state) => state.viewport.cssHeight);
  const width = useGameState(bus, (state) => state.viewport.cssWidth);

  return <PureClassicHud match={match} stage={{ height, width }} />;
};
