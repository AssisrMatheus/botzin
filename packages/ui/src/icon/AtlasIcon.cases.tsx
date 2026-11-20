// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `AtlasIcon` (`AtlasIcon.test.tsx`), and the small made-up atlas its tests use: a
// manifest of two cells and a URL that never loads (no original art in tests).
import type { AtlasManifest } from '@botzin/design-system/atlases';

import { AtlasIcon } from './AtlasIcon.tsx';

/** A 64x32 atlas with two icons. */
export const ATLAS: AtlasManifest = {
  cells: { flag: [24, 0, 8, 10], stopwatch: [4, 8, 16, 12] },
  size: [64, 32]
};

/** The atlas image's URL. */
export const ATLAS_URL = '/atlases/test.png';

export default {
  /** An icon without a label (decoration). */
  decoration: () => (
    <AtlasIcon manifest={ATLAS} name="stopwatch" url={ATLAS_URL} />
  ),
  /** An icon named by its label, every variant set. */
  labelled: () => (
    <AtlasIcon
      label="Round time"
      manifest={ATLAS}
      name="stopwatch"
      preset="classic"
      theme="original"
      url={ATLAS_URL}
    />
  ),
  /** A name the manifest lacks: an empty box. */
  missing: () => <AtlasIcon manifest={ATLAS} name="nothing" url={ATLAS_URL} />
};
