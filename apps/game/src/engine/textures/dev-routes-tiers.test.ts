import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';

import {
  isWorldImageRoute,
  resolveDevRoute,
  textureVariantIndex,
  tierRoute,
  worldKtx2Gaps
} from '../../../dev-routes.mjs';

/** A classic file the converted pack holds on a prepared checkout (`work/converted`). */
const SKY = resolveDevRoute('/environment/sky_01.webp');
const PREPARED = SKY !== undefined && existsSync(SKY);

// spec: work/texture-contract.md (index and files on disk)
describe('the dev server answers texture tiers and KTX2 choices', () => {
  test('a tier route is the classic route with the tier before .ktx2', () => {
    expect(tierRoute('/environment/sky_01.webp', 'high')).toBe(
      '/environment/sky_01.high.ktx2'
    );
    expect(tierRoute('/player/bot01/player.ktx2.glb', 'ultra')).toBe(
      '/player/bot01/player.ultra.ktx2.glb'
    );
    expect(tierRoute('/interiors/pier.glb', 'low')).toBe(
      '/interiors/pier.low.ktx2.glb'
    );
    expect(tierRoute('/player/bot01/player.ktx2.glb', 'classic')).toBe(
      '/player/bot01/player.classic.ktx2.glb'
    );
  });

  // spec: docs/specs/ui/classic-menu.md#control-layout
  test('the menu artwork routes include every Avatar shop and room card frame', () => {
    for (const locale of ['en', 'br']) {
      const root = `/menu-art/${locale}`;
      for (const state of ['n', 'h', 'd']) {
        for (const stem of ['avatar/slot01', 'serverlist/bs01']) {
          const path = `${root}/${stem}_${state}.png`;
          expect(resolveDevRoute(path)).toEndWith(path);
        }
      }
      const lock = `${root}/serverlist/lock_n.png`;
      expect(resolveDevRoute(lock)).toEndWith(lock);
    }
  });

  test('world imagery is every texture or shape route but the DOM and 2D HUD families', () => {
    expect(isWorldImageRoute('/environment/sky_01.webp')).toBe(true);
    expect(isWorldImageRoute('/textures/world_1_light.webp')).toBe(true);
    expect(isWorldImageRoute('/windarrow.glb')).toBe(true);
    expect(isWorldImageRoute('/environment/sky_01.classic.ktx2')).toBe(false);
    expect(isWorldImageRoute('/hud/compass.png')).toBe(false);
    expect(isWorldImageRoute('/menu-art/en/lobby/icons.png')).toBe(false);
    expect(isWorldImageRoute('/mission-preview/world_1.png')).toBe(false);
  });

  test.if(PREPARED)(
    'a tier route resolves beside the file its classic route resolves to',
    () => {
      expect(resolveDevRoute('/environment/sky_01.high.ktx2')).toBe(
        SKY?.replace(/\.webp$/u, '.high.ktx2')
      );
      expect(resolveDevRoute('/nowhere/x.high.ktx2')).toBeUndefined();
      // The Classic sibling sits beside the classic file like a tier, for an image and for a `.ktx2.glb` too.
      expect(resolveDevRoute('/environment/sky_01.classic.ktx2')).toBe(
        SKY?.replace(/\.webp$/u, '.classic.ktx2')
      );
      expect(resolveDevRoute('/player/bot01/player.classic.ktx2.glb')).toMatch(
        /player\/bot01\/player\.classic\.ktx2\.glb$/u
      );
    }
  );

  test.if(PREPARED)(
    'the KTX2 gap audit names only world routes, each with its reason',
    () => {
      for (const gap of worldKtx2Gaps()) {
        expect(
          isWorldImageRoute(gap.route) || /\.\w+\.ktx2\.glb$/u.test(gap.route)
        ).toBe(true);
        expect(gap.reason.length).toBeGreaterThan(0);
      }
    }
  );

  test.if(PREPARED)(
    'every image route the index lists as KTX2 resolves to an existing .ktx2',
    () => {
      const { ktx2, variants, version } = textureVariantIndex();
      expect(version).toBe(1);
      expect(ktx2.length).toBeGreaterThan(0);
      for (const route of ktx2) {
        const file = resolveDevRoute(
          route.replace(/\.(?:webp|png)$/u, '.ktx2')
        );
        expect(file === undefined ? false : existsSync(file)).toBe(true);
      }
      for (const route of textureVariantIndex().classic) {
        const file = resolveDevRoute(tierRoute(route, 'classic'));
        expect(file === undefined ? false : existsSync(file)).toBe(true);
      }
      for (const [route, tiers] of Object.entries(variants))
        for (const tier of tiers) {
          const file = resolveDevRoute(tierRoute(route, tier));
          expect(file === undefined ? false : existsSync(file)).toBe(true);
        }
    }
  );
});
