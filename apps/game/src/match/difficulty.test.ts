import { describe, expect, test } from 'bun:test';

import { hotSeatSetup } from '../scenes/match/sim/match-setup.ts';
import {
  chooseDifficulty,
  chosenMissionType,
  DEFAULT_DIFFICULTY,
  difficultyLabel,
  missionTypeOf,
  parseDifficulty
} from './difficulty.ts';

describe('parseDifficulty', () => {
  test('absent is NOVICE, the owner default', () => {
    expect(DEFAULT_DIFFICULTY).toBe('novice');
    expect(parseDifficulty(null)).toBe('novice');
  });

  test('the original room names pick their mission types 1, 2 and 3', () => {
    expect(missionTypeOf(parseDifficulty('novice'))).toBe(1);
    expect(missionTypeOf(parseDifficulty('advanced'))).toBe(2);
    expect(missionTypeOf(parseDifficulty('pro'))).toBe(3);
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
  test('carries the chosen room as settings.missionType', () => {
    chooseDifficulty('pro');
    expect(chosenMissionType()).toBe(3);
    expect(hotSeatSetup('world_1', [1, 2]).settings.missionType).toBe(3);
    chooseDifficulty('advanced');
    expect(hotSeatSetup('world_1', [1, 2]).settings.missionType).toBe(2);
    chooseDifficulty('novice');
    expect(hotSeatSetup('world_1', [1, 2]).settings.missionType).toBe(1);
  });

  test('an explicit mission type wins over the recorded room', () => {
    chooseDifficulty('pro');
    expect(hotSeatSetup('world_1', [1, 2], 1, 2).settings.missionType).toBe(2);
    chooseDifficulty('novice');
  });
});
