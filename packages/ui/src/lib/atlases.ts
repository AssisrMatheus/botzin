// spec: docs/specs/ui/hud.md#icons
// Where the HUD elements find their pictures: the per-context icon atlases (T-416, owner T-403: pictorial art may use
// the original's images, from one atlas per context). The app hands its atlases down once, through `AtlasesContext`,
// as it does its messages; a story hands down the placeholder atlases. Without an atlas an icon is not drawn and takes
// no space (`AtlasIcon`), so a component renders the same markup on the server and in a test.
import type { AtlasManifest } from '@botzin/design-system/atlases';

import { createContext } from 'solid-js';

/** One atlas: its manifest and its image's URL. */
export type AtlasSource = {
  readonly manifest: AtlasManifest;
  readonly url: string;
  /** Resolves a reviewed cell at the active texture quality, falling back to the original atlas. */
  readonly urlFor?: (name: string) => string;
};

/** The atlases a screen of HUD elements uses, by context (`general`, `weapons`). */
export type HudAtlases = {
  readonly general?: AtlasSource | undefined;
  readonly weapons?: AtlasSource | undefined;
};

/**
 * The atlases, provided once above the HUD elements (`<AtlasesContext value={atlases}>`); none by default. A provider's
 * value is read once: atlases that arrive later are fields that read a signal (getters), and the elements read them
 * only inside JSX or accessors, so they follow the load.
 */
export const AtlasesContext = createContext<HudAtlases>({});
