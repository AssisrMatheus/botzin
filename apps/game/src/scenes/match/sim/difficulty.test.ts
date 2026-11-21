import { describe, expect, test } from 'bun:test';

import {
  DEFAULT_DIFFICULTY,
  difficultyLabel,
  missionTypeOf,
  parseDifficulty
} from './difficulty.ts';
import { hotSeatSetup } from './match-setup.ts';

describe('parseDifficulty', () => {
  test('absent is NOVICE, the owner default', () => {
    expect(DEFAULT_DIFFICULTY).toBe('novice');
    expect(parseDifficulty(null)).toBe('novice');
  });

  test('the original room names pick their mission types 1, 2 and 3', () => {
    expect(missionTypeOf(parseDifficulty('novice'))).toBe(1);
    expect(missionTypeOf(parseDifficulty('advanced'))).toBe(2);
    expect(missionTypeOf(parseDifficulty('pro'))).toBe(3);
    expect(missionTypeOf(parseDifficulty('g2'))).toBe(888);
  });

  test('names match without regard to case or surrounding space', () => {
    expect(parseDifficulty('PRO')).toBe('pro');
    expect(parseDifficulty(' Advanced ')).toBe('advanced');
  });

  test('a value that names no room plays NOVICE', () => {
    expect(parseDifficulty('')).toBe('novice');
    expect(parseDifficulty('2')).toBe('novice');
    expect(parseDifficulty('expert')).toBe('novice');
  });

  test('the labels are the original room labels', () => {
    expect(difficultyLabel('novice')).toBe('NOVICE');
    expect(difficultyLabel('advanced')).toBe('ADVANCED');
    expect(difficultyLabel('pro')).toBe('PRO');
  });
});

describe('the match setup', () => {
  test('carries the room it is given as settings.missionType', () => {
    for (const difficulty of ['pro', 'advanced', 'novice'] as const) {
      const missionType = missionTypeOf(difficulty);

      expect(
        hotSeatSetup('world_1', [1, 2], 1, missionType).settings.missionType
      ).toBe(missionType);
    }
  });

  test('without a room it plays the default one, whatever an earlier setup chose', () => {
    expect(hotSeatSetup('world_1', [1, 2], 1, 3).settings.missionType).toBe(3);
    expect(hotSeatSetup('world_1', [1, 2]).settings.missionType).toBe(
      missionTypeOf(DEFAULT_DIFFICULTY)
    );
  });
});
