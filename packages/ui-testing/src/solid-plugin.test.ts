// spec: docs/specs/ui/testing.md#the-shared-setup
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { browserBuildOf, uiSdkSourceOf } from './solid-plugin.ts';

describe('browserBuildOf', () => {
  test("Solid's server builds switch to the browser development builds, on either path separator", () => {
    expect(browserBuildOf('/n/solid-js/dist/server.js')).toBe(
      '/n/solid-js/dist/solid.dev.js'
    );
    expect(browserBuildOf('C:\\n\\@solidjs\\web\\dist\\server.dev.js')).toBe(
      'C:\\n\\@solidjs\\web\\dist\\web.dev.js'
    );
    expect(browserBuildOf('/n/@solidjs/signals/dist/prod/index.js')).toBe(
      '/n/@solidjs/signals/dist/dev.js'
    );
  });

  test("the Storybook framework's node entry and Solid 1 renderer switch to its browser entry and Solid 2 renderer", () => {
    expect(browserBuildOf('/n/storybook-solidjs-vite/dist/node.js')).toBe(
      '/n/storybook-solidjs-vite/dist/index.js'
    );
    expect(
      browserBuildOf('/n/storybook-solidjs-vite/dist/renderer/solid-legacy.js')
    ).toBe('/n/storybook-solidjs-vite/dist/renderer/solid-next.js');
  });

  test('any other file loads as it is', () => {
    expect(browserBuildOf('/n/solid-js/dist/solid.js')).toBeUndefined();
    expect(browserBuildOf('/n/other/dist/server.js')).toBeUndefined();
  });
});

describe('uiSdkSourceOf', () => {
  test("ui-sdk's prebuilt component loads from the JSX source its solid condition names", () => {
    const dist = join(
      mkdtempSync(join(tmpdir(), 'ui-sdk-')),
      '@ui-sdk',
      'solid',
      'dist'
    );
    mkdirSync(join(dist, 'solid'), { recursive: true });
    writeFileSync(join(dist, 'solid', 'button.jsx'), '');
    writeFileSync(join(dist, 'solid', 'agent.js'), '');
    expect(uiSdkSourceOf(join(dist, 'button.js'))).toBe(
      join(dist, 'solid', 'button.jsx')
    );
    expect(uiSdkSourceOf(join(dist, 'agent.js'))).toBe(
      join(dist, 'solid', 'agent.js')
    );
    expect(uiSdkSourceOf(join(dist, 'solid', 'button.jsx'))).toBeUndefined();
    expect(uiSdkSourceOf(join(dist, 'missing.js'))).toBeUndefined();
    expect(uiSdkSourceOf('/n/other/dist/button.js')).toBeUndefined();
  });
});
