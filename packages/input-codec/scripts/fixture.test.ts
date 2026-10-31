import { describe, expect, test } from 'bun:test';

import stored from '../fixtures/tick-inputs.json';
import { buildFixture } from './fixture';

describe('tick-inputs fixture', () => {
  test('is exactly what the reference codec writes now', () => {
    expect(buildFixture()).toEqual(stored);
  });
});
