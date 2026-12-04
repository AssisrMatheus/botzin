// spec: docs/modern-rendering/quality-tiers.md#texture-quality
// spec: docs/specs/game/shell.md#the-match-hud
import { flush, render } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';

import { setDebugTextureQuality } from '../../engine/player-graphics.ts';
import {
  preloadCenterPrintSheets,
  PrintDialog,
  resetCenterPrintSheetCache
} from './CenterPrint.tsx';
import { parseFnf } from './fnf-font.ts';

/** Flushes pending microtasks so async fetch/blob/decode chains settle. */
const settle = async () => {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
};

/** Parses a one-glyph FNF fixture on sheet 7. */
const makeFont = () => {
  const font = parseFnf(
    'FNF\n1\nImpact_Bold_Italic_80\n1 9 32 251 80\n65\t7\t10\t20\t30\t40\t0\t30'
  );
  if (font instanceof Error) throw font;
  return font;
};

/** Installs fake CORS fetch + object URL helpers and returns a cleanup handle. */
const installSheetMocks = () => {
  const realFetch = globalThis.fetch;
  const realCreateObjectURL = URL.createObjectURL.bind(URL);
  const realRevokeObjectURL = URL.revokeObjectURL.bind(URL);
  const fetched: string[] = [];
  const objectUrls = new Map<string, string>();
  const revoked: string[] = [];
  let nextBlobId = 0;

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;

    expect(init?.mode).toBe('cors');
    expect(init?.credentials).toBe('omit');
    fetched.push(url);
    const blob = new Blob([url], { type: 'image/png' });

    return Promise.resolve({
      /** Returns the synthetic PNG blob. */
      blob: () => Promise.resolve(blob),
      ok: true
    } as Response);
  }) as unknown as typeof fetch;

  /** Allocates a deterministic blob URL for each fetched sheet. */
  URL.createObjectURL = (blob: Blob | MediaSource) => {
    const id = `blob:sheet-${String(nextBlobId++)}`;

    if (blob instanceof Blob) {
      objectUrls.set(id, id);
    }

    return id;
  };
  /** Records revoked object URLs. */
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url);
  };

  return {
    fetched,
    /** Restores global fetch and URL helpers. */
    restore: () => {
      globalThis.fetch = realFetch;
      URL.createObjectURL = realCreateObjectURL;
      URL.revokeObjectURL = realRevokeObjectURL;
    },
    revoked
  };
};

test('a live turn print requests only its glyph page in anonymous CORS mode, caches its object URL, and keeps native geometry until and after a tier swap', async () => {
  const realImage = globalThis.Image;
  const decodes = new Map<string, () => void>();
  const classic = '/__dev/gui-font/Impact_Bold_Italic_80007.png';
  const reviewed = '/__dev/reviewed-hud/impact_bold_italic_80007.png';
  const font = makeFont();
  /** A browser image whose decode completion the test controls. */
  class DeferredImage {
    crossOrigin = '';
    /** Requires CORS to be set before the browser starts the image request. */
    set src(url: string) {
      expect(this.crossOrigin).toBe('anonymous');
      this.url = url;
    }
    private url = '';
    /** Holds each decode until the test makes that page available. */
    decode() {
      return new Promise<void>((resolve) => {
        decodes.set(this.url, resolve);
      });
    }
  }
  resetCenterPrintSheetCache();
  const mocks = installSheetMocks();
  globalThis.Image = DeferredImage as unknown as typeof Image;
  setDebugTextureQuality('classic');
  const view = render(() => (
    <PrintDialog
      box={{ height: 600, width: 800 }}
      font={font}
      kind="center"
      print={{ lines: 1, text: 'AA', untilMs: 2000 }}
    />
  ));
  try {
    flush();
    await settle();
    expect(mocks.fetched).toEqual([classic]);
    const classicBlob = [...decodes.keys()][0] ?? '';
    expect(classicBlob).toStartWith('blob:');
    decodes.get(classicBlob)?.();
    await settle();
    flush();
    const glyph =
      view.container.querySelector<HTMLElement>('[aria-hidden=true]');
    expect(glyph?.style.backgroundImage).toContain(classicBlob);
    setDebugTextureQuality('high');
    flush();
    await settle();
    expect(mocks.fetched).toEqual([classic, reviewed]);
    expect(glyph?.style.backgroundImage).toContain(classicBlob);
    const reviewedBlob = [...decodes.keys()][1] ?? '';
    expect(reviewedBlob).toStartWith('blob:');
    decodes.get(reviewedBlob)?.();
    await settle();
    flush();
    expect(glyph?.style.backgroundImage).toContain(reviewedBlob);
    expect(glyph?.style.backgroundSize).toBe('256px 256px');
    expect(glyph?.style.backgroundPosition).toBe('-10px -20px');
    expect(glyph?.style.width).toBe('30px');
  } finally {
    view.unmount();
    globalThis.Image = realImage;
    setDebugTextureQuality(undefined);
    resetCenterPrintSheetCache();
    expect(mocks.revoked.length).toBe(2);
    mocks.restore();
  }
});

