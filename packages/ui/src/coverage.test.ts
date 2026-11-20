// spec: docs/specs/ui/testing.md#coverage
// Every component this package exports has a colocated rendering test (T-412), the way every one has a story
// (`apps/storybook/src/stories/coverage.test.ts`). The package's `exports` are followed to the `.tsx` files their
// entries re-export; each such file `<Name>.tsx` must have `<Name>.test.tsx` beside it that imports every PascalCase
// component the file exports, and `<Name>.cases.tsx` that the test hands to `checkServerRendering`. Any other `.tsx`
// under `src/` (a component no entry exports yet) is held to the same rule, so a component cannot skip its test by
// being left out of `exports`.
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';

/** The package folder. */
const PACKAGE = fileURLToPath(new URL('../', import.meta.url));
/** Its sources. */
const SRC = join(PACKAGE, 'src');
/** Test-only `.tsx` files that are not components. */
const TEST_ONLY = /(?:\.test|\.cases)\.tsx$|[\\/]test-support\.tsx$/u;

/**
 * Parses a file for its syntax only.
 * @param file the absolute path
 * @returns the source file
 */
const parse = (file: string): ts.SourceFile =>
  ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );

/**
 * The `.tsx` files the package's JavaScript entries re-export, followed through `export … from` chains.
 * @returns absolute paths
 */
const exportedSources = (): ReadonlySet<string> => {
  const manifest = JSON.parse(
    readFileSync(join(PACKAGE, 'package.json'), 'utf8')
  ) as { exports: Record<string, string | { import?: string }> };
  const seen = new Set<string>();
  const queue = Object.values(manifest.exports)
    .map((target) => (typeof target === 'string' ? undefined : target.import))
    .filter(
      (file): file is string => file !== undefined && /\.tsx?$/u.test(file)
    )
    .map((file) => resolve(PACKAGE, file));
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const statement of parse(file).statements) {
      if (
        ts.isExportDeclaration(statement) &&
        statement.moduleSpecifier !== undefined &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text.startsWith('.')
      ) {
        queue.push(resolve(dirname(file), statement.moduleSpecifier.text));
      }
    }
  }
  return new Set([...seen].filter((file) => file.endsWith('.tsx')));
};

/**
 * Every component source below `src/`: a `.tsx` file that is not a test, a cases module or the test support.
 * @param dir the folder to walk
 * @returns absolute paths
 */
const componentSources = (dir = SRC): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const path = join(dir, item.name);
    if (item.isDirectory()) return componentSources(path);
    return item.name.endsWith('.tsx') && !TEST_ONLY.test(path) ? [path] : [];
  });

/**
 * The PascalCase values a file exports by declaration (`export const Panel`, `export function Panel`).
 * @param file the absolute path
 * @returns the names
 */
const exportedComponents = (file: string): readonly string[] =>
  parse(file)
    .statements.flatMap((statement) => {
      const exported = ts
        .getModifiers(statement as ts.HasModifiers)
        ?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
      if (exported !== true) return [];
      if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
        return [statement.name.text];
      }
      if (ts.isVariableStatement(statement)) {
        return statement.declarationList.declarations.flatMap((declaration) =>
          ts.isIdentifier(declaration.name) ? [declaration.name.text] : []
        );
      }
      return [];
    })
    .filter((name) => /^[A-Z]/u.test(name));

/**
 * The names a test file imports from one relative module.
 * @param test the test file
 * @param specifier the module specifier (`./Panel.tsx`)
 * @returns the imported names
 */
const importedFrom = (test: string, specifier: string): ReadonlySet<string> => {
  const names = new Set<string>();
  for (const statement of parse(test).statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== specifier
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (bindings !== undefined && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        names.add((element.propertyName ?? element.name).text);
      }
    }
  }
  return names;
};

const exported = exportedSources();
const sources = componentSources().toSorted();

describe('@botzin/ui test coverage', () => {
  test('the walk finds the components (the enumeration works)', () => {
    const names = sources.map((file) => basename(file));
    expect(names).toContain('Panel.tsx');
    expect(names).toContain('Gauge.tsx');
    expect([...exported].map((file) => basename(file))).toContain('Panel.tsx');
  });

  test('every .tsx an entry exports is a component source this test checks', () => {
    expect([...exported].filter((file) => !sources.includes(file))).toEqual([]);
  });

  for (const source of sources) {
    const name = basename(source, '.tsx');
    const where = relative(SRC, source).replaceAll('\\', '/');
    const testFile = join(dirname(source), `${name}.test.tsx`);
    const casesFile = join(dirname(source), `${name}.cases.tsx`);

    test(`${where}: a colocated rendering test that imports each of its components`, () => {
      expect(
        existsSync(testFile),
        `missing ${name}.test.tsx beside ${where}`
      ).toBe(true);
      const components = exportedComponents(source);
      expect(components.length).toBeGreaterThan(0);
      const imported = importedFrom(testFile, `./${name}.tsx`);
      expect(
        components.filter((component) => !imported.has(component))
      ).toEqual([]);
    });

    test(`${where}: server-rendering cases checked by the test`, () => {
      expect(
        existsSync(casesFile),
        `missing ${name}.cases.tsx beside ${where}`
      ).toBe(true);
      expect(readFileSync(testFile, 'utf8')).toMatch(
        new RegExp(
          `checkServerRendering\\(\\s*new URL\\(\\s*'${name}\\.cases\\.tsx'`,
          'u'
        )
      );
    });
  }
});
