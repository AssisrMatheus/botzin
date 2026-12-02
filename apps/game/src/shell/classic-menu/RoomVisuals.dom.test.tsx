// spec: docs/specs/ui/classic-menu.md#control-layout
import {
  loadClassicMenuWasm,
  MenuAction
} from '@botzin/classic-menu/classic-menu-wasm';
import { flush, render, screen, setupUser } from '@botzin/ui-testing/render';
import { afterEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createSignal } from 'solid-js';

import type {
  RoomListing,
  RoomSnapshot
} from '../../classic-network/client.ts';
import type { MenuControl } from './layout.ts';
import type { MenuData } from './model.ts';

import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import {
  itemName,
  menuValue,
  missionDescription,
  missionName,
  settingsOf,
  syncLobbySettings
} from './menu-values.ts';
import {
  CreateRoomSandboxToggle,
  missionBannerUrl,
  renderRoomVisual,
  RoomModeFlag
} from './RoomVisuals.tsx';
import { ServerCard } from './ServerCard.tsx';

afterEach(() => {
  void setLocale('en', { reload: false });
});

/** Minimal declared control passed through the room visual bindings. */
const control = (name: string, type = 'GuiControl'): MenuControl => ({
  fields: {},
  height: 42,
  id: name,
  left: 0,
  line: 1,
  name,
  parent: null,
  top: 0,
  type,
  visible: true,
  width: 163
});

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
    text: { creditslist: [], helplist: [], items: {} }
  };
};

test('menu-values resolves localized mission names, tooltips, bot names, and lobby numbers', async () => {
  const en = await loadFixture('en');
  const br = await loadFixture('br');
  const menu = en.module.createMenu();
  try {
    const snap = menu.snapshot();
    expect(menuValue(control('PlayerPoints'), snap, en, null, 'Host', 47)).toBe(
      '47'
    );
    const progress = { credits: 20_300, xpPoints: 2 };
    expect(
      menuValue(control('PlayerNick'), snap, en, null, 'Host', 20_300, progress)
    ).toBe('Host · 2 XP');
    expect(
      menuValue(
        control('PlayerCredits'),
        snap,
        en,
        null,
        'Host',
        20_300,
        progress
      )
    ).toBe(`20300/${String(snap.avatar.gold)}`);
    expect(missionName(en, 'world_1')).toBe('Brave River');
    expect(missionName(br, 'world_1')).toBe('Rio Bravo');
    expect(missionName(en, 'Islands')).toBe('Archipelago');
    expect(missionName(br, 'Islands')).toBe('Arquipélago');
    expect(missionDescription(en, 'world_5')).toBe(
      'No biological life form can survive in this world.'
    );
    expect(missionDescription(br, 'world_5')).toBe(
      'Nenhuma forma de vida biológica pode habitar este mundo.'
    );
    expect(itemName(en, 'Bot01Shape')).toBe('G1 BABYBOY');
    expect(
      menuValue(control('GameLobbyMissionName'), snap, en, null, 'Host')
    ).toBe('Brave River');
    expect(
      menuValue(control('GameLobbyMissionName'), snap, br, null, 'Host')
    ).toBe('Rio Bravo');
    expect(menuValue(control('GameLobbyBotName'), snap, en, null, 'Host')).toBe(
      'G1 BABYBOY'
    );
    expect(
      menuValue(control('GameLobbyBotzNumber'), snap, en, null, 'Host')
    ).toBe('X1');
    expect(
      menuValue(control('GameLobbyTurnTime'), snap, en, null, 'Host')
    ).toBe('15');
    expect(missionBannerUrl('/__dev/menu-art/en', 'world_1')).toBe(
      '/__dev/menu-missions/world_1.png'
    );
  } finally {
    menu.dispose();
  }
});

