// spec: docs/specs/ui/hud.md#icons
// spec: docs/specs/ui/hud.md#digit-glyphs
// ADR 0042
import { describe, expect, test } from 'bun:test';

import { loadUiBundle, UI_BUNDLE } from './ui-bundle.ts';

const VERSION = '2026-11-20-8.17.45';
const BASE = 'https://cdn.test/assets/';
const SHA = 'a'.repeat(64);

/** A small atlas manifest. */
const ATLAS = JSON.stringify({
  cells: { stopwatch: [0, 0, 16, 18] },
  size: [64, 47]
});
/** A glyph atlas with one font. */
const GLYPHS = JSON.stringify({
  fonts: {
    Ozone_24: {
      baseline: 20,
      chars: [[0, 4, 0, 11, 15, 0, 15, 13]],
      height: 24,
      remap: [0],
      sheets: [{ file: 'glyphs.webp', height: 266, width: 512 }]
    }
  },
  size: [512, 266],
  version: 1
});

/**
 * A release folder served from memory: the index, the bundle's manifest and its files.
 * @param files the bundle's JSON files by name under `client/ui/atlas/`, each with a `.webp` beside it
 * @param change edits the manifest before it is served
 * @returns the fetch and the URLs it was asked for
 */
const release = (
  files: Readonly<Record<string, string>>,
  change: (manifest: { files: Record<string, unknown> }) => void = () =>
    undefined
) => {
  const folder = `${BASE}${VERSION}/`;
  const listed: Record<string, unknown> = {};
  const served = new Map<string, string>();
  for (const [name, text] of Object.entries(files)) {
    const bytes = new TextEncoder().encode(text).byteLength;
    listed[`client/ui/atlas/${name}.json`] = {
      bytes,
      kind: 'json',
      sha256: SHA
    };
    listed[`client/ui/atlas/${name}.webp`] = {
      bytes: 1,
      kind: 'image',
      sha256: SHA
    };
    served.set(`${folder}ui/atlases/client/ui/atlas/${name}.json`, text);
  }
  const manifest = {
    bundle: UI_BUNDLE,
    dependencies: [],
    files: listed,
    roles: { atlas: Object.keys(listed) }
  };
  change(manifest);
  served.set(
    `${folder}index.json`,
    JSON.stringify({
      assets: VERSION,
      bundles: { [UI_BUNDLE]: 'ui/atlases/manifest.json' }
    })
  );
  served.set(`${folder}ui/atlases/manifest.json`, JSON.stringify(manifest));
  const asked: string[] = [];
  return {
    asked,
    io: {
      base: BASE,
      /** Answers from memory, 404 for anything else. */
      fetch: (url: string) => {
        asked.push(url);
        const text = served.get(url);
        return Promise.resolve(
          text === undefined
            ? new Response('', { status: 404 })
            : new Response(text)
        );
      },
      version: VERSION
    }
  };
};

describe('loadUiBundle', () => {
  test('reads the icon and glyph atlases through the pinned version and the manifest, never a dev route', async () => {
    const { asked, io } = release({
      general: ATLAS,
      glyphs: GLYPHS,
      weapons: ATLAS
    });
    const bundle = await loadUiBundle(io);
    if (bundle instanceof Error) throw bundle;
    const folder = `${BASE}${VERSION}/ui/atlases/client/ui/atlas/`;
    expect(bundle.general?.url).toBe(`${folder}general.webp`);
    expect(bundle.weapons?.manifest.cells.stopwatch).toEqual([0, 0, 16, 18]);
    expect(bundle.glyphs.get('Ozone_24')?.sheets[0]?.url).toBe(
      `${folder}glyphs.webp`
    );
    expect(bundle.glyphs.get('Ozone_24')?.metrics.chars[0]?.x).toBe(4);
    expect(asked.some((url) => url.includes('/__dev/'))).toBe(false);
    expect(asked[0]).toBe(`${BASE}${VERSION}/index.json`);
  });

  test('a file whose size differs from its manifest, or a missing glyph atlas, leaves only that piece out', async () => {
    const { io } = release({ general: ATLAS, weapons: ATLAS }, (manifest) => {
      manifest.files['client/ui/atlas/general.json'] = {
        bytes: 3,
        kind: 'json',
        sha256: SHA
      };
    });
    const bundle = await loadUiBundle(io);
    if (bundle instanceof Error) throw bundle;
    expect(bundle.general).toBeUndefined();
    expect(bundle.weapons).toBeDefined();
    expect(bundle.glyphs.size).toBe(0);
  });

  test('a version without the bundle, or another version, is an error', async () => {
    const { io } = release({ general: ATLAS });
    expect(
      await loadUiBundle({ ...io, version: '2026-11-18-8.10.13' })
    ).toBeInstanceOf(Error);
    /**
     * An index without the bundle.
     * @param url the file
     * @returns the index, or 404
     */
    const fetchOther = (url: string) =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            assets: VERSION,
            bundles: { 'hud/classic': 'x.json' }
          }),
          {
            status: url.endsWith('index.json') ? 200 : 404
          }
        )
      );
    expect(await loadUiBundle({ ...io, fetch: fetchOther })).toBeInstanceOf(
      Error
    );
  });
});
