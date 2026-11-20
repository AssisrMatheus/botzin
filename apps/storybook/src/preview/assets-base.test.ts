// spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
// ADR 0043
import { describe, expect, test } from 'bun:test';

import {
  DEFAULT_ASSETS_BASE,
  storyAssetsBaseOf,
  storyAssetsIndexUrl
} from './assets-base.ts';

/** The preview page as the owner opens it from another machine. */
const LAN_PREVIEW =
  'http://192.168.18.27:4321/iframe.html?id=hud-score--totals';

describe("Storybook's assets base", () => {
  test('defaults to the public folder beside the preview page, on whatever origin opened it', () => {
    expect(storyAssetsBaseOf({})).toBe(DEFAULT_ASSETS_BASE);
    expect(storyAssetsBaseOf({ PUBLIC_BOTZIN_ASSETS_BASE: '' })).toBe(
      DEFAULT_ASSETS_BASE
    );
    expect(storyAssetsIndexUrl(storyAssetsBaseOf({}), LAN_PREVIEW)).toBe(
      'http://192.168.18.27:4321/assets/dev/index.json'
    );
    expect(
      storyAssetsIndexUrl(
        storyAssetsBaseOf({}),
        'https://example.test/storybook/iframe.html'
      )
    ).toBe('https://example.test/storybook/assets/dev/index.json');
  });

  test('another origin in the env makes the stories request the assets there', () => {
    expect(
      storyAssetsIndexUrl(
        storyAssetsBaseOf({
          PUBLIC_BOTZIN_ASSETS_BASE: 'https://cdn.example.test/botzin'
        }),
        LAN_PREVIEW
      )
    ).toBe('https://cdn.example.test/botzin/dev/index.json');
  });
});
