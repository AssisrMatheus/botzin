import { describe, expect, test } from 'bun:test';

import {
  createRoomCredentials,
  formatRoomFragment,
  InvalidRoomFragmentError,
  parseRoomFragment
} from './room-url.ts';

describe('room fragment', () => {
  test('INV-NET-003: credentials are 128-bit and round-trip through a fragment', () => {
    const credentials = createRoomCredentials();
    const parsed = parseRoomFragment(formatRoomFragment(credentials));

    expect(credentials.roomId).toHaveLength(22);
    expect(credentials.secret).toHaveLength(22);
    expect(credentials.roomId).not.toBe(credentials.secret);
    expect(parsed).toEqual({ ok: true, ...credentials });
  });

  test('credentials differ every call', () => {
    expect(createRoomCredentials().secret).not.toBe(
      createRoomCredentials().secret
    );
  });

  test('rejects missing, short and malformed parts without echoing the secret', () => {
    const { roomId } = createRoomCredentials();
    const shortSecret = parseRoomFragment(`#r=${roomId}&s=abc`);

    expect(parseRoomFragment('')).toBeInstanceOf(InvalidRoomFragmentError);
    expect(parseRoomFragment(`#r=${roomId}`)).toBeInstanceOf(
      InvalidRoomFragmentError
    );
    expect(shortSecret).toBeInstanceOf(InvalidRoomFragmentError);
    expect((shortSecret as Error).message).not.toContain('abc');
    expect(
      parseRoomFragment(`#r=${roomId}&s=${'!'.repeat(22)}`)
    ).toBeInstanceOf(InvalidRoomFragmentError);
  });
});
