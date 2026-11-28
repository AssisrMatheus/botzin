// spec: docs/specs/networking/accounts.md#password-reset

import { expect, test } from 'bun:test';
import { glob, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATES_DIR = fileURLToPath(new URL('./', import.meta.url));

/** Prevents MJML templates from opting out of EJS XML escaping. */
test('MJML templates never use raw EJS output', async () => {
  const templatePaths = await Array.fromAsync(
    glob('**/*.mjml', { cwd: TEMPLATES_DIR })
  );

  expect(templatePaths.length).toBeGreaterThan(0);

  for (const relativePath of templatePaths) {
    const source = await readFile(join(TEMPLATES_DIR, relativePath), 'utf8');
    expect(source).not.toContain('{%-');
  }
});
