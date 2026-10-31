// T-094: count each uploaded GPU texture once. The probe runs before the page creates its WebGPU device.

/** One live uploaded GPU allocation and the data lengths written to its compressed mip levels. */
export type TextureUpload = {
  readonly format: string;
  readonly height: number;
  readonly layers: number;
  readonly levelBytes: Readonly<Record<string, number>>;
  readonly levels: number;
  readonly width: number;
};

/** Source installed through CDP before navigation; records actual writeTexture source byte lengths. */
export const TEXTURE_UPLOAD_PROBE = `(() => {
  const records = new Map();
  const create = GPUDevice.prototype.createTexture;
  GPUDevice.prototype.createTexture = function(desc) {
    const texture = create.call(this, desc);
    const size = Array.isArray(desc.size) ? desc.size : [desc.size.width, desc.size.height ?? 1, desc.size.depthOrArrayLayers ?? 1];
    const record = { width:size[0], height:size[1] ?? 1, layers:size[2] ?? 1, levels:desc.mipLevelCount ?? 1, format:desc.format, levelBytes:{}, uploaded:false, destroyed:false };
    records.set(texture, record);
    const destroy = texture.destroy.bind(texture);
    texture.destroy = () => { record.destroyed = true; return destroy(); };
    return texture;
  };
  for (const name of ['copyExternalImageToTexture', 'writeTexture']) {
    const original = GPUQueue.prototype[name];
    GPUQueue.prototype[name] = function(...args) {
      const destination = args[name === 'writeTexture' ? 0 : 1];
      const record = records.get(destination.texture);
      if (record) {
        record.uploaded = true;
        if (name === 'writeTexture') record.levelBytes[destination.mipLevel ?? 0] = args[1].byteLength;
      }
      return original.apply(this, args);
    };
  }
  window.__botzinTextureUploads = () => [...records.values()].filter(record => record.uploaded && !record.destroyed);
})()`;

/** A format's texel block: its size in texels and the bytes one block occupies. */
type BlockFormat = {
  readonly blockBytes: number;
  readonly blockHeight: number;
  readonly blockWidth: number;
};

/** Maps format names to blocks of the given size; `groups` lists the names that share one block byte size. */
const blockTable = (
  blockWidth: number,
  blockHeight: number,
  groups: readonly (readonly [number, readonly string[]])[]
) => {
  const table = new Map<string, BlockFormat>();
  for (const [blockBytes, names] of groups) {
    for (const name of names)
      table.set(name, { blockBytes, blockHeight, blockWidth });
  }
  return table;
};

/**
 * Texel block copy footprint of the uncompressed colour formats an upload can use. Source: the WebGPU spec, section
 * "Texture Format Capabilities", the "Plain color formats" table (https://www.w3.org/TR/webgpu/#plain-color-formats).
 * `rgba8unorm` and `rgba8unorm-srgb` are the KTX2 loader's RGBA32 fallback; the 16-bit float formats are its HDR
 * targets.
 */
const PLAIN_FORMATS = blockTable(1, 1, [
  [1, ['r8unorm', 'r8snorm', 'r8uint', 'r8sint']],
  [2, ['rg8unorm', 'rg8snorm', 'rg8uint', 'rg8sint']],
  [2, ['r16uint', 'r16sint', 'r16float']],
  [
    4,
    [
      'r32float',
      'r32uint',
      'r32sint',
      'rgba8unorm',
      'rgba8unorm-srgb',
      'rgba8snorm',
      'rgba8uint',
      'rgba8sint',
      'bgra8unorm',
      'bgra8unorm-srgb',
      'rgb9e5ufloat',
      'rgb10a2uint',
      'rgb10a2unorm',
      'rg11b10ufloat',
      'rg16uint',
      'rg16sint',
      'rg16float'
    ]
  ],
  [
    8,
    [
      'rg32float',
      'rg32uint',
      'rg32sint',
      'rgba16uint',
      'rgba16sint',
      'rgba16float'
    ]
  ],
  [16, ['rgba32uint', 'rgba32sint', 'rgba32float']]
]);

/**
 * Block formats from the WebGPU spec, section "Texture Format Capabilities", the "Compressed formats" tables
 * (https://www.w3.org/TR/webgpu/#compressed-formats): every BC, ETC2 and EAC format is a 4x4 block of 8 or 16 bytes.
 * The sRGB variants share the size of their unorm format.
 */
