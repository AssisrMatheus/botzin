// The Texture filtering part of a resolved settings mix as data (T-465): `classic` keeps every material's own filter
// (the original's `GL_LINEAR_MIPMAP_NEAREST` where it set one, `sgTextureTrilinear` false, anisotropy 1); a Modern level
// samples every mipmapped world texture trilinearly with the level's anisotropy, capped by the device. Pure data: it
// imports no three.js, so Bun tests run it without a GPU.
// spec: docs/modern-rendering/quality-tiers.md#texture-filtering-and-view-distance-as-built-t-465

/** What the textures are sampled with. */
export type TextureFilterSetup = {
  /** The anisotropy of a Modern level, 1 to 16 (capped by `renderer.getMaxAnisotropy()` when applied). */
  readonly anisotropy: number;
  /** `classic`: every texture keeps its own filter; `trilinear`: mipmapped world textures blend between mips. */
  readonly filter: 'classic' | 'trilinear';
};

/** The Classic filtering: nothing changes. */
export const CLASSIC_TEXTURE_FILTER: TextureFilterSetup = {
  anisotropy: 1,
  filter: 'classic'
};

/** Reads the filtering from a resolver's parameters; anything unknown is Classic, so all-classic changes nothing. */
// spec: docs/modern-rendering/quality-tiers.md#texture-filtering-and-view-distance-as-built-t-465
export const textureFilterSetupOf = (
  params: Readonly<Record<string, unknown>>
): TextureFilterSetup => {
  if (params['textures.filter'] !== 'trilinear') return CLASSIC_TEXTURE_FILTER;

  const anisotropy = params['textures.anisotropy'];

  return {
    anisotropy:
      typeof anisotropy === 'number' && anisotropy >= 1
        ? Math.min(16, Math.floor(anisotropy))
        : 1,
    filter: 'trilinear'
  };
};

/** three.js filter constants as numbers (r187 `constants.js`), so this module stays free of three. */
export const FILTERS = {
  linear: 1006,
  linearMipmapLinear: 1008,
  linearMipmapNearest: 1007,
  nearestMipmapLinear: 1005,
  nearestMipmapNearest: 1004
} as const;

/** The sampling state of one texture that the feature reads and writes. */
export type FilterState = {
  readonly anisotropy: number;
  readonly magFilter: number;
  readonly minFilter: number;
};

/** What a texture says about itself, as far as eligibility goes. */
export type TextureFacts = FilterState & {
  readonly isDepthTexture?: boolean;
  readonly isRenderTargetTexture?: boolean;
  readonly isStorageTexture?: boolean;
};

/**
 * Whether a texture is a world texture the setting may change: a sampled image with mips and a linear magnification
 * (terrain, shapes, interiors, sky, particles), never a render target, depth or storage texture (the frame's own
 * buffers keep theirs; a lookup table is not mipmapped or not linear, so it keeps its own too).
 */
export const isFilterable = (texture: TextureFacts) =>
  texture.isRenderTargetTexture !== true &&
  texture.isDepthTexture !== true &&
  texture.isStorageTexture !== true &&
  texture.magFilter === FILTERS.linear &&
  (texture.minFilter === FILTERS.linearMipmapNearest ||
    texture.minFilter === FILTERS.linearMipmapLinear);

/**
 * The sampling a Modern level gives an eligible texture: trilinear (`LinearMipmapLinearFilter`, which WebGPU needs for
 * any anisotropy: r187 `WebGPUTextureUtils.js:187-191`) and the level's anisotropy capped by the device.
 */
export const modernFilterOf = (
  setup: TextureFilterSetup,
  maxAnisotropy: number
): FilterState => ({
  anisotropy: Math.max(1, Math.min(setup.anisotropy, maxAnisotropy)),
  magFilter: FILTERS.linear,
  minFilter: FILTERS.linearMipmapLinear
});
