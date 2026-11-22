import { createSignal, onSettled, Show } from 'solid-js';

import type { MenuCatalog } from '../shell/lobby/catalog.ts';

import { Game } from '../shell/Game.tsx';
import { Lobby } from '../shell/lobby/Lobby.tsx';
import { type PageParams, readPageParams } from './_page-params.ts';

/** Selects the game surface once at hydration. Explicit match and debug links retain their original entry points. */
export const GameIsland = (props: { readonly catalog: MenuCatalog }) => {
  const [url, setUrl] = createSignal<PageParams>();
  onSettled(() => {
    setUrl(readPageParams(window.location));
  });
  /** Resolves explicit game and diagnostic routes after hydration. */
  const game = () => {
    const parsed = url();
    return parsed &&
      (parsed.match !== null ||
        parsed.debug ||
        parsed.manualClock ||
        parsed.inspector)
      ? parsed
      : undefined;
  };
  return (
    <Show
      when={game()}
      fallback={<Lobby catalog={props.catalog} page={url()} />}
    >
      {(page) => <Game url={page()} />}
    </Show>
  );
};
