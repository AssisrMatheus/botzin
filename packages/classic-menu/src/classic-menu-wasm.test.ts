// Bun integration tests for the `@botzin/classic-menu` TypeScript WASM bridge.
// spec: docs/specs/game/classic-menu.md#wasm-c-abi-and-typescript-bridge

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  ActionStatus,
  loadClassicMenuWasm,
  MenuAction,
  MenuOverlay,
  MenuScreen,
  RoomLevel
} from './index.ts';

const wasmPath = fileURLToPath(
  new URL('../dist/botzin_classic_menu.wasm', import.meta.url)
);

describe('@botzin/classic-menu WASM bridge', () => {
  test('loads catalog, missions, and drives pre-match navigation and free shop', async () => {
    const loaded = await loadClassicMenuWasm(readFileSync(wasmPath));

    expect('ok' in loaded && loaded.ok).toBe(true);

    if (!('ok' in loaded)) {
      return;
    }

    expect(loaded.catalog).toHaveLength(41);
    expect(loaded.missions).toHaveLength(10);
    expect(loaded.missions[0]?.stem).toBe('world_1');
    expect(loaded.missions[9]?.stem).toBe('deadcolony');

    const menu = loaded.createMenu();

    try {
      const initial = menu.snapshot();

      expect(initial.screen).toBe(MenuScreen.MainMenu);
      expect(initial.avatar.freeShop).toBe(true);
      expect(initial.avatar.selectedBotId).toBe(17);
      const bots = loaded.catalog.filter((item) => item.category === 2);
      expect(bots).toHaveLength(10);
      expect(initial.ownedItemIds).toEqual([
        1,
        2,
        5,
        11,
        32,
        ...bots.map((bot) => bot.id)
      ]);
      expect(initial.topBar.avatar).toBe(true);

      // Avatar free shop: buy RocketLauncher (25) and equip it.
      expect(menu.dispatch(MenuAction.OpenAvatar)).toBe(ActionStatus.Ok);
      for (const bot of [...bots.slice(1), ...bots.slice(0, 1)]) {
        expect(menu.dispatch(MenuAction.AvatarCycleBot, 1)).toBe(
          ActionStatus.Ok
        );
        expect(menu.snapshot().avatar.selectedBotId).toBe(bot.id);
        expect(menu.dispatch(MenuAction.ShopSellItem, bot.id)).toBe(
          ActionStatus.CannotSell
        );
      }
      // Re-equip the starter weapons cleared when crossing generations.
      for (const id of [1, 2, 5, 11])
        menu.dispatch(MenuAction.AvatarToggleEquip, id);
      expect(menu.dispatch(MenuAction.ShopBuyItem, 25)).toBe(ActionStatus.Ok);
      expect(menu.dispatch(MenuAction.AvatarToggleEquip, 25)).toBe(
        ActionStatus.Ok
      );
      expect(menu.snapshot().lobby.curPayload).toBe(8);

      // Back to MainMenu -> ServerList -> CreateGame -> HostGame -> Lobby -> InMatch -> Return to Lobby.
      expect(menu.dispatch(MenuAction.Back)).toBe(ActionStatus.Ok);
      expect(menu.dispatch(MenuAction.OpenServerList, RoomLevel.Rookie)).toBe(
        ActionStatus.Ok
      );
      expect(menu.dispatch(MenuAction.OpenCreateGame)).toBe(ActionStatus.Ok);
      expect(menu.snapshot().overlay).toBe(MenuOverlay.CreateGame);
      expect(menu.dispatch(MenuAction.HostGame, 5)).toBe(ActionStatus.Ok);
      expect(menu.snapshot().screen).toBe(MenuScreen.GameLobby);
      expect(menu.snapshot().topBar.avatar).toBe(false);

      expect(menu.dispatch(MenuAction.LobbySelectTurnTime, 1)).toBe(
        ActionStatus.Ok
      );
      expect(menu.snapshot().lobby.turnTimeSecs).toBe(18);
      expect(menu.dispatch(MenuAction.LobbyToggleReady)).toBe(ActionStatus.Ok);
      expect(menu.dispatch(MenuAction.LobbyStartMission)).toBe(ActionStatus.Ok);
      expect(menu.snapshot().screen).toBe(MenuScreen.InMatch);

      expect(menu.dispatch(MenuAction.MatchReturnToLobby)).toBe(
        ActionStatus.Ok
      );
      const afterReturn = menu.snapshot();

      expect(afterReturn.screen).toBe(MenuScreen.GameLobby);
      expect(afterReturn.lobby.ready).toBe(false);
      expect(afterReturn.lobby.turnTimeSecs).toBe(18);

      // Guest join + directory-confirmed launch (`MatchLaunchConfirmed = 37`).
      expect(menu.dispatch(MenuAction.LeaveLobby)).toBe(ActionStatus.Ok);
      expect(menu.dispatch(MenuAction.JoinGame)).toBe(ActionStatus.Ok);
      expect(menu.snapshot().lobby.isAdmin).toBe(false);
      expect(menu.dispatch(MenuAction.MatchLaunchConfirmed)).toBe(
        ActionStatus.CannotStart
      );
      expect(menu.dispatch(MenuAction.LobbyToggleReady)).toBe(ActionStatus.Ok);
      expect(menu.dispatch(MenuAction.LobbyStartMission)).toBe(
        ActionStatus.CannotStart
      );
      expect(menu.dispatch(MenuAction.MatchLaunchConfirmed)).toBe(
        ActionStatus.Ok
      );
      expect(menu.snapshot().screen).toBe(MenuScreen.InMatch);
      expect(menu.snapshot().lobby.isAdmin).toBe(false);
    } finally {
      menu.dispose();
    }
  });
});

