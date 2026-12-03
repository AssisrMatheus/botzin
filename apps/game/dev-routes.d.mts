// Types of `dev-routes.mjs` for the TypeScript tests that import it (`src/engine/textures/dev-routes-tiers.test.ts`).
// The module is plain JavaScript because Astro's config and the release stager load it with Node; keep these in step
// with its JSDoc.

/** The reviewed-art texture tiers a pack may hold beside a classic file (`work/texture-contract.md`). */
export declare const TEXTURE_TIERS: readonly ['low', 'medium', 'high', 'ultra'];

/** The tier route of a classic route (`/environment/sky_01.webp` + `high` -> `/environment/sky_01.high.ktx2`). */
export declare const tierRoute: (route: string, tier: string) => string;

/** The file the dev server serves for a `/__dev` route (tier routes included), or undefined outside the allow-list. */
export declare const resolveDevRoute: (pathname: string) => string | undefined;

/** The working tree's asset bundle index (`/__dev/assets/dev/index.json`). */
export declare const devAssetsIndex: () => unknown;

/** The working tree's shape manifest (`/__dev/assets/dev/shapes.json`). */
export declare const devShapes: () => unknown;

/** Which groups of game files are on disk (`/__dev/manifest.json`). */
export declare const devFeatureManifest: () => Record<string, unknown>;

/** Every route a released page may request below its game files root, with the file that answers it. */
export declare const listReleaseRoutes: (options?: {
  readonly materialMaps?: boolean;
}) => Map<string, string>;

/** The texture index the renderer reads once (`/__dev/texture-variants.json`). */
export declare const textureVariantIndex: () => {
  readonly classic: string[];
  readonly ktx2: string[];
  readonly variants: Record<string, string[]>;
  readonly version: 1;
};

/** Whether a route names world imagery the renderer loads through its KTX2 loader. */
export declare const isWorldImageRoute: (route: string) => boolean;

/** The world routes whose Classic load is not acceptable KTX2, with the reason (the release stager refuses any). */
export declare const worldKtx2Gaps: () => {
  readonly file: string;
  readonly reason: string;
  readonly route: string;
}[];
