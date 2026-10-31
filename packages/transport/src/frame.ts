import { decode, encode } from '@botzin/codec/msgpack';

import {
  type Channel,
  FrameTooLargeError,
  MAX_FRAME_BYTES
} from './transport.ts';

/** First byte of every wire frame: what follows is a codec-encoded control message, or opaque game bytes. */
const TAG = { control: 0, data: 1 } as const;
/** Control messages are a one-element MessagePack array holding one of these codes. */
const CONTROL_CODES = { ack: 1, hello: 0 } as const;
const CONTROL_BY_CODE = ['hello', 'ack'] as const;

/** An encoded wire frame in its own buffer, as `RTCDataChannel.send` requires. */
export type Wire = Uint8Array<ArrayBuffer>;

/** Reports a received frame that was not well-formed or exceeded its channel's limit. */
export class InvalidFrameError extends Error {
  readonly code = 'invalid-frame' as const;
  readonly name = 'InvalidFrameError';

  /** Keeps the reason for diagnostics. */
  constructor(reason: string, cause?: unknown) {
    super(`Invalid frame: ${reason}`, { cause });
  }
}

/** Encodes a transport control message (the readiness handshake) with the shared codec. */
export const encodeControl = (kind: keyof typeof CONTROL_CODES) => {
  const body = encode([CONTROL_CODES[kind]]);
  const wire = new Uint8Array(1 + body.byteLength);

  wire[0] = TAG.control;
  wire.set(body, 1);

  return wire;
};

/** Wraps opaque game bytes in a wire frame, refusing one over the channel's limit. The bytes are copied. */
export const encodeData = (channel: Channel, frame: Uint8Array) => {
  const limit = MAX_FRAME_BYTES[channel];
  const size = 1 + frame.byteLength;

  if (size > limit) {
    return new FrameTooLargeError(channel, size, limit);
  }

  const wire = new Uint8Array(size);

  wire[0] = TAG.data;
  wire.set(frame, 1);

  return { ok: true as const, wire };
};

/**
 * Parses a received wire frame. Size is checked before anything else, game bytes are returned untouched, and only
 * control messages are decoded (ADR 0004, "input is hostile").
 */
export const decodeWire = (input: unknown, channel: Channel) => {
  if (!(input instanceof ArrayBuffer || input instanceof Uint8Array)) {
    return new InvalidFrameError('not binary');
  }

  if (input.byteLength > MAX_FRAME_BYTES[channel]) {
    return new InvalidFrameError(
      `${String(input.byteLength)} B exceeds the ${channel} limit`
    );
  }

  const wire = input instanceof ArrayBuffer ? new Uint8Array(input) : input;
  const body = wire.subarray(1);

  if (wire[0] === TAG.data) {
    return { frame: body, kind: 'data' as const, ok: true as const };
  }

  if (wire[0] !== TAG.control) {
    return new InvalidFrameError('unknown tag');
  }

  const decoded = decode(body);

  if (!('ok' in decoded)) {
    return new InvalidFrameError('codec rejected the control message', decoded);
  }

  const message = decoded.value;
  const code: unknown =
    Array.isArray(message) && message.length === 1 ? message[0] : undefined;
  const kind = typeof code === 'number' ? CONTROL_BY_CODE[code] : undefined;

  return kind === undefined
    ? new InvalidFrameError('unknown control message')
    : { kind, ok: true as const };
};
