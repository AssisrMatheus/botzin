// INV-LEVERS-001. Exercise the shipped r187 Inspector controls and their owning Parameters tab.
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { expect, test } from 'bun:test';
import { Parameters } from 'three/addons/inspector/tabs/Parameters.js';

import { createSandboxControls } from './sandbox-controls.ts';

test('preserves surviving target IDs, refreshes team choices and disposes every sandbox group', async () => {
  const frame = (await Bun.file(
    new URL(
      '../../../../packages/game-schema/fixtures/snapshot.mvp.json',
      import.meta.url
    )
  ).json()) as RenderSnapshot;
  let live = frame;
  const tab = new Parameters('Parameters');
  const rows: HTMLElement[] = [];
  const sent: unknown[] = [];
  const result = createSandboxControls({
    content: { fieldItems: { defs: { CareKit: {} } } },
    inspector: {
      /** Stores the real Parameters row for DOM assertions. */
      createParameters: (name) => {
        const row = tab.createGroup(name);
        rows.push(row.paramList.domElement);
        return row;
      }
    },
    refreshMs: 0,
    /** Records the action selected on the real Inspector. */
    simDebug: (json) => {
      sent.push(JSON.parse(json));
      return undefined;
    },
    /** Reads the changing match snapshot. */
    snapshot: () => live
  });
  const roster = rows[0];
  const supplies = rows[1];
  const turns = rows[2];
  if (!roster || !supplies || !turns)
    throw new Error('Missing a sandbox group');
  const [team, , victim] = roster.querySelectorAll('select');
  const target = supplies.querySelector('select');
  if (!team || !victim || !target)
    throw new Error('Missing a sandbox target selector');
  expect(turns.textContent).toContain('Resume rotation');
  const spawn = [...supplies.querySelectorAll('button')].find(
    (button) => button.textContent === 'Spawn care package'
  );
  if (!spawn) throw new Error('Missing care package action');
  spawn.click();
  const bot = frame.entities[0];
  if (!bot) throw new Error('Missing fixture bot');
  expect(sent).toEqual([
    {
      item: 'CareKit',
      kind: 'spawnItem',
      position: [
        bot.curr.position[0] + 3,
        bot.curr.position[1],
        bot.curr.position[2]
      ]
    }
  ]);
  expect(
    [...supplies.querySelectorAll('input')].some(
      (input) => input.readOnly && input.value === 'queued'
    )
  ).toBe(true);
  expect(team.options).toHaveLength(2);
  expect(victim.options).toHaveLength(1);
  expect(victim.value).toContain('team 1');
  target.selectedIndex = 1;
  target.dispatchEvent(new Event('change'));
  const chosen = target.value;
  live = { ...frame, entities: frame.entities.toReversed() };
  team.selectedIndex = 1;
  team.dispatchEvent(new Event('change'));
  expect(victim.value).toContain('team 2');
  expect(target.value).toBe(chosen);
  live = { ...frame, entities: frame.entities.filter((bot) => bot.team !== 2) };
  team.dispatchEvent(new Event('change'));
  expect(target.value).toContain('team 1');
  expect(victim.disabled).toBe(true);
  result.dispose();
  expect(rows.every((row) => row.parentNode === null)).toBe(true);
  expect(Reflect.get(tab, 'groups')).toHaveLength(0);
});
