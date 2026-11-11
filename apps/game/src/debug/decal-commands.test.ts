// T-219: the decal command validates its arguments and hands the position, yaw, age and decal to the match seam's placement.
import { describe, expect, test } from 'bun:test';

import { createDecalCommands } from './decal-commands.ts';

/** Commands over a seam that records what reached it. */
const setup = (refuse?: string) => {
  const placed: unknown[][] = [];
  const commands = createDecalCommands({
    /** Records the call. */
    placeFootprint: (...args) => {
      placed.push(args);

      return refuse;
    }
  });

  return { commands, placed };
};

describe('window.botzin.decals.place', () => {
  test('hands the position, yaw, age and the default decal to the placement', () => {
    const { commands, placed } = setup();

    expect(commands.place([47.75, -243.87, 60], 0, 4000)).toBe('placed');
    expect(placed).toEqual([
      ['LightMaleFootprint', [47.75, -243.87, 60], 0, 4000]
    ]);
  });

  test('age defaults to 0 and a named decal passes through', () => {
    const { commands, placed } = setup();

    commands.place([1, 2, 3], 1.5, undefined, 'FootPrint_g2_02');
    expect(placed).toEqual([['FootPrint_g2_02', [1, 2, 3], 1.5, 0]]);
  });

  test('refuses bad arguments and places nothing', () => {
    const { commands, placed } = setup();

    expect(commands.place([1, 2], 0)).toContain('position');
    expect(commands.place([1, Number.NaN, 3], 0)).toContain('position');
    expect(commands.place([1, 2, 3], Number.POSITIVE_INFINITY)).toContain(
      'yaw'
    );
    expect(commands.place([1, 2, 3], 0, -1)).toContain('ageMs');
    expect(commands.place([1, 2, 3], 0, 5001)).toContain('ageMs');
    expect(commands.place([1, 2, 3], 0, 0, 'Nope')).toContain('decal');
    expect(placed).toEqual([]);
  });

  test('passes the seam refusal through, and refuses a build without placement', () => {
    expect(setup('no print').commands.place([1, 2, 3], 0)).toBe('no print');
    expect(createDecalCommands({}).place([1, 2, 3], 0)).toContain('no decal');
  });
});
