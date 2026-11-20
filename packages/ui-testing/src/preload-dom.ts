// spec: docs/specs/ui/testing.md#the-shared-setup
// The Bun test preload for DOM tests (`bunfig.toml` `[test] preload`): a DOM (jsdom, `dom.ts`) on the globals, Solid compiled
// for the DOM on its browser development builds, Testing Library's jest-dom matchers on Bun's `expect`, ui-sdk's
// strict mode (its development warnings throw), tween time under the test's control, and a cleanup after every test
// that unmounts what it rendered and fails on a tween left running.
import { registerDom } from './dom.ts';

// WHY: the DOM goes on the globals before any other module loads: anime.js and ui-sdk read `window` at import time.
registerDom({ height: 720, width: 1280 });

declare global {
  var __UI_SDK_STRICT__: boolean | undefined;
}
globalThis.__UI_SDK_STRICT__ = true;
// WHY: our own `afterEach` below cleans up; the library's own would run without the tween check.
process.env.STL_SKIP_AUTO_CLEANUP = 'true';

const { registerSolid } = await import('./solid-plugin.ts');
registerSolid('dom');

// Imported after the plugin, so they load Solid's browser builds.
const { afterEach, beforeEach, expect } = await import('bun:test');
const jestDom = await import('@testing-library/jest-dom/matchers');
const { cleanup } = await import('@solidjs/testing-library');
const { installTweenClock, leakedTweens, resetTweenClock, resumeTweenClock } =
  await import('./time.ts');

// WHY: the module has named exports only, but its `export =` typing adds a `default` that `extend` would take for a
// matcher; only the named matchers go in.
const matchers: Parameters<typeof expect.extend>[0] = Object.fromEntries(
  Object.entries(jestDom).filter(([name]) => name !== 'default')
);
expect.extend(matchers);
installTweenClock();

beforeEach(() => {
  resumeTweenClock();
});

afterEach(() => {
  cleanup();
  const left = leakedTweens();
  resetTweenClock();
  if (left > 0) {
    throw new Error(
      `${String(left)} tween(s) still running after the test unmounted everything: a component did not cancel its tweens on disposal`
    );
  }
});
