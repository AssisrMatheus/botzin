import { decode, encode } from '@botzin/codec/msgpack';

import { type SealChannel } from './crypto.ts';

/** The protocol version a `join` carries (`docs/specs/networking/relay-protocol.md`). */
export const PROTOCOL_VERSION = 1;
const CLIENT = { data: 1, join: 0 } as const;
const SERVER = {
  data: 3,
  error: 4,
  peerJoin: 1,
  peerLeave: 2,
  welcome: 0
} as const;
const CHANNEL_BY_CODE = ['reliable', 'unreliable'] as const;

/** A message from the relay, parsed. */
export type ServerMessage =
  | {
      readonly channel: SealChannel;
      readonly from: string;
      readonly kind: 'data';
      readonly payload: Uint8Array;
    }
  | { readonly code: string; readonly kind: 'error' }
  | { readonly kind: 'peer-join'; readonly peer: string }
  | { readonly kind: 'peer-leave'; readonly peer: string }
  | { readonly kind: 'welcome'; readonly peers: readonly string[] };

/** Encodes the first message of a connection. */
export const encodeJoin = (roomKey: Uint8Array, auth: Uint8Array, id: string) =>
  encode([CLIENT.join, PROTOCOL_VERSION, roomKey, auth, id]);

/** Encodes a payload for one peer. */
export const encodeData = (
  to: string,
  channel: SealChannel,
  payload: Uint8Array
) => encode([CLIENT.data, to, CHANNEL_BY_CODE.indexOf(channel), payload]);

/** Reports whether a value is a non-empty string. */
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

/** Parses one relay message, or returns undefined for anything the protocol does not define (input is hostile). */
export const parseServerMessage = (bytes: Uint8Array) => {
  const decoded = decode(bytes);

  if (!('ok' in decoded) || !Array.isArray(decoded.value)) {
    return undefined;
  }

  const [kind, first, second, third] = decoded.value as unknown[];

  if (kind === SERVER.welcome && Array.isArray(first) && first.every(isText)) {
    return { kind: 'welcome', peers: first } as const;
  }

  if (
    (kind === SERVER.peerJoin || kind === SERVER.peerLeave) &&
    isText(first)
  ) {
    return {
      kind: kind === SERVER.peerJoin ? 'peer-join' : 'peer-leave',
      peer: first
    } as const;
  }

  if (kind === SERVER.error && isText(first)) {
    return { code: first, kind: 'error' } as const;
  }

  const channel =
    typeof second === 'number' ? CHANNEL_BY_CODE[second] : undefined;

  if (
    kind === SERVER.data &&
    isText(first) &&
    channel !== undefined &&
    third instanceof Uint8Array
  ) {
    return { channel, from: first, kind: 'data', payload: third } as const;
  }

  return undefined;
};
