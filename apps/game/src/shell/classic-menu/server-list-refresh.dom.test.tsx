// spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
// spec: docs/specs/ui/classic-menu.md#control-layout
import {
  type Channels,
  directoryRequest,
  type Rooms
} from '@botzin/classic-directory/directory';
import { loadClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';
import { decode } from '@botzin/codec/msgpack';
import { flush, render, setupUser } from '@botzin/ui-testing/render';
import { afterEach, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import type { MenuNavigation } from '../../pages/_menu-navigation.ts';
import type { MenuLayouts } from './layout.ts';
import type { MenuData } from './model.ts';

import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import { MenuContainer } from './MenuContainer.tsx';
import { menuSession } from './session.ts';

let fetchSpy: ReturnType<typeof spyFetch> | undefined;
let intervalSpy: ReturnType<typeof spyInterval> | undefined;
/** Replace the browser request function for one mounted menu. */
const spyFetch = () => {
  const browser: {
    fetch(...args: Parameters<typeof fetch>): Promise<Response>;
  } = globalThis;
  return spyOn(browser, 'fetch');
};
/** Capture the menu's poll timer so a test can fire ticks by hand. */
const spyInterval = () => spyOn(window, 'setInterval');

afterEach(() => {
  fetchSpy?.mockRestore();
  intervalSpy?.mockRestore();
  Reflect.deleteProperty(document, 'visibilityState');
  window.localStorage.clear();
  window.sessionStorage.clear();
  void setLocale('en', { reload: false });
});

let line = 0;
/** A control with its own source line so ids stay distinct. */
const control = (
  type: string,
  name: string,
  fields: Record<string, string> = {}
) => ({
  fields: { extent: '95 22', position: '0 0', ...fields },
  line: ++line,
  name,
  parent: null,
  type
});
/** Use the original bitmap and command so the menu resolves its real action and label. */
const button = (bitmap: string, command: string, position = '0 0') =>
  control('GuiBitmapButtonCtrl', '', { bitmap, command, position });
/** The server list bar as declared at `ServerListMenuGui.gui:26-91`, plus the controls these flows use. */
const LAYOUTS: MenuLayouts = {
  'creategameDlg.gui': [
    control('GuiTextEditCtrl', 'txtgamename', {
      profile: 'GuiBotzin02eTextProfile'
    }),
    button('./menu/common/popup/b02', 'CreateGameDlg.hostGame();')
  ],
  'gameLobbyGui.gui': [button('./menu/lobby/b01', 'GameLobbyGui.leaveGame();')],
  'InfoGui.gui': [],
  'mainMenuGui.gui': [button('./menu/main_menu/b07', 'openServerList(1);')],
  'ServerListMenuGui.gui': [
    button('./menu/serverlist/b01', 'ServerListMenuGui.goBack();', '382 446'),
    button(
      './menu/serverlist/b03',
      'ServerListMenuGui.queryServers();',
      '478 446'
    ),
    button(
      './menu/serverlist/b04',
      'Canvas.pushDialog(CreateGameDlg);',
      '574 446'
    ),
    button('./menu/serverlist/b05', 'ServerListMenuGui.join();', '670 446')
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
  /** Unused in these tests. */
  shareLobby: () => {
    throw new Error('Unexpected invite');
  }
};

/** Serves an in-memory directory shard and records the operation of every request. */
const stubDirectory = (): { readonly ops: string[] } => {
  const rooms: Rooms = [];
  const channels: Channels = [];
  const ops: string[] = [];
  fetchSpy = spyFetch();
  fetchSpy.mockImplementation(
    (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const body = init?.body;
      if (body instanceof Uint8Array) {
        const request = decode(body);
        const fields = request instanceof Error ? null : request.value;
        if (fields && typeof fields === 'object' && 'op' in fields)
          ops.push(String(fields.op));
      }
      return directoryRequest(
        new Request(url, {
          body,
          headers: init?.headers,
          method: init?.method
        }),
        (change) => Promise.resolve(change(rooms, channels))
      );
    }
  );
  return { ops };
};

/** Sets the simulated tab visibility. */
const setVisibility = (value: 'hidden' | 'visible') => {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value
  });
};

/** Lets pending directory replies settle. */
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
};

