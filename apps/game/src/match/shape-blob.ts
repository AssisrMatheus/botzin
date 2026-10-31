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
