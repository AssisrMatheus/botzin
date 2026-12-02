import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

test('network endpoints are configured rather than hard-coded in production source', async () => {
  const roots = [
    new URL('../../../', import.meta.url),
    new URL('../../../../../../packages/transport/src/', import.meta.url),
    new URL('../../../../../../packages/relay-transport/src/', import.meta.url)
  ];
  const found: string[] = [];
  for (const root of roots) {
    const glob = new Bun.Glob('**/*.{ts,tsx,js,jsx,mjs,cjs,astro,json,css}');
    for await (const name of glob.scan({ cwd: fileURLToPath(root) })) {
      if (name.endsWith('.test.ts') || name.endsWith('.test.tsx')) continue;
      // The JSON-LD vocabulary identifies structured data. The browser never connects to this URL.
      const source = (await readFile(new URL(name, root), 'utf8')).replaceAll(
        "'@context': 'https://schema.org'",
        ''
      );
      if (
        /(?:wss?|https?):\/\/[a-z0-9\x5b]|(?:stuns?|turns?):[a-z0-9\x5b]/iu.test(
          source
        )
      )
        found.push(name);
    }
  }
  expect(found).toEqual([]);
});
