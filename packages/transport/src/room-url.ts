/** Bits of randomness in the room id and in the secret (ADR 0004: at least 128 each). */
const CREDENTIAL_BYTES = 16;
const CREDENTIAL_PATTERN = /^[A-Za-z0-9_-]{22,128}$/u;

/** Reports a URL fragment that does not carry a usable room id and secret. */
export class InvalidRoomFragmentError extends Error {
  readonly code = 'invalid-room-fragment' as const;
  readonly name = 'InvalidRoomFragmentError';

  /** Says which part was wrong, never echoing the secret. */
  constructor(reason: string) {
    super(`Invalid room fragment: ${reason}`);
  }
}

/** Base64url without padding, the fragment-safe encoding. */
const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCodePoint(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

/** Generates a fresh room id and secret from the platform CSPRNG. */
export const createRoomCredentials = () => ({
  roomId: toBase64Url(crypto.getRandomValues(new Uint8Array(CREDENTIAL_BYTES))),
  secret: toBase64Url(crypto.getRandomValues(new Uint8Array(CREDENTIAL_BYTES)))
});

/** Formats credentials as a URL fragment. The fragment is never sent to a server or in `Referer` (INV-NET-003). */
export const formatRoomFragment = (credentials: {
  readonly roomId: string;
  readonly secret: string;
}) => `#r=${credentials.roomId}&s=${credentials.secret}`;

/** Parses `location.hash`; the result is credentials or an error value. */
export const parseRoomFragment = (hash: string) => {
  const params = new URLSearchParams(
    hash.startsWith('#') ? hash.slice(1) : hash
  );
  const roomId = params.get('r');
  const secret = params.get('s');

  if (roomId === null || !CREDENTIAL_PATTERN.test(roomId)) {
    return new InvalidRoomFragmentError(
      'room id missing or shorter than 128 bits'
    );
  }

  if (secret === null || !CREDENTIAL_PATTERN.test(secret)) {
    return new InvalidRoomFragmentError(
      'secret missing or shorter than 128 bits'
    );
  }

  return { ok: true as const, roomId, secret };
};
