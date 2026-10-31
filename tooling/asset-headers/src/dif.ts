import { AssetParseError, type Reader, report } from './reader.ts';

/** Stock TGE 1.4 `InteriorResource::smFileVersion`. */
const STOCK_DIF_VERSION = 44;

/** Stock TGE 1.4 `Interior::smFileVersion`, the version word that begins each detail level. */
const STOCK_INTERIOR_VERSION = 0;

const PNG_SIGNATURE_BYTES = 8;
const PNG_END_CHUNK = 'IEND';
/** A PNG chunk is length (4), type (4), data, CRC (4). */
const PNG_CHUNK_OVERHEAD = 12;
/** Mirrors the engine's own sanity bound on detail-level counts. */
const MAX_DETAIL_LEVELS = 256;

/** Skips an embedded preview PNG by walking its chunks to `IEND`. */
const skipPreviewPng = (reader: Reader) => {
  reader.skip(PNG_SIGNATURE_BYTES);

  while (!reader.failed()) {
    // PNG lengths are big-endian, unlike every other field in a DIF.
    const length =
      ((reader.u8() << 24) |
        (reader.u8() << 16) |
        (reader.u8() << 8) |
        reader.u8()) >>>
      0;
    const type = reader.text(4);

    reader.skipArray(length + PNG_CHUNK_OVERHEAD - 8, 1, 'PNG chunk');

    if (type === PNG_END_CHUNK) {
      return;
    }
  }
};

/** Parses the DIF resource header and the first detail level's header (stock `InteriorResource::read`). */
export const parseDif = (reader: Reader) => {
  const version = reader.u32();
  const previewIncluded = reader.u8();

  const headerError = reader.status();

  if (headerError) {
    return headerError;
  }

  if (version !== STOCK_DIF_VERSION) {
    return new AssetParseError(
      'unsupported-version',
      `DIF version ${String(version)} is not stock TGE's ${String(STOCK_DIF_VERSION)}`,
      0
    );
  }

  if (previewIncluded) {
    skipPreviewPng(reader);
  }

  const detailLevels = reader.u32();

  if (detailLevels === 0 || detailLevels > MAX_DETAIL_LEVELS) {
    return new AssetParseError(
      'bad-structure',
      `detail level count ${String(detailLevels)} is not in 1..${String(MAX_DETAIL_LEVELS)}`,
      reader.position()
    );
  }

  const interiorVersion = reader.u32();
  const detailLevel = reader.u32();
  const minPixels = reader.u32();
  const bounds = Array.from({ length: 6 }, () =>
    Number(reader.f32().toFixed(2))
  );
  const error = reader.status();

  if (error) {
    return error;
  }

  if (interiorVersion !== STOCK_INTERIOR_VERSION) {
    return new AssetParseError(
      'unsupported-version',
      `Interior version ${String(interiorVersion)} is not stock TGE's ${String(STOCK_INTERIOR_VERSION)}`,
      reader.position()
    );
  }

  return report('dif', String(version), {
    boundingBox: bounds.join(' '),
    detailLevels,
    firstDetailLevel: detailLevel,
    firstDetailMinPixels: minPixels,
    interiorVersion,
    previewPng: previewIncluded ? 'yes' : 'no',
    sizeBytes: reader.bytes.length
  });
};
