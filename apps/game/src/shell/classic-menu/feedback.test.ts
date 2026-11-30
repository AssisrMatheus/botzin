// spec: docs/specs/ui/classic-menu.md#control-layout
import {
  ActionStatus,
  loadClassicMenuWasm,
  MenuAction,
  RoomLevel
} from '@botzin/classic-menu/classic-menu-wasm';
import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import type { MenuData } from './model.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import {
  actionStatusMessage,
  levelRestrictedMessage,
  menuErrorMessage
} from './feedback.ts';

const NON_OK_STATUSES = [
  ActionStatus.InvalidTransition,
  ActionStatus.InvalidArg,
  ActionStatus.InvalidItem,
  ActionStatus.AlreadyOwned,
  ActionStatus.NotOwned,
  ActionStatus.CannotSell,
  ActionStatus.InsufficientCredits,
  ActionStatus.InsufficientGold,
  ActionStatus.WrongGeneration,
  ActionStatus.LockedWhileReady,
  ActionStatus.InvalidLoadout,
  ActionStatus.NotAdmin,
  ActionStatus.CannotStart,
  ActionStatus.RoomNameTooShort,
  ActionStatus.LevelRestricted,
  ActionStatus.NeedsG2Bot,
  ActionStatus.StatAtBound,
  ActionStatus.NoXpRemaining,
  ActionStatus.UnplacedPoints
] as const;

const NETWORK_ERRORS = [
  'Admission refused',
  'Both players must be ready',
  'Choose opposing teams',
  'Directory requires a secure same-origin endpoint',
  'Directory unavailable',
  'Empty request',
  'Invalid directory request',
  'Invalid directory response',
  'Invalid request',
  'Join a room first',
  'Leave current room first',
  'Membership expired',
  'MessagePack POST required',
  'Missing match peer',
  'Missing room seat',
  'Missing room settings',
  'No such CPU',
  'Only the room host can change the CPUs',
  'Only the room host can remove the other waiting player',
  'Origin refused',
  'Request too large',
  'Room expired',
  'Room settings changed. Review them before readying',
  'Room unavailable'
] as const;

/** Loads the compiled classic-menu WASM module and constructs a minimal MenuData fixture. */
const loadFixture = async (lang: 'br' | 'en'): Promise<MenuData> => {
  const module = await loadClassicMenuWasm(
    readFileSync(
      new URL(
        '../../../../../packages/classic-menu/dist/botzin_classic_menu.wasm',
        import.meta.url
      )
    )
  );
  if (!('ok' in module)) throw module;
  return {
    artRoot: `/__dev/menu-art/${lang}`,
    layouts: {},
    module,
    text: {
      creditslist: [],
      helplist: [],
      items: {
        assaultpistol:
          lang === 'br' ? 'G2 PISTOLA DE ASSALTO' : 'G2 ASSAULT PISTOL',
        repairdrone: lang === 'br' ? 'DRONE DE REPARO' : 'REPAIR DRONE'
      }
    }
  };
};

afterEach(() => {
  void setLocale('en', { reload: false });
});

