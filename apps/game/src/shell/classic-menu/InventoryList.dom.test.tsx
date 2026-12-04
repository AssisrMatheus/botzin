// spec: docs/specs/ui/classic-menu.md#control-layout
import { loadClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';
import { flush, render } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createSignal, untrack } from 'solid-js';

import type { MenuText } from './model.ts';

import { InventoryList, type MenuItem } from './InventoryList.tsx';

/** Minimal item fixture spanning G1/G2 weapons, engineering, and a bot. */
const FIXTURE_ITEMS: readonly MenuItem[] = [
  {
    category: 1,
    className: 'AssaultRifle',
    credits: 0,
    dx: 0,
    generation: 1,
    gold: 0,
    ht: 0,
    id: 1,
    iq: 0,
    payload: 1,
    st: 30
  },
  {
    category: 4,
    className: 'TeleportGun',
    credits: 0,
    dx: 0,
    generation: 1,
    gold: 0,
    ht: 0,
    id: 11,
    iq: 0,
    payload: 2,
    st: 0
  },
  {
    category: 2,
    className: 'Bot01Shape',
    credits: 0,
    dx: 100,
    generation: 1,
    gold: 0,
    ht: 100,
    id: 17,
    iq: 100,
    payload: 10,
    st: 100
  },
  {
    category: 1,
    className: 'AssaultPistol',
    credits: 0,
    dx: 0,
    generation: 2,
    gold: 0,
    ht: 0,
    id: 32,
    iq: 0,
    payload: 1,
    st: 40
  },
  {
    category: 2,
    className: 'BotG201Shape',
    credits: 420_000,
    dx: 115,
    generation: 2,
    gold: 0,
    ht: 115,
    id: 42,
    iq: 115,
    payload: 12,
    st: 115
  }
];

/** Display labels used by the component tests. */
const LABELS: Readonly<Record<string, string>> = {
  AssaultPistol: 'G2 ASSAULT PISTOL',
  AssaultRifle: 'G1 ASSAULT RIFLE',
  Bot01Shape: 'G1 BABYBOY',
  BotG201Shape: 'G2 BOT-G201',
  TeleportGun: 'G1 TELEPORT GUN'
};

/** Resolves a fixture item label without depending on external files. */
const labelOf = (item: MenuItem) => LABELS[item.className] ?? item.className;

test('shop mode filters by category, renders BuyItemBtn content, and updates selection', () => {
  const [selectedId, setSelectedId] = createSignal(0);
  const [category, setCategory] = createSignal(1);
  const [artRoot, setArtRoot] = createSignal('/__dev/menu-art/en');
  const view = render(() => (
    <InventoryList
      artRoot={artRoot()}
      category={category()}
      freeShop={false}
      items={FIXTURE_ITEMS}
      label={labelOf}
      mode="shop"
      select={setSelectedId}
      selected={(id) => selectedId() === id}
      shop
    />
  ));
  try {
    const list = view.container.querySelector('.classic-inventory--shop');
    expect(list?.getAttribute('data-inventory-mode')).toBe('shop');

    for (const locale of ['en', 'br']) {
      setArtRoot(`/__dev/menu-art/${locale}`);
      flush();
      expect(list?.getAttribute('style')).toContain(
        `/menu-art/${locale}/avatar/slot01_n.png`
      );
    }
    setArtRoot('/__dev/menu-art/en');
    flush();
    expect(list?.querySelector('.classic-shop-stat-badge')).toBeNull();

    const tiles =
      view.container.querySelectorAll<HTMLButtonElement>('.classic-shop-tile');
    expect(tiles.length).toBe(2);
    expect(tiles[0]?.querySelector('img')?.getAttribute('src')).toBe(
      '/__dev/menu-art/en/inventory/1_big.png'
    );
    expect(tiles[0]?.querySelector('.classic-shop-name')?.textContent).toBe(
      'G1 ASSAULT RIFLE'
    );
    expect(tiles[0]?.querySelector('[data-stat="st"]')?.textContent).toBe('30');
    expect(tiles[0]?.querySelector('[data-field="payload"]')?.textContent).toBe(
      '1'
    );
    expect(tiles[0]?.querySelector('[data-field="price"]')?.textContent).toBe(
      '$0/0'
    );

    tiles[1]?.click();
    flush();
    expect(untrack(selectedId)).toBe(32);
    expect(tiles[1]?.getAttribute('aria-pressed')).toBe('true');

    setCategory(2);
    flush();
    const bots = view.container.querySelectorAll('.classic-shop-tile');
    expect(bots.length).toBe(2);
    expect(bots[1]?.querySelector('[data-field="price"]')?.textContent).toBe(
      '$420000/0'
    );
  } finally {
    view.unmount();
  }
});

