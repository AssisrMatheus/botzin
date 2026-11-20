// spec: docs/specs/ui/hud.md#icons
// ADR 0042
// The match HUD's icon atlases (T-416), as the elements read them (`AtlasesContext`). In development they come from the
// dev server's route over `work/converted/client/ui/atlas/` (`astro.config.mjs`); a build reads them from the
// released `ui/atlases` bundle of the assets version it pins (`ui-bundle.ts`, T-424;
// `docs/specs/game/engine/asset-bundles.md#ui-icon-atlases-t-416`), never the dev route. A missing atlas draws no icon
// and takes no space, so nothing shifts when one arrives.
import type { AtlasSource, HudAtlases } from '@botzin/ui/atlases';

import { createSignal, onSettled } from 'solid-js';

import { isAtlasManifest, releasedUiBundle } from './ui-bundle.ts';

/** The dev server's atlas route. */
const DEV_ROUTE = '/__dev/ui/atlas';

/** The atlases the HUD draws from. */
const NAMES = ['general', 'weapons'] as const;

/**
 * Loads one atlas's manifest from the dev route.
 * @param name the atlas
 * @returns the atlas, or undefined when the route has none
 */
const loadDevAtlas = async (
  name: (typeof NAMES)[number]
): Promise<AtlasSource | undefined> => {
  const response = await fetch(`${DEV_ROUTE}/${name}.json`);

  if (!response.ok) {
    return undefined;
  }

  const manifest: unknown = await response.json();

  return isAtlasManifest(manifest)
    ? { manifest, url: `${DEV_ROUTE}/${name}.webp` }
    : undefined;
};

/**
 * The HUD's atlases: none at first, then those the dev route serves, or in a build the released bundle's. A load that lands after the owner was disposed is
 * dropped. The object is handed to `AtlasesContext` once (a provider's value is read once, untracked); its fields are
 * getters over a signal, so the elements, which read them in JSX or accessors, draw the icons when the load lands
 * (T-415: reading the signal at the provider froze the empty set and Solid reported `STRICT_READ_UNTRACKED`).
 * @returns the atlases
 */
export const createHudAtlases = (): HudAtlases => {
  const [atlases, setAtlases] = createSignal<HudAtlases>({});

  onSettled(() => {
    let cancelled = false;
    const loaded: Promise<HudAtlases> = import.meta.env.DEV
      ? Promise.all(
          NAMES.map(async (name) => loadDevAtlas(name).catch(() => undefined))
        ).then(([general, weapons]) => ({ general, weapons }))
      : releasedUiBundle().then((bundle) => ({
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
