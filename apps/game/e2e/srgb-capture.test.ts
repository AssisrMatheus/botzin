// T-311: the sRGB screenshot launch flags and the profile guard (`srgb-capture.ts`). The adapter-level check, a probe
// page read back from a real screenshot on each adapter, is `srgb-probe.ts` (run records `t311-probe-*`).
import { describe, expect, test } from 'bun:test';
import { deflateSync } from 'node:zlib';

import { REAL_GPU_ARGS, SRGB_OUTPUT_ARGS } from './browser.ts';
import { encodePng } from './map-capture.ts';
import { assertNoProfile, hasIccProfile } from './srgb-capture.ts';

const plain = encodePng({
  data: Uint8Array.from([51, 153, 153]),
  height: 1,
  width: 1
});

/** The PNG with an `iCCP` chunk inserted after the signature and IHDR (the CRC is not read). */
const withProfile = () => {
  const body = Buffer.concat([
    Buffer.from('p3\0\0'),
    deflateSync(Buffer.alloc(8))
  ]);
  const chunk = Buffer.alloc(12 + body.length);

  chunk.writeUInt32BE(body.length, 0);
  chunk.write('iCCP', 4, 'latin1');
  chunk.set(body, 8);

  return Buffer.concat([plain.subarray(0, 33), chunk, plain.subarray(33)]);
};

describe('the profile guard', () => {
  test('a PNG without an iCCP chunk passes', () => {
    expect(hasIccProfile(plain)).toBe(false);
    expect(() => {
      assertNoProfile(plain, 'probe');
    }).not.toThrow();
  });

  test('a PNG with an embedded profile is refused', () => {
    expect(hasIccProfile(withProfile())).toBe(true);
    expect(() => {
      assertNoProfile(withProfile(), 'probe');
    }).toThrow('probe: the screenshot carries an ICC profile');
  });
});

describe('the launch flags', () => {
  test('the real-GPU list keeps its flags and carries the sRGB switches', () => {
    expect(REAL_GPU_ARGS).toContain('--mute-audio');
    expect(REAL_GPU_ARGS).toContain('--ozone-platform=wayland');
    expect(REAL_GPU_ARGS).toContain('--enable-unsafe-webgpu');

    for (const arg of SRGB_OUTPUT_ARGS) expect(REAL_GPU_ARGS).toContain(arg);
  });
});
