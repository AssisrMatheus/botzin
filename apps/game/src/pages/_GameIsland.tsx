import { Game } from '../shell/Game.tsx';
import { readPageParams } from './_page-params.ts';

/** Reads the browser URL at hydration and supplies the startup parameters to the game. */
export const GameIsland = () => (
  <Game
    url={
      typeof window === 'undefined'
        ? undefined
        : readPageParams(window.location)
    }
  />
);