test('renderRoomVisual renders mission banner, team roster cards with ready badge, and bot preview', async () => {
  const data = await loadFixture('en');
  const menu = data.module.createMenu();
  const snapshot = menu.snapshot();
  /** Supplies the fixed menu snapshot for this room fixture. */
  const state = () => snapshot;
  const [room, setRoom] = createSignal<null | RoomSnapshot>({
    cpus: [],
    host: true,
    id: 'room-1',
    matchUrl: null,
    messages: [],
    mode: 'normal',
    name: 'BOTZIN SERVER',
    phase: 'room',
    players: [
      {
        attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
        botDef: 'Bot01Shape',
        items: ['AssaultRifle'],
        nickname: 'tester',
        ready: false,
        team: 1
      },
      {
        attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
        botDef: 'Bot02Shape',
        items: ['AssaultRifle'],
        nickname: 'guest',
        ready: true,
        team: 2
      }
    ],
    settings: {
      bots: 1,
      channel: 1,
      map: 'world_1',
      turnSeconds: 15,
      wind: true
    },
    slot: 0
  });
  const props = { data, room, state };
  const view = render(() => (
    <div>
      {renderRoomVisual(control('GameLobbyMissionPic', 'GuiBitmapCtrl'), props)}
      {renderRoomVisual(control('GameLobbyTeam0Group'), props)}
      {renderRoomVisual(control('GameLobbyTeam1Group'), props)}
      {renderRoomVisual(control('GameLobbyObjView', 'GuiObjectView'), props)}
      {renderRoomVisual(control('ObjView', 'GuiObjectView'), props)}
    </div>
  ));
  try {
    expect(renderRoomVisual(control('OtherControl'), props)).toBeUndefined();

    const mission = view.container.querySelector<HTMLImageElement>(
      'img.classic-room-mission'
    );
    expect(mission?.getAttribute('src')).toBe(
      '/__dev/menu-missions/world_1.png'
    );
    expect(mission?.getAttribute('alt')).toBe('Brave River');
    expect(mission?.getAttribute('title')).toBe(
      'Marksmanship is essential here'
    );

    const players = view.container.querySelectorAll('.classic-room-player');
    expect(players.length).toBe(2);
    expect(
      players[0]?.querySelector('.classic-room-player-bg')?.getAttribute('src')
    ).toBe('/__dev/menu-art/en/lobby/tv01_n.png');
    expect(players[0]?.querySelector('.classic-room-name')?.textContent).toBe(
      '@ tester'
    );
    expect(players[0]?.querySelector('.classic-room-ready')).toBeNull();
    expect(
      players[1]?.querySelector('.classic-room-player-bg')?.getAttribute('src')
    ).toBe('/__dev/menu-art/en/lobby/tb01_n.png');
    expect(players[1]?.querySelector('.classic-room-name')?.textContent).toBe(
      'guest'
    );
    expect(
      players[1]?.querySelector('.classic-room-ready')?.getAttribute('src')
    ).toBe('/__dev/menu-art/en/lobby/ready.png');

    const bot = view.container.querySelector<HTMLImageElement>(
      'img.classic-room-bot-image'
    );
    expect(bot?.getAttribute('src')).toBe(
      '/__dev/menu-art/en/inventory/17_big.png'
    );
    expect(bot?.getAttribute('alt')).toBe('G1 BABYBOY');
    const previews = view.container.querySelectorAll<HTMLCanvasElement>(
      '.classic-room-bot-canvas'
    );
    expect(previews.length).toBe(2);
    expect([...previews].map((canvas) => canvas.style.visibility)).toEqual([
      'hidden',
      'hidden'
    ]);

    setRoom((previous) =>
      previous
        ? {
            ...previous,
            players: previous.players.map((p, i) =>
              i === 0 ? { ...p, ready: true } : p
            )
          }
        : previous
    );
    flush();
    expect(
      view.container
        .querySelectorAll('.classic-room-player')[0]
        ?.querySelector('.classic-room-ready')
        ?.getAttribute('src')
    ).toBe('/__dev/menu-art/en/lobby/ready.png');
  } finally {
    view.unmount();
    menu.dispose();
  }
});

