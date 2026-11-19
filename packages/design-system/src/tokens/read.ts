// spec: docs/specs/ui/design-system.md#checks
// Reads the token files as data for the tier tests: custom property declarations, the `var()` references in each
// value, and resolution of a token down to its literal value. Plain text parsing of the package's own CSS, which
// keeps one declaration per line.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** One custom property declaration. */
export type Declaration = {
  readonly name: string;
  readonly value: string;
};

/** The token tiers, in cascade order, and the Tailwind bridge. */
export type Tier = 'primitive' | 'semantic' | 'synthetic';

const SRC = join(import.meta.dir, '..');

/** The file of each tier, relative to `src/`. */
export const TIER_FILES: Readonly<Record<Tier, string>> = {
  primitive: 'tokens/primitive.css',
  semantic: 'tokens/semantic.css',
  synthetic: 'tokens/synthetic.css'
};

/** A source file of the package as text. */
export const readSource = (relative: string): string =>
  readFileSync(join(SRC, relative), 'utf8');

/** Removes CSS comments. */
const stripComments = (css: string): string =>
  css.replaceAll(/\/\*[\s\S]*?\*\//g, '');

/** Every `--name: value;` declaration in a stylesheet, in order (values may span lines). */
export const declarations = (css: string): readonly Declaration[] =>
  [...stripComments(css).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;{}]+);/g)].map(
    (match) => ({
      name: match[1] ?? '',
      value: (match[2] ?? '').replaceAll(/\s+/g, ' ').trim()
    })
  );

/** The declarations of one tier. */
export const tierDeclarations = (tier: Tier): readonly Declaration[] =>
  declarations(readSource(TIER_FILES[tier]));

/** One `var()` reference: the property and whether it has a fallback. */
export type Reference = {
  readonly fallback: boolean;
  readonly name: string;
};

/** The `var()` references in a value. */
export const references = (value: string): readonly Reference[] =>
  [...value.matchAll(/var\(\s*(--[a-z0-9-]+)\s*(,)?/g)].map((match) => ({
    fallback: match[2] === ',',
    name: match[1] ?? ''
  }));

/** Every token of the three tiers by name. */
export const allTokens = (): ReadonlyMap<
  string,
  Declaration & { readonly tier: Tier }
> => {
  const map = new Map<string, Declaration & { readonly tier: Tier }>();
  for (const tier of ['primitive', 'semantic', 'synthetic'] as const) {
    for (const declaration of tierDeclarations(tier))
      map.set(declaration.name, { ...declaration, tier });
  }
  return map;
};

/** The outcome of resolving a token: its literal value, or why it does not resolve. */
export type Resolution =
  | { readonly ok: false; readonly reason: string }
  | {
      readonly ok: true;
      readonly primitives: readonly string[];
      readonly value: string;
    };

/**
 * Resolves a token to its literal value by substituting every `var()` (taking the token, not the fallback, of an
 * override input, so the default theme is what resolves). Fails on a dangling reference or a cycle.
 */
export const resolve = (
  name: string,
  tokens: ReadonlyMap<string, Declaration>,
  seen: readonly string[] = []
): Resolution => {
  if (seen.includes(name))
    return { ok: false, reason: `cycle ${[...seen, name].join(' -> ')}` };
  const token = tokens.get(name);
  if (token === undefined)
    return { ok: false, reason: `dangling reference ${name}` };
  let value = token.value;
  const primitives: string[] = name.startsWith('--game-primitive-')
    ? [name]
    : [];
  for (;;) {
    const match = /var\(\s*(--[a-z0-9-]+)\s*(?:,\s*)?/.exec(value);
    if (match === null) break;
    const start = match.index;
    let depth = 0;
    let end = start;
    for (let index = start; index < value.length; index += 1) {
      if (value[index] === '(') depth += 1;
      if (value[index] === ')') {
        depth -= 1;
        if (depth === 0) {
          end = index;
          break;
        }
      }
    }
    const inner = match[1] ?? '';
    const isOverride = inner.startsWith('--game-override-');
    let replacement: string;
    if (isOverride) {
      // The fallback is the default: `var(--game-override-x, <fallback>)`.
      replacement = value.slice(start + match[0].length, end).trim();
    } else {
      const resolved = resolve(inner, tokens, [...seen, name]);
      if (!resolved.ok) return resolved;
      primitives.push(...resolved.primitives);
      replacement = resolved.value;
    }
    value = value.slice(0, start) + replacement + value.slice(end + 1);
  }
  return { ok: true, primitives, value };
};
