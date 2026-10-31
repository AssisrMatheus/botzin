/**
 * End-to-end encryption of relayed frames (INV-NET-003). The relay never learns the room secret: it sees a hash of
 * the room id, an auth token derived from the secret, and AES-256-GCM ciphertext.
 *
 * Keys: `HKDF-SHA-256` over the secret, one AES key per *sender id*. A sender id is random per connection, so every
 * connection has its own key and a counter nonce can never repeat under one key. The nonce is the channel code, three
 * zero bytes and a 64-bit big-endian counter; the associated data binds the recipient and the channel, so a relay
 * that re-routes or re-labels a frame makes it fail to open.
 */

const encoder = new TextEncoder();
const SALT = encoder.encode('botzin-relay-v1');
/** Bytes of the nonce at the front of every sealed payload. */
export const NONCE_BYTES = 12;
const CHANNEL_CODES = { reliable: 0, unreliable: 1 } as const;
const CHANNEL_BY_CODE = ['reliable', 'unreliable'] as const;
const COUNTER_OFFSET = 4;
const HIGH_WORD = 0x1_00_00_00_00;

/** The channel names, by wire code. */
export type SealChannel = keyof typeof CHANNEL_CODES;

/** Reports a payload that did not authenticate: a wrong secret, a tampered or re-routed frame, or garbage. */
export class OpenError extends Error {
  readonly code = 'open-failed' as const;
  readonly name = 'OpenError';

  /** Says why, without echoing any bytes. */
  constructor(reason: string) {
    super(`Cannot open frame: ${reason}`);
  }
}

/** The wire code of a channel. */
export const channelCode = (channel: SealChannel) => CHANNEL_CODES[channel];

/** Derives what the relay and the frame keys need from a room's id and secret. */
export const deriveRoom = async (roomId: string, secret: string) => {
  const base = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    'HKDF',
    false,
    ['deriveBits', 'deriveKey']
  );
  const [roomKey, auth] = await Promise.all([
    crypto.subtle.digest(
      'SHA-256',
      encoder.encode(`botzin-relay-room|${roomId}`)
    ),
    crypto.subtle.deriveBits(
      {
        hash: 'SHA-256',
        info: encoder.encode('auth'),
        name: 'HKDF',
        salt: SALT
      },
      base,
      256
    )
  ]);

  return {
    auth: new Uint8Array(auth),
    base,
    roomKey: new Uint8Array(roomKey)
  };
};

/** Derives the AES-GCM key that frames sent by `senderId` are sealed with. */
export const deriveFrameKey = (base: CryptoKey, senderId: string) =>
  crypto.subtle.deriveKey(
    {
      hash: 'SHA-256',
      info: encoder.encode(`frame|${senderId}`),
      name: 'HKDF',
      salt: SALT
    },
    base,
    { length: 256, name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );

/** The associated data of a frame: who it is for and on which channel. */
const associatedData = (recipient: string, channel: number) =>
  encoder.encode(`${recipient}|${String(channel)}`);

/** Seals one frame: `nonce ‖ ciphertext ‖ tag`. `counter` must never repeat for one key. */
export const seal = async (
  key: CryptoKey,
  channel: SealChannel,
  counter: number,
  recipient: string,
  plain: Uint8Array<ArrayBuffer>
) => {
  const nonce = new Uint8Array(NONCE_BYTES);
  const view = new DataView(nonce.buffer);
  const code = CHANNEL_CODES[channel];

  nonce[0] = code;
  view.setUint32(COUNTER_OFFSET, Math.floor(counter / HIGH_WORD));
  view.setUint32(COUNTER_OFFSET + 4, counter % HIGH_WORD);

  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        additionalData: associatedData(recipient, code),
        iv: nonce,
        name: 'AES-GCM'
      },
      key,
      plain
    )
  );
  const payload = new Uint8Array(NONCE_BYTES + sealed.byteLength);

  payload.set(nonce);
  payload.set(sealed, NONCE_BYTES);

  return payload;
};

/** Opens a sealed payload addressed to `recipient`; the channel must be the one the relay delivered it on. */
export const open = async (
  key: CryptoKey,
  recipient: string,
  channel: SealChannel,
  payload: Uint8Array
) => {
  if (payload.byteLength < NONCE_BYTES + 16) {
    return new OpenError('too short');
  }

  const nonce = payload.slice(0, NONCE_BYTES);
  const code = CHANNEL_CODES[channel];

  if (CHANNEL_BY_CODE[nonce[0] ?? -1] !== channel) {
    return new OpenError('channel does not match the nonce');
  }

  const view = new DataView(nonce.buffer);
  const counter =
    view.getUint32(COUNTER_OFFSET) * HIGH_WORD +
    view.getUint32(COUNTER_OFFSET + 4);

  try {
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          additionalData: associatedData(recipient, code),
          iv: nonce,
          name: 'AES-GCM'
        },
        key,
        payload.slice(NONCE_BYTES)
      )
    );

    return { counter, ok: true as const, plain };
  } catch {
    return new OpenError('authentication failed');
  }
};
