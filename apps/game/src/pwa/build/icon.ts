// The installed app's icons, drawn for the port (never an original image, versions.md "The three versions"): a blue
// disc with a lime ring on the menu's steel backdrop, in the design tokens' primitive colours. Encoded as PNG at build
// time with Node's zlib. Pure apart from `deflateSync`.

import { deflateSync } from 'node:zlib';

/** An RGB colour. */
type Rgb = readonly [number, number, number];

/** `--game-primitive-color-steel-21`, the menu backdrop (`packages/design-system`). */
export const BACKDROP: Rgb = [0x2f, 0x34, 0x44];
/** `--game-primitive-color-azure-7`, the score display face. */
const FACE: Rgb = [0x2b, 0x8b, 0xe1];
/** `--game-primitive-color-lime-2`, the accent. */
const ACCENT: Rgb = [0xb5, 0xff, 0x02];

/** The backdrop as a CSS colour, for the web app manifest. */
export const BACKDROP_CSS = `#${BACKDROP.map((part) => part.toString(16).padStart(2, '0')).join('')}`;

/** The CRC-32 table of PNG chunks. */
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1)
    c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** The CRC-32 of bytes. */
export const crc32 = (bytes: Uint8Array) => {
  let crc = 0xff_ff_ff_ff;
  for (const byte of bytes)
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
};

/** One PNG chunk: length, type, data, CRC of type and data. */
const chunk = (type: string, data: Uint8Array) => {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
};

/** The colour of one point of the icon, in unit coordinates (0..1), and whether it is inside the icon's shape. */
const sample = (x: number, y: number, maskable: boolean): Rgb | undefined => {
  // A maskable icon fills its square (the platform crops it); the other keeps rounded corners.
  const corner = 0.18;
  const cx = Math.min(Math.max(x, corner), 1 - corner);
  const cy = Math.min(Math.max(y, corner), 1 - corner);
  if (!maskable && Math.hypot(x - cx, y - cy) > corner) return undefined;
  // Everything drawn stays inside the maskable safe zone (a centred circle of radius 0.4).
  const r = Math.hypot(x - 0.5, y - 0.5);
  if (r < 0.2) return FACE;
  if (r >= 0.25 && r < 0.31) return ACCENT;
  return BACKDROP;
};

/** Draws the icon as RGBA rows, four samples per pixel. */
const pixels = (size: number, maskable: boolean) => {
  const stride = size * 4 + 1;
  const raw = new Uint8Array(stride * size);
  const offsets = [0.25, 0.75];
  for (let py = 0; py < size; py += 1) {
    raw[py * stride] = 0;
    for (let px = 0; px < size; px += 1) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      for (const oy of offsets)
        for (const ox of offsets) {
          const colour = sample((px + ox) / size, (py + oy) / size, maskable);
          if (colour === undefined) continue;
          red += colour[0];
          green += colour[1];
          blue += colour[2];
          alpha += 1;
        }
      const at = py * stride + 1 + px * 4;
      raw[at] = alpha === 0 ? 0 : Math.round(red / alpha);
      raw[at + 1] = alpha === 0 ? 0 : Math.round(green / alpha);
      raw[at + 2] = alpha === 0 ? 0 : Math.round(blue / alpha);
      raw[at + 3] = Math.round((alpha / 4) * 255);
    }
  }
  return raw;
};

/** The icon as a PNG file of `size` × `size` pixels. */
// spec: docs/specs/release/offline.md#installing
export const iconPng = (size: number, maskable = false) => {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, size);
  view.setUint32(4, size);
  header.set([8, 6, 0, 0, 0], 8);
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels(size, maskable))),
    chunk('IEND', new Uint8Array(0))
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};
