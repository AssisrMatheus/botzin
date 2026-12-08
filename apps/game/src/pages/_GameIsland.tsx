import { createSignal, onSettled, Show, untrack } from 'solid-js';

import type { AccountSession } from '../account/account-session.ts';

import { m } from '../../__generated__/paraglide/messages.js';
import { guestChosen } from '../account/account-session.ts';
import { hasLinkFragment, linkToken } from '../account/link-token.ts';
import { startAccount } from '../account/start-account.ts';
import {
  forgetSavedRoom,
  lookupLaunch,
  savedRoom
} from '../classic-network/client.ts';
import {
  acquirePlayerProfile,
  hasRoundSeat
} from '../classic-network/player-profile.ts';
import { setRendererPreference } from '../engine/backends/backend.ts';
import { loadDevicePreferences } from '../engine/device-preferences.ts';
import { loadPlayerGraphics } from '../engine/player-graphics.ts';
import {
  BUILD_RELEASE,
  DEFAULT_SIM
} from '../engine/versions/build-versions.ts';
import { isVersion } from '../engine/versions/dated-version.ts';
import { resolveRoomPin } from '../engine/versions/room-pin.ts';
import { MenuContainer } from '../shell/classic-menu/MenuContainer.tsx';
import { loadMenu, type MenuData } from '../shell/classic-menu/model.ts';
import { Game } from '../shell/Game.tsx';
import {
  createInputMode,
  InputModeContext
} from '../shell/input/input-mode.ts';
import { installLeaveGuard, replaceLocation } from '../shell/leave-guard.ts';
import {
  loadCustomHotkeys,
  shortcutStore
} from '../shell/shortcuts/bindings.ts';
import { Spectator } from '../shell/Spectator.tsx';
import {
  createTouchOnly,
  TouchOnlyContext
} from '../shell/touch/touch-only.ts';
import { openMatchEntry } from './_match-navigation.ts';
import {
  classicLanding,
  menuNavigation,
  type MenuNavigation
} from './_menu-navigation.ts';
import { type PageParams, readPageParams } from './_page-params.ts';
import { watchLink, type WatchLink } from './_spectator-link.ts';

/** Preserves direct match and debug URLs; a normal visit enters the original guest menu. */
export function GameIsland() {
  const [entry, setEntry] = createSignal<{
    params: PageParams;
    resetToken: string | undefined;
    verifyToken: string | undefined;
    watch: null | WatchLink;
  }>();
  const [error, setError] = createSignal('');
  onSettled(() => {
    const removeLeaveGuard = installLeaveGuard();
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    // A reset or verification link carries its token in the fragment; it is read once here (only a well-formed token
    // counts) and dropped from the address bar, so it stays out of the history and any Referer.
    const resetToken = linkToken(window.location.hash, 'reset');
    const verifyToken = linkToken(window.location.hash, 'verify');
    if (hasLinkFragment(window.location.hash))
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search
      );
    // spec: docs/specs/game/engine/renderer-backends.md#selection
    // The backend is the page's, chosen from the URL it loaded with: a restored match entry never changes it.
    setRendererPreference(readPageParams(window.location).renderer);
    void openMatchEntry(window)
      .then(async (params) => {
        const link = watchLink(window.location);
        const watching =
          link &&
          !params.match &&
          !(await hasRoundSeat(window, link.round, (id, token) =>
            lookupLaunch(id, token, {
              assets: BUILD_RELEASE.assets,
              client: BUILD_RELEASE.client,
              sim: link.sim ?? DEFAULT_SIM
            })
          ));
        setEntry({
          params,
          resetToken,
          verifyToken,
          watch: watching ? link : null
        });
      })
      .catch(() => setError(m.port_status_error()));
    return removeLeaveGuard;
  });
  return (
    <Show when={entry()} fallback={error()}>
      {(value) => (
        <MatchEntry
          params={value().params}
          resetToken={value().resetToken}
          verifyToken={value().verifyToken}
          watch={value().watch}
        />
      )}
    </Show>
  );
}