describe('classic-menu localized error feedback', () => {
  test('maps every non-Ok ActionStatus to distinct EN and PT-BR feedback without numeric codes', () => {
    void setLocale('en', { reload: false });
    expect(actionStatusMessage(ActionStatus.Ok)).toBe('');

    const enFallback = m.menu_error({}, { locale: 'en' });
    const ptFallback = m.menu_error({}, { locale: 'pt-BR' });

    for (const status of NON_OK_STATUSES) {
      void setLocale('en', { reload: false });
      const en = actionStatusMessage(status);

      void setLocale('pt-BR', { reload: false });
      const pt = actionStatusMessage(status);

      expect(en).not.toBe('');
      expect(pt).not.toBe('');
      expect(en).not.toBe(enFallback);
      expect(pt).not.toBe(ptFallback);
      expect(pt).not.toBe(en);
      expect(en).not.toContain(`(${String(status)})`);
      expect(pt).not.toContain(`(${String(status)})`);
    }

    // Unknown runtime status falls back safely to the localized generic message.
    const unknownStatus = 999 as ActionStatus;
    void setLocale('en', { reload: false });
    expect(actionStatusMessage(unknownStatus)).toBe(enFallback);
    void setLocale('pt-BR', { reload: false });
    expect(actionStatusMessage(unknownStatus)).toBe(ptFallback);
  });

  test('maps concrete WASM ActionStatus failures to localized EN and PT-BR text', async () => {
    const enData = await loadFixture('en');
    const menu = enData.module.createMenu();
    try {
      /** Verifies a non-Ok ActionStatus produces distinct localized EN and PT-BR feedback. */
      const expectLocalized = (status: ActionStatus) => {
        expect(status).not.toBe(ActionStatus.Ok);
        void setLocale('en', { reload: false });
        const en = actionStatusMessage(status);
        void setLocale('pt-BR', { reload: false });
        const pt = actionStatusMessage(status);
        expect(en).not.toBe(m.menu_error({}, { locale: 'en' }));
        expect(pt).not.toBe(m.menu_error({}, { locale: 'pt-BR' }));
        expect(pt).not.toBe(en);
      };

      // Avatar: AlreadyOwned, CannotSell, WrongGeneration, NoXpRemaining.
      expect(menu.dispatch(MenuAction.OpenAvatar)).toBe(ActionStatus.Ok);
      expectLocalized(menu.dispatch(MenuAction.ShopBuyItem, 1));
      expectLocalized(menu.dispatch(MenuAction.ShopSellItem, 1));
      expectLocalized(menu.dispatch(MenuAction.AvatarToggleEquip, 32));
      expectLocalized(menu.dispatch(MenuAction.AvatarChangeAttr, 0, 1));
      // UnplacedPoints: freeing a point blocks leaving until it is placed again.
      expect(menu.dispatch(MenuAction.AvatarChangeAttr, 0, 0)).toBe(
        ActionStatus.Ok
      );
      expectLocalized(menu.dispatch(MenuAction.Back));
      expect(menu.dispatch(MenuAction.AvatarChangeAttr, 0, 1)).toBe(
        ActionStatus.Ok
      );
      expect(menu.dispatch(MenuAction.Back)).toBe(ActionStatus.Ok);

      // ServerList + CreateGame + GameLobby: RoomNameTooShort, LockedWhileReady, CannotStart.
      expect(menu.dispatch(MenuAction.OpenServerList, RoomLevel.Rookie)).toBe(
        ActionStatus.Ok
      );
      expect(menu.dispatch(MenuAction.OpenCreateGame)).toBe(ActionStatus.Ok);
      expectLocalized(menu.dispatch(MenuAction.HostGame, 1));
      expect(menu.dispatch(MenuAction.HostGame, 4)).toBe(ActionStatus.Ok);
      expect(menu.dispatch(MenuAction.LobbyToggleReady)).toBe(ActionStatus.Ok);
      expectLocalized(menu.dispatch(MenuAction.LobbyChangeTeam));
      expect(menu.dispatch(MenuAction.LobbyToggleReady)).toBe(ActionStatus.Ok);
      expectLocalized(menu.dispatch(MenuAction.LobbyStartMission));
    } finally {
      menu.dispose();
    }
  });

  test('maps every directory, admission, and readiness error to distinct EN and PT-BR feedback', () => {
    const enFallback = m.menu_error({}, { locale: 'en' });
    const ptFallback = m.menu_error({}, { locale: 'pt-BR' });

    for (const raw of NETWORK_ERRORS) {
      const error = new Error(raw);

      void setLocale('en', { reload: false });
      const en = menuErrorMessage(error);

      void setLocale('pt-BR', { reload: false });
      const pt = menuErrorMessage(error);

      expect(en).not.toBe(raw);
      expect(pt).not.toBe(raw);
      expect(en).not.toBe(enFallback);
      expect(pt).not.toBe(ptFallback);
      expect(pt).not.toBe(en);
    }
  });

  test('localizes dynamic capability and map content errors with and without MenuData', async () => {
    const enData = await loadFixture('en');
    const brData = await loadFixture('br');

    const mapError = new Error('Cannot read match content for world_1');
    void setLocale('en', { reload: false });
    expect(menuErrorMessage(mapError)).toContain('world_1');
    expect(menuErrorMessage(mapError, enData)).toContain('Brave River');
    void setLocale('pt-BR', { reload: false });
    expect(menuErrorMessage(mapError)).toContain('world_1');
    expect(menuErrorMessage(mapError, brData)).toContain('Rio Bravo');

    const unavailableError = new Error(
      'RepairDrone is unavailable in this match build'
    );
    void setLocale('en', { reload: false });
    expect(menuErrorMessage(unavailableError)).toContain('RepairDrone');
    expect(menuErrorMessage(unavailableError, enData)).toContain(
      'REPAIR DRONE'
    );
    void setLocale('pt-BR', { reload: false });
    expect(menuErrorMessage(unavailableError)).toContain('RepairDrone');
    expect(menuErrorMessage(unavailableError, brData)).toContain(
      'DRONE DE REPARO'
    );

    const genError = new Error(
      'AssaultPistol belongs to another bot generation'
    );
    void setLocale('en', { reload: false });
    expect(menuErrorMessage(genError)).toContain('AssaultPistol');
    expect(menuErrorMessage(genError, enData)).toContain('G2 ASSAULT PISTOL');
    void setLocale('pt-BR', { reload: false });
    expect(menuErrorMessage(genError)).toContain('AssaultPistol');
    expect(menuErrorMessage(genError, brData)).toContain(
      'G2 PISTOLA DE ASSALTO'
    );
  });

  test('never echoes unknown Error messages or non-Error values in either locale', () => {
    for (const value of [
      new Error('raw english failure'),
      new TypeError('Failed to fetch'),
      null,
      'boom'
    ]) {
      void setLocale('en', { reload: false });
      expect(menuErrorMessage(value)).toBe(m.menu_error({}, { locale: 'en' }));

      void setLocale('pt-BR', { reload: false });
      expect(menuErrorMessage(value)).toBe(
        m.menu_error({}, { locale: 'pt-BR' })
      );
    }
  });
});

// spec: ADR 0062 (room gate `room >= level`, script:base/client/ui/mainMenuGui.gui:131-147)
test('a closed public room explains the level, the room limit and the rooms still open', () => {
  void setLocale('en', { reload: false });
  expect(levelRestrictedMessage(2, 1) as string).toBe(
    'Your player level is 2. The Novice room is open to players up to level 1, so veterans cannot farm newer players. You can play in: Advanced, Pro.'
  );
  expect(levelRestrictedMessage(3, 2)).toContain('You can play in: Pro.');
  expect(levelRestrictedMessage(0, 1)).toBe(m.menu_error_level_restricted());
  expect(levelRestrictedMessage(2, 888)).toBe(m.menu_error_level_restricted());
});
