// The static shapes' bytes for the simulation (T-064): one MessagePack map from the content's shape key
// (`scene/woodbridge2.dts`) to the original DTS file's bytes, which `botzin_sim_create_with_shapes` reads
// (`packages/sim/src/statics_world.rs`). The shell only moves bytes; the Rust module parses the collision
// details. Written by hand because the map is the whole format: a map header, then string keys and `bin 32` values.

/** The statics of a map in the content: their shape keys, once each in file order, or undefined when malformed. */
export const staticShapeKeys = (content: unknown, mapId: string) => {
  const maps =
    typeof content === 'object' && content !== null && 'maps' in content
      ? content.maps
      : undefined;
  const map: unknown =
    typeof maps === 'object' && maps !== null
      ? Reflect.get(maps, mapId)
      : undefined;
  const statics =
    typeof map === 'object' && map !== null && 'statics' in map
      ? map.statics
      : undefined;

  if (!Array.isArray(statics)) {
    return undefined;
  }

  const keys = new Set<string>();

  for (const entry of statics as unknown[]) {
    const shape: unknown =
      typeof entry === 'object' && entry !== null
        ? Reflect.get(entry, 'shape')
        : undefined;

    if (typeof shape !== 'string') {
      return undefined;
    }

    keys.add(shape);
  }

  return [...keys];
};

/** The entries of a map's list in the content (`interiors`, `replicators`), or none when the map has no such list. */
const mapList = (content: unknown, mapId: string, list: string) => {
  const maps =
    typeof content === 'object' && content !== null && 'maps' in content
      ? content.maps
      : undefined;
  const map: unknown =
    typeof maps === 'object' && maps !== null
      ? Reflect.get(maps, mapId)
      : undefined;
  const entries: unknown =
    typeof map === 'object' && map !== null
      ? Reflect.get(map, list)
      : undefined;

  return Array.isArray(entries) ? (entries as unknown[]) : [];
};

/** The string `field` of every entry of a map's list, once each in file order, or undefined when an entry has none. */
const listedFiles = (
  content: unknown,
  mapId: string,
  list: string,
  field: string
) => {
  const files: string[] = [];

  for (const entry of mapList(content, mapId, list)) {
    const file: unknown =
      typeof entry === 'object' && entry !== null
        ? Reflect.get(entry, field)
        : undefined;

    if (typeof file !== 'string') {
      return undefined;
    }

    files.push(file);
  }

  return files;
};

/**
 * Every file the simulation reads for a map, once each: the statics' `.dts` keys, then the interiors' `.dif` keys
 * (`interiors[].interior`, T-228) then the replicators' `.dts` keys (`replicators[].shape`, T-230), as `blob_keys` of
 * `tooling/sim-derive` lists them. Undefined when the content's lists are malformed.
 */
export const blobShapeKeys = (content: unknown, mapId: string) => {
  const statics = staticShapeKeys(content, mapId);
  const interiors = listedFiles(content, mapId, 'interiors', 'interior');
  const replicators = listedFiles(content, mapId, 'replicators', 'shape');

  if (
    statics === undefined ||
    interiors === undefined ||
    replicators === undefined
  ) {
    return undefined;
  }

  return [...new Set([...statics, ...interiors, ...replicators])];
};

/** The dev route of a blob key's original file: an interior's `.dif`, or a shape's `.dts` (`scene/` is implied). */
export const blobKeyUrl = (key: string) =>
  key.toLowerCase().endsWith('.dif')
    ? `/interiors/${key}`
    : `/shapes/${key.replace('scene/', '')}`;

/** Encodes `shapes` as a MessagePack map of string keys to `bin 32` values. */
export const encodeShapeBlob = (shapes: ReadonlyMap<string, Uint8Array>) => {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  /** A big-endian unsigned integer of `width` bytes. */
  const uint = (value: number, width: 2 | 4) => {
    const bytes = new Uint8Array(width);
    const view = new DataView(bytes.buffer);

    if (width === 2) {
      view.setUint16(0, value);
    } else {
      view.setUint32(0, value);
    }

    return bytes;
  };

  parts.push(
    shapes.size < 16
      ? Uint8Array.of(0x80 | shapes.size)
      : Uint8Array.of(0xde, ...uint(shapes.size, 2))
  );

  for (const [key, bytes] of shapes) {
    const name = encoder.encode(key);

    parts.push(
      name.length < 32
        ? Uint8Array.of(0xa0 | name.length)
        : Uint8Array.of(0xd9, name.length),
      name,
      Uint8Array.of(0xc6, ...uint(bytes.length, 4)),
      bytes
    );
  }

  const blob = new Uint8Array(
    parts.reduce((sum, part) => sum + part.length, 0)
  );
  let at = 0;

  for (const part of parts) {
    blob.set(part, at);
    at += part.length;
  }

  return blob;
};
