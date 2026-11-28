// spec: docs/specs/networking/accounts.md#password-reset

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  GENERATED_OUTPUT_DIR,
  renderAllPasswordResetEmails
} from './src/templates/password-reset.ts';

/** Renders every e-mail template for every locale into the committed Rust worker directory. */
const generateAllTemplates = async () => {
  const result = await renderAllPasswordResetEmails();

  if (!('ok' in result)) {
    throw result;
  }

  await mkdir(GENERATED_OUTPUT_DIR, { recursive: true });

  await Promise.all(
    result.templates.flatMap(({ html, locale, subject, text }) => [
      writeFile(
        join(GENERATED_OUTPUT_DIR, `password-reset.${locale}.html`),
        html,
        'utf8'
      ),
      writeFile(
        join(GENERATED_OUTPUT_DIR, `password-reset.${locale}.txt`),
        text,
        'utf8'
      ),
      writeFile(
        join(GENERATED_OUTPUT_DIR, `password-reset.${locale}.subject`),
        subject,
        'utf8'
      )
    ])
  );
};

await generateAllTemplates();
