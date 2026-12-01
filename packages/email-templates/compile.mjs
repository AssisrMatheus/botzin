// spec: docs/specs/networking/accounts.md#password-reset
// spec: docs/specs/networking/accounts.md#e-mail-verification

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  GENERATED_OUTPUT_DIR,
  renderAllPasswordResetEmails
} from './src/templates/password-reset.ts';
import { renderAllVerifyEmails } from './src/templates/verify-email.ts';

/**
 * Writes the html, txt and subject files of every locale of one rendered template.
 * @param {string} name Template file name stem, e.g. `verify-email`.
 * @param {{ templates: readonly { html: string, locale: string, subject: string, text: string }[] }} result Render result.
 * @returns {Promise<unknown[]>} Settles when every file is written.
 */
const writeTemplates = (name, result) => {
  if (!('ok' in result)) {
    throw result;
  }

  return Promise.all(
    result.templates.flatMap(({ html, locale, subject, text }) => [
      writeFile(
        join(GENERATED_OUTPUT_DIR, `${name}.${locale}.html`),
        html,
        'utf8'
      ),
      writeFile(
        join(GENERATED_OUTPUT_DIR, `${name}.${locale}.txt`),
        text,
        'utf8'
      ),
      writeFile(
        join(GENERATED_OUTPUT_DIR, `${name}.${locale}.subject`),
        subject,
        'utf8'
      )
    ])
  );
};

/** Renders every e-mail template for every locale into the committed Rust worker directory. */
const generateAllTemplates = async () => {
  await mkdir(GENERATED_OUTPUT_DIR, { recursive: true });

  await writeTemplates('password-reset', await renderAllPasswordResetEmails());
  await writeTemplates('verify-email', await renderAllVerifyEmails());
};

await generateAllTemplates();
