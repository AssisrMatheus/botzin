import { expect, test } from 'bun:test';

import { type BannerBucket, roomPreview } from './room-preview.ts';

// spec: docs/specs/ui/classic-menu.md#lobby-invites
test('a crawler reads the pinned lobby PNG without game credentials', async () => {
  const key =
    'botzin/assets/2026-12-3-16.45.0/game/files/menu-missions/world_1_reviewed.png';
  const url =
    'https://botzin.test/room-preview/2026-12-3-16.45.0/world_1_reviewed.png';
  const bytes = Uint8Array.of(12, 34);
  const bucket: BannerBucket = {
    /** Returns only the deployed fixture banner. */
    get: (name) =>
      Promise.resolve(
        name === key
          ? { body: new Blob([bytes]).stream(), size: bytes.length }
          : null
      ),
    /** Returns its size without reading the PNG body. */
    head: (name) =>
      Promise.resolve(name === key ? { size: bytes.length } : null)
  };
  const image = await roomPreview(new Request(url), bucket);
  expect(image.headers.get('content-type')).toBe('image/png');
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytes);
  const head = await roomPreview(new Request(url, { method: 'HEAD' }), bucket);
  expect(head.headers.get('content-length')).toBe('2');
  expect(head.body).toBeNull();
  expect((await roomPreview(new Request(url + '/extra'), bucket)).status).toBe(
    404
  );
  expect(
    (await roomPreview(new Request(url, { method: 'POST' }), bucket)).status
  ).toBe(405);
});
