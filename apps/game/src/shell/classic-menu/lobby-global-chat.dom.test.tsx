// spec: docs/specs/networking/classic-directory.md#global-lobby-chat
// spec: docs/specs/ui/classic-menu.md#chat-markup
import {
  type Channels,
  directoryRequest,
  type Rooms
} from '@botzin/classic-directory/directory';
import { loadClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';
import { flush, render, setupUser } from '@botzin/ui-testing/render';
import { afterEach, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import type { MenuNavigation } from '../../pages/_menu-navigation.ts';
import type { MenuLayouts } from './layout.ts';
import type { MenuData } from './model.ts';

import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import { MenuContainer } from './MenuContainer.tsx';

let fetchSpy: ReturnType<typeof spyFetch> | undefined;
/** Replace the browser request function for one mounted menu. */
const spyFetch = () => {
  const browser: {
    fetch(...args: Parameters<typeof fetch>): Promise<Response>;
  } = globalThis;
  return spyOn(browser, 'fetch');
};
const navigators = [...new Set([globalThis.navigator, window.navigator])].map(
  (target) => ({
    descriptor: Object.getOwnPropertyDescriptor(target, 'onLine'),
    target
  })
);

/** Sets the simulated browser online status for one test. */
const setOnline = (value: boolean) => {
  for (const { target } of navigators) {
    Object.defineProperty(target, 'onLine', { configurable: true, value });
  }
};

afterEach(() => {
  for (const { descriptor, target } of navigators) {
    if (descriptor) Object.defineProperty(target, 'onLine', descriptor);
    else Reflect.deleteProperty(target, 'onLine');
  }
  fetchSpy?.mockRestore();
  window.localStorage.clear();
  window.sessionStorage.clear();
  void setLocale('en', { reload: false });
});

/** Build the original named control with a visible test-sized hit area. */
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
/** Use the original bitmap and command so the menu resolves its real action and label. */
const button = (bitmap: string, command: string, name = '') =>
  control('GuiBitmapButtonCtrl', name, { bitmap, command });
/** Controls used in this flow from the original main, channel, room, avatar and room creation layouts. */
const LAYOUTS: MenuLayouts = {
  'avatarMenuGui.gui': [
    button('./menu/avatar/b06', 'AvatarMenuGui.saveLayout();')
  ],
  'creategameDlg.gui': [
    control('GuiTextEditCtrl', 'txtgamename', {
      profile: 'GuiBotzin02eTextProfile'
    }),
    button('./menu/common/popup/b02', 'CreateGameDlg.hostGame();')
  ],
  'gameLobbyGui.gui': [
    control('GuiMLTextCtrl', 'GameLobbyChatList'),
    control('GuiTextEditCtrl', 'GameLobbyChatEdit', {
      profile: 'GuiBotzin01EditTextProfile'
    }),
    button('./menu/lobby/b06', 'gameLobbySendChat();'),
    button('./menu/lobby/b01', 'GameLobbyGui.leaveGame();')
  ],
  'InfoGui.gui': [
    button(
      './menu/common/b01',
      'Canvas.setContent(avatarMenuGui);',
      'AvatarTOP'
    )
  ],
  'mainMenuGui.gui': [
    button('./menu/main_menu/b07', 'openServerList(1);'),
    button('./menu/main_menu/b08', 'openServerList(2);')
  ],
  'ServerListMenuGui.gui': [
    button('./menu/serverlist/b04', 'Canvas.pushDialog(CreateGameDlg);'),
    button('./menu/serverlist/b01', 'ServerListMenuGui.goBack();'),
    control('GuiMLTextCtrl', 'ServerLobbyChatList'),
    control('GuiTextEditCtrl', 'ServerLobbyChatEdit', {
      profile: 'GuiBotzin01EditTextProfile'
    }),
    button('./menu/lobby/b06', 'ServerLobbyChatEdit.sendMsg();')
  ]
};

/** Loads the compiled classic-menu WASM module with the minimal layout fixture. */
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

/** Navigation stub anchored on a secure local origin. */
const navigation: MenuNavigation = {
  /** No-op home transition for DOM tests. */
  home: () => undefined,
  href: 'https://botzin.test/en/',
  invite: null,
  /** Unused in menu-only tests. */
  play: () => {
    throw new Error('Unexpected match launch');
  },
  /** Unused in chat tests. */
  shareLobby: () => {
    throw new Error('Unexpected invite');
  }
};

/** Wires fetch to an in-memory directory shard so login, lobby global chat and room chat run end to end. */
const stubDirectory = (
  rooms: Rooms = [],
  channels: Channels = []
): { readonly calls: string[] } => {
  const calls: string[] = [];
  fetchSpy = spyFetch();
  fetchSpy.mockImplementation(
    (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      calls.push(url);
      return directoryRequest(
        new Request(url, {
          body: init?.body,
          headers: init?.headers,
          method: init?.method
        }),
        (change) => Promise.resolve(change(rooms, channels))
      );
    }
  );
  return { calls };
};

test('lobby reuses bottom blue transcript, input and Send for global chat with automatic retained history and preserves room chat', async () => {
  const user = setupUser();
  const data = await loadFixture();
  const rooms: Rooms = [];
  const channels: Channels = [
    [],
    [],
    [],
    [],
    [
      {
        id: 'retained-1',
        nickname: 'PriorPlayer',
        text: 'Welcome **back** [color=#33cc66]ok[/color] [site](https://botzin.net) [x](javascript:alert(1)) <b>raw</b>'
      }
    ]
  ];
  stubDirectory(rooms, channels);
  setOnline(true);

  const ui = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  try {
    // No floating Global chat overlay exists on the main menu.
    expect(document.querySelector('[data-global-chat]')).toBeNull();
    expect(ui.queryByRole('button', { name: 'Global chat' })).toBeNull();

    // Enter Novice channel: retained global history prefetched on login is already shown in ServerLobbyChatList.
    await user.click(ui.getByRole('button', { name: /NOVICE/i }));
    expect(document.querySelector('[data-global-chat]')).toBeNull();
    const log = await ui.findByRole('log');
    expect((await ui.findByText('back')).tagName).toBe('STRONG');
    expect(ui.getByText('ok').style.getPropertyValue('--chat-color')).toBe(
      '#33cc66'
    );
    expect(ui.getByRole('link', { name: 'site' }).getAttribute('href')).toBe(
      'https://botzin.net/'
    );
    expect(ui.getAllByRole('link')).toHaveLength(1);
    expect(log.querySelector('b')).toBeNull();
    expect(log.textContent).toContain(
      'PriorPlayer: Welcome back ok site [x](javascript:alert(1)) <b>raw</b>'
    );

    // Send via the lobby's existing input and Send button: raw Markdown stays in the field until sent.
    const typed = '**hello** global';
    const field = ui.getByRole('textbox', { name: 'Chat' });
    await user.type(field, typed);
    expect((field as HTMLInputElement).value).toBe(typed);
    await user.click(ui.getByRole('button', { name: 'Send' }));
    expect((await ui.findByText('hello')).tagName).toBe('STRONG');
    expect((field as HTMLInputElement).value).toBe('');

    // Switching to another channel keeps the shared global history immediately.
    await user.click(ui.getByRole('button', { name: 'Back' }));
    await user.click(ui.getByRole('button', { name: /ADVANCED/i }));
    const advancedLog = await ui.findByRole('log');
    expect(advancedLog.textContent).toContain('PriorPlayer: Welcome back');
    expect(advancedLog.textContent).toContain('hello global');

    // Room chat stays isolated from global lobby chat.
    await user.click(ui.getByRole('button', { name: 'Create' }));
    const createButtons = ui.getAllByRole('button', { name: 'Create' });
    const createButton = createButtons.at(-1);
    if (!createButton) throw new Error('Missing create room action.');
    await user.click(createButton);
    const roomField = await ui.findByRole('textbox', { name: 'Chat' });
    await user.type(roomField, 'Secret room line');
    await user.click(ui.getByRole('button', { name: 'Send' }));
    const roomLog = await ui.findByRole('log');
    await ui.findByText(/Secret room line/u);
    expect(roomLog.textContent).not.toContain('PriorPlayer: Welcome back');
    expect(channels[4]?.some((line) => line.text === 'Secret room line')).toBe(
      false
    );
  } finally {
    ui.unmount();
  }
});

test('browser offline never blocks login or navigation and automatically loads global chat once back online', async () => {
  const user = setupUser();
  const data = await loadFixture();
  const channels: Channels = [
    [],
    [],
    [],
    [],
    [{ id: 'h1', nickname: 'Ana', text: 'History after reconnect' }]
  ];
  const { calls } = stubDirectory([], channels);
  setOnline(false);

  const ui = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  try {
    flush();
    // Offline login makes zero directory calls and shows no blocking modal alert.
    expect(calls).toHaveLength(0);
    expect(ui.queryByRole('alertdialog')).toBeNull();

    // Local menu navigation remains immediately usable while offline.
    await user.click(ui.getByRole('button', { name: 'Avatar' }));
    await user.click(ui.getByRole('button', { name: 'Back' }));
    await user.click(ui.getByRole('button', { name: /NOVICE/i }));
    expect(ui.queryByRole('alertdialog')).toBeNull();

    // Returning online automatically fetches retained global chat history into the open lobby transcript.
    setOnline(true);
    window.dispatchEvent(new Event('online'));
    await ui.findByText(/History after reconnect/u);
  } finally {
    ui.unmount();
  }
});

test('unreachable Cloudflare directory while browser reports online never blocks login, navigation or draft preservation', async () => {
  const user = setupUser();
  const data = await loadFixture();
  setOnline(true);
  fetchSpy = spyFetch();
  fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'));

  const ui = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  try {
    // Allow the background login global-chat fetch to reject.
    await Promise.resolve();
    await Promise.resolve();
    flush();

    // No modal alert or busy lock blocks the main menu or local navigation.
    expect(ui.queryByRole('alertdialog')).toBeNull();
    await user.click(ui.getByRole('button', { name: 'Avatar' }));
    await user.click(ui.getByRole('button', { name: 'Back' }));
    expect(ui.queryByRole('alertdialog')).toBeNull();

    fetchSpy.mockResolvedValue(
      new Response('Service Unavailable', { status: 503 })
    );
    await user.click(ui.getByRole('button', { name: /NOVICE/i }));
    const field = ui.getByRole('textbox', { name: 'Chat' });
    await user.type(field, 'Keep this draft');
    await user.click(ui.getByRole('button', { name: 'Send' }));
    await ui.findByText('Could not reach global chat.');
    expect((field as HTMLInputElement).value).toBe('Keep this draft');

    // A send still awaiting the directory must leave Back and offline play reachable.
    fetchSpy.mockImplementation(() => new Promise<Response>(() => undefined));
    await user.click(ui.getByRole('button', { name: 'Send' }));
    await user.click(ui.getByRole('button', { name: 'Back' }));
    expect(ui.getByRole('button', { name: /NOVICE/i })).toBeDefined();
  } finally {
    ui.unmount();
  }
});
