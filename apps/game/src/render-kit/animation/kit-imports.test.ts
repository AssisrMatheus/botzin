import { Glob } from 'bun';
// The kit's animation folder imports nothing from a scene or the renderer (T-383; `docs/specs/game/engine/file-layout.md`
// "Import zones": the kit decides how things look, never what a scene does).
import { expect, test } from 'bun:test';
import { join } from 'node:path';

// spec: docs/specs/game/engine/file-layout.md
test('no file under render-kit/animation/ imports from renderer/ or scenes/', async () => {
  const offending: string[] = [];

  for await (const file of new Glob('*.ts').scan(import.meta.dir)) {
    const text = await Bun.file(join(import.meta.dir, file)).text();

    for (const match of text.matchAll(
      /from\s+'([^']+)'|import\(\s*'([^']+)'/g
    )) {
      const specifier = match[1] ?? match[2] ?? '';

      if (/(^|\/)(renderer|scenes)\//.test(specifier)) {
        offending.push(`${file}: ${specifier}`);
      }
    }
  }

  expect(offending).toEqual([]);
});
