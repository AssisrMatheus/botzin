// spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
// spec: docs/specs/ui/classic-menu.md#match-return
import {
  type Channels,
  directoryRequest,
  type Rooms
} from '@botzin/classic-directory/directory';
import { loadClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';
import { render, setupUser } from '@botzin/ui-testing/render';
import { getHotkeyManager } from '@tanstack/hotkeys';
import { afterEach, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import type { MenuNavigation } from '../../pages/_menu-navigation.ts';
import type { MenuLayouts } from './layout.ts';
import type { MenuData } from './model.ts';

import content from '../../../../../packages/game-schema/fixtures/content.mvp.json';
import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import { createClassicNetwork } from '../../classic-network/client.ts';
import { readPageParams } from '../../pages/_page-params.ts';
import { MenuContainer } from './MenuContainer.tsx';

let fetchSpy: ReturnType<typeof spyFetch> | undefined;
const originalResizeObserver = globalThis.ResizeObserver;
const originalMatchMedia = globalThis.matchMedia;

/** Minimal ResizeObserver double so `<Game>` can mount inside JSDOM during launch assertions. */
class TestResizeObserver {
  /** Disconnects the stub observer. */
  disconnect() {
    // No-op in JSDOM tests.
  }
  /** Ignores observed elements. */
  observe() {
    // No-op in JSDOM tests.
  }
  /** Ignores unobserved elements. */
  unobserve() {
    // No-op in JSDOM tests.
  }
}

/** Minimal MediaQueryList double for `trackViewport` in JSDOM. */
const testMatchMedia = (query: string) =>
  ({
    /** No-op listener registration. */
    addEventListener: () => undefined,
    matches: false,
    media: query,
    /** No-op listener removal. */
    removeEventListener: () => undefined
  }) as unknown as MediaQueryList;

/** Replaces global fetch for one mounted classic menu test. */
const spyFetch = () => {
  const browser: {
    fetch(...args: Parameters<typeof fetch>): Promise<Response>;
  } = globalThis;
  return spyOn(browser, 'fetch');
};

/** Installs JSDOM globals required when `<Game>` mounts after Start. */
const installViewportStubs = () => {
  globalThis.ResizeObserver = TestResizeObserver;
  globalThis.matchMedia = testMatchMedia;
  window.matchMedia = testMatchMedia;
};

afterEach(() => {
  globalThis.ResizeObserver = originalResizeObserver;
  globalThis.matchMedia = originalMatchMedia;
  window.matchMedia = originalMatchMedia;
  fetchSpy?.mockRestore();
  window.localStorage.clear();
  window.sessionStorage.clear();
  void setLocale('en', { reload: false });
});

/** Builds one original named control with a clickable test hit area. */
const control = (
  type: string,
  name: string,
  fields: Record<string, string> = {}
) => ({
  fields: { extent: '120 24', position: '0 0', ...fields },
  line: 1,
  name,
  parent: null,
  type
});

/** Builds one original bitmap button carrying its authored command. */
const button = (
  bitmap: string,
  command: string,
  name = '',
  extra: Record<string, string> = {}
) => control('GuiBitmapButtonCtrl', name, { bitmap, command, ...extra });

/** Minimal control trees covering channel entry, room creation, ready, team, settings, start and return. */
const LAYOUTS: MenuLayouts = {
  'creategameDlg.gui': [
    control('GuiTextEditCtrl', 'txtgamename', {
      profile: 'GuiBotzin02eTextProfile'
    }),
    button('./menu/common/popup/b02', 'CreateGameDlg.hostGame();')
  ],
  'endGameDlg.gui': [
    control('GuiBitmapBorderCtrl', '', {
      extent: '430 270',
      position: '175 165'
    })
  ],
  'gameLobbyGui.gui': [
    button('./menu/lobby/b03', 'gameLobbyChangeTeam();', 'gameLobbyChangeTeam'),
    button('./menu/lobby/b04', 'gameLobbyReady();', 'GameLobbyReady', {
      buttonType: 'ToggleButton'
    }),
    button(
      './menu/lobby/b05',
      'gameLobbyStartMission();',
      'GameLobbyStartButton'
    ),
    control('GuiCheckBoxCtrl', 'GameLobbyWind', {
      command: 'gameLobbyToggleWind();',
      profile: 'GuiGLCheckBoxLobbyProfile'
    }),
    button('./menu/lobby/b01', 'GameLobbyGui.leaveGame();')
  ],
  'InfoGui.gui': [],
  'ingameDlg.gui': [
    button('./menu/common/popup/b07', 'openOptionsMenu(true);'),
    button('./menu/common/popup/b08', 'inGameQuit();'),
    button('./menu/common/popup/b09', 'escapeFromGame();'),
    button('./menu/common/popup/b06', 'Canvas.popDialog(InGameDlg);')
  ],
  'mainMenuGui.gui': [button('./menu/main_menu/b07', 'openServerList(1);')],
  'optionsMenuGui.gui': [button('./menu/options/b06', 'closeOptionsMenu();')],
  'ServerListMenuGui.gui': [
    button('./menu/serverlist/b04', 'Canvas.pushDialog(CreateGameDlg);'),
    button('./menu/serverlist/b01', 'ServerListMenuGui.goBack();')
  ]
};

/** Loads the compiled classic-menu WASM module against the minimal room layout fixture. */
const loadFixture = async (): Promise<MenuData> => {
  const module = await loadClassicMenuWasm(
    readFileSync(
      new URL(
        '../../../../../packages/classic-menu/dist/botzin_classic_menu.wasm',
        import.meta.url
      )
    )
  );
  if (module instanceof Error) throw module;
  return {
    artRoot: '/__dev/menu-art/en',
    layouts: LAYOUTS,
    module,
    text: { creditslist: [], helplist: [], items: {} }
  };
};

const CAPABILITY_CONTENT = {
  ...content,
  weapons: {
    ...content.weapons,
    AssaultRifle: { generation: 1 },
    GrenadeLauncher: { generation: 1 },
    SingleCannon: { generation: 1 },
    TeleportGun: { generation: 1 }
  }
};

/** Routes directory POSTs to an in-memory shard and capability reads to the starter-weapon content fixture. */
const stubDirectory = (rooms: Rooms = []) => {
  const channels: Channels = [];
  fetchSpy = spyFetch();
  fetchSpy.mockImplementation(
    (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.endsWith('/content.json')) {
        return Promise.resolve(
          new Response(JSON.stringify(CAPABILITY_CONTENT), {
            headers: { 'content-type': 'application/json' },
            status: 200
          })
        );
      }
      if (!url.includes('/classic-directory')) {
        return Promise.resolve(new Response(null, { status: 404 }));
      }
      return directoryRequest(
        new Request(new URL(url, 'https://botzin.test'), {
          body: init?.body,
          headers: init?.headers,
          method: init?.method
        }),
        (change) => Promise.resolve(change(rooms, channels))
      );
    }
  );
};

/** Waits until a predicate holds for an asynchronous DOM or directory update. */
const waitFor = async (
  predicate: () => boolean,
  label: string,
  attempts = 200
) => {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error(`Timed out waiting for: ${label}`);
};

test('lone room owner enables Start once ready, launches locally, and keeps multiplayer equal-team gating when a guest joins', async () => {
  installViewportStubs();
  const user = setupUser();
  const data = await loadFixture();
  const rooms: Rooms = [];
  stubDirectory(rooms);

  const launchedUrls: string[] = [];
  const navigation: MenuNavigation = {
    /** No-op home transition for DOM tests. */
    home: () => undefined,
    href: 'https://botzin.test/en/',
    invite: null,
    /** Records the launched match URL without navigating the test window. */
    play: (href: string) => {
      launchedUrls.push(href);
      return readPageParams(new URL(href));
    },
    /** Unused in this test. */
    shareLobby: () => 'https://botzin.test/en/'
  };

  const ui = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  try {
    await user.click(ui.getByRole('button', { name: /NOVICE/i }));
    await user.click(ui.getByRole('button', { name: 'Create' }));
    const createButtons = ui.getAllByRole('button', { name: 'Create' });
    const confirmCreate = createButtons.at(-1);
    if (!confirmCreate) throw new Error('Missing Create confirmation button');
    await user.click(confirmCreate);

    await ui.findByRole<HTMLButtonElement>('button', { name: 'Start' });
    /** Reads the live Start button across menu re-renders. */
    const startButton = () =>
      ui.getByRole<HTMLButtonElement>('button', { name: 'Start' });
    /** Reads the live Ready button across menu re-renders. */
    const readyButton = () =>
      ui.getByRole<HTMLButtonElement>('button', { name: 'Ready' });
    /** Reads the live Team button across menu re-renders. */
    const teamButton = () =>
      ui.getByRole<HTMLButtonElement>('button', { name: 'Team' });

    // Lone owner unready -> Start disabled.
    expect(startButton().disabled).toBe(true);

    // Lone owner switches team and marks Ready -> Start enabled.
    const initialTeam = rooms[0]?.players[0]?.team;
    await user.click(teamButton());
    await waitFor(
      () =>
        rooms[0]?.players[0]?.team !== initialTeam && !readyButton().disabled,
      'team switch settled'
    );
    const chosenTeam = rooms[0]?.players[0]?.team;
    await user.click(readyButton());
    await waitFor(() => !startButton().disabled, 'solo ready enables Start');
    expect(rooms[0]?.players[0]?.ready).toBe(true);

    // Editing a host setting clears Ready and disables Start again.
    await user.click(ui.getByRole('checkbox', { name: 'Wind' }));
    await waitFor(
      () =>
        rooms[0]?.players[0]?.ready === false &&
        !readyButton().disabled &&
        startButton().disabled,
      'settings edit clears ready and disables Start'
    );

    // Re-ready as lone owner -> Start enabled; admitting a guest re-engages multiplayer gating.
    await user.click(readyButton());
    await waitFor(
      () => !startButton().disabled && !readyButton().disabled,
      'solo re-ready enables Start'
    );

    const roomId = rooms[0]?.id;
    if (!roomId) throw new Error('Missing created room');
    const guestStorage = new Map<string, string>();
    const guest = createClassicNetwork({
      href: 'https://botzin.test/br/',
      session: 'independent-guest',
      storage: {
        /** Reads one in-memory entry. */
        getItem: (key) => guestStorage.get(key) ?? null,
        /** Removes one in-memory entry. */
        removeItem: (key) => {
          guestStorage.delete(key);
        },
        /** Writes one in-memory entry. */
        setItem: (key, value) => {
          guestStorage.set(key, value);
        }
      },
      versions: { assets: 'dev', client: 'dev', sim: 'dev' }
    });
    await guest.join(roomId, '', 'GuestTwo', {
      attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
      botDef: 'Bot01Shape',
      items: ['SingleCannon'],
      team: chosenTeam ?? 1
    });
    // Put guest on the same team as host and ready guest; host refresh must keep Start disabled.
    await guest.profile({
      attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
      botDef: 'Bot01Shape',
      items: ['SingleCannon'],
      team: chosenTeam ?? 1
    });
    await guest.ready(true);
    // Force a host room refresh via unready -> ready so host immediately sees both seats.
    await user.click(readyButton());
    await waitFor(
      () => rooms[0]?.players[0]?.ready === false && !readyButton().disabled,
      'host unready with guest seated'
    );
    await user.click(readyButton());
    await waitFor(
      () => rooms[0]?.players[0]?.ready === true && !readyButton().disabled,
      'host re-ready with uneven teams'
    );
    expect(startButton().disabled).toBe(true);

    // Guest leaves -> host is alone again, directory reopens with ready cleared, re-ready enables Start.
    await guest.leave();
    await waitFor(
      () =>
        readyButton().getAttribute('aria-pressed') === 'false' &&
        !readyButton().disabled,
      'host poll observes guest departure'
    );
    expect(startButton().disabled).toBe(true);
    await user.click(readyButton());
    await waitFor(
      () => !startButton().disabled,
      'solo re-ready after guest departure'
    );

    // Clicking Start launches a local one-seat match with no room fragment or slot.
    await user.click(startButton());
    await waitFor(() => launchedUrls.length === 1, 'solo match launch');
    const launched = new URL(launchedUrls[0] ?? '');
    expect(launched.hash).toBe('');
    expect(launched.searchParams.get('slot')).toBeNull();
    expect(launched.searchParams.get('match')).toBe(rooms[0]?.launch ?? null);
    const roster = JSON.parse(
      launched.searchParams.get('roster') ?? 'null'
    ) as { botDef: string; team: number }[];
    expect(roster).toHaveLength(1);
    expect(roster[0]?.team).toBe(chosenTeam);
    expect(rooms[0]?.launch).toBeTruthy();

    // A suspended tab wakes after the directory has expired its round.
    const host = rooms[0]?.players[0];
    if (!host) throw new Error('Missing host after solo launch');
    host.seen = Date.now() - 90_000;
    window.dispatchEvent(new Event('online'));
    await ui.findByRole('button', { name: 'Create' });
    expect(rooms).toHaveLength(0);
    expect(launchedUrls).toHaveLength(1);
  } finally {
    ui.unmount();
  }
});

test('lone sandbox room owner launches with type=sandbox, exits back to an open room, and reloads without a reconnect banner', async () => {
  installViewportStubs();
  const user = setupUser();
  const data = await loadFixture();
  const rooms: Rooms = [];
  stubDirectory(rooms);

  const launchedUrls: string[] = [];
  const navigation: MenuNavigation = {
    /** No-op home transition for DOM tests. */
    home: () => undefined,
    href: 'https://botzin.test/en/',
    invite: null,
    /** Records the launched match URL without navigating the test window. */
    play: (href: string) => {
      launchedUrls.push(href);
      return readPageParams(new URL(href));
    },
    /** Unused in this test. */
    shareLobby: () => 'https://botzin.test/en/'
  };

  const first = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  try {
    await user.click(first.getByRole('button', { name: /NOVICE/i }));
    expect(document.title).toBe('Rooms · Botzin');
    await user.click(first.getByRole('button', { name: 'Create' }));
    await user.click(first.getByRole('checkbox', { name: /Sandbox mode/i }));
    const createButtons = first.getAllByRole('button', { name: 'Create' });
    const confirmCreate = createButtons.at(-1);
    if (!confirmCreate) throw new Error('Missing Create confirmation button');
    await user.click(confirmCreate);

    await first.findByRole('button', { name: 'Ready' });
    expect(document.title).toBe('Waiting · Botzin');
    /** Reads the live Start button across menu re-renders. */
    const startButton = () =>
      first.getByRole<HTMLButtonElement>('button', { name: 'Start' });
    await user.click(first.getByRole('button', { name: 'Ready' }));
    await waitFor(() => !startButton().disabled, 'sandbox solo ready');
    expect(document.title).toBe('Ready · Botzin');
    await user.click(startButton());
    await waitFor(() => launchedUrls.length === 1, 'sandbox solo launch');
    expect(document.title).toBe('In match · Botzin');

    const launched = new URL(launchedUrls[0] ?? '');
    expect(launched.hash).toBe('');
    expect(launched.searchParams.get('type')).toBe('sandbox');
    expect(launched.searchParams.get('slot')).toBeNull();
  } finally {
    first.unmount();
  }

  // Reloading while the solo round is active restores the solo match without showing a reconnect notice,
  // and Esc -> Exit level -> Yes shows the sandbox button, opens Results, and immediately reopens the directory room.
  const reloaded = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  const manager = getHotkeyManager();
  try {
    await waitFor(() => launchedUrls.length === 2, 'reloaded solo restore');
    expect(launchedUrls[1]).toBe(launchedUrls[0]);
    expect(document.body.textContent).not.toContain('Reconnecting');

    await user.keyboard('{Escape}');
    const options = await reloaded.findByRole('button', { name: 'Options' });
    expect(manager.isScopeActive('global')).toBe(false);
    expect(options.closest('[data-match-overlay]')).not.toBeNull();
    await user.click(options);
    const back = await reloaded.findByRole('button', { name: 'Back' });
    expect(manager.isScopeActive('global')).toBe(false);
    await user.click(back);
    expect(manager.isScopeActive('global')).toBe(true);
    await user.keyboard('{Escape}');
    const exitLevel = await reloaded.findByRole('button', {
      name: 'Exit level'
    });
    expect(reloaded.getByRole('button', { name: 'Sandbox' })).toBeTruthy();
    await user.click(reloaded.getByRole('button', { name: 'Exit game' }));
    const quit = await reloaded.findByRole('alertdialog', {
      name: 'Do you really want to leave the game?'
    });
    expect(quit).toBeTruthy();
    // One full-stage scrim for the whole Escape flow: the confirmation adds none inside the frame.
    expect(quit.className).not.toContain('bg-game-bg-scrim/35');
    expect(quit.closest('[data-match-overlay]')).not.toBeNull();
    expect(manager.isScopeActive('global')).toBe(false);
    await user.click(reloaded.getByRole('button', { name: 'No' }));
    await user.click(exitLevel);
    await user.click(await reloaded.findByRole('button', { name: 'Yes' }));
    await reloaded.findByRole('dialog', { name: 'Results' });
    expect(document.title).toBe('Results · Botzin');
    await waitFor(() => rooms[0]?.launch === null, 'directory room reopened');
    expect(rooms[0]?.players[0]?.ready).toBe(false);
    expect(rooms[0]?.mode).toBe('sandbox');
  } finally {
    reloaded.unmount();
  }
});
