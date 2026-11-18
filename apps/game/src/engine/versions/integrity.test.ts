import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';

import { IntegrityError, verifySimFile } from './integrity.ts';

const BYTES = new Uint8Array([1, 2, 3, 4]);
const RELEASE = {
  files: {
    'content.json': {
      bytes: BYTES.byteLength,
      sha256: createHash('sha256').update(BYTES).digest('hex')
    }
  },
  sim: '2026-11-17-22.4.9'
};

// spec: docs/specs/release/versions.md#integrity
describe('a sim file', () => {
  test('runs only when listed, of the listed size and the listed SHA-256', async () => {
    expect(await verifySimFile(RELEASE, 'content.json', BYTES)).toBeUndefined();
  });

  test('is refused when the release does not list it', async () => {
    expect(await verifySimFile(RELEASE, 'other.json', BYTES)).toBeInstanceOf(
      IntegrityError
    );
  });

  test('is refused at another size, the error naming both sizes before any hashing', async () => {
    const refused = await verifySimFile(
      RELEASE,
      'content.json',
      new Uint8Array([1, 2, 3])
    );

    expect(refused).toBeInstanceOf(IntegrityError);
    expect(refused?.message).toBe(
      'sim 2026-11-17-22.4.9 content.json: 3 bytes, the release lists 4'
    );
  });

  test('is refused with other bytes of the same size', async () => {
    const refused = await verifySimFile(
      RELEASE,
      'content.json',
      new Uint8Array([1, 2, 3, 5])
    );

    expect(refused).toBeInstanceOf(IntegrityError);
    expect(refused?.message).toContain('SHA-256');
  });
});
