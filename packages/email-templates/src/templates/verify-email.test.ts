// spec: docs/specs/networking/accounts.md#e-mail-verification

import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { LOCALES } from '../locale';
import {
  ALLOWED_PLACEHOLDERS,
  extractPlaceholders,
  PLACEHOLDERS
} from '../placeholders';
import { GENERATED_OUTPUT_DIR } from './password-reset';
import { renderVerifyEmail } from './verify-email';

/** The placeholders a verify-email message keeps: everything but the reset's minutes. */
const EXPECTED = [...ALLOWED_PLACEHOLDERS]
  .filter((token) => token !== PLACEHOLDERS.minutes)
  .toSorted();

describe('verify-email e-mail template', () => {
  test('renders en and pt-BR with only its placeholders left', async () => {
    for (const locale of LOCALES) {
      const rendered = await renderVerifyEmail(locale);

      expect('ok' in rendered).toBe(true);
      if (!('ok' in rendered)) {
        continue;
      }

      for (const part of [rendered.html, rendered.text, rendered.subject]) {
        expect(part).not.toContain('{%');
      }
      expect(rendered.subject).not.toContain('\n');

      expect([...extractPlaceholders(rendered.html)].toSorted()).toEqual(
        EXPECTED
      );
      // The plain text has no pictures, so no `{{assets}}`.
      expect([...extractPlaceholders(rendered.text)].toSorted()).toEqual(
        EXPECTED.filter((token) => token !== PLACEHOLDERS.assets)
      );
      expect(extractPlaceholders(rendered.subject).size).toBe(0);
      expect(rendered.html).toContain(`href="${PLACEHOLDERS.link}"`);
      expect(rendered.html).toContain('BOTZIN');
      expect(rendered.text).toContain(PLACEHOLDERS.link);
    }
  });

  test('committed generated files match a fresh render byte-for-byte', async () => {
    for (const locale of LOCALES) {
      const fresh = await renderVerifyEmail(locale);

      expect('ok' in fresh).toBe(true);
      if (!('ok' in fresh)) {
        continue;
      }

      /** Reads one committed generated file of this locale. */
      const read = (extension: string) =>
        readFile(
          join(GENERATED_OUTPUT_DIR, `verify-email.${locale}.${extension}`),
          'utf8'
        );

      expect(await read('html')).toBe(fresh.html);
      expect(await read('txt')).toBe(fresh.text);
      expect(await read('subject')).toBe(fresh.subject);
    }
  });
});
