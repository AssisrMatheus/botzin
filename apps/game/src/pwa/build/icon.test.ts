// spec: docs/specs/release/offline.md#installing
import { expect, test } from 'bun:test';
import { inflateSync } from 'node:zlib';

import { BACKDROP, crc32, iconPng } from './icon.ts';
import { ICONS, webAppManifest } from './integration.ts';

/** The chunks of a PNG file: type, data and whether the CRC holds. */
const chunks = (png: Uint8Array) => {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const found: { crc: boolean; data: Uint8Array; type: string }[] = [];
  for (let at = 8; at < png.length;) {
    const length = view.getUint32(at);
    const type = new TextDecoder().decode(png.subarray(at + 4, at + 8));
    const data = png.subarray(at + 8, at + 8 + length);
    const crc =
      view.getUint32(at + 8 + length) ===
      crc32(png.subarray(at + 4, at + 8 + length));
    found.push({ crc, data, type });
    at += 12 + length;
  }
  return found;
};

test('the CRC-32 is the standard one', () => {
  expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcb_f4_39_26);
});

test('an icon is a valid RGBA PNG of its size, drawn in the backdrop colour at its corner when maskable', () => {
  const png = iconPng(48, true);
  expect([...png.subarray(0, 8)]).toEqual([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
  ]);
  const parts = chunks(png);
  expect(parts.map(({ type }) => type)).toEqual(['IHDR', 'IDAT', 'IEND']);
  expect(parts.every(({ crc }) => crc)).toBe(true);
  const header = new DataView(
    parts[0]?.data.buffer ?? new ArrayBuffer(0),
    parts[0]?.data.byteOffset
  );
  expect([
    header.getUint32(0),
    header.getUint32(4),
    header.getUint8(8),
    header.getUint8(9)
  ]).toEqual([48, 48, 8, 6]);
  const raw = inflateSync(parts[1]?.data ?? new Uint8Array(0));
  expect(raw.length).toBe(48 * (48 * 4 + 1));
  expect([...raw.subarray(1, 5)]).toEqual([...BACKDROP, 255]);
});

test('a non-maskable icon has transparent rounded corners', () => {
  const raw = inflateSync(chunks(iconPng(48))[1]?.data ?? new Uint8Array(0));
  expect(raw[4]).toBe(0);
});

test('the app is the site: id, scope and start are the site root, icons sit beside the manifest', () => {
  const manifest = webAppManifest('/', 'Botzin');
  expect(manifest).toMatchObject({
    display: 'fullscreen',
    id: '/',
    scope: '/',
    start_url: '/'
  });
  expect(
    manifest.icons.map(({ purpose, sizes }) => `${purpose} ${sizes}`)
  ).toEqual(['any 192x192', 'any 512x512', 'maskable 512x512']);
  expect(ICONS.every(({ file }) => !file.startsWith('/'))).toBe(true);
});
