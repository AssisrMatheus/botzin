// spec: docs/specs/ui/testing.md#the-shared-setup
// Bun loads `.tsx` through Solid's own compiler (ADR 0034): Bun's transpiler knows only React's JSX transforms, and
// Solid compiles JSX into DOM or server-render calls itself. One plugin, two targets:
// - `ssr`: the server builds of `solid-js` and `@solidjs/web` (what Bun's `node` export condition picks) and JSX compiled
//   for them, without hydration markers; a test renders markup with `renderToString`, with no DOM.
// - `dom`: the browser development builds and JSX compiled for the DOM, so effects, refs, events and `onSettled` run.
//   `bun test` takes `--conditions` on its command line but not from `bunfig.toml`, and the hooks run `bun test <file>`
//   plainly, so the plugin does the export-condition switch itself: the packages whose export maps branch on
//   `browser`/`node` or `development` load their browser development file in place of the one Bun picked.
// Both targets load ui-sdk's Solid components from the JSX source its `solid` export condition names, compiled here as
// the app's Vite plugin compiles them (`@solidjs/vite-plugin` resolves `solid`), not from its prebuilt `default` build;
// and both load a stylesheet import (`import './global.css'`, as the Storybook preview does) as an empty module: the test
// DOM computes no styles from Tailwind, and the classes a test checks are in the markup.
import { transform } from '@solidjs/compiler';
import { plugin } from 'bun';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Which renderer the JSX is compiled for. */
export type SolidTarget = 'dom' | 'ssr';

/**
 * The build each package's export map gives under the `browser` and `development` conditions, keyed by the file Bun
 * resolves under its default conditions (`node`, `bun`, `import`, `default`). Read from each package's `exports`:
 * `solid-js` and `@solidjs/web` list `worker`, `browser`, `deno`, `node` with `development` inside each, and
 * `@solidjs/signals` lists `test`/`development` (`dist/dev.js`) before `default` (`dist/prod/index.js`); the dev build
 * of `solid-js` reads `DEV` from the dev build of the signals; `storybook-solidjs-vite` lists `node` (`dist/node.js`)
 * before `import` (`dist/index.js`).
 */
const BROWSER_BUILDS: readonly (readonly [RegExp, string])[] = [
  [/([\\/]solid-js[\\/]dist[\\/])server(?:\.dev)?\.js$/u, '$1solid.dev.js'],
  [
    /([\\/]@solidjs[\\/]web[\\/]dist[\\/])server(?:\.dev)?\.js$/u,
    '$1web.dev.js'
  ],
  [/([\\/]@solidjs[\\/]signals[\\/]dist[\\/])prod[\\/]index\.js$/u, '$1dev.js'],
  [
    /([\\/]@solidjs[\\/]signals[\\/]dist[\\/])prod[\\/]attribution\.js$/u,
    '$1dev.attribution.js'
  ],
  // The Storybook framework's `node` entry is its main-config helper (`defineMain`); stories and the preview import
  // `definePreview` and `createJSXDecorator` from the browser entry its `import` condition names.
  [/([\\/]storybook-solidjs-vite[\\/]dist[\\/])node\.js$/u, '$1index.js'],
  // Its browser entry imports the Solid 1 renderer by name; its Vite preset aliases that import to the Solid 2 renderer
  // when the installed `solid-js` is 2 (`dist/framework/preset.js`, `resolveSolidRendererEntry`). The same swap here.
  [
    /([\\/]storybook-solidjs-vite[\\/]dist[\\/]renderer[\\/])solid-legacy\.js$/u,
    '$1solid-next.js'
  ]
];

/** A prebuilt file of `@ui-sdk/solid` (`dist/<name>.js`, directly in `dist/`). */
const UI_SDK_PREBUILT = /[\\/]@ui-sdk[\\/]solid[\\/]dist[\\/]([^\\/]+)\.js$/u;

/**
 * The file `@ui-sdk/solid`'s `solid` condition names for one of its prebuilt files: `dist/solid/<name>.jsx` for a
 * component, `dist/solid/<name>.js` for a module without JSX.
 * @param path the absolute path Bun resolved
 * @returns the source file, or undefined to load the file as it is
 */
export const uiSdkSourceOf = (path: string): string | undefined => {
  const match = UI_SDK_PREBUILT.exec(path);
  const name = match?.[1];
  if (match === null || name === undefined) return undefined;
  const dist = path.slice(0, path.length - name.length - '.js'.length);
  for (const extension of ['.jsx', '.js']) {
    const source = join(dist, 'solid', name + extension);
    if (existsSync(source)) return source;
  }
  return undefined;
};

/**
 * The browser file to load in place of a file Bun resolved, if it is one of the switched builds.
 * @param path the absolute path Bun resolved
 * @returns the replacement path, or undefined to load the file as it is
 */
export const browserBuildOf = (path: string): string | undefined => {
  for (const [pattern, replacement] of BROWSER_BUILDS) {
    if (pattern.test(path)) return path.replace(pattern, replacement);
  }
  return undefined;
};

/**
 * A module that re-exports another file, so every importer of the switched path shares one module instance.
 * @param path the file to re-export
 * @returns the loader result
 */
const reexport = (path: string) => ({
  contents: `export * from ${JSON.stringify(path)};`,
  loader: 'js' as const
});

/**
 * Registers the Solid JSX compiler (and, for `dom`, the browser-build switch) for every module Bun loads after it.
 * @param target the renderer the JSX is compiled for
 */
export const registerSolid = (target: SolidTarget): void => {
  plugin({
    name: `botzin-solid-${target}`,
    /**
     * Compiles each `.tsx` and `.jsx` file before Bun loads it (the output keeps its TypeScript, so Bun strips the
     * types), points ui-sdk at its JSX source, empties stylesheet imports and, for the DOM, points the switched
     * packages at their browser development builds.
     * @param build the plugin builder
     */
    setup(build) {
      build.onLoad({ filter: /\.[jt]sx$/u }, async ({ path }) => {
        const { code } = transform(await Bun.file(path).text(), {
          dev: target === 'dom',
          filename: path,
          generate: target,
          hydratable: false
        });
        return { contents: code, loader: 'ts' };
      });
      build.onLoad({ filter: /\.css$/u }, () => ({
        contents: 'export default {};',
        loader: 'js'
      }));
      build.onLoad({ filter: UI_SDK_PREBUILT }, async ({ path }) => {
        const source = uiSdkSourceOf(path);
        return source === undefined
          ? { contents: await Bun.file(path).text(), loader: 'js' as const }
          : reexport(source);
      });
      if (target === 'ssr') return;
      for (const [pattern, replacement] of BROWSER_BUILDS) {
        build.onLoad({ filter: pattern }, ({ path }) =>
          reexport(path.replace(pattern, replacement))
        );
      }
    }
  });
};
