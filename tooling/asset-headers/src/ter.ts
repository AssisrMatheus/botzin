import { AssetParseError, type Reader, report } from './reader.ts';

/** Stock TGE 1.4 `TerrainFile::FILE_VERSION`. */
const STOCK_TER_VERSION = 3;

/** `TerrainBlock::BlockSize` squared: heightmap, flag map and alpha maps are all 256x256. */
const BLOCK_CELLS = 256 * 256;

/** `TerrainBlock::MaterialGroups`. */
const MATERIAL_GROUPS = 8;

/** First version that stores the texture and heightfield scripts. */
const SCRIPT_VERSION = 3;

/** Parses a TER file (stock `constructTerrainFile`): heights, material map, material names, alpha maps, scripts. */
export const parseTer = (reader: Reader) => {
  const version = reader.u8();

  const headerError = reader.status();

  if (headerError) {
    return headerError;
  }

  if (version > STOCK_TER_VERSION || version === 0) {
    return new AssetParseError(
      'unsupported-version',
      `TER version ${String(version)} is outside 1..${String(STOCK_TER_VERSION)}`,
      0
    );
  }

  let minHeight = 0xffff;
  let maxHeight = 0;

  for (let cell = 0; cell < BLOCK_CELLS && !reader.failed(); cell++) {
    const height = reader.u16();

    minHeight = Math.min(minHeight, height);
    maxHeight = Math.max(maxHeight, height);
  }

  reader.skipArray(BLOCK_CELLS, 1, 'material and flag map');

  // Empty names shrink the loop bound, exactly as the engine does, so an unused slot costs one length byte.
  const materials: string[] = [];
  let bound = MATERIAL_GROUPS;

  while (materials.length < bound && !reader.failed()) {
    const name = reader.nameU8();

    if (name === '') {
      bound--;
    } else {
      materials.push(name);
    }
  }

  const alphaMaps = version === 1 ? 0 : materials.length;

  reader.skipArray(alphaMaps, BLOCK_CELLS, 'alpha maps');

  const scriptLengths: number[] = [];

  if (version >= SCRIPT_VERSION) {
    for (let script = 0; script < 2 && !reader.failed(); script++) {
      const length = reader.u32();

      reader.skipArray(length, 1, 'terrain script');
      scriptLengths.push(length);
    }
  }

  const error = reader.status();

  if (error) {
    return error;
  }

  if (reader.remaining() > 0) {
    return new AssetParseError(
      'bad-structure',
      `${String(reader.remaining())} unread bytes after the last record`,
      reader.position()
    );
  }

  return report('ter', String(version), {
    alphaMaps,
    heightfieldScriptBytes: scriptLengths[1] ?? 0,
    heightRange: `${String(minHeight)}..${String(maxHeight)}`,
    materials: materials.join(','),
    textureScriptBytes: scriptLengths[0] ?? 0
  });
};
