import { describe, expect, test } from 'bun:test';
import { BoxGeometry, Group, Mesh } from 'three/webgpu';

import { drawAlways } from './shape-template.ts';

describe('drawAlways', () => {
  test('turns frustum culling off for every mesh under the root', () => {
    const root = new Group();
    const inner = new Group();
    const a = new Mesh(new BoxGeometry());
    const b = new Mesh(new BoxGeometry());

    inner.add(b);
    root.add(a, inner);
    expect(a.frustumCulled).toBe(true);

    drawAlways(root);

    expect(a.frustumCulled).toBe(false);
    expect(b.frustumCulled).toBe(false);
  });
});
