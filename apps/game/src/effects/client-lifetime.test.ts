// T-172: the client holds lifetimes as the datablocks send them, `>> 5` then `<< 5` (`bin:0x506e6c`, `0x50719a`, `0x508f9d`,
// `0x509849`); the values below are what the original's memory read back (`work/t-172/cap/stops.json` E1).
import { describe, expect, test } from 'bun:test';

import { clientLifetime } from './singlecannon-effects.ts';

describe('clientLifetime', () => {
  test('quantises to 32 ms steps as the original read back', () => {
    expect(clientLifetime(250)).toBe(224);
    expect(clientLifetime(100)).toBe(96);
    expect(clientLifetime(5000)).toBe(4992);
    expect(clientLifetime(2200)).toBe(2176);
    expect(clientLifetime(300)).toBe(288);
    expect(clientLifetime(350)).toBe(320);
    expect(clientLifetime(0)).toBe(0);
  });
});
