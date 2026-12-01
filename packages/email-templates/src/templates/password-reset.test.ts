// spec: docs/specs/networking/accounts.md#password-reset

import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { LOCALES } from '../locale';
import {
  ALLOWED_PLACEHOLDERS,
  extractPlaceholders,
  PLACEHOLDERS
} from '../placeholders';
import {
  GENERATED_OUTPUT_DIR,
  renderPasswordResetEmail
} from './password-reset';

describe('password-reset e-mail template', () => {
  test('renders both locales with strict MJML validation and only the three allowed placeholders', async () => {
    for (const locale of LOCALES) {
      const rendered = await renderPasswordResetEmail(locale);

      expect('ok' in rendered).toBe(true);
      if (!('ok' in rendered)) {
        continue;
      }

      expect(rendered.html).not.toContain('{%');
      expect(rendered.text).not.toContain('{%');
      expect(rendered.subject).not.toContain('{%');
      expect(rendered.subject).not.toContain('\n');
      expect(rendered.subject).not.toContain('\r');

      // The reset keeps every placeholder except the verify-email's `{{hours}}`.
      const expectedPlaceholders = [...ALLOWED_PLACEHOLDERS]
        .filter((token) => token !== PLACEHOLDERS.hours)
        .toSorted();

      expect([...extractPlaceholders(rendered.html)].toSorted()).toEqual(
        expectedPlaceholders
      );
      // The plain text has no pictures, so no `{{assets}}`.
      expect([...extractPlaceholders(rendered.text)].toSorted()).toEqual(
        expectedPlaceholders.filter((token) => token !== PLACEHOLDERS.assets)
      );
      expect(extractPlaceholders(rendered.subject).size).toBe(0);

      expect(rendered.html).toContain(`href="${PLACEHOLDERS.link}"`);
      expect(rendered.html).toContain('BOTZIN');
      expect(rendered.text).toContain(PLACEHOLDERS.link);
    }
  });

  test('renders deterministically across repeated runs', async () => {
    for (const locale of LOCALES) {
      const first = await renderPasswordResetEmail(locale);
      const second = await renderPasswordResetEmail(locale);

      expect(first).toEqual(second);
    }
  });

  test('committed generated files match a fresh render byte-for-byte', async () => {
    for (const locale of LOCALES) {
      const fresh = await renderPasswordResetEmail(locale);

      expect('ok' in fresh).toBe(true);
      if (!('ok' in fresh)) {
        continue;
      }

      const [committedHtml, committedTxt, committedSubject] = await Promise.all(
        [
          readFile(
            join(GENERATED_OUTPUT_DIR, `password-reset.${locale}.html`),
            'utf8'
          ),
          readFile(
            join(GENERATED_OUTPUT_DIR, `password-reset.${locale}.txt`),
            'utf8'
          ),
          readFile(
            join(GENERATED_OUTPUT_DIR, `password-reset.${locale}.subject`),
            'utf8'
          )
        ]
      );

      expect(committedHtml).toBe(fresh.html);
      expect(committedTxt).toBe(fresh.text);
      expect(committedSubject).toBe(fresh.subject);
    }
  });
});