// spec: docs/specs/game/cpu-players.md#room-screen
test('the host sees CPU rows and an Add CPU card under every team with a free slot; guests see rows only', async () => {
  const data = await loadFixture('en');
  const menu = data.module.createMenu();
  const snapshot = menu.snapshot();
  /** Supplies the fixed menu snapshot for this room fixture. */
  const state = () => snapshot;
  /** One waiting player on `team`. */
  const seat = (nickname: string, team: number) => ({
    attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
    botDef: 'Bot01Shape',
    items: ['AssaultRifle'],
    nickname,
    ready: false,
    team
  });
  const base: RoomSnapshot = {
    cpus: [
      { difficulty: 'pro', team: 2 },
      { difficulty: 'pro', team: 2 },
      { difficulty: 'novice', team: 1 }
    ],
    host: true,
    id: 'room-1',
    matchUrl: null,
    messages: [],
    mode: 'normal',
    name: 'BOTZIN SERVER',
    phase: 'room',
    players: [{ ...seat('tester', 1), patent: 7, rank: 3 }, seat('guest', 2)],
    settings: {
      bots: 1,
      channel: 1,
      map: 'world_1',
      turnSeconds: 15,
      wind: true
    },
    slot: 0
  };
  const added: [number, string][] = [];
  const removed: number[] = [];
  const cpu = {
    /** Records an add. */
    add: (team: 1 | 2, difficulty: string) => {
      added.push([team, difficulty]);
    },
    /** Records a removal. */
    remove: (index: number) => {
      removed.push(index);
    }
  };
  const [room, setRoom] = createSignal<null | RoomSnapshot>(base);
  const props = { cpu, data, room, state };
  const view = render(() => (
    <div>
      {renderRoomVisual(control('GameLobbyTeam0Group'), props)}
      {renderRoomVisual(control('GameLobbyTeam1Group'), props)}
    </div>
  ));
  try {
    const names = [
      ...view.container.querySelectorAll('.classic-room-name')
    ].map((name) => name.textContent);
    expect(names).toEqual([
      '@ tester',
      'CPU 3 (Novice)',
      'guest',
      'CPU 1 (Pro)',
      'CPU 2 (Pro)'
    ]);
    expect(
      view.container.querySelectorAll('.classic-room-add-cpu')
    ).toHaveLength(2);
    // spec: ADR 0062 (a seat's patente from its ticket, a guest level_01; CPU badges Novice level_01, Pro level_09)
    const badges = [
      ...view.container.querySelectorAll<HTMLImageElement>(
        '.classic-room-player img[src*="/lobby/level_0"]'
      )
    ].map((img) => img.getAttribute('src')?.replace(/^.*\/lobby\//, ''));
    expect(badges).toEqual([
      'level_07.png',
      'level_01.png',
      'level_01.png',
      'level_09.png',
      'level_09.png'
    ]);
    expect(
      [...view.container.querySelectorAll('.classic-room-ranking')].map(
        (cell) => cell.textContent
      )
    ).toEqual(['3', '', '0', '', '']);
    const user = setupUser();
    const removes =
      view.container.querySelectorAll<HTMLButtonElement>('[data-remove-cpu]');
    expect(removes).toHaveLength(3);
    removes[2]?.click();
    expect(removed).toEqual([1]);
    const cards = screen.getAllByRole('button', { name: 'Add CPU' });
    expect(cards).toHaveLength(2);
    await user.click(cards.at(1) ?? document.body);
    await user.click(screen.getByRole('menuitem', { name: 'Advanced' }));
    flush();
    expect(added).toEqual([[2, 'advanced']]);

    // A full team has no card; a guest has none and no remove control.
    setRoom({
      ...base,
      cpus: [
        { difficulty: 'pro', team: 2 },
        { difficulty: 'pro', team: 2 },
        { difficulty: 'pro', team: 2 },
        { difficulty: 'pro', team: 2 }
      ]
    });
    flush();
    expect(
      view.container.querySelectorAll('.classic-room-add-cpu')
    ).toHaveLength(1);
    setRoom({ ...base, host: false });
    flush();
    expect(view.container.querySelector('.classic-room-add-cpu')).toBeNull();
    expect(view.container.querySelector('[data-remove-cpu]')).toBeNull();
    expect(
      view.container.querySelectorAll('.classic-room-player')
    ).toHaveLength(5);
  } finally {
    view.unmount();
    menu.dispose();
  }
});

test('sandbox creation toggle, listing card flag and lobby badge render localized EN and PT-BR controls', async () => {
  const en = await loadFixture('en');
  const br = await loadFixture('br');
  const baseListing: RoomListing = {
    channel: 1,
    count: 1,
    id: 'room-sandbox',
    locked: false,
    mode: 'normal',
    name: 'Test Room',
    settings: {
      bots: 1,
      channel: 1,
      map: 'world_1',
      turnSeconds: 15,
      wind: true
    }
  };

  for (const [locale, data, expectedModeLabel] of [
    ['en', en, 'Sandbox mode'],
    ['pt-BR', br, 'Modo sandbox']
  ] as const) {
    void setLocale(locale, { reload: false });
    const [checked, setChecked] = createSignal(false);
    let latestChecked = false;
    const view = render(() => (
      <div>
        <div data-testid="toggle">
          <CreateRoomSandboxToggle
            checked={checked()}
            disabled={false}
            onChange={(value) => {
              latestChecked = value;
              setChecked(value);
            }}
          />
        </div>
        <div data-testid="normal-card">
          <ServerCard data={data} listing={baseListing} />
        </div>
        <div data-testid="sandbox-card">
          <ServerCard
            data={data}
            listing={{ ...baseListing, mode: 'sandbox' }}
          />
        </div>
        <div data-testid="normal-lobby">
          <RoomModeFlag mode="normal" />
        </div>
        <div data-testid="sandbox-lobby">
          <RoomModeFlag mode="sandbox" />
        </div>
      </div>
    ));
    try {
      const input = view.container.querySelector<HTMLElement>(
        '[data-testid="toggle"] [role="checkbox"]'
      );
      expect(input?.closest('label')?.textContent).toBe(expectedModeLabel);
      expect(input?.getAttribute('aria-checked')).toBe('false');
      expect(
        view.container.querySelector('[data-testid="toggle"] img')
      ).toBeNull();

      if (!input) throw new Error('Missing sandbox checkbox');
      input.click();
      flush();
      expect(latestChecked).toBe(true);
      expect(input.getAttribute('aria-checked')).toBe('true');

      expect(
        view.container.querySelector(
          '[data-testid="normal-card"] [data-room-mode="sandbox"]'
        )
      ).toBeNull();
      const cardFlag = view.container.querySelector(
        '[data-testid="sandbox-card"] span[data-room-mode="sandbox"]'
      );
      expect(cardFlag?.textContent).toBe('Sandbox');
      expect(cardFlag?.getAttribute('title')).toBe(expectedModeLabel);
      expect(cardFlag?.getAttribute('aria-label')).toBe(expectedModeLabel);

      expect(
        view.container.querySelector(
          '[data-testid="normal-lobby"] [data-room-mode="sandbox"]'
        )
      ).toBeNull();
      const lobbyFlag = view.container.querySelector(
        '[data-testid="sandbox-lobby"] [data-room-mode="sandbox"]'
      );
      expect(lobbyFlag?.textContent).toBe(expectedModeLabel);
      expect(lobbyFlag?.getAttribute('role')).toBe('status');
    } finally {
      view.unmount();
    }
  }
});

test('a promoted host edits existing directory settings rather than local defaults', async () => {
  const data = await loadFixture('en');
  const menu = data.module.createMenu();
  try {
    menu.dispatch(MenuAction.OpenServerList, 1, 0);
    menu.dispatch(MenuAction.HostGame, 4, 0);
    const initial = {
      bots: 2,
      channel: 1,
      map: 'iceland',
      turnSeconds: 21,
      wind: false
    } as const;
    expect(syncLobbySettings(menu, data, initial)).toBe(true);
    expect(settingsOf(menu.snapshot(), data)).toEqual(initial);
    menu.dispatch(MenuAction.LobbyToggleWind, 0, 0);
    expect(settingsOf(menu.snapshot(), data)).toEqual({
      ...initial,
      wind: true
    });
  } finally {
    menu.dispose();
  }
});
