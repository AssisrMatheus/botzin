// spec: docs/specs/ui/storybook.md#original-glyphs
// spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
// ADR 0043
// T-427: Storybook's one seam for released assets. The base comes from `PUBLIC_BOTZIN_ASSETS_BASE` (`.env.example`,
// exposed by `vite.config.ts`), else `assets/`, the app's git-ignored `public/assets/` folder that `asset-pack push`
// fills and Storybook serves beside its preview (`.storybook/main.ts` `staticDirs`), in `storybook dev` and in the
// built Storybook alike. A relative base resolves against the preview page, so a Storybook opened by LAN address reads
// that address and one hosted under a sub-path reads its own folder. Stories read `dev`, the development pointer the
// push writes (`<base>/dev/index.json`). Modelled on `../odinlite-game` `apps/ui-stories/src/assets-base-url.ts`.

/** The base when the variable is unset or empty: the `public/assets/` folder beside the preview page. */
export const DEFAULT_ASSETS_BASE = 'assets/';

/** The assets version stories read: the development pointer `asset-pack push` writes. */
export const STORY_ASSETS_VERSION = 'dev';

/**
 * The configured base, or the default for none, an empty one or a non-string.
 * @param env the build environment (`import.meta.env` in the preview, any object of this shape in a test)
 * @param env.PUBLIC_BOTZIN_ASSETS_BASE the configured assets base
 * @returns the base as configured
 */
export const storyAssetsBaseOf = (env: {
  readonly PUBLIC_BOTZIN_ASSETS_BASE?: unknown;
}): string =>
  typeof env.PUBLIC_BOTZIN_ASSETS_BASE === 'string' &&
  env.PUBLIC_BOTZIN_ASSETS_BASE.length > 0
    ? env.PUBLIC_BOTZIN_ASSETS_BASE
    : DEFAULT_ASSETS_BASE;

/**
 * The index URL of the version stories read, from a base resolved against the page.
 * @param base the configured base (`storyAssetsBaseOf`)
 * @param pageUrl the preview page's URL (`location.href`)
 * @returns `<base>/dev/index.json` as an absolute URL
 */
export const storyAssetsIndexUrl = (base: string, pageUrl: string): string => {
  const folder = new URL(base, pageUrl).href;
  return new URL(
    `${STORY_ASSETS_VERSION}/index.json`,
    folder.endsWith('/') ? folder : `${folder}/`
  ).href;
};

/** This build's base (`storyAssetsBaseOf` of the build's environment). */
export const STORY_ASSETS_BASE = storyAssetsBaseOf({
  PUBLIC_BOTZIN_ASSETS_BASE: import.meta.env.PUBLIC_BOTZIN_ASSETS_BASE
});
