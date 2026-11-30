import { createRegistry } from '@botzin/levers/registry';
// T-521: the `cpu` lever group edits the table of the selected difficulty through the simulation's port and surfaces a
// refusal instead of pretending the value was set.
import { describe, expect, test } from 'bun:test';

import {
  bindCpuLevers,
  cpuLeverBindings,
  cpuLevers,
  type CpuTables
} from './cpu-levers.ts';

/** A table with the shown values and one hidden value. */
const table = (aimError: number) => ({
  aimError,
  everyBot: false,
  powerError: 0.03,
  rangeError: 0.04,
  refine: 1,
  sharpness: 2,
  thinkTicks: 35,
  tracesPerTick: 6
});

/** A port over an in-memory copy of the tables that refuses negative values, as the simulation's range check does. */
const fakePort = () => {
  let tables: CpuTables = {
    advanced: table(0.02),
    novice: table(0.05),
    pro: table(0.002)
  };

  return {
    port: {
      /** The tables as the simulation's JSON. */
      read: () => JSON.stringify(tables),
      /** Sets the tables, or refuses with code 2 as the simulation's range check does. */
      write: (json: string) => {
        const next = JSON.parse(json) as CpuTables;

        if (Object.values(next).some((entry) => entry.aimError < 0)) {
          return 2;
        }
        tables = next;
        return 0;
      }
    },
    /** The tables in force. */
    tables: () => tables
  };
};

describe('cpu lever group', () => {
  test('its defaults are the Advanced table of the source', () => {
    expect(cpuLevers.defaults.difficulty).toBe('advanced');
    expect(cpuLevers.defaults.aimError).toBe(0.02);
    expect(cpuLevers.defaults.tracesPerTick).toBe(6);
  });

  test('the numbers read and write the selected difficulty only, keeping the hidden values', () => {
    const { port, tables } = fakePort();
    const bindings = cpuLeverBindings(port);

    expect(bindings.aimError.read()).toBe(0.02);
    bindings.difficulty.write('pro');
    expect(bindings.aimError.read()).toBe(0.002);
    bindings.aimError.write(0.004);
    expect(tables().pro.aimError).toBe(0.004);
    expect(tables().pro.everyBot).toBe(false);
    expect(tables().novice.aimError).toBe(0.05);
  });

  test('a refused write throws and changes nothing', () => {
    const { port, tables } = fakePort();
    const bindings = cpuLeverBindings(port);

    expect(() => {
      bindings.aimError.write(-1);
    }).toThrow('code 2');
    expect(tables().advanced.aimError).toBe(0.02);
    expect(() => {
      bindings.difficulty.write('expert');
    }).toThrow('unknown difficulty');
  });

  test('the group binds on the registry and a set reaches the port, then unbinds', async () => {
    const { port, tables } = fakePort();
    /** Offers the content-scope group, as a local debug match does. */
    const contentAllowed = () => true;
    const registry = createRegistry({ contentAllowed });
    const unbind = bindCpuLevers({ bind: registry.bind }, port);

    await registry.commands.set('cpu.difficulty', 'novice');
    await registry.commands.set('cpu.aimError', 0.1);
    expect(tables().novice.aimError).toBe(0.1);
    expect(tables().advanced.aimError).toBe(0.02);
    unbind();
  });
});
