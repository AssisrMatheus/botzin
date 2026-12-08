// spec: docs/specs/game/classic-menu.md#owner-exceptions
import {
  type Channels,
  directoryRequest,
  type Rooms
} from '@botzin/classic-directory/directory';
import { loadClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';
import { render, setupUser } from '@botzin/ui-testing/render';
import { afterEach, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createSignal } from 'solid-js';

import type { AccountSession } from '../../account/account-session.ts';
import type { MenuNavigation } from '../../pages/_menu-navigation.ts';
import type { MenuLayouts } from './layout.ts';
import type { MenuData } from './model.ts';

import content from '../../../../../packages/game-schema/fixtures/content.mvp.json';
import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import {
  selectBackend,
  setRendererPreference
} from '../../engine/backends/backend.ts';
import { readPageParams } from '../../pages/_page-params.ts';
import { MenuContainer } from './MenuContainer.tsx';
import { onboarded } from './onboarding/experience.ts';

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

/** Mounts the menu over a fresh directory and returns what the tests drive. */
const mount = async (
  options: {
    account?: AccountSession;
    startOnLogin?: boolean;
    verifyToken?: string;
  } = {}
) => {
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
    <MenuContainer
      account={options.account}
      data={data}
      navigation={navigation}
      startOnLogin={options.startOnLogin}
      verifyToken={options.verifyToken}
    />
  ));
  const user = setupUser();
  /** Clicks the top-bar Exit button. */
  const exit = () => user.click(ui.getByRole('button', { name: 'Exit' }));
  return { exit, rooms, ui, user };
};

/** A fake account session: a guest, or a member, against a service that answers or not. */
const fakeAccount = (user: string | undefined, online: boolean) => {
  const [current, setCurrent] = createSignal(user);
  const calls: string[] = [];
  const account = {
    /** Accepts the new account. */
    /** Takes every reset request. */
    forgot: () => Promise.resolve({ kind: 'ok' } as const),
    /** Answers the configured service state. */
    health: () => Promise.resolve(online),
    /** Records the attempt and refuses it. */
    login: (name: string) => {
      calls.push(`login ${name}`);
      return Promise.resolve({ kind: 'failed', reason: 'wrong' } as const);
    },
    /** Records the logout and makes the player a guest. */
    logout: () => {
      calls.push('logout');
      setCurrent(undefined);
      return Promise.resolve(true);
    },
    /** The ranking is out of reach. */
    ranking: () => Promise.resolve({ kind: 'offline' } as const),
    /** The ranking is out of reach. */
    rankingAround: () => Promise.resolve({ kind: 'offline' } as const),
    /** Has no standing to fetch. */
    refreshStanding: () => Promise.resolve(undefined),
    /** Records the registration and accepts it without a session. */
    register: (name: string) => {
      calls.push(`register ${name}`);
      return Promise.resolve({ kind: 'ok' } as const);
    },
    /** Accepts the new password. */
    reset: () => Promise.resolve({ kind: 'ok' } as const),
    /** Names the reset link's account. */
    resetUsername: () => Promise.resolve({ username: 'ze_botz' }),
    /** A fake account has no standing. */
    standing: () => undefined,
    /** Stops nothing in the fake. */
    stop: () => undefined,
    user: current,
    /** Applies the length rules. */
    valid: (name: string, password: string) =>
      name.length >= 3 && password.length >= 8,
    /** Accepts any address with an at sign. */
    validEmail: (email: string) => email.includes('@'),
    /** Applies the length rule. */
    validUsername: (name: string) => name.length >= 3,
    /** Records the token; a token other than `good` is an expired link. */
    verify: (token: string) => {
      calls.push(`verify ${token}`);
      return Promise.resolve(
        token === 'good'
          ? ({ kind: 'ok' } as const)
          : ({ kind: 'failed', reason: 'expired' } as const)
      );
    }
  } satisfies AccountSession;
  return { account, calls };
};

/** Makes the profile one that never chose a starting experience (the preload seeds the opposite). */
const forgetOnboarding = () => {
  for (const key of Object.keys(localStorage))
    if (key.includes('onboarding')) localStorage.removeItem(key);
};

// spec: docs/specs/ui/classic-menu.md#onboarding
test('a profile that never chose gets the onboarding screen on a page that skips the login screen, and one that chose does not', async () => {
  forgetOnboarding();
  const first = await mount({});
  try {
    await first.ui.findByRole('button', { name: 'Choose Modern' });
    expect(first.ui.queryByRole('button', { name: /NOVICE/i })).toBeNull();
    await first.user.click(
      first.ui.getByRole('button', { name: 'Choose Modern' })
    );
    await first.ui.findByRole('button', { name: /NOVICE/i });
  } finally {
    first.ui.unmount();
  }
  const second = await mount({});
  try {
    await second.ui.findByRole('button', { name: /NOVICE/i });
    expect(
      second.ui.queryByRole('button', { name: 'Choose Modern' })
    ).toBeNull();
  } finally {
    second.ui.unmount();
  }
});

// spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
test('on the WebGL 2 fallback a profile that never chose goes straight to the menu, and stays unchosen', async () => {
  forgetOnboarding();
  const getContext = Object.getOwnPropertyDescriptor(
    HTMLCanvasElement.prototype,
    'getContext'
  );
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    /** A browser that has WebGL 2: the probe gets a context. */
    value: (kind: string) =>
      kind === 'webgl2'
        ? {
            /** No extension to lose the scratch context with. */
            getExtension: () => null
          }
        : null
  });
  setRendererPreference('webgl2');
  expect(await selectBackend()).toBe('webgl2');
  const { ui } = await mount({});
  try {
    await ui.findByRole('button', { name: /NOVICE/i });
    expect(ui.queryByRole('button', { name: 'Choose Modern' })).toBeNull();
    expect(onboarded()).toBe(false);
  } finally {
    ui.unmount();
    setRendererPreference('auto');
    if (getContext === undefined) {
      Reflect.deleteProperty(HTMLCanvasElement.prototype, 'getContext');
    } else {
      Object.defineProperty(
        HTMLCanvasElement.prototype,
        'getContext',
        getContext
      );
    }
  }
});

test('the game opens on the login screen; without the service LOGIN stays disabled, no OFFLINE is drawn, and GUEST reaches the main menu, once per tab', async () => {
  forgetOnboarding();
  const { ui, user } = await mount({ startOnLogin: true });
  try {
    await ui.findByRole('button', { name: 'GUEST' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ui.queryByText(/offline/iu)).toBeNull();
    expect(ui.queryByRole('button', { name: /NOVICE/i })).toBeNull();
    expect(ui.getByRole('button', { name: 'LOGIN' })).toHaveProperty(
      'disabled',
      true
    );
    await user.click(ui.getByRole('button', { name: 'GUEST' }));
    // spec: docs/specs/ui/classic-menu.md#onboarding
    // A profile that has not chosen a starting experience picks one before the menu (T-549).
    expect(ui.queryByRole('button', { name: /NOVICE/i })).toBeNull();
    await user.click(await ui.findByRole('button', { name: 'Choose Classic' }));
    await ui.findByRole('button', { name: /NOVICE/i });
    expect(ui.queryByRole('button', { name: 'Choose Classic' })).toBeNull();
    expect(window.sessionStorage.getItem('botzin.account.v1.guest')).toBe('1');
  } finally {
    ui.unmount();
  }
});

test('a wrong password shows the error and stays on the login screen', async () => {
  const { account, calls } = fakeAccount(undefined, true);
  const { ui, user } = await mount({ account, startOnLogin: true });
  try {
    await user.type(
      ui.getByLabelText('LOGIN', { selector: 'input' }),
      'ze_botz'
    );
    await user.type(
      ui.getByLabelText('PASS', { selector: 'input' }),
      'correct horse'
    );
    await user.click(ui.getByRole('button', { name: 'LOGIN' }));
    await ui.findByText('Wrong username or password.');
    expect(calls).toEqual(['login ze_botz']);
  } finally {
    ui.unmount();
  }
});

// spec: docs/specs/networking/accounts.md#e-mail-verification
test('the registration form does not submit without a valid e-mail, then goes back to login with the check-your-e-mail notice and no session', async () => {
  const { account, calls } = fakeAccount(undefined, true);
  const { ui, user } = await mount({ account, startOnLogin: true });
  try {
    await user.click(await ui.findByRole('button', { name: 'NEW ACCOUNT' }));
    await user.type(
      ui.getByLabelText('LOGIN', { selector: 'input' }),
      'ze_botz'
    );
    await user.type(
      ui.getByLabelText('PASS', { selector: 'input' }),
      'correct horse'
    );
    await user.type(
      ui.getByLabelText('CONFIRM', { selector: 'input' }),
      'correct horse'
    );
    expect(ui.getByRole('button', { name: 'CREATE' })).toHaveProperty(
      'disabled',
      true
    );
    await user.type(
      ui.getByLabelText('E-MAIL', { selector: 'input' }),
      'ze@x.io'
    );
    await user.click(ui.getByRole('button', { name: 'CREATE' }));
    await ui.findByText('Check your e-mail to confirm the account.');
    expect(calls).toEqual(['register ze_botz']);
    expect(ui.getByRole('button', { name: 'LOGIN' })).toBeTruthy();
    expect(account.user()).toBeUndefined();
  } finally {
    ui.unmount();
  }
});

// spec: docs/specs/networking/accounts.md#e-mail-verification
test('a page opened with a verify token calls verify; an expired link opens the login screen with its message', async () => {
  const { account, calls } = fakeAccount(undefined, true);
  const { ui } = await mount({
    account,
    startOnLogin: true,
    verifyToken: 'stale'
  });
  try {
    await ui.findByText(/confirmation link has expired/u);
    expect(calls).toEqual(['verify stale']);
    expect(ui.getByRole('button', { name: 'LOGIN' })).toBeTruthy();
  } finally {
    ui.unmount();
  }
});

// spec: docs/specs/networking/accounts.md#e-mail-verification
test('a good verify token only calls verify (the session reloads the page)', async () => {
  const { account, calls } = fakeAccount(undefined, true);
  const { ui } = await mount({
    account,
    startOnLogin: true,
    verifyToken: 'good'
  });
  try {
    await ui.findByRole('button', { name: 'LOGIN' });
    expect(calls).toEqual(['verify good']);
  } finally {
    ui.unmount();
  }
});
