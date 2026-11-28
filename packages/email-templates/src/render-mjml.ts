// spec: docs/specs/networking/accounts.md#password-reset

import ejs from 'ejs';
import mjml2html from 'mjml';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderTokensPartial } from './theme';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

/** Formats rendered HTML with the workspace's Bun formatter so committed files pass `pnpm format:check`. */
const formatHtml = (html: string) => {
  const formatted = spawnSync(
    process.execPath,
    ['fmt', '--no-script', '--stdin-filepath=password-reset.html'],
    {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      input: html
    }
  );

  if (
    formatted.status !== 0 ||
    typeof formatted.stdout !== 'string' ||
    formatted.stdout.length === 0
  ) {
    return html;
  }

  return formatted.stdout;
};

/** Indicates that MJML strict validation reported one or more errors for a template. */
export class MjmlValidationError extends Error {
  readonly code = 'mjml-validation' as const;
  readonly name = 'MjmlValidationError';

  /** Creates a validation failure carrying the formatted MJML diagnostics. */
  constructor(
    readonly filePath: string,
    readonly diagnostics: readonly string[]
  ) {
    super(`MJML validation failed for ${filePath}: ${diagnostics.join('; ')}`);
  }
}

/** Normalizes line endings to LF so rendered files are byte-identical across platforms. */
const normalizeLineEndings = (value: string) => {
  const normalized = value.replaceAll('\r\n', '\n').replaceAll('\r', '\n');

  return normalized.endsWith('\n') ? normalized : `${normalized}\n`;
};

/** Compiles an MJML file with strict validation and renders its EJS expressions with escaped output. */
export const renderMjmlTemplate = async (
  filePath: string,
  data: Readonly<Record<string, unknown>>
) => {
  const source = await readFile(filePath, 'utf8');
  const includeDirectory = await mkdtemp(
    join(tmpdir(), 'botzin-email-tokens-')
  );

  try {
    await writeFile(
      join(includeDirectory, 'tokens.mjml'),
      renderTokensPartial(),
      'utf8'
    );

    const result = await mjml2html(source, {
      filePath,
      ignoreIncludes: false,
      includePath: [includeDirectory],
      minify: false,
      validationLevel: 'strict'
    });

    if (result.errors.length > 0) {
      return new MjmlValidationError(
        filePath,
        result.errors.map((error) => error.formattedMessage || error.message)
      );
    }

    const render = ejs.compile(result.html, {
      closeDelimiter: '}',
      delimiter: '%',
      localsName: 'data',
      openDelimiter: '{',
      strict: true
    });

    return {
      // `u + .body` is how the head styles reach Gmail only (its dark-mode fix); MJML puts no class on <body>.
      html: normalizeLineEndings(
        formatHtml(render(data)).replace('<body ', '<body class="body" ')
      ),
      ok: true as const
    };
  } finally {
    await rm(includeDirectory, { force: true, recursive: true });
  }
};