/** Starts the selected page once its private history entry has been recovered. */
function MatchEntry(props: {
  readonly params: PageParams;
  /** A password-reset link's token: the menu opens on the login screen in reset mode. */
  readonly resetToken: string | undefined;
  /** An e-mail verification link's token: the menu opens on the login screen and verifies it. */
  readonly verifyToken: string | undefined;
  readonly watch: null | WatchLink;
}) {
  const [watch, setWatch] = createSignal<WatchLink>();
  const [game, setGame] = createSignal<PageParams>();
  const [benchmark, setBenchmark] = createSignal(false);
  const [menu, setMenu] = createSignal<{
    account?: AccountSession;
    data: MenuData;
    navigation: MenuNavigation;
    notice?: string;
    resetToken?: string;
    startOnLogin: boolean;
    verifyToken?: string;
  }>();
  const [duplicateSession, setDuplicateSession] = createSignal(false);
  const [error, setError] = createSignal('');
  // spec: docs/specs/ui/touch.md#touch-only-detection
  // The page's one touch-only state: the menu and every match it mounts read it (`?touch=1|0` overrides the device).
  const touch = createTouchOnly(untrack(() => props.params.touch));
  // spec: docs/specs/ui/gamepad.md#input-mode
  // The page's one input mode (pointer, touch or gamepad) and pad reader, shared by the menu and every match.
  const inputMode = createInputMode(touch.touchOnly);
  let retryLoad: (() => void) | undefined;
  onSettled(() => {
    const params = props.params;
    const link = props.watch;
    if (link) {
      loadDevicePreferences();
      // spec: docs/specs/ui/classic-menu.md#onboarding
      loadPlayerGraphics('modern');
      setWatch(link);
      return;
    }
    // A local profiling frame borrows the page's release without acquiring the player's seat.
    if (
      params.match?.room === null &&
      window.frameElement?.localName === 'iframe' &&
      new URLSearchParams(params.search).get('benchmarkScene') === '1'
    ) {
      setBenchmark(true);
      setGame(params);
      return;
    }
    let alive = true;
    let account: AccountSession | undefined;
    let retryOnNetwork = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const navigation = menuNavigation(window);
    /** Checks component lifetime again after each asynchronous boot step. */
    let generation = 0;
    /** Checks the client release before fetching private menu data. */
    const load = async () => {
      clearTimeout(retryTimer);
      const current = ++generation;
      /** Rejects asynchronous boot work from a displaced tab. */
      const mounted = () => alive && current === generation;
      try {
        setDuplicateSession(false);
        setError('');
        retryOnNetwork = false;
        const profileId = await acquirePlayerProfile(() => {
          generation++;
          clearTimeout(retryTimer);
          retryOnNetwork = false;
          setDuplicateSession(true);
          setMenu(undefined);
          setGame(undefined);
        });
        if (!mounted()) return;
        // spec: docs/specs/networking/accounts.md#profile
        // A logged-in browser takes the account's fields before anything below reads the profile.
        account?.stop();
        account = await startAccount(profileId);
        if (!mounted()) return;
        let admission = savedRoom();
        let pinNotice: string | undefined;
        const pinned = admission?.client;
        const url = new URL(window.location.href);
        const path = url.pathname;
        if (
          typeof pinned === 'string' &&
          pinned !== 'dev' &&
          isVersion(pinned)
        ) {
          // spec: docs/specs/release/versions.md#opening-the-game-during-a-match
          // WHY: a landing opens the latest client (owner, 2026-12-01). The pin counts only while the room's match is
          // in progress, and only for a published client: the edge has no page for another, and a missing page runs
          // no code to clear the admission.
          const hasVersion = url.searchParams.has('version');
          const seat = admission;
          const { fetchPublishedClients } = await import('../engine/engine.ts');
          const pin = await resolveRoomPin(
            {
              current: hasVersion
                ? (url.searchParams.get('version') ?? undefined)
                : path.startsWith('/client/')
                  ? path.split('/')[2]
                  : undefined,
              pinned
            },
            // The directory finds a room only under the room's own versions, which this page does not run, so the
            // round the seat last learned stands for the match in progress, as it does in `_archived-landing.ts`.
            () => Promise.resolve(Boolean(seat?.launch)),
            fetchPublishedClients
          );
          if (!mounted()) return;
          if (pin.kind === 'follow') {
            if (hasVersion) url.searchParams.set('version', pinned);
            else
              url.pathname = path.replace(
                /^\/client\/[^/]+/u,
                '/client/' + pinned
              );
            replaceLocation(url.href);
            return;
          }
          if (pin.kind === 'forget') {
            forgetSavedRoom();
            admission = null;
            pinNotice = pin.reason;
          } else if (pin.kind === 'unavailable') pinNotice = pin.reason;
        }
        loadDevicePreferences();
        // spec: docs/specs/ui/classic-menu.md#onboarding
        // A debug page keeps the renderer's Classic start, which the harnesses and their goldens are built on.
        loadPlayerGraphics(params.debug ? 'classic' : 'modern');
        shortcutStore.setOptions({ customHotkeys: loadCustomHotkeys() });
        if (
          !admission &&
          ((params.match && !classicLanding(window.history.state)) ||
            (params.debug &&
              new URLSearchParams(params.search).has('levers')) ||
            params.manualClock ||
            params.inspector)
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
            if (mounted())
              replaceLocation(new URL(url, window.location.href).href);
          },
          search: params.search
        });
        if (check instanceof Error) throw check;
        const notice =
          pinNotice ??
          (admission && check.kind === 'invite'
            ? undefined
            : bootNotice(check));
        const data = await loadMenu(document.documentElement.lang);
        // spec: docs/specs/game/classic-menu.md#owner-exceptions
        // The login screen opens first for a guest who did not come through a room link or back from a match.
        const resetToken = untrack(() => props.resetToken);
        const verifyToken = untrack(() => props.verifyToken);
        const startOnLogin =
          resetToken !== undefined ||
          verifyToken !== undefined ||
          (account?.user() === undefined &&
            !admission &&
            navigation.invite === null &&
            check.kind !== 'invite' &&
            classicLanding(window.history.state) === undefined &&
            !guestChosen(window.sessionStorage));
        if (mounted())
          setMenu({
            account,
            data,
            navigation,
            notice,
            resetToken,
            startOnLogin,
            verifyToken
          });
      } catch {
        if (!mounted()) return;
        retryOnNetwork = Boolean(savedRoom());
        if (retryOnNetwork && navigator.onLine)
          retryTimer = setTimeout(() => {
            if (mounted()) void load();
          }, 5000);
        if (retryOnNetwork && !navigator.onLine)
          setError(m.menu_reconnecting());
        else setError(m.menu_unavailable());
      }
    };
    /** Lets the player explicitly move the session back to this window. */
    retryLoad = () => {
      void load();
    };
    /** Repeats a boot interrupted before the menu could start its directory poll. */
    const online = () => {
      if (retryOnNetwork && alive) void load();
    };
    window.addEventListener('online', online);
    void load();
    return () => {
      clearTimeout(retryTimer);
      window.removeEventListener('online', online);
      alive = false;
      account?.stop();
      retryLoad = undefined;
    };
  });
  return (
    <TouchOnlyContext value={touch}>
      <InputModeContext value={inputMode}>
        <Show
          when={watch()}
          fallback={
            <Show
              when={menu()}
              fallback={
                <Show
                  when={duplicateSession()}
                  fallback={
                    <Show
                      when={error()}
                      fallback={
                        <Show when={game()} fallback={<Game url={undefined} />}>
                          {(url) => (
                            <Game benchmark={benchmark()} url={url()} />
                          )}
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
                  <div data-duplicate-session="" role="alert">
                    <p>{m.menu_duplicate_session()}</p>
                    <button
                      type="button"
                      onClick={() => {
                        retryLoad?.();
                      }}
                    >
                      {m.menu_retry()}
                    </button>
                  </div>
                </Show>
              }
            >
              {(ready) => (
                <MenuContainer
                  account={ready().account}
                  data={ready().data}
                  navigation={ready().navigation}
                  notice={ready().notice}
                  resetToken={ready().resetToken}
                  verifyToken={ready().verifyToken}
                  startOnLogin={ready().startOnLogin}
                />
              )}
            </Show>
          }
        >
          {(link) => <Spectator link={link()} />}
        </Show>
      </InputModeContext>
    </TouchOnlyContext>
  );
}
