// spec: docs/specs/ui/classic-menu.md#control-layout
// spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
import {
  type Channels,
  directoryRequest,
  type Rooms
} from '@botzin/classic-directory/directory';
import { loadClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';
import { decode, encode } from '@botzin/codec/msgpack';
import { flush, render, setupUser } from '@botzin/ui-testing/render';
import { afterEach, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import type { MenuNavigation } from '../../pages/_menu-navigation.ts';
import type { MenuLayouts } from './layout.ts';
import type { MenuData } from './model.ts';

import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import { createClassicNetwork } from '../../classic-network/client.ts';
import { BUILD_RELEASE } from '../../engine/versions/build-versions.ts';
import { MenuContainer } from './MenuContainer.tsx';

type Gate = {
  readonly promise: Promise<undefined>;
  readonly resolve: () => void;
};

/** Creates a manually settled promise for holding one directory round-trip in flight. */
const createGate = (): Gate => {
  let resolve!: () => void;
  const promise = new Promise<undefined>((res) => {
    /** Releases the held directory request. */
    resolve = () => {
      res(undefined);
    };
  });
  return { promise, resolve };
};

let fetchSpy: ReturnType<typeof spyFetch> | undefined;

/** Replaces global fetch for one mounted menu test. */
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

/** Builds one declared GUI control with a unique line key. */
const control = (
  line: number,
  type: string,
  name: string,
  fields: Record<string, string> = {}
) => ({
  fields: { extent: '72 22', position: '0 0', ...fields },
  line,
  name,
  parent: null,
  type
});

/** Builds a declared bitmap button with its original command and art path. */
const button = (
  line: number,
  bitmap: string,
  command: string,
  name = '',
  extra: Record<string, string> = {}
) =>
  control(line, 'GuiBitmapButtonCtrl', name, {
    bitmap,
    command,
    ...extra
  });

/** Classic lobby layout slice covering every room setting, action button, toggle and InfoGui control. */
const LAYOUTS: MenuLayouts = {
  'creategameDlg.gui': [
    control(10, 'GuiTextEditCtrl', 'txtgamename', {
      profile: 'GuiBotzin02eTextProfile'
    }),
    button(11, './menu/common/popup/b02', 'CreateGameDlg.hostGame();')
  ],
  'gameLobbyGui.gui': [
    control(42, 'GuiControl', 'LobbyInventory'),
    control(467, 'GuiTextCtrl', 'GameLobbyServerName'),
    button(
      56,
      './menu/lobby/b01',
      'GameLobbyGui.leaveGame();',
      'GameLobbyAbort'
    ),
    button(
      73,
      './menu/lobby/b02',
      'Canvas.pushDialog(KickPlayerDlg);',
      'KickBtn'
    ),
    button(
      90,
      './menu/lobby/b03',
      'gameLobbyChangeTeam();',
      'gameLobbyChangeTeam'
    ),
    button(107, './menu/lobby/b04', 'gameLobbyReady();', 'GameLobbyReady', {
      buttonType: 'ToggleButton'
    }),
    button(
      137,
      './menu/options/dec',
      'GameLobbyChangeBot(-1);',
      'GameLobbyBotDec'
    ),
    button(
      154,
      './menu/options/inc',
      'GameLobbyChangeBot(1);',
      'GameLobbyBotInc'
    ),
    control(171, 'GuiTextCtrl', 'GameLobbyBotName'),
    control(183, 'GuiTextCtrl', 'GameLobbyMissionName'),
    button(
      195,
      './menu/options/dec',
      'gameLobbyChangeMission(-1);',
      'GameLobbyMissionDec'
    ),
    button(
      212,
      './menu/options/inc',
      'gameLobbyChangeMission(1);',
      'GameLobbyMissionInc'
    ),
    control(229, 'GuiBitmapCtrl', 'GameLobbyMissionPic'),
    button(
      266,
      './menu/options/dec',
      'gameLobbyChangeTurnTime(-1);',
      'GameLobbyTimeDec'
    ),
    button(
      283,
      './menu/options/inc',
      'gameLobbyChangeTurnTime(1);',
      'GameLobbyTimeInc'
    ),
    control(300, 'GuiTextCtrl', 'GameLobbyTurnTime'),
    button(313, './menu/lobby/b06', 'gameLobbySendChat();'),
    button(
      330,
      './menu/options/dec',
      'gameLobbyChangeNumBotz(-1);',
      'GameLobbyNumBotzDec'
    ),
    button(
      347,
      './menu/options/inc',
      'gameLobbyChangeNumBotz(1);',
      'GameLobbyNumBotzInc'
    ),
    control(364, 'GuiTextCtrl', 'GameLobbyBotzNumber'),
    control(392, 'GuiMLTextCtrl', 'GameLobbyChatList'),
    control(407, 'GuiTextEditCtrl', 'GameLobbyChatEdit', {
      profile: 'GuiBotzin01EditTextProfile'
    }),
    button(
      424,
      './menu/lobby/b05',
      'gameLobbyStartMission();',
      'GameLobbyStartButton'
    ),
    control(480, 'GuiCheckBoxCtrl', 'GameLobbyWind', {
      command: 'gameLobbyToggleWind();',
      profile: 'GuiGLCheckBoxLobbyProfile'
    })
  ],
  'InfoGui.gui': [
    button(
      10,
      './menu/common/b01',
      'Canvas.setContent(avatarMenuGui);',
      'AvatarTOP'
    ),
    button(20, './menu/common/b02', 'OpenBuddyList();', 'BuddyTOP'),
    button(60, './menu/common/b06', 'quit();', 'ExitTOP')
  ],
  'mainMenuGui.gui': [button(10, './menu/main_menu/b07', 'openServerList(1);')],
  'ServerListMenuGui.gui': [
    control(10, 'GuiControl', 'ServerList'),
    button(
      20,
      './menu/serverlist/b05',
      'ServerListMenuGui.join();',
      'ServerListJoinBtn'
    ),
    button(30, './menu/serverlist/b04', 'Canvas.pushDialog(CreateGameDlg);')
  ]
};

/** Loads the compiled classic-menu WASM module with the room-settings layout fixture. */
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
  /** Unused in pre-match lobby tests. */
  play: () => {
    throw new Error('Unexpected match launch');
  },
  /** Returns a deterministic invite URL for the Share button. */
  shareLobby: (id, channel) =>
    `https://botzin.test/en/?room=${id}&channel=${String(channel)}`
};

/** Decodes the MessagePack operation payload from a mocked directory fetch call. */
const decodeOp = (body: BodyInit | null | undefined) => {
  if (!(body instanceof Uint8Array)) return undefined;
  const decoded = decode(body);
  if (
    decoded instanceof Error ||
    !decoded.value ||
    typeof decoded.value !== 'object'
  )
    return undefined;
  return decoded.value as Record<string, unknown>;
};

/** Minimal valid match capabilities response so Ready checks pass without asset files. */
const CAPABILITIES_RESPONSE = () =>
  new Response(
    JSON.stringify({
      bots: {
        Bot01Shape: { generation: 1 },
        Bot02Shape: { generation: 1 }
      },
      drones: {},
      weapons: {
        AssaultRifle: { generation: 1 },
        GrenadeLauncher: { generation: 1 },
        SingleCannon: { generation: 1 },
        TeleportGun: { generation: 1 }
      }
    }),
    { headers: { 'content-type': 'application/json' }, status: 200 }
  );

/** Wires fetch to an in-memory directory shard with optional per-op interception. */
const stubDirectory = (
  rooms: Rooms,
  channels: Channels = [],
  onRequest?: (
    op: string,
    payload: Record<string, unknown>,
    proceed: () => Promise<Response>
  ) => Promise<Response>
) => {
  const ops: { op: string; payload: Record<string, unknown> }[] = [];
  fetchSpy = spyFetch();
  fetchSpy.mockImplementation(
    (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.includes('/capabilities') || url.endsWith('.json'))
        return Promise.resolve(CAPABILITIES_RESPONSE());
      const payload = decodeOp(init?.body) ?? {};
      const op = typeof payload.op === 'string' ? payload.op : '';
      ops.push({ op, payload });
      /** Executes the real in-memory directory request. */
      const proceed = () =>
        directoryRequest(
          new Request(url, {
            body: init?.body,
            headers: init?.headers,
            method: init?.method
          }),
          (change) => Promise.resolve(change(rooms, channels))
        );
      return onRequest ? onRequest(op, payload, proceed) : proceed();
    }
  );
  return { ops };
};

