// spec: docs/specs/ui/storybook.md#placeholder-atlases
import { atlasMemberNames } from '@botzin/design-system/atlases';
import { describe, expect, test } from 'bun:test';

import { placeholderAtlas } from './placeholder-atlas.ts';

describe('placeholder atlases', () => {
  for (const atlas of ['general', 'weapons'] as const) {
    test(`${atlas}: a cell for every icon the spec names, inside the image, none overlapping`, () => {
      const { manifest, url } = placeholderAtlas(atlas);
      expect(Object.keys(manifest.cells).toSorted()).toEqual(
        [...atlasMemberNames(atlas)].toSorted()
      );
      const cells = Object.values(manifest.cells);
      for (const [x, y, w, h] of cells) {
        expect(x + w).toBeLessThanOrEqual(manifest.size[0]);
        expect(y + h).toBeLessThanOrEqual(manifest.size[1]);
      }
      for (const [i, a] of cells.entries()) {
        for (const b of cells.slice(i + 1)) {
          const apart =
            a[0] + a[2] <= b[0] ||
            b[0] + b[2] <= a[0] ||
            a[1] + a[3] <= b[1] ||
            b[1] + b[3] <= a[1];
          expect(apart).toBe(true);
        }
      }
      expect(url.startsWith('data:image/svg+xml,')).toBe(true);
    });

    test(`${atlas}: the same specs give the same atlas`, () => {
      expect(placeholderAtlas(atlas)).toEqual(placeholderAtlas(atlas));
    });
  }
});
