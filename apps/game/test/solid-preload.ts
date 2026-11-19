// spec: docs/specs/game/shell.md#solid
// `bun test` loads `.tsx` through Solid's compiler (ADR 0034): Bun's own transpiler knows only React's JSX transforms, and
// Solid compiles JSX into DOM or server-render calls itself. Tests run under Bun's `node` export condition, which picks
// the server builds of `solid-js` and `@solidjs/web`, so the JSX is compiled for that renderer (`generate: 'ssr'`), without
// hydration markers, and a test renders markup with `renderToString`.
import { transform } from '@solidjs/compiler';
import { plugin } from 'bun';

plugin({
  name: 'botzin-solid-jsx',
  /**
   * Compiles each `.tsx` and `.jsx` file before Bun loads it; the output keeps its TypeScript, so Bun strips the types.
   * @param build the plugin builder
   */
  setup(build) {
    build.onLoad({ filter: /\.[jt]sx$/ }, async ({ path }) => {
      const { code } = transform(await Bun.file(path).text(), {
        filename: path,
        generate: 'ssr',
        hydratable: false
      });

      return { contents: code, loader: 'ts' };
    });
  }
});
