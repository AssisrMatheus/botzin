// spec: docs/specs/networking/match-validator.md#re-simulation
import { decode, encode } from '@botzin/codec/msgpack';
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign
} from 'node:crypto';

/** The fields this test fixture reads or changes. */
type Fixture = {
  chunks: [number, number, ArrayBuffer[], (ArrayBuffer | null)[]][];
  header: { end: { tick: number }; start: { seats: { key: ArrayBuffer }[] } };
  inputs: [Run[], Run[]];
  signatures: { matchId: ArrayBuffer };
};

/** One change to the reference fixture's input stream: tick, axes, yaw, pitch, flags, equip slot. */
type Run = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  null | number
];

/** The 32-bit little-endian part of a receipt message. */
const u32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
};

/** Converts the known test-only Ed25519 seed into a standard RFC 8410 PKCS#8 private key. */
const privateKey = (seed: number) =>
  createPrivateKey({
    format: 'der',
    key: Buffer.concat([
      Buffer.from('302e020100300506032b657004220420', 'hex'),
      Buffer.alloc(32, seed)
    ]),
    type: 'pkcs8'
  });

/** Signs an epoch for client zero using the documented receipt wire format. */
const segment = (
  match: ArrayBuffer,
  seed: number,
  epoch: number,
  first: number,
  last: number,
  digest: Buffer
) => {
  const privatePart = privateKey(seed);
  const key = createPublicKey(privatePart)
    .export({ format: 'der', type: 'spki' })
    .subarray(-32);
  const message = Buffer.concat([
    Buffer.from('botzin-receipt/1'),
    Buffer.from(match),
    Buffer.from([0]),
    u32(epoch),
    u32(first),
    u32(last),
    digest
  ]);
  return [
    epoch,
    first,
    last,
    new Uint8Array(key).buffer,
    new Uint8Array(sign(null, message, privatePart)).buffer
  ] as const;
};

/**
 * Builds a v5 report from the real two-player verdict fixture. Both seats fired before the verdict. The red seat
 * quits after tick 1440, stays neutral through 1800, rekeys and returns, and shoots again later in the match.
 * Its original v4 checkpoint is the prefix digest for epoch zero. Epoch one's digest covers only newly authored input.
 */
export function recoveredFixture(signed: Uint8Array, tamper: boolean) {
  const decoded = decode(signed);
  if (decoded instanceof Error) throw decoded;
  const replay = decoded.value as Fixture;
  const from = 1441;
  const to = 1800;
  const end = replay.header.end.tick;
  const prefix = replay.chunks.find(([tick]) => tick === from - 1)?.[2][0];
  if (!prefix)
    throw new Error('missing checkpoint before the fixture disconnect');
  const hash = createHash('sha256');
  const runs = replay.inputs[0];
  let index = 0;
  let input: Run = [0, 0, 0, 0, 0, 0, 0, null];
  for (let tick = 1; tick <= end; tick++) {
    const next = runs[index];
    if (next?.[0] === tick) {
      input = next;
      index++;
    }
    if (tick < from) continue;
    const [, x, y, z, yaw, pitch, flags, equip] = input;
    if (tick <= to) {
      if (x || y || z || yaw || pitch || flags || equip !== null)
        throw new Error('fixture disconnect crosses real input');
      continue;
    }
    const bytes = Buffer.alloc(27);
    bytes.writeUInt32LE(tick);
    for (const [axis, value] of [x, y, z, yaw, pitch].entries())
      bytes.writeFloatLE(value || 0, 5 + 4 * axis);
    bytes[25] = (flags & 3) | (equip === null ? 0 : 4) | ((flags & 12) << 1);
    bytes[26] = equip ?? 0;
    hash.update(bytes);
  }
  const match = replay.signatures.matchId;
  const initial = segment(match, 0x11, 0, 1, from - 1, Buffer.from(prefix));
  const resumed = segment(match, 0x77, 1, to + 1, end, hash.digest());
  if (tamper) {
    const signature = new Uint8Array(resumed[4]);
    signature[0] = (signature[0] ?? 0) ^ 1;
  }
  // Keep the signed u64 state hashes verbatim: the JS network codec decodes u64s to Numbers.
  // Only expand the v4 fixmap, change its version byte, remove red's later signatures and append recovery.
  const original = Buffer.from(signed);
  const versionKey = encode('version');
  const at = original.indexOf(versionKey);
  if (original[0] !== 0x86 || at < 0 || original[at + versionKey.length] !== 4)
    throw new Error('expected the six-field v4 fixture');
  original[0] = 0x87;
  original[at + versionKey.length] = 5;
  const parts: Uint8Array[] = [];
  let cursor = 0;
  for (const [tick, , , signatures] of replay.chunks) {
    if (tick < from) continue;
    const signature = signatures[0];
    if (!signature) throw new Error('missing baseline fixture signature');
    const field = encode(signature);
    const next = original.indexOf(field, cursor);
    if (next < 0)
      throw new Error('missing signature bytes in baseline fixture');
    parts.push(original.subarray(cursor, next), encode(null));
    cursor = next + field.length;
  }
  parts.push(
    original.subarray(cursor),
    encode('recovery'),
    encode([[initial, resumed], []])
  );
  return {
    bytes: new Uint8Array(Buffer.concat(parts)),
    from,
    key: Buffer.from(resumed[3]).toString('hex'),
    to
  };
}