/** Selects a control button or checkbox inside its authored `gameLobbyGui.gui` slot. */
const controlEl = (
  container: HTMLElement,
  line: number,
  selector = 'button'
) => {
  const el = container.querySelector<HTMLElement>(
    `[data-control="gameLobbyGui.gui:${String(line)}"] ${selector}`
  );
  if (!el)
    throw new Error(`Missing control at gameLobbyGui.gui:${String(line)}`);
  return el;
};

/** Waits until microtasks and Solid updates settle. */
const settle = async (turns = 6) => {
  for (let i = 0; i < turns; i++) await Promise.resolve();
  flush();
};

/** Polls a condition across microtask turns so async fetch and stream steps finish deterministically. */
const waitUntil = async (predicate: () => boolean, limit = 100) => {
  for (let i = 0; i < limit; i++) {
    flush();
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  flush();
  expect(predicate()).toBe(true);
};

/** Enters Novice channel and creates a fresh room as host. */
const openHostRoom = async (
  ui: ReturnType<typeof render>,
  user: ReturnType<typeof setupUser>
) => {
  await user.click(ui.getByRole('button', { name: /NOVICE/i }));
  await user.click(ui.getByRole('button', { name: 'Create' }));
  const createButton = ui.getAllByRole('button', { name: 'Create' }).at(-1);
  if (!createButton) throw new Error('Missing Create confirmation button');
  await user.click(createButton);
  await ui.findByRole('checkbox', { name: 'Wind' });
};

test('changing room settings never disables room controls, preserves DOM identity and focus, and keeps enable/disable semantics', async () => {
  const user = setupUser();
  const data = await loadFixture();
  const rooms: Rooms = [];
  const gates: Gate[] = [];
  stubDirectory(rooms, [], async (op, _payload, proceed) => {
    if (op === 'settings') {
      const gate = createGate();
      gates.push(gate);
      await gate.promise;
    }
    return proceed();
  });
  setOnline(true);

  const ui = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  try {
    await openHostRoom(ui, user);

    const leave = controlEl(ui.container, 56);
    const kick = controlEl(ui.container, 73);
    const team = controlEl(ui.container, 90);
    const ready = controlEl(ui.container, 107);
    const botInc = controlEl(ui.container, 154);
    const missionInc = controlEl(ui.container, 212);
    const timeInc = controlEl(ui.container, 283);
    const botsInc = controlEl(ui.container, 347);
    const send = controlEl(ui.container, 313);
    const start = controlEl(ui.container, 424);
    const wind = controlEl(ui.container, 480, '[role="checkbox"]');
    const chatEdit = controlEl(ui.container, 407, 'input');
    const share =
      ui.container.querySelector<HTMLButtonElement>('[data-share-lobby]');
    const avatarTop = ui.container.querySelector<HTMLButtonElement>(
      '[data-control="InfoGui.gui:10"] button'
    );
    const buddyTop = ui.container.querySelector<HTMLButtonElement>(
      '[data-control="InfoGui.gui:20"] button'
    );
    const exitTop = ui.container.querySelector<HTMLButtonElement>(
      '[data-control="InfoGui.gui:60"] button'
    );
    const invRow = ui.container.querySelector<HTMLButtonElement>(
      '[data-control="gameLobbyGui.gui:42"] button[data-item-id]'
    );
    if (!share || !avatarTop || !buddyTop || !exitTop || !invRow)
      throw new Error('Missing expected lobby controls');

    const alwaysEnabled = [
      leave,
      team,
      ready,
      botInc,
      missionInc,
      timeInc,
      botsInc,
      send,
      wind,
      chatEdit,
      share,
      buddyTop,
      exitTop,
      invRow
    ];
    const alwaysDisabled = [avatarTop, kick, start];

    for (const el of alwaysEnabled) expect(el).not.toBeDisabled();
    for (const el of alwaysDisabled) expect(el).toBeDisabled();
    expect(wind).toHaveAttribute('aria-checked', 'true');

    // Focus the mission increment arrow and click it while the settings POST stays in flight.
    missionInc.focus();
    expect(document.activeElement).toBe(missionInc);
    missionInc.click();
    await settle(2);

    expect(gates).toHaveLength(1);
    expect(
      ui.container.querySelector('[data-menu-value="GameLobbyMissionName"]')
        ?.textContent
    ).toBe('Space World');

    // While the settings write is in flight, no enabled control flashes disabled and focus stays put.
    for (const el of alwaysEnabled) {
      expect(el).not.toBeDisabled();
      expect(el.hasAttribute('data-disabled')).toBe(false);
    }
    for (const el of alwaysDisabled) expect(el).toBeDisabled();
    expect(document.activeElement).toBe(missionInc);
    expect(controlEl(ui.container, 107)).toBe(ready);
    expect(controlEl(ui.container, 212)).toBe(missionInc);
    expect(controlEl(ui.container, 480, '[role="checkbox"]')).toBe(wind);
    expect(wind).toHaveAttribute('aria-checked', 'true');

    // Resolve the directory response and verify DOM identity, focus and enabled states persist.
    gates[0]?.resolve();
    await settle(10);

    for (const el of alwaysEnabled) expect(el).not.toBeDisabled();
    for (const el of alwaysDisabled) expect(el).toBeDisabled();
    expect(document.activeElement).toBe(missionInc);
    expect(controlEl(ui.container, 107)).toBe(ready);
    expect(controlEl(ui.container, 212)).toBe(missionInc);
    expect(rooms[0]?.settings.map).toBe('world_2');

    // Toggling Wind keeps the checkbox enabled (checkmark never hides via data-disabled) and focused.
    wind.focus();
    wind.click();
    await settle(2);

    expect(gates).toHaveLength(2);
    expect(wind).not.toBeDisabled();
    expect(wind).toHaveAttribute('aria-checked', 'false');
    expect(document.activeElement).toBe(wind);
    for (const el of alwaysEnabled) expect(el).not.toBeDisabled();

    gates[1]?.resolve();
    await settle(10);

    expect(controlEl(ui.container, 480, '[role="checkbox"]')).toBe(wind);
    expect(wind).toHaveAttribute('aria-checked', 'false');
    expect(document.activeElement).toBe(wind);
    expect(rooms[0]?.settings.wind).toBe(false);
  } finally {
    for (const gate of gates) gate.resolve();
    ui.unmount();
  }
});

test('rapid host settings edits update immediately, coalesce in flight without flickering, and sync final values', async () => {
  const user = setupUser();
  const data = await loadFixture();
  const rooms: Rooms = [];
  const gates: Gate[] = [];
  const sentSettings: Record<string, unknown>[] = [];

  stubDirectory(rooms, [], async (op, payload, proceed) => {
    if (op === 'settings') {
      sentSettings.push(payload.settings as Record<string, unknown>);
      const gate = createGate();
      gates.push(gate);
      await gate.promise;
    }
    return proceed();
  });
  setOnline(true);

  const ui = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  try {
    await openHostRoom(ui, user);

    const missionInc = controlEl(ui.container, 212);
    const timeInc = controlEl(ui.container, 283);
    const botsInc = controlEl(ui.container, 347);
    const wind = controlEl(ui.container, 480, '[role="checkbox"]');

    // Click 1 starts the first POST immediately; clicks 2-5 arrive while it is still in flight.
    missionInc.click();
    await settle(2);
    missionInc.click();
    timeInc.click();
    botsInc.click();
    wind.click();
    await settle(2);

    expect(sentSettings).toHaveLength(1);
    expect(sentSettings[0]).toMatchObject({
      bots: 1,
      map: 'world_2',
      turnSeconds: 15,
      wind: true
    });
    expect(
      ui.container.querySelector('[data-menu-value="GameLobbyMissionName"]')
        ?.textContent
    ).toBe('Water World');
    expect(
      ui.container.querySelector('[data-menu-value="GameLobbyTurnTime"]')
        ?.textContent
    ).toBe('18');
    expect(
      ui.container.querySelector('[data-menu-value="GameLobbyBotzNumber"]')
        ?.textContent
    ).toBe('X2');
    expect(wind).toHaveAttribute('aria-checked', 'false');

    // Completing request #1 must not revert the UI back to world_2 while request #2 runs.
    gates[0]?.resolve();
    await waitUntil(() => sentSettings.length === 2);

    expect(sentSettings).toHaveLength(2);
    expect(sentSettings[1]).toMatchObject({
      bots: 2,
      map: 'world_3',
      turnSeconds: 18,
      wind: false
    });
    expect(
      ui.container.querySelector('[data-menu-value="GameLobbyMissionName"]')
        ?.textContent
    ).toBe('Water World');
    expect(
      ui.container.querySelector('[data-menu-value="GameLobbyTurnTime"]')
        ?.textContent
    ).toBe('18');
    expect(
      ui.container.querySelector('[data-menu-value="GameLobbyBotzNumber"]')
        ?.textContent
    ).toBe('X2');
    expect(wind).toHaveAttribute('aria-checked', 'false');

    // Completing the coalesced request #2 commits the final authoritative values.
    gates[1]?.resolve();
    await waitUntil(() => rooms[0]?.settings.map === 'world_3');

    expect(sentSettings).toHaveLength(2);
    expect(rooms[0]?.settings).toMatchObject({
      bots: 2,
      map: 'world_3',
      turnSeconds: 18,
      wind: false
    });
    expect(
      ui.container.querySelector('[data-menu-value="GameLobbyMissionName"]')
        ?.textContent
    ).toBe('Water World');
  } finally {
    for (const gate of gates) gate.resolve();
    ui.unmount();
  }
});

test('a rejected settings write rolls back to authoritative server settings and Ready waits for in-flight settings', async () => {
  const user = setupUser();
  const data = await loadFixture();
  const rooms: Rooms = [];
  let failNextSettings = false;
  let holdNextSettings: Gate | undefined;

  stubDirectory(rooms, [], async (op, _payload, proceed) => {
    if (op === 'settings') {
      if (holdNextSettings) {
        const gate = holdNextSettings;
        holdNextSettings = undefined;
        await gate.promise;
      }
      if (failNextSettings) {
        failNextSettings = false;
        return new Response(encode('Directory unavailable'), {
          headers: { 'content-type': 'application/msgpack' },
          status: 503
        });
      }
    }
    return proceed();
  });
  setOnline(true);

  const ui = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  try {
    await openHostRoom(ui, user);

    const timeInc = controlEl(ui.container, 283);
    const missionInc = controlEl(ui.container, 212);
    const ready = controlEl(ui.container, 107);

    // Failed settings write reverts to the authoritative room value (15) and shows the notice.
    failNextSettings = true;
    timeInc.click();
    flush();
    expect(
      ui.container.querySelector('[data-menu-value="GameLobbyTurnTime"]')
        ?.textContent
    ).toBe('18');

    await settle(12);
    expect(
      ui.container.querySelector('[data-menu-value="GameLobbyTurnTime"]')
        ?.textContent
    ).toBe('15');
    expect(rooms[0]?.settings.turnSeconds).toBe(15);
    await user.click(ui.getByRole('button', { name: 'OK' }));

    // Clicking Ready while a settings write is still in flight waits for settings to settle first.
    const gate = createGate();
    holdNextSettings = gate;
    missionInc.click();
    flush();
    expect(ready).not.toBeDisabled();
    ready.click();
    flush();

    gate.resolve();
    await waitUntil(() => rooms[0]?.players[0]?.ready === true);

    expect(rooms[0]?.settings.map).toBe('world_2');
    expect(rooms[0]?.players[0]?.ready).toBe(true);
    expect(controlEl(ui.container, 107)).toBe(ready);
    expect(ready).toHaveAttribute('aria-pressed', 'true');
    // Real enable/disable semantics: Team and Bot arrows lock while ready.
    expect(controlEl(ui.container, 90)).toBeDisabled();
    expect(controlEl(ui.container, 154)).toBeDisabled();

    // Editing a setting while ready clears readiness without remounting Ready or flashing enabled buttons.
    const readyGate = createGate();
    holdNextSettings = readyGate;
    timeInc.click();
    flush();
    expect(ready).not.toBeDisabled();
    expect(controlEl(ui.container, 56)).not.toBeDisabled();

    readyGate.resolve();
    await waitUntil(() => rooms[0]?.players[0]?.ready === false);

    expect(rooms[0]?.settings.turnSeconds).toBe(18);
    expect(rooms[0]?.players[0]?.ready).toBe(false);
    expect(controlEl(ui.container, 107)).toBe(ready);
    expect(ready).toHaveAttribute('aria-pressed', 'false');
    expect(controlEl(ui.container, 90)).not.toBeDisabled();
    expect(controlEl(ui.container, 154)).not.toBeDisabled();
  } finally {
    holdNextSettings?.resolve();
    ui.unmount();
  }
});

// spec: docs/specs/ui/classic-menu.md#leaving-the-page
test('top-bar Exit leaves the room like its Back control even when the pending settings write fails', async () => {
  const user = setupUser();
  const data = await loadFixture();
  const rooms: Rooms = [];
  let holdNextSettings: Gate | undefined;
  let failNextSettings = false;

  stubDirectory(rooms, [], async (op, _payload, proceed) => {
    if (op === 'settings') {
      if (holdNextSettings) {
        const gate = holdNextSettings;
        holdNextSettings = undefined;
        await gate.promise;
      }
      if (failNextSettings) {
        failNextSettings = false;
        return new Response(encode('Directory unavailable'), {
          headers: { 'content-type': 'application/msgpack' },
          status: 503
        });
      }
    }
    return proceed();
  });
  setOnline(true);

  const ui = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  try {
    await openHostRoom(ui, user);
    expect(rooms.length).toBe(1);

    // A settings write is in flight and will fail when Exit is pressed.
    const gate = createGate();
    holdNextSettings = gate;
    failNextSettings = true;
    controlEl(ui.container, 283).click();
    flush();
    ui.getByRole('button', { name: 'Exit' }).click();
    flush();

    gate.resolve();
    await waitUntil(() => rooms.length === 0 || rooms[0]?.players.length === 0);
    await waitUntil(
      () => ui.queryByRole('checkbox', { name: 'Wind' }) === null
    );
  } finally {
    holdNextSettings?.resolve();
    ui.unmount();
  }
});

test('authoritative room polls update guest settings without flashing controls, remounting Ready, or enabling host controls', async () => {
  const user = setupUser();
  const data = await loadFixture();
  const rooms: Rooms = [];
  stubDirectory(rooms);
  setOnline(true);

  // Create a live room via an independent host network client.
  const hostMemory = new Map<string, string>();
  const hostStorage = {
    /** Reads one stored admission entry for the simulated peer. */
    getItem: (key: string) => hostMemory.get(key) ?? null,
    /** Clears one stored admission entry for the simulated peer. */
    removeItem: (key: string) => {
      hostMemory.delete(key);
    },
    /** Saves one stored admission entry for the simulated peer. */
    setItem: (key: string, value: string) => {
      hostMemory.set(key, value);
    }
  };
  const hostClient = createClassicNetwork({
    href: navigation.href,
    session: 'host-profile-id',
    storage: hostStorage,
    versions: {
      assets: BUILD_RELEASE.assets,
      client: BUILD_RELEASE.client,
      sim: 'dev'
    }
  });
  await hostClient.create(
    'Host Room',
    '',
    'HostNick',
    { bots: 1, channel: 1, map: 'world_1', turnSeconds: 15, wind: true },
    {
      attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
      botDef: 'Bot01Shape',
      items: ['AssaultRifle'],
      team: 1
    }
  );

  const ui = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  try {
    await user.click(ui.getByRole('button', { name: /NOVICE/i }));
    await user.click(await ui.findByRole('button', { name: /Host Room/i }));
    await user.click(ui.getByRole('button', { name: 'Play' }));
    await ui.findByRole('checkbox', { name: 'Wind' });

    const leave = controlEl(ui.container, 56);
    const kick = controlEl(ui.container, 73);
    const team = controlEl(ui.container, 90);
    const ready = controlEl(ui.container, 107);
    const missionInc = controlEl(ui.container, 212);
    const timeInc = controlEl(ui.container, 283);
    const botsInc = controlEl(ui.container, 347);
    const start = controlEl(ui.container, 424);
    const wind = controlEl(ui.container, 480, '[role="checkbox"]');

    // Host-only controls stay disabled for a guest; guest controls stay enabled.
    for (const el of [kick, missionInc, timeInc, botsInc, start, wind])
      expect(el).toBeDisabled();
    for (const el of [leave, team, ready]) expect(el).not.toBeDisabled();

    // Guest readies up, then keeps focus on Ready while the host changes room settings.
    await user.click(ready);
    await settle(16);
    expect(ready).toHaveAttribute('aria-pressed', 'true');
    expect(controlEl(ui.container, 107)).toBe(ready);
    ready.focus();
    expect(document.activeElement).toBe(ready);

    // Host publishes new settings on the directory shard; guest receives them via authoritative poll.
    await hostClient.settings({
      bots: 2,
      channel: 1,
      map: 'iceland',
      turnSeconds: 21,
      wind: false
    });
    window.dispatchEvent(new Event('online'));
    await settle(16);

    expect(
      ui.container.querySelector('[data-menu-value="GameLobbyMissionName"]')
        ?.textContent
    ).toBe('Ice World');
    expect(
      ui.container.querySelector('[data-menu-value="GameLobbyTurnTime"]')
        ?.textContent
    ).toBe('21');
    expect(
      ui.container.querySelector('[data-menu-value="GameLobbyBotzNumber"]')
        ?.textContent
    ).toBe('X2');
    expect(wind).toHaveAttribute('aria-checked', 'false');

    // DOM identity, focus, guest enabled states and host-only disabled states all hold.
    expect(controlEl(ui.container, 107)).toBe(ready);
    expect(document.activeElement).toBe(ready);
    expect(ready).toHaveAttribute('aria-pressed', 'false');
    for (const el of [kick, missionInc, timeInc, botsInc, start, wind])
      expect(el).toBeDisabled();
    for (const el of [leave, team, ready]) expect(el).not.toBeDisabled();
  } finally {
    ui.unmount();
  }
});
