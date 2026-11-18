import { describe, expect, test } from 'bun:test';

import { neutralInput } from './tick-inputs.ts';

// The wire encoding of a tick's inputs is not in the shell any more (ADR 0029): its fixture test moved to
// `input-block.test.ts` with the reference encoder, and `botzin-input-codec` holds the golden fixture.
describe('neutralInput', () => {
  test('a neutral input holds the trigger only when asked', () => {
    expect(neutralInput(3).fire).toBe(false);
    expect(neutralInput(3, true)).toMatchObject({ clientId: 3, fire: true });
  });
});
