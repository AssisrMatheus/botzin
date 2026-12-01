// spec: docs/specs/networking/accounts.md#e-mail-verification

import { fileURLToPath } from 'node:url';

import { resolveVerifyEmailCopy } from '../copy';
import { type Locale, LOCALES } from '../locale';
import { PLACEHOLDERS } from '../placeholders';
import { renderMjmlTemplate } from '../render-mjml';
import { renderText } from '../text';
import { type RenderedTemplate } from './password-reset';

const TEMPLATE_PATH = fileURLToPath(
  new URL('./verify-email.mjml', import.meta.url)
);

/** Renders the verify-email e-mail for one locale with only the runtime placeholders left in. */
export const renderVerifyEmail = async (locale: Locale) => {
  const copy = resolveVerifyEmailCopy(locale);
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

/** Renders the verify-email e-mail for every supported locale in deterministic order. */
export const renderAllVerifyEmails = async () => {
  const rendered: RenderedTemplate[] = [];

  for (const locale of LOCALES) {
    const result = await renderVerifyEmail(locale);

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
