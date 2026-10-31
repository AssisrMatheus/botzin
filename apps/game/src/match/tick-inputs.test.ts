import { describe, expect, test } from 'bun:test';

import fixture from '../../../../packages/input-codec/fixtures/tick-inputs.json';
import {
  type ClientInput,
  encodeTickInputs,
  neutralInput
} from './tick-inputs.ts';

/** Hex of a byte array. */
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

describe('encodeTickInputs', () => {
  test('writes the bytes the Rust codec golden fixture holds for the same values (INV-NET-004)', () => {
    const cases = fixture.cases.slice(0, 60);

    expect(cases.length).toBeGreaterThan(0);

    for (const { hex: golden, name, tickInputs } of cases) {
      const encoded = encodeTickInputs(
        tickInputs.tick,
        tickInputs.inputs as unknown as readonly ClientInput[]
      );

      expect({ bytes: hex(encoded), name }).toEqual({ bytes: golden, name });
    }
  });

  test('a neutral input holds the trigger only when asked', () => {
    expect(neutralInput(3).fire).toBe(false);
    expect(neutralInput(3, true)).toMatchObject({ clientId: 3, fire: true });
  });
});
