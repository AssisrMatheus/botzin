import { encode } from '@botzin/codec/msgpack';
import { describe, expect, test } from 'bun:test';

import {
  decodeWire,
  encodeControl,
  encodeData,
  InvalidFrameError
} from './frame.ts';
import { FrameTooLargeError, MAX_FRAME_BYTES } from './transport.ts';

describe('wire framing', () => {
  test('game bytes pass through untouched and are never decoded', () => {
    // Bytes that are not valid MessagePack must still arrive intact: the transport does not look inside.
    const game = Uint8Array.of(0xc1, 0xff, 0x00, 0x42);
    const wire = encodeData('unreliable', game);
    const decoded = 'ok' in wire ? decodeWire(wire.wire, 'unreliable') : wire;

    expect(
      'ok' in decoded && decoded.kind === 'data' && [...decoded.frame]
    ).toEqual([...game]);
  });

  test('control messages round-trip through the codec', () => {
    expect(decodeWire(encodeControl('hello'), 'reliable')).toEqual({
      kind: 'hello',
      ok: true
    });
    expect(decodeWire(encodeControl('ack').buffer, 'reliable')).toEqual({
      kind: 'ack',
      ok: true
    });
  });

  test('ADR 0004: hostile input is rejected before use', () => {
    const tooBig = new Uint8Array(MAX_FRAME_BYTES.unreliable + 1);
    const unknownExt = Uint8Array.of(
      0,
      ...encode([0]).slice(0, 0),
      0xd4,
      99,
      0
    );

    expect(decodeWire(tooBig, 'unreliable')).toBeInstanceOf(InvalidFrameError);
    expect(decodeWire('text', 'reliable')).toBeInstanceOf(InvalidFrameError);
    expect(decodeWire(Uint8Array.of(7, 1, 2), 'reliable')).toBeInstanceOf(
      InvalidFrameError
    );
    expect(decodeWire(Uint8Array.of(0, 0xc1), 'reliable')).toBeInstanceOf(
      InvalidFrameError
    );
    expect(decodeWire(unknownExt, 'reliable')).toBeInstanceOf(
      InvalidFrameError
    );
    expect(decodeWire(new Uint8Array(0), 'reliable')).toBeInstanceOf(
      InvalidFrameError
    );
    expect(
      decodeWire(Uint8Array.of(0, ...encode([9])), 'reliable')
    ).toBeInstanceOf(InvalidFrameError);
  });

  test('send refuses a frame over the channel limit', () => {
    expect(
      encodeData('unreliable', new Uint8Array(MAX_FRAME_BYTES.unreliable))
    ).toBeInstanceOf(FrameTooLargeError);
    expect(
      encodeData('unreliable', new Uint8Array(MAX_FRAME_BYTES.unreliable - 1))
    ).toHaveProperty('ok', true);
  });

  test('a hello carries the sender versions as opaque strings, and a hello without them still decodes', () => {
    const versions = { assets: 'a-1', client: 'c-2', sim: 's-3' };

    expect(decodeWire(encodeControl('hello', versions), 'reliable')).toEqual({
      kind: 'hello',
      ok: true,
      versions
    });
    expect(
      decodeWire(
        encodeControl('hello', { assets: 'a', client: 'c', sim: null }),
        'reliable'
      )
    ).toEqual({
      kind: 'hello',
      ok: true,
      versions: { assets: 'a', client: 'c', sim: null }
    });
    expect(decodeWire(encodeControl('hello'), 'reliable')).toEqual({
      kind: 'hello',
      ok: true,
      versions: undefined
    });
  });

  test('a hello with malformed versions, or an ack carrying versions, is rejected', () => {
    /** Wraps a control body in the control tag. */
    const control = (body: unknown) => Uint8Array.of(0, ...encode(body));

    for (const bad of [
      [0, ['a', 'c']],
      [0, ['a', 'c', 's', 'x']],
      [0, ['a', 1, 's']],
      [0, [1, 'c', 's']],
      [0, ['a', 'c', 7]],
      [0, 'a,c,s'],
      [0, ['a', 'c', 's'], 'extra'],
      [1, ['a', 'c', 's']]
    ]) {
      expect(decodeWire(control(bad), 'reliable')).toBeInstanceOf(
        InvalidFrameError
      );
    }
  });
});
