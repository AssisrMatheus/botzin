import { expect, test } from 'bun:test';

import { isPreviewClip } from './renderer.ts';

// spec: docs/research/bot-roster.md#pack-contract
test('the preview uses the view animation even when other clips are also named root', () => {
  const body = {
    name: 'root',
    userData: { dts: { origin: 'player_root.dsq' } }
  };
  const preview = {
    name: 'root',
    userData: { dts: { origin: 'player_view.dsq' } }
  };
  expect([body, preview].find(isPreviewClip)).toBe(preview);
  expect(isPreviewClip({ name: 'root' })).toBe(false);
  expect(isPreviewClip({ ...preview, name: 'look' })).toBe(false);
});