test('lobby mode renders vertical rows with equipped strip, 4 stats, and active generation filter', () => {
  const [equipped, setEquipped] = createSignal<readonly number[]>([1]);
  const [gen, setGen] = createSignal(1);
  const [ready, setReady] = createSignal(false);
  /** Toggles one item in the test loadout. */
  const toggle = (id: number) => {
    setEquipped((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };
  const view = render(() => (
    <InventoryList
      activeGeneration={gen()}
      artRoot="/__dev/menu-art/br"
      disabled={() => ready()}
      equipped={(id) => equipped().includes(id)}
      items={FIXTURE_ITEMS}
      label={labelOf}
      mode="lobby"
      select={toggle}
      selected={(id) => equipped().includes(id)}
      shop={false}
    />
  ));
  try {
    expect(
      view.container
        .querySelector('.classic-inventory--lobby')
        ?.getAttribute('data-inventory-mode')
    ).toBe('lobby');

    // Excludes bots (id 17, 42) and G2 weapon (id 32) while active bot is G1.
    const rows = view.container.querySelectorAll<HTMLButtonElement>(
      '.classic-inv-row--lobby'
    );
    expect(rows.length).toBe(2);
    expect(rows[0]?.getAttribute('data-item-id')).toBe('1');
    expect(rows[0]?.getAttribute('data-equipped')).toBe('true');
    expect(
      rows[0]?.querySelector('.classic-inv-strip-label')?.textContent
    ).toBe('ativado');
    expect(rows[0]?.querySelector('img')?.getAttribute('src')).toBe(
      '/__dev/menu-art/br/inventory/1.png'
    );
    expect(rows[0]?.querySelector('.classic-inv-name')?.textContent).toBe(
      'G1 ASSAULT RIFLE'
    );
    expect(
      rows[0]?.querySelector('.classic-inv-type')?.textContent
    ).toBeTruthy();
    expect(
      [...(rows[0]?.querySelectorAll('[data-stat]') ?? [])].map(
        (el) => el.textContent
      )
    ).toEqual(['0', '30', '0', '0']);

    expect(rows[1]?.getAttribute('data-item-id')).toBe('11');
    expect(rows[1]?.getAttribute('data-equipped')).toBe('false');
    expect(rows[1]?.querySelector('.classic-inv-strip-label')).toBeNull();

    rows[1]?.click();
    flush();
    expect(untrack(equipped)).toEqual([1, 11]);
    expect(rows[1]?.getAttribute('data-equipped')).toBe('true');

    setReady(true);
    flush();
    expect(rows[0]?.disabled).toBe(true);

    setReady(false);
    setGen(2);
    flush();
    const g2Rows = view.container.querySelectorAll('.classic-inv-row--lobby');
    expect(g2Rows.length).toBe(1);
    expect(g2Rows[0]?.getAttribute('data-item-id')).toBe('32');
  } finally {
    view.unmount();
  }
});

test('avatar inventory separates selection from equipped state and blocks wrong-gen equip', () => {
  const [selectedId, setSelectedId] = createSignal(0);
  const equippedEvents: number[] = [];
  const view = render(() => (
    <InventoryList
      activeGeneration={1}
      artRoot="/__dev/menu-art/en"
      equip={(id) => {
        equippedEvents.push(id);
      }}
      equipped={(id) => id === 1 || id === 17}
      items={FIXTURE_ITEMS}
      label={labelOf}
      mode="avatar"
      select={setSelectedId}
      selected={(id) => selectedId() === id}
      shop={false}
    />
  ));
  try {
    const rows = view.container.querySelectorAll<HTMLButtonElement>(
      '.classic-inv-row--avatar'
    );
    expect(rows.length).toBe(5);

    const g1Weapon =
      view.container.querySelector<HTMLButtonElement>('[data-item-id="1"]');
    const g2Weapon = view.container.querySelector<HTMLButtonElement>(
      '[data-item-id="32"]'
    );
    const g2Bot = view.container.querySelector<HTMLButtonElement>(
      '[data-item-id="42"]'
    );
    expect(g1Weapon?.getAttribute('data-equipped')).toBe('true');
    expect(g1Weapon?.getAttribute('data-gen-mismatch')).toBe('false');
    expect(g2Weapon?.getAttribute('data-gen-mismatch')).toBe('true');
    // Bots of another generation remain equippable so the user can switch generations.
    expect(g2Bot?.getAttribute('data-gen-mismatch')).toBe('false');

    g2Weapon?.click();
    flush();
    expect(untrack(selectedId)).toBe(32);

    g2Weapon?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    g1Weapon?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    g2Bot?.click();
    expect(equippedEvents).toEqual([1, 42]);
  } finally {
    view.unmount();
  }
});

const MENU_TEXT_EN = resolve(
  import.meta.dir,
  '../../../../../work/converted/client/ui/menu-text-en.json'
);
const MENU_TEXT_BR = resolve(
  import.meta.dir,
  '../../../../../work/converted/client/ui/menu-text-br.json'
);

test.skipIf(!existsSync(MENU_TEXT_EN) || !existsSync(MENU_TEXT_BR))(
  'menu-text-en and menu-text-br cover every catalog item including G2 Portuguese equivalents',
  async () => {
    const wasm = await loadClassicMenuWasm(
      readFileSync(
        new URL(
          '../../../../../packages/classic-menu/dist/botzin_classic_menu.wasm',
          import.meta.url
        )
      )
    );
    if (!('ok' in wasm)) throw wasm;
    const en = JSON.parse(readFileSync(MENU_TEXT_EN, 'utf8')) as MenuText;
    const br = JSON.parse(readFileSync(MENU_TEXT_BR, 'utf8')) as MenuText;

    for (const item of wasm.catalog) {
      const key = item.className.toLowerCase();
      expect(en.items[key]).toBeTruthy();
      expect(br.items[key]).toBeTruthy();
    }
    expect(br.items.assaultpistol).toBe('G2 PISTOLA DE ASSALTO');
    expect(br.items.repairdroneg2).toBe('G2 DRONE DE REPARO');
    expect(br.items.bot11shape).toBe('G1 SMARTY-F');
    expect(br.items.botg201shape).toBe('G2 BOT-G201');
  }
);
