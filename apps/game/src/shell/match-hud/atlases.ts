// spec: docs/specs/ui/hud.md#icons
// ADR 0042
// ADR 0043
// The match HUD's icon atlases (T-416), as the elements read them (`AtlasesContext`): from the `ui/atlases` bundle the
// page reads through its assets base (`ui-bundle.ts`, T-424; T-427: the dev server too, from the app's git-ignored
// `public/assets/`; `docs/specs/game/engine/asset-bundles.md#ui-icon-atlases-t-416`), never a dev route. A missing
// atlas draws no icon and takes no space, so nothing shifts when one arrives.
import type { HudAtlases } from '@botzin/ui/atlases';

import { createSignal, onSettled } from 'solid-js';

import { pageUiBundle } from './ui-bundle.ts';

/**
 * The HUD's atlases: none at first, then the bundle's. A load that lands after the owner was disposed is
 * dropped. The object is handed to `AtlasesContext` once (a provider's value is read once, untracked); its fields are
 * getters over a signal, so the elements, which read them in JSX or accessors, draw the icons when the load lands
 * (T-415: reading the signal at the provider froze the empty set and Solid reported `STRICT_READ_UNTRACKED`).
 * @returns the atlases
 */
export const createHudAtlases = (): HudAtlases => {
  const [atlases, setAtlases] = createSignal<HudAtlases>({});

  onSettled(() => {
    let cancelled = false;
    const loaded: Promise<HudAtlases> = pageUiBundle().then((bundle) => ({
      general: bundle?.general,
      weapons: bundle?.weapons
    }));

    void loaded.then((next) => {
      if (!cancelled) setAtlases(next);
    });

    return () => {
      cancelled = true;
    };
  });

  return {
    /**
     * The `general` atlas, once loaded.
     * @returns the atlas
     */
    get general() {
      return atlases().general;
    },
    /**
     * The `weapons` atlas, once loaded.
     * @returns the atlas
     */
    get weapons() {
      return atlases().weapons;
    }
  };
};
