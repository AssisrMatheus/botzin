// spec: docs/specs/networking/accounts.md#password-reset

import { type TemplateCopy } from './copy';

/** Renders the plain-text e-mail alternative from the same localized copy object as HTML. */
export const renderText = (copy: TemplateCopy, link: string) =>
  [
    'BOTZIN!!!',
    copy.heading,
    '',
    copy.greeting,
    '',
    copy.intro,
    '',
    `${copy.action}: ${link}`,
    '',
    copy.expires,
    copy.ignore,
    '',
    copy.footer,
    ''
  ].join('\n');
