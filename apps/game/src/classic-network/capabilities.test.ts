import { expect, test } from 'bun:test';

import content from '../../../../packages/game-schema/fixtures/content.mvp.json';
import { capabilitiesOf, checkRoomKit } from './capabilities.ts';

const registries = capabilitiesOf(content);

test('a real G1 kit with a shield drone passes the Ready check of a G1 channel', () => {
  expect(() => {
    checkRoomKit(
      registries,
      {
        attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
        botDef: 'Bot02Shape',
        items: ['AssaultRifle', 'SingleCannon', 'ShieldDrone'],
        team: 1
      },
      1
    );
  }).not.toThrow();
});

test('drones are loadout items of their own generation, not weapons', () => {
  expect(content.weapons).not.toHaveProperty('RepairDrone');
  expect(registries.items.get('RepairDrone')).toBe(1);
  expect(registries.items.get('ShieldDroneG2')).toBe(2);
  expect(() => {
    checkRoomKit(
      registries,
      {
        attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
        botDef: 'Bot02Shape',
        items: ['RepairDroneG2'],
        team: 1
      },
      1
    );
  }).toThrow('RepairDroneG2 belongs to another bot generation');
});

test('an unknown class is refused before Ready', () => {
  expect(() => {
    checkRoomKit(
      registries,
      {
        attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
        botDef: 'Bot02Shape',
        items: ['NotAnItem'],
        team: 1
      },
      1
    );
  }).toThrow('NotAnItem is unavailable in this match build');
});

test('a pack without drones keeps its weapons', () => {
  const older = { bots: content.bots, weapons: content.weapons };
  expect(capabilitiesOf(older).items.get('SingleCannon')).toBe(1);
  expect(capabilitiesOf(older).items.has('ShieldDrone')).toBe(false);
});
