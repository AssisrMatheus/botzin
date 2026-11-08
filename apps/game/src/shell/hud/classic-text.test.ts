import { describe, expect, test } from 'bun:test';

import { windSpeedText } from './classic-text.ts';

describe('the wind speed text', () => {
  test('is mCeil(ST x 3.6 x 2) for the speeds the server sends (1 to 7)', () => {
    // 3.6 x 2 = 7.2 per unit: 7.2, 14.4, 21.6, 28.8, 36, 43.2, 50.4 rounded up.
    expect([1, 2, 3, 4, 5, 6, 7].map((speed) => windSpeedText(speed))).toEqual([
      '8',
      '15',
      '22',
      '29',
      '36',
      '44',
      '51'
    ]);
    expect(windSpeedText(0)).toBe('0');
  });
});
