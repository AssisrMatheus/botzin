// spec: docs/specs/game/player-attributes.md#avatar-screen
import { loadClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';
import { render, setupUser } from '@botzin/ui-testing/render';
import { afterEach, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import type { MenuNavigation } from '../../pages/_menu-navigation.ts';
import type { MenuLayouts } from './layout.ts';
import type { MenuData } from './model.ts';

import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import { MenuContainer } from './MenuContainer.tsx';

/** Replaces the browser request function so the offline menu makes no network call. */
const spyFetch = () => {
  const browser: {
    fetch(...args: Parameters<typeof fetch>): Promise<Response>;
  } = globalThis;
  return spyOn(browser, 'fetch');
};
let fetchSpy: ReturnType<typeof spyFetch> | undefined;

afterEach(() => {
  fetchSpy?.mockRestore();
  window.localStorage.clear();
  window.sessionStorage.clear();
  void setLocale('en', { reload: false });
});

/** Builds one original named control with a test-sized hit area. */
const control = (
  type: string,
  name: string,
  fields: Record<string, string> = {}
) => ({
  fields: { extent: '120 24', position: '0 0', ...fields },
  line: 1,
  name,
  parent: null,
  type
});

/** The ST row of `avatarMenuGui.gui` (`STdec`, `STinc`, `STValxp`, `STVal`) and the top-bar Avatar button. */
const LAYOUTS: MenuLayouts = {
  'avatarMenuGui.gui': [
    control('GuiBitmapButtonCtrl', 'STdec', {
      bitmap: './menu/options/dec',
      command: 'ChangeAttribute(STVal, 0);'
    }),
    control('GuiBitmapButtonCtrl', 'STinc', {
      bitmap: './menu/options/inc',
      command: 'ChangeAttribute(STVal, 1);'
    }),
    control('GuiTextCtrl', 'STValxp', {
      extent: '21 12',
      profile: 'GuiBotzin04RightColorTextProfile'
    }),
    control('GuiTextCtrl', 'STVal', {
      extent: '30 12',
      profile: 'GuiBotzin04TextProfile'
    })
  ],
  'InfoGui.gui': [
    control('GuiBitmapButtonCtrl', 'AvatarTOP', {
      bitmap: './menu/common/b01',
      command: 'Canvas.setContent(avatarMenuGui);'
    })
  ],
  'mainMenuGui.gui': []
};

/** Loads the compiled classic-menu WASM module with the ST-row fixture. */
const loadFixture = async (): Promise<MenuData> => {
  const module = await loadClassicMenuWasm(
    readFileSync(
      new URL(
        '../../../../../packages/classic-menu/dist/botzin_classic_menu.wasm',
        import.meta.url
      )
    )
  );
  if (module instanceof Error) throw module;
  return {
    artRoot: '/__dev/menu-art/en',
    layouts: LAYOUTS,
    module,
    text: { creditslist: [], helplist: [], items: {} }
  };
};

/** Navigation stub for a menu-only test. */
const navigation: MenuNavigation = {
  /** No-op home transition. */
  home: () => undefined,
  href: 'https://botzin.test/en/',
  invite: null,
  /** Unused here. */
  play: () => {
    throw new Error('Unexpected match launch');
  },
  /** Unused here. */
  shareLobby: () => {
    throw new Error('Unexpected invite');
  }
};

/** Reads one attribute number as drawn. */
const value = (name: string) =>
  document.querySelector(`[data-menu-value="${name}"]`)?.textContent;

/** Clicks the ST arrow drawn with `art` (`dec` or `inc`), with or without Shift, and lets the queued request settle. */
const press = async (art: 'dec' | 'inc', shiftKey = false) => {
  const arrow = document.querySelector(`[data-menu-art="options/${art}"]`);
  if (!arrow) throw new Error(`Missing ${art} arrow`);
  arrow.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey }));
  for (let tick = 0; tick < 5; tick++) await Promise.resolve();
};

test('an attribute arrow steps ten points, Shift steps one, and values fit their slots without an ellipsis', async () => {
  const user = setupUser();
  const data = await loadFixture();
  fetchSpy = spyFetch();
  fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'));
  const ui = render(() => (
    <MenuContainer data={data} navigation={navigation} />
  ));
  try {
    await user.click(ui.getByRole('button', { name: 'Avatar' }));
    // Default allocation: ST 100, 50 above the floor, nothing in the pool.
    expect(value('STValxp')).toBe('50');
    expect(value('STVal')).toBe('100');
    for (const name of ['STValxp', 'STVal'])
      expect(
        document
          .querySelector(`[data-menu-value="${name}"]`)
          ?.querySelector('[data-fit-label]')
      ).not.toBeNull();

    await press('dec');
    expect(value('STVal')).toBe('90');
    await press('dec', true);
    expect(value('STVal')).toBe('89');
    await press('inc');
    expect(value('STVal')).toBe('99');
    // Only one point is left in the pool: the ten-point step stops there.
    await press('inc');
    expect(value('STVal')).toBe('100');
    expect(value('STValxp')).toBe('50');
  } finally {
    ui.unmount();
  }
});
