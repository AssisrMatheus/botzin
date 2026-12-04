// spec: docs/modern-rendering/quality-tiers.md#texture-quality
import { flush, render } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';

import { setDebugTextureQuality } from '../../engine/player-graphics.ts';
import { PrintDialog } from './CenterPrint.tsx';
import { parseFnf } from './fnf-font.ts';

test('a live turn print requests only its glyph page and keeps native geometry until and after a tier swap', async () => {
  const realImage = globalThis.Image;
  const requests = new Map<string, () => void>();
  const classic = '/__dev/gui-font/Impact_Bold_Italic_80007.png';
  const reviewed = '/__dev/reviewed-hud/impact_bold_italic_80007.png';
  const font = parseFnf(
    'FNF\n1\nImpact_Bold_Italic_80\n1 9 32 251 80\n65\t7\t10\t20\t30\t40\t0\t30'
  );
  if (font instanceof Error) throw font;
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
        requests.set(this.url, resolve);
      });
    }
  }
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
    expect([...requests.keys()]).toEqual([classic]);
    requests.get(classic)?.();
    await Promise.resolve();
    flush();
    const glyph =
      view.container.querySelector<HTMLElement>('[aria-hidden=true]');
    expect(glyph?.style.backgroundImage).toContain(classic);
    setDebugTextureQuality('high');
    flush();
    expect([...requests.keys()]).toEqual([classic, reviewed]);
    expect(glyph?.style.backgroundImage).toContain(classic);
    requests.get(reviewed)?.();
    await Promise.resolve();
    flush();
    expect(glyph?.style.backgroundImage).toContain(reviewed);
    expect(glyph?.style.backgroundSize).toBe('256px 256px');
    expect(glyph?.style.backgroundPosition).toBe('-10px -20px');
    expect(glyph?.style.width).toBe('30px');
  } finally {
    view.unmount();
    globalThis.Image = realImage;
    setDebugTextureQuality(undefined);
  }
});
