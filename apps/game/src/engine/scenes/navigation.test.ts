import { describe, expect, test } from 'bun:test';

import { sceneUrl } from './navigation.ts';

// spec: docs/specs/game/engine/scene-management.md#navigation
describe('sceneUrl', () => {
  test('sets the scene and its params, keeps other params and the fragment byte for byte', () => {
    const href =
      'http://127.0.0.1:4321/play?debug&clock=manual#room=abc&secret=K%2Fz=';

    expect(sceneUrl(href, 'match', { map: 'iceland' })).toBe(
      'http://127.0.0.1:4321/play?debug=&clock=manual&scene=match&map=iceland#room=abc&secret=K%2Fz='
    );
  });

  test('works without a fragment', () => {
    expect(sceneUrl('https://x.test/', 'menu', {})).toBe(
      'https://x.test/?scene=menu'
    );
  });
});
