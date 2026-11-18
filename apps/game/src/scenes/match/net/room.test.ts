import { InvalidRoomFragmentError } from '@botzin/transport/room-url';
import { describe, expect, test } from 'bun:test';

import { chooseRoom } from './room.ts';

const ID = 'AAAAAAAAAAAAAAAAAAAAAA';
const SECRET = 'BBBBBBBBBBBBBBBBBBBBBB';

describe('chooseRoom', () => {
  test('a fragment with a room id and a secret joins that room', () => {
    expect(chooseRoom({ hash: `#r=${ID}&s=${SECRET}`, host: false })).toEqual({
      kind: 'join',
      roomId: ID,
      secret: SECRET
    });
  });

  test('a fragment wins over the host flag, so a shared link never makes a new room', () => {
    const choice = chooseRoom({ hash: `#r=${ID}&s=${SECRET}`, host: true });

    expect(choice).toMatchObject({ kind: 'join', roomId: ID });
  });

  test('an unusable fragment is an error value, not a local match', () => {
    expect(chooseRoom({ hash: '#r=short&s=x', host: false })).toBeInstanceOf(
      InvalidRoomFragmentError
    );
    expect(chooseRoom({ hash: `#r=${ID}`, host: false })).toBeInstanceOf(
      InvalidRoomFragmentError
    );
  });

  test('without a fragment, host makes fresh credentials and the default is local', () => {
    const first = chooseRoom({ hash: '', host: true });
    const second = chooseRoom({ hash: '', host: true });

    expect(first).toMatchObject({ kind: 'host' });
    expect(first).not.toEqual(second);
    expect(chooseRoom({ hash: '', host: false })).toEqual({ kind: 'local' });
    expect(chooseRoom({ hash: '#', host: false })).toEqual({ kind: 'local' });
  });
});
