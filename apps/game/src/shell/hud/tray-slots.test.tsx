// T-213: the Classic HUD draws one slot per tray (`script:base/client/playGui.cs:53-96`).
import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { MatchHud } from '../game-bus.ts';

import { PureClassicHud } from './PureClassicHud.tsx';
import { TRAY_SLOT_WIDTH, trayBitmap, traySlots } from './tray-slots.ts';

/** Tray entries from `[item, mounted, ammo]` triples. */
const tray = (...entries: readonly [string, boolean, number][]) =>
  entries.map(([item, mounted, ammo]) => ({ ammo, item, mounted }));

test('a tray list of N entries is N slots at x = 1 + i * 34', () => {
  const slots = traySlots(
    tray(['AssaultRifle', false, 100], ['SingleCannon', true, 4]),
    true
  );

  expect(TRAY_SLOT_WIDTH).toBe(34);
  expect(slots.map((slot) => slot.left)).toEqual([1, 35]);
  expect(slots.map((slot) => slot.ammoText)).toEqual(['100', '4']);
});

test('the mounted tray is drawn pressed (_d), every other one normal (_n), from the lowercased class name', () => {
  const slots = traySlots(
    tray(['AssaultRifle', false, 100], ['SingleCannon', true, 4]),
    true
  );

  expect(slots.map((slot) => slot.bitmap)).toEqual([
    'weapons/assaultrifle_n.png',
    'weapons/singlecannon_d.png'
  ]);
  expect(slots.map((slot) => slot.mounted)).toEqual([false, true]);
  expect(trayBitmap('LightDualCannon', false)).toBe(
    'weapons/lightdualcannon_n.png'
  );
});

test('the label is i + 1 for i < 9 and 0 after', () => {
  const many = Array.from({ length: 11 }, (_, index) => ({
    ammo: 1,
    item: 'SingleCannon',
    mounted: index === 0
  }));
  const labels = traySlots(many, true).map((slot) => slot.label);

  expect(labels).toEqual([
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
    '9',
    '0',
    '0'
  ]);
});

test('no slot while the tray is hidden or empty', () => {
  const list = tray(['SingleCannon', true, 5]);

  expect(traySlots(list, false)).toEqual([]);
  expect(traySlots(list, true)).toHaveLength(1);
  expect(traySlots([], true)).toEqual([]);
  expect(traySlots(undefined, true)).toEqual([]);
});

test('a tray list that did not change is laid out once', () => {
  const list = tray(['SingleCannon', true, 5]);

  expect(traySlots(list, true)).toBe(traySlots(list, true));
});

/** A match HUD that controls the bot (the `active` phase, local play) with `list` as its tray. */
const match = (list: ReturnType<typeof tray>) =>
  ({
    ammo: 4,
    clients: [],
    clockRemainingMs: 10_000,
    health: [],
    lastEvent: null,
    phase: 'active',
    pitch: 0,
    playerList: false,
    power: 0,
    roundNum: 1,
    simMs: 0,
    teamScores: [0, 0],
    tick: 0,
    tray: list,
    turnClient: 0,
    turnNum: 1,
    weapon: 'SingleCannon',
    windDirection: [0, 0, 0],
    windSpeed: 0,
    yaw: 0
  }) satisfies MatchHud;

test('the Classic HUD markup holds one slot per tray, the mounted one keeps its test ids', () => {
  const html = renderToStaticMarkup(
    <PureClassicHud
      match={match(
        tray(['AssaultRifle', false, 100], ['SingleCannon', true, 4])
      )}
      stage={{ height: 600, width: 800 }}
    />
  );

  expect(html.match(/class="classic-slot"/g)).toHaveLength(2);
  expect(html.match(/data-testid="hud-weapon"/g)).toHaveLength(1);
  expect(html.match(/data-testid="hud-slot"/g)).toHaveLength(1);
  expect(html.match(/data-testid="hud-ammo-count"/g)).toHaveLength(1);
  expect(html).toContain('data-testid="hud-tray-0"');
});

test('the Classic HUD draws no slot while the client does not control the bot', () => {
  const hidden = {
    ...match(tray(['SingleCannon', true, 5])),
    phase: 'flying'
  } as const;
  const html = renderToStaticMarkup(
    <PureClassicHud match={hidden} stage={{ height: 600, width: 800 }} />
  );

  expect(html).not.toContain('classic-slot');
});
