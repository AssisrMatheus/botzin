import { createSignal, onSettled, Show } from 'solid-js';

import { m } from '../../__generated__/paraglide/messages.js';
import { acquirePlayerProfile } from '../classic-network/player-profile.ts';
import { loadDevicePreferences } from '../engine/device-preferences.ts';
import { loadPlayerGraphics } from '../engine/player-graphics.ts';
import { MenuContainer } from '../shell/classic-menu/MenuContainer.tsx';
import { loadMenu, type MenuData } from '../shell/classic-menu/model.ts';
import { Game } from '../shell/Game.tsx';
import {
  loadCustomHotkeys,
  shortcutStore
} from '../shell/shortcuts/bindings.ts';
import {
  classicLanding,
  menuNavigation,
  type MenuNavigation
} from './_menu-navigation.ts';
import { type PageParams, readPageParams } from './_page-params.ts';

/** Preserves direct match and debug URLs; a normal visit enters the original guest menu. */
export function GameIsland() {
  const [game, setGame] = createSignal<PageParams>();
  const [menu, setMenu] = createSignal<{
    data: MenuData;
    navigation: MenuNavigation;
    notice?: string;
  }>();
  const [error, setError] = createSignal('');
  onSettled(() => {
    const params = readPageParams(window.location);
    let alive = true;
    const navigation = menuNavigation(window);
    /** Checks component lifetime again after each asynchronous boot step. */
    const mounted = () => alive;
    /** Checks the client release before fetching private menu data. */
    const load = async () => {
      try {
        await acquirePlayerProfile();
        if (!mounted()) return;
        loadDevicePreferences();
        loadPlayerGraphics();
        shortcutStore.setOptions({ customHotkeys: loadCustomHotkeys() });
        if (
          (params.match && !classicLanding(window.history.state)) ||
          (params.debug && new URLSearchParams(params.search).has('levers')) ||
          params.manualClock ||
          params.inspector
        ) {
          setGame(params);
          return;
        }

        const { bootNotice, runBootCheck } =
          await import('../engine/engine.ts');
        const check = await runBootCheck({
          baseUri: document.baseURI,
          hash: params.hash,
          /** Keeps the match on the client release selected by the boot check. */
          replace: (url) => {
            window.location.replace(url);
          },
          search: params.search
        });
        if (check instanceof Error) throw check;
        const notice = bootNotice(check);
        const data = await loadMenu(document.documentElement.lang);
        if (mounted()) setMenu({ data, navigation, notice });
      } catch (failure: unknown) {
        if (mounted())
          setError(
            failure instanceof Error ? failure.message : m.menu_unavailable()
          );
      }
    };
    void load();
    return () => {
      alive = false;
    };
  });
  return (
    <Show
      when={menu()}
      fallback={
        <Show
          when={error()}
          fallback={
            <Show when={game()} fallback={<Game url={undefined} />}>
              {(url) => <Game url={url()} />}
            </Show>
          }
        >
          {(text) => (
            <p role="alert">
              {m.menu_unavailable()} {text()}
            </p>
          )}
        </Show>
      }
    >
      {(ready) => (
        <MenuContainer
          data={ready().data}
          navigation={ready().navigation}
          notice={ready().notice}
        />
      )}
    </Show>
  );
}
