// spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
import { loadClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';
import { frameFit, frameFitWidth } from '@botzin/ui-behaviours/scale';
import { render } from '@botzin/ui-testing/render';
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import type { MenuNavigation } from '../../pages/_menu-navigation.ts';
import type { MenuData } from './model.ts';

import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import {
  createTouchOnly,
  type TouchEnvironment,
  TouchOnlyContext
} from '../touch/touch-only.ts';
import { MenuContainer } from './MenuContainer.tsx';

/** The stage size every element reports while a test runs (jsdom lays nothing out). */
const stageSize = { height: 390, width: 844 };
const originalMatchMedia = Object.getOwnPropertyDescriptor(
  window,
  'matchMedia'
);
let restoreSize: (() => void) | undefined;
let fetchSpy: undefined | { mockRestore(): void };

/** A media query list with a fixed answer. */
const mediaList = (query: string, matches: boolean) =>
  ({
    /** No-op listener registration. */
    addEventListener: () => undefined,
    matches,
    media: query,
    /** No-op listener removal. */
    removeEventListener: () => undefined
  }) as unknown as MediaQueryList;

/** A media query list that never matches: a desktop with no touch rule. */
const noMatch = (query: string) => mediaList(query, false);

/** A touch-only browser: coarse, no fine pointer, no hover, five touch points. */
const touchEnvironment = (): TouchEnvironment => ({
  events: document,
  /** Matches only the coarse, non-hovering primary pointer. */
  matchMedia: (query) =>
    mediaList(query, query === '(hover: none) and (pointer: coarse)'),
  maxTouchPoints: 5,
  root: document.documentElement
});

/** Makes every element report the test's stage size, as a laid-out page would. */
const fakeLayout = () => {
  const proto = HTMLElement.prototype;
  const width = Object.getOwnPropertyDescriptor(proto, 'clientWidth');
  const height = Object.getOwnPropertyDescriptor(proto, 'clientHeight');
  Object.defineProperty(proto, 'clientWidth', {
    configurable: true,
    /** The test stage's width. */
    get: () => stageSize.width
  });
  Object.defineProperty(proto, 'clientHeight', {
    configurable: true,
    /** The test stage's height. */
    get: () => stageSize.height
  });
  return () => {
    if (width) Object.defineProperty(proto, 'clientWidth', width);
    if (height) Object.defineProperty(proto, 'clientHeight', height);
  };
};

/** Loads the compiled classic-menu WASM with no authored controls. */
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
    layouts: {},
    module,
    text: { creditslist: [], helplist: [], items: {} }
  };
};

const navigation: MenuNavigation = {
  /** No-op home transition for DOM tests. */
  home: () => undefined,
  href: 'https://botzin.test/en/',
  invite: null,
  /** Unused in these tests. */
  play: () => {
    throw new Error('no match in these tests');
  },
  /** Unused in these tests. */
  shareLobby: () => 'https://botzin.test/en/'
};

beforeEach(() => {
  window.matchMedia = noMatch;
  restoreSize = fakeLayout();
  const browser: {
    fetch(...args: Parameters<typeof fetch>): Promise<Response>;
  } = globalThis;
  fetchSpy = spyOn(browser, 'fetch').mockImplementation(() =>
    Promise.resolve(new Response(null, { status: 404 }))
  );
});

afterEach(() => {
  restoreSize?.();
  fetchSpy?.mockRestore();
  if (originalMatchMedia)
    Object.defineProperty(window, 'matchMedia', originalMatchMedia);
  else Reflect.deleteProperty(window, 'matchMedia');
  window.localStorage.clear();
  window.sessionStorage.clear();
  void setLocale('en', { reload: false });
});

/** Mounts the menu, touch-only or not, and waits for the first stage measurement. */
const mount = async (touch: boolean) => {
  const data = await loadFixture();
  const ui = render(() =>
    touch ? (
      <TouchOnlyContext value={createTouchOnly(undefined, touchEnvironment)}>
        <MenuContainer data={data} navigation={navigation} />
      </TouchOnlyContext>
    ) : (
      <MenuContainer data={data} navigation={navigation} />
    )
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  const stage = ui.container.querySelector<HTMLElement>('.classic-menu-stage');
  const frame = ui.container.querySelector<HTMLElement>('.classic-menu-frame');
  if (!stage || !frame) throw new Error('menu stage not rendered');
  return { frame, stage, ui };
};

/** The frame's applied box: left, top and scale from its inline style. */
const frameBox = (frame: HTMLElement) => ({
  left: frame.style.left,
  scale: frame.style.transform,
  top: frame.style.top
});

/** The inline style a fit gives the frame. */
const styleOf = (fit: ReturnType<typeof frameFit>) => ({
  left: `${String(fit.left)}px`,
  scale: `scale(${String(fit.scale)})`,
  top: `${String(fit.top)}px`
});

// Design section 9, check 5 and mutation 8: without touch-only the menu keeps frameFit at every size, adds no
// attribute and loads no touch chunk.
test.each([
  [844, 390],
  [1280, 720],
  [1024, 768],
  [390, 844]
])(
  'a %d x %d desktop stage keeps frameFit, no touch attribute and no rotate hint',
  async (width, height) => {
    stageSize.width = width;
    stageSize.height = height;
    const { frame, stage, ui } = await mount(false);
    expect(frameBox(frame)).toEqual(styleOf(frameFit(width, height)));
    expect(stage.hasAttribute('data-menu-fit')).toBe(false);
    expect(document.documentElement.hasAttribute('data-touch-only')).toBe(
      false
    );
    expect(ui.container.querySelector('[data-touch-rotate-hint]')).toBeNull();
  }
);

test('a touch-only 844 x 390 phone fits the frame to the width in a vertical scroller', async () => {
  stageSize.width = 844;
  stageSize.height = 390;
  const { frame, stage, ui } = await mount(true);
  expect(document.documentElement.hasAttribute('data-touch-only')).toBe(true);
  expect(stage.dataset.menuFit).toBe('width');
  expect(frameBox(frame)).toEqual(styleOf(frameFitWidth(844, 390)));
  expect(ui.container.querySelector('[data-touch-rotate-hint]')).toBeNull();
});

test('a touch-only 1024 x 768 tablet keeps frameFit', async () => {
  stageSize.width = 1024;
  stageSize.height = 768;
  const { frame, stage } = await mount(true);
  expect(stage.dataset.menuFit).toBe('contain');
  expect(frameBox(frame)).toEqual(styleOf(frameFit(1024, 768)));
});

test('a touch-only 390 x 844 phone held upright shows the rotate hint over the contained frame', async () => {
  stageSize.width = 390;
  stageSize.height = 844;
  const { frame, stage, ui } = await mount(true);
  expect(stage.dataset.menuFit).toBe('rotate');
  expect(frameBox(frame)).toEqual(styleOf(frameFit(390, 844)));
  const hint = await ui.findByRole('status');
  expect(hint.dataset.touchRotateHint).toBe('');
  expect(hint.textContent).toContain('Rotate your device');
});