test('the server list omits Update, Back takes its slot, and the list refetches on focus and visibility but pauses while hidden', async () => {
  const user = setupUser();
  const data = await loadFixture();
  const { ops } = stubDirectory();
  let now = Date.now();
  const clock = spyOn(Date, 'now').mockImplementation(() => now);
  intervalSpy = spyInterval();
  setVisibility('visible');
  const ui = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  try {
    await settle();
    expect(ops).toEqual(['buddyPoll']);
    const heartbeat = intervalSpy.mock.calls.find(
      ([, delay]) => delay === 30_000
    )?.[0];
    if (typeof heartbeat !== 'function')
      throw new Error('Missing presence timer');
    setVisibility('hidden');
    now += 30_000;
    heartbeat();
    await settle();
    expect(ops).toEqual(['buddyPoll', 'buddyPoll']);
    setVisibility('visible');
    await user.click(ui.getByRole('button', { name: /NOVICE/i }));
    await settle();
    // The Update button is gone and Back sits where Update was (x 478, was 382).
    expect(ui.queryByRole('button', { name: 'Update' })).toBeNull();
    expect(ui.getByRole('button', { name: 'Back' })).toBeDefined();
    expect(ui.getByRole('button', { name: 'Create' })).toBeDefined();
    /** The CSS left of the named button's slot. */
    const left = (name: string) =>
      ui
        .getByRole('button', { name })
        .closest<HTMLElement>('[data-control]')
        ?.style.getPropertyValue('left');
    expect(left('Back')).toBe('478px');
    expect(left('Create')).toBe('574px');
    const tick = intervalSpy.mock.calls.find(
      ([, delay]) => delay === 10_000
    )?.[0];
    if (typeof tick !== 'function') throw new Error('Missing poll timer');
    /** How many list requests the directory has seen. */
    const lists = () => ops.filter((op) => op === 'list').length;

    // A visible tab polls the list on the timer.
    const before = lists();
    now += 10_000;
    tick();
    await settle();
    expect(lists()).toBe(before + 1);

    // A hidden tab skips the list on the timer.
    setVisibility('hidden');
    now += 10_000;
    tick();
    await settle();
    expect(lists()).toBe(before + 1);
    // Becoming hidden itself fetches nothing.
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(lists()).toBe(before + 1);

    // Returning to the tab refetches at once; focus and visibility together make one fetch.
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(lists()).toBe(before + 2);

    // A fresh response absorbs a later focus event until its deduplication window ends.
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(lists()).toBe(before + 2);
    now += 2000;
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(lists()).toBe(before + 3);
  } finally {
    clock.mockRestore();
    ui.unmount();
  }
});

test('a hidden tab still runs the seated poll that heartbeats the room', async () => {
  const user = setupUser();
  const data = await loadFixture();
  const { ops } = stubDirectory();
  intervalSpy = spyInterval();
  setVisibility('visible');
  const ui = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  try {
    await user.click(ui.getByRole('button', { name: /NOVICE/i }));
    await user.click(ui.getByRole('button', { name: 'Create' }));
    const createButton = ui.getAllByRole('button', { name: 'Create' }).at(-1);
    if (!createButton) throw new Error('Missing create room action.');
    await user.click(createButton);
    await settle();
    const tick = intervalSpy.mock.calls.find(
      ([, delay]) => delay === 1500
    )?.[0];
    if (typeof tick !== 'function') throw new Error('Missing poll timer');
    setVisibility('hidden');
    const before = ops.filter((op) => op === 'poll').length;
    tick();
    await settle();
    expect(ops.filter((op) => op === 'poll').length).toBe(before + 1);
  } finally {
    ui.unmount();
  }
});

test('leaving as a menu unmounts cannot start another directory subscription', async () => {
  const { ops } = stubDirectory();
  intervalSpy = spyInterval();
  let session!: ReturnType<typeof menuSession>;
  const ui = render(() => {
    /** The test only observes directory subscriptions. */
    const ignore = () => undefined;
    session = menuSession(navigation.href, ignore, ignore, ignore, ignore);
    return <main />;
  });
  session.channel(1);
  const count = intervalSpy.mock.calls.length;
  const leaving = session.leave();
  ui.unmount();
  await leaving;
  expect(intervalSpy.mock.calls.length).toBe(count);
  const before = ops.length;
  window.dispatchEvent(new Event('focus'));
  window.dispatchEvent(new Event('online'));
  await settle();
  expect(ops.length).toBe(before);
});
