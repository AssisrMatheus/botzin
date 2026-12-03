// spec: docs/specs/release/offline.md#serving
import { expect, test } from 'bun:test';

import { cachedRange } from './cached-range.ts';

test('cached media supports closed, open and suffix ranges', async () => {
  for (const [range, content, offset] of [
    ['bytes=0-0', 'a', '0-0'],
    ['bytes=2-', 'cdef', '2-5'],
    ['bytes=-3', 'def', '3-5'],
    ['bytes=4-900', 'ef', '4-5']
  ] as const) {
    const response = await cachedRange(
      new Response('abcdef', { headers: { 'content-type': 'audio/ogg' } }),
      range
    );
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe(
      'bytes ' + offset + '/6'
    );
    expect(response.headers.get('content-length')).toBe(String(content.length));
    expect(response.headers.get('content-type')).toBe('audio/ogg');
    expect(await response.text()).toBe(content);
  }
});

test('empty or unsatisfiable ranges get 416 and unsupported requests can read the full file', async () => {
  for (const range of ['bytes=6-10', 'bytes=-0', 'bytes=3-1']) {
    const response = await cachedRange(new Response('abcdef'), range);
    expect(response.status).toBe(416);
    expect(response.headers.get('content-range')).toBe('bytes */6');
  }
  expect((await cachedRange(new Response(''), 'bytes=0-')).status).toBe(416);
  const response = await cachedRange(new Response('abcdef'), 'bytes=0-0,2-3');
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('abcdef');
});