// spec: ADR 0062 (committed standing from the account service; room gate `room >= level`,
// script:base/client/ui/mainMenuGui.gui:131-147)
test('a committed standing sets points and level, and level 2 keeps NOVICE closed', async () => {
  const loaded = await loadClassicMenuWasm(readFileSync(wasmPath));
  if (!('ok' in loaded)) throw loaded;
  const menu = loaded.createMenu();
  try {
    expect(menu.setStanding(-40, 0)).toBe(false);
    expect(menu.setStanding(-40, 4)).toBe(false);
    expect(menu.setStanding(-40, 1.5)).toBe(false);
    expect(menu.profileLevel()).toBe(1);
    expect(menu.setStanding(612, 2)).toBe(true);
    expect(menu.profilePoints()).toBe(612);
    expect(menu.profileLevel()).toBe(2);
    expect(menu.dispatch(MenuAction.OpenServerList, RoomLevel.Rookie)).toBe(
      ActionStatus.LevelRestricted
    );
    expect(menu.dispatch(MenuAction.OpenServerList, RoomLevel.Veteran)).toBe(
      ActionStatus.Ok
    );
  } finally {
    menu.dispose();
  }
});

test('transfers a versioned player save across WASM handles and rejects invalid input atomically', async () => {
  const loaded = await loadClassicMenuWasm(readFileSync(wasmPath));
  if (!('ok' in loaded)) throw loaded;
  const first = loaded.createMenu();
  const restored = loaded.createMenu();
  try {
    first.dispatch(MenuAction.OpenAvatar);
    first.dispatch(MenuAction.AvatarSelectBot, 18);
    first.dispatch(MenuAction.ShopBuyItem, 3);
    first.dispatch(MenuAction.AvatarToggleEquip, 3);
    first.addPoints(17);
    const profile = first.exportProfile();
    expect(restored.importProfile(profile)).toBe(true);
    expect(restored.profilePoints()).toBe(17);
    expect(restored.profileLevel()).toBe(1);
    expect(restored.snapshot().screen).toBe(MenuScreen.MainMenu);
    expect(restored.snapshot().avatar.selectedBotId).toBe(18);
    expect(restored.snapshot().equippedItemIds).toContain(3);
    for (const broken of [
      '{',
      'x'.repeat(8193),
      '測'.repeat(4096),
      profile.replace('"version":2', '"version":3'),
      profile.replace('"st":100,"dx":100', '"st":101,"dx":100'),
      profile.replace(
        /"st":100,"dx":100,"iq":100,"ht":100/u,
        '"st":400,"dx":0,"iq":0,"ht":0'
      )
    ]) {
      expect(restored.importProfile(broken)).toBe(false);
      expect(restored.exportProfile()).toBe(profile);
    }
  } finally {
    first.dispose();
    restored.dispose();
  }
});

describe('player attributes (spec: docs/specs/game/player-attributes.md#avatar-screen)', () => {
  test('attributes() starts at 100 each, ignores the bot and refuses leaving with points unplaced', async () => {
    const loaded = await loadClassicMenuWasm(readFileSync(wasmPath));
    if (!('ok' in loaded)) throw loaded;
    const menu = loaded.createMenu();
    try {
      expect(menu.attributes()).toEqual({ dx: 100, ht: 100, iq: 100, st: 100 });
      expect(menu.snapshot().avatar.xpRemaining).toBe(0);
      menu.dispatch(MenuAction.OpenAvatar);
      for (const bot of loaded.catalog.filter((item) => item.category === 2)) {
        menu.dispatch(MenuAction.AvatarSelectBot, bot.id);
        expect(menu.attributes()).toEqual({
          dx: 100,
          ht: 100,
          iq: 100,
          st: 100
        });
      }
      expect(menu.dispatch(MenuAction.AvatarChangeAttr, 2, 0)).toBe(
        ActionStatus.Ok
      );
      expect(menu.attributes().iq).toBe(99);
      expect(menu.dispatch(MenuAction.Back)).toBe(ActionStatus.UnplacedPoints);
      expect(menu.snapshot().screen).toBe(MenuScreen.Avatar);
      expect(menu.dispatch(MenuAction.AvatarChangeAttr, 0, 1)).toBe(
        ActionStatus.Ok
      );
      const { dx, ht, iq, st } = menu.attributes();
      expect(dx + ht + iq + st).toBe(400);
      expect(menu.dispatch(MenuAction.Back)).toBe(ActionStatus.Ok);
    } finally {
      menu.dispose();
    }
  });

  test('a version 1 save keeps its bot and resets attributes to the default', async () => {
    const loaded = await loadClassicMenuWasm(readFileSync(wasmPath));
    if (!('ok' in loaded)) throw loaded;
    const first = loaded.createMenu();
    const restored = loaded.createMenu();
    try {
      first.dispatch(MenuAction.OpenAvatar);
      first.dispatch(MenuAction.AvatarSelectBot, 18);
      const legacy = first
        .exportProfile()
        .replace('"version":2', '"version":1')
        .replace(/"attributes":\{[^}]*\},/u, '"xp":120,"bonuses":[5,0,0,0],');
      expect(restored.importProfile(legacy)).toBe(true);
      expect(restored.snapshot().avatar.selectedBotId).toBe(18);
      expect(restored.attributes()).toEqual({
        dx: 100,
        ht: 100,
        iq: 100,
        st: 100
      });
    } finally {
      first.dispose();
      restored.dispose();
    }
  });
});