test('remounting PrintDialog across several messages fetches and decodes each sheet once per page (T-552)', async () => {
  const realImage = globalThis.Image;
  const decoded: string[] = [];
  const font = makeFont();
  /** Counts every Image src assignment and resolves decode on the next microtask. */
  class CountingImage {
    crossOrigin = '';
    /** Records the object URL and asserts anonymous CORS mode. */
    set src(url: string) {
      expect(this.crossOrigin).toBe('anonymous');
      expect(url).toStartWith('blob:');
      decoded.push(url);
    }
    /** Resolves decode immediately. */
    decode() {
      return Promise.resolve();
    }
  }
  resetCenterPrintSheetCache();
  const mocks = installSheetMocks();
  globalThis.Image = CountingImage as unknown as typeof Image;
  setDebugTextureQuality('high');
  try {
    for (let message = 0; message < 4; message++) {
      const view = render(() => (
        <PrintDialog
          box={{ height: 600, width: 800 }}
          font={font}
          kind="center"
          print={{ lines: 1, text: 'A', untilMs: 2000 + message }}
        />
      ));
      flush();
      await settle();
      flush();
      const glyph =
        view.container.querySelector<HTMLElement>('[aria-hidden=true]');
      expect(glyph?.style.backgroundImage).toContain(decoded[0] ?? '');
      view.unmount();
    }
    expect(mocks.fetched).toEqual([
      '/__dev/reviewed-hud/impact_bold_italic_80007.png'
    ]);
    expect(decoded.length).toBe(1);
  } finally {
    globalThis.Image = realImage;
    setDebugTextureQuality(undefined);
    resetCenterPrintSheetCache();
    mocks.restore();
  }
});

test('preloadCenterPrintSheets decodes all sheets once at match start so subsequent messages make zero requests (T-552)', async () => {
  const realImage = globalThis.Image;
  const decoded: string[] = [];
  const font = parseFnf(
    'FNF\n1\nImpact_Bold_Italic_80\n1 3 32 251 80\n65\t2\t10\t20\t30\t40\t0\t30'
  );
  if (font instanceof Error) throw font;
  /** Counts every Image src assignment and resolves decode on the next microtask. */
  class CountingImage {
    crossOrigin = '';
    /** Records the object URL and asserts anonymous CORS mode. */
    set src(url: string) {
      expect(this.crossOrigin).toBe('anonymous');
      expect(url).toStartWith('blob:');
      decoded.push(url);
    }
    /** Resolves decode immediately. */
    decode() {
      return Promise.resolve();
    }
  }
  resetCenterPrintSheetCache();
  const mocks = installSheetMocks();
  globalThis.Image = CountingImage as unknown as typeof Image;
  setDebugTextureQuality('high');
  try {
    preloadCenterPrintSheets(font);
    await settle();
    expect(mocks.fetched).toEqual([
      '/__dev/reviewed-hud/impact_bold_italic_80000.png',
      '/__dev/reviewed-hud/impact_bold_italic_80001.png',
      '/__dev/reviewed-hud/impact_bold_italic_80002.png'
    ]);
    expect(decoded.length).toBe(3);

    const view = render(() => (
      <PrintDialog
        box={{ height: 600, width: 800 }}
        font={font}
        kind="center"
        print={{ lines: 1, text: 'A', untilMs: 2000 }}
      />
    ));
    flush();
    const glyph =
      view.container.querySelector<HTMLElement>('[aria-hidden=true]');
    expect(glyph?.style.backgroundImage).toContain(decoded[2] ?? '');
    expect(mocks.fetched.length).toBe(3);
    expect(decoded.length).toBe(3);
    view.unmount();
  } finally {
    globalThis.Image = realImage;
    setDebugTextureQuality(undefined);
    resetCenterPrintSheetCache();
    mocks.restore();
  }
});
