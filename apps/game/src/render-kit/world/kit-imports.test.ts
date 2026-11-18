import { Glob } from 'bun';
// The kit's world folder imports nothing from the renderer (T-392: the dev-asset fetch helpers moved to
// `engine/assets/`; `docs/specs/game/engine/file-layout.md` "Import zones").
import { expect, test } from 'bun:test';
import { join } from 'node:path';

// spec: docs/specs/game/engine/file-layout.md
test('no file under render-kit/world/ imports from renderer/', async () => {
  const offending: string[] = [];

  for await (const file of new Glob('*.ts').scan(import.meta.dir)) {
    const text = await Bun.file(join(import.meta.dir, file)).text();

    for (const match of text.matchAll(
      /from\s+'([^']+)'|import\(\s*'([^']+)'/g
    )) {
      const specifier = match[1] ?? match[2] ?? '';

      if (/(^|\/)renderer\//.test(specifier)) {
        offending.push(`${file}: ${specifier}`);
      }
    }
  }

  expect(offending).toEqual([]);
});
