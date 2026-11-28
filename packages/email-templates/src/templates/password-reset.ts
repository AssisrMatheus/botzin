// spec: docs/specs/networking/accounts.md#password-reset

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolvePasswordResetCopy } from '../copy';
import { type Locale, LOCALES } from '../locale';
import { PLACEHOLDERS } from '../placeholders';
import { renderMjmlTemplate } from '../render-mjml';
import { renderText } from '../text';

const TEMPLATE_PATH = fileURLToPath(
  new URL('./password-reset.mjml', import.meta.url)
);
const PACKAGE_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Absolute path to the committed static templates directory read by the Rust worker. */
export const GENERATED_OUTPUT_DIR = resolve(
  PACKAGE_ROOT,
  '..',
  '..',
  'apps',
  'accounts',
  'src',
  'email',
  'templates',
  'generated'
);

/** Rendered static outputs for one template and one locale. */
export type RenderedTemplate = {
  readonly html: string;
  readonly locale: Locale;
  readonly subject: string;
  readonly text: string;
};

/** Renders the password-reset e-mail for one locale with only the runtime placeholders left in. */
export const renderPasswordResetEmail = async (locale: Locale) => {
  const copy = resolvePasswordResetCopy(locale);
  const rendered = await renderMjmlTemplate(TEMPLATE_PATH, {
    assets: PLACEHOLDERS.assets,
    copy,
    link: PLACEHOLDERS.link,
    locale
  });

  if (!('ok' in rendered)) {
    return rendered;
  }

  return {
    html: rendered.html,
    locale,
    ok: true as const,
    subject: copy.subject,
    text: renderText(copy, PLACEHOLDERS.link)
  };
};

/** Renders the password-reset e-mail for every supported locale in deterministic order. */
export const renderAllPasswordResetEmails = async () => {
  const rendered: RenderedTemplate[] = [];

  for (const locale of LOCALES) {
    const result = await renderPasswordResetEmail(locale);

    if (!('ok' in result)) {
      return result;
    }

    rendered.push({
      html: result.html,
      locale: result.locale,
      subject: result.subject,
      text: result.text
    });
  }

  return {
    ok: true as const,
    templates: rendered as readonly RenderedTemplate[]
  };
};
