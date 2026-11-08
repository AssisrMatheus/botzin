import { describe, expect, test } from 'bun:test';

import { parseBotsPerPlayer } from './bot-count.ts';

describe('parseBotsPerPlayer', () => {
  test('absent is the original default, 1', () => {
    expect(parseBotsPerPlayer(null)).toBe(1);
  });

  test('1 and 2 are kept', () => {
    expect(parseBotsPerPlayer('1')).toBe(1);
    expect(parseBotsPerPlayer('2')).toBe(2);
  });

  test('out of range follows serverCmdSelectNumBotz: above 2 wraps to 1, below 1 to 2', () => {
    expect(parseBotsPerPlayer('3')).toBe(1);
    expect(parseBotsPerPlayer('99')).toBe(1);
    expect(parseBotsPerPlayer('0')).toBe(2);
    expect(parseBotsPerPlayer('-4')).toBe(2);
    expect(parseBotsPerPlayer('1.5')).toBe(2);
  });

  test('text reads as 0 and so wraps to 2 (HYPOTHESIS)', () => {
    expect(parseBotsPerPlayer('abc')).toBe(2);
    expect(parseBotsPerPlayer('')).toBe(2);
  });
});