const COMPRESSED_FORMATS = blockTable(4, 4, [
  [
    8,
    [
      'bc1-rgba-unorm',
      'bc1-rgba-unorm-srgb',
      'bc4-r-unorm',
      'bc4-r-snorm',
      'etc2-rgb8unorm',
      'etc2-rgb8unorm-srgb',
      'etc2-rgb8a1unorm',
      'etc2-rgb8a1unorm-srgb',
      'eac-r11unorm',
      'eac-r11snorm'
    ]
  ],
  [
    16,
    [
      'bc2-rgba-unorm',
      'bc2-rgba-unorm-srgb',
      'bc3-rgba-unorm',
      'bc3-rgba-unorm-srgb',
      'bc5-rg-unorm',
      'bc5-rg-snorm',
      'bc6h-rgb-ufloat',
      'bc6h-rgb-float',
      'bc7-rgba-unorm',
      'bc7-rgba-unorm-srgb',
      'etc2-rgba8unorm',
      'etc2-rgba8unorm-srgb',
      'eac-rg11unorm',
      'eac-rg11snorm'
    ]
  ]
]);

/** ASTC block dimensions, from the same table: every ASTC block is 16 bytes, whatever its footprint. */
const ASTC_BLOCKS = [
  '4x4',
  '5x4',
  '5x5',
  '6x5',
  '6x6',
  '8x5',
  '8x6',
  '8x8',
  '10x5',
  '10x6',
  '10x8',
  '10x10',
  '12x10',
  '12x12'
] as const;

const ASTC_FORMATS = new Map<string, BlockFormat>(
  ASTC_BLOCKS.flatMap((dimensions) => {
    const [blockWidth = 0, blockHeight = 0] = dimensions.split('x').map(Number);
    const format = { blockBytes: 16, blockHeight, blockWidth };
    return ['unorm', 'unorm-srgb'].map(
      (suffix) => [`astc-${dimensions}-${suffix}`, format] as const
    );
  })
);

/** Looks up a format's block; throws for a format outside the tables. */
const blockFormat = (format: string) => {
  const compressed = COMPRESSED_FORMATS.get(format) ?? ASTC_FORMATS.get(format);
  if (compressed) return { compressed: true, ...compressed };
  const uncompressed = PLAIN_FORMATS.get(format);
  if (uncompressed) return { compressed: false, ...uncompressed };
  throw new Error(`unrecognised uploaded texture format: ${format}`);
};

/**
 * Bytes one texture allocates for a full mip chain: each level is `ceil(w / blockWidth) * ceil(h / blockHeight)`
 * blocks of `blockBytes`, with the level size halving (floored, at least 1) per mip. Throws for a format outside the
 * tables above.
 */
export const textureFormatBytes = (
  format: string,
  width: number,
  height: number,
  levels: number
) => {
  const { blockBytes, blockHeight, blockWidth } = blockFormat(format);
  let total = 0;
  for (let level = 0; level < levels; level += 1) {
    total +=
      Math.ceil(Math.max(1, Math.floor(width / 2 ** level)) / blockWidth) *
      Math.ceil(Math.max(1, Math.floor(height / 2 ** level)) / blockHeight) *
      blockBytes;
  }
  return total;
};

/**
 * Sums the allocation size of every uploaded texture from the WebGPU block-size tables, mip chains included. For a
 * compressed format the probe's recorded `writeTexture` lengths must cover every level and each must hold at least
 * the table's size for that level; an incomplete upload or an unknown format throws.
 */
export const textureUploadBytes = (uploads: readonly TextureUpload[]) => {
  let total = 0;
  const targets = new Set<string>();
  for (const item of uploads) {
    if (item.layers !== 1)
      throw new Error('array texture upload accounting is not implemented');
    const { compressed } = blockFormat(item.format);
    if (compressed) {
      const recorded = Object.entries(item.levelBytes);
      if (recorded.length !== item.levels)
        throw new Error(`incomplete compressed mip uploads: ${item.format}`);
      for (const [level, bytes] of recorded) {
        const expected = textureFormatBytes(
          item.format,
          Math.max(1, Math.floor(item.width / 2 ** Number(level))),
          Math.max(1, Math.floor(item.height / 2 ** Number(level))),
          1
        );
        if (bytes < expected)
          throw new Error(
            `short compressed mip upload: ${item.format} level ${level} has ${String(bytes)} bytes, needs ${String(expected)}`
          );
      }
      targets.add(item.format);
    }
    total += textureFormatBytes(
      item.format,
      item.width,
      item.height,
      item.levels
    );
  }
  return {
    bytes: total,
    formats: [...targets].sort(),
    textures: uploads.length
  };
};
