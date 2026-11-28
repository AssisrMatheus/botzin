// spec: docs/specs/ui/classic-menu.md#leaving-the-page
import {
  type Channels,
  directoryRequest,
  type Rooms
} from '@botzin/classic-directory/directory';
import { loadClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';
import { render, setupUser } from '@botzin/ui-testing/render';
import { afterEach, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import type { MenuNavigation } from '../../pages/_menu-navigation.ts';
import type { MenuLayouts } from './layout.ts';
import type { MenuData } from './model.ts';

import content from '../../../../../packages/game-schema/fixtures/content.mvp.json';
import { setLocale } from '../../../__generated__/paraglide/runtime.js';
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
  'buddyListDlg.gui': [],
  'creategameDlg.gui': [
    control('GuiTextEditCtrl', 'txtgamename', {
      profile: 'GuiBotzin02eTextProfile'
    }),
    button('./menu/common/popup/b02', 'CreateGameDlg.hostGame();')
  ],
  'creditsMenuGui.gui': [],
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
  'helpMenuGui.gui': [],
  'InfoGui.gui': [
    button(
      './menu/common/b04',
      'Canvas.setContent(creditsMenuGui);',
      'CreditsTOP'
    ),
    button('./menu/common/b02', 'OpenBuddyList();', 'BuddyTOP'),
    button('./menu/common/b06', 'quit();', 'ExitTOP')
  ],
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

/** Mounts the menu over a fresh directory and returns what the tests drive. */
const mount = async () => {
  installViewportStubs();
  const data = await loadFixture();
  const rooms: Rooms = [];
  stubDirectory(rooms);
  const navigation: MenuNavigation = {
    /** No-op home transition for DOM tests. */
    home: () => undefined,
    href: 'https://botzin.test/en/',
    invite: null,
    /** Unused: no match launches here. */
    play: (href: string) => readPageParams(new URL(href)),
    /** Unused in these tests. */
    shareLobby: () => 'https://botzin.test/en/'
  };
  const ui = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  const user = setupUser();
  /** Clicks the top-bar Exit button. */
  const exit = () => user.click(ui.getByRole('button', { name: 'Exit' }));
  return { exit, rooms, ui, user };
};

test('Exit on the main menu closes the tab', async () => {
  const closing = spyOn(window, 'close').mockImplementation(() => undefined);
  const { exit, ui } = await mount();
  try {
    await ui.findByRole('button', { name: /NOVICE/i });
    await exit();
    expect(closing).toHaveBeenCalledTimes(1);
  } finally {
    closing.mockRestore();
    ui.unmount();
  }
});

test('Exit goes back from the room list, and from the Create dialog first', async () => {
  const closing = spyOn(window, 'close').mockImplementation(() => undefined);
  const { exit, ui, user } = await mount();
  try {
    await user.click(await ui.findByRole('button', { name: /NOVICE/i }));
    await user.click(await ui.findByRole('button', { name: 'Create' }));
    expect(ui.getAllByRole('button', { name: 'Create' }).length).toBe(2);
    await exit();
    expect(ui.getAllByRole('button', { name: 'Create' }).length).toBe(1);
    await exit();
    await ui.findByRole('button', { name: /NOVICE/i });
    expect(closing).not.toHaveBeenCalled();
  } finally {
    closing.mockRestore();
    ui.unmount();
  }
});

test('Exit leaves the lobby through the same session leave as its Back control', async () => {
  const { exit, rooms, ui, user } = await mount();
  try {
    await user.click(await ui.findByRole('button', { name: /NOVICE/i }));
    await user.click(await ui.findByRole('button', { name: 'Create' }));
    const confirm = ui.getAllByRole('button', { name: 'Create' }).at(-1);
    if (!confirm) throw new Error('Missing Create confirmation button');
    await user.click(confirm);
    await ui.findByRole('button', { name: 'Start' });
    expect(rooms.length).toBe(1);
    await exit();
    await waitFor(
      () => rooms.length === 0 || rooms[0]?.players.length === 0,
      'the session left the room'
    );
    await ui.findByRole('button', { name: 'Create' });
    expect(ui.queryByRole('button', { name: 'Start' })).toBeNull();
  } finally {
    ui.unmount();
  }
});

test('Exit closes an open shell dialog before anything else', async () => {
  const closing = spyOn(window, 'close').mockImplementation(() => undefined);
  const { exit, ui, user } = await mount();
  try {
    await user.click(await ui.findByRole('button', { name: 'Buddies' }));
    await exit();
    await exit();
    expect(closing).toHaveBeenCalledTimes(1);
  } finally {
    closing.mockRestore();
    ui.unmount();
  }
});

test('Exit returns from Credits to the main menu', async () => {
  const closing = spyOn(window, 'close').mockImplementation(() => undefined);
  const { exit, ui, user } = await mount();
  try {
    await user.click(await ui.findByRole('button', { name: 'Credits' }));
    await exit();
    await ui.findByRole('button', { name: /NOVICE/i });
    expect(closing).not.toHaveBeenCalled();
  } finally {
    closing.mockRestore();
    ui.unmount();
  }
});

// spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
test('Leaving a room raises no invalid-transition error', async () => {
  const { exit, rooms, ui, user } = await mount();
  try {
    await user.click(await ui.findByRole('button', { name: /NOVICE/i }));
    await user.click(await ui.findByRole('button', { name: 'Create' }));
    const confirm = ui.getAllByRole('button', { name: 'Create' }).at(-1);
    if (!confirm) throw new Error('Missing Create confirmation button');
    await user.click(confirm);
    await ui.findByRole('button', { name: 'Start' });
    await user.click(ui.getByRole('button', { name: 'Ready' }));
    await exit();
    await waitFor(
      () => rooms.length === 0 || rooms[0]?.players.length === 0,
      'the session left the room'
    );
    await ui.findByRole('button', { name: 'Create' });
    expect(ui.queryByText(/não está disponível|not available/i)).toBeNull();
  } finally {
    ui.unmount();
  }
});
