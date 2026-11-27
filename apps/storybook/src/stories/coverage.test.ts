// spec: docs/specs/ui/storybook.md#coverage
// Every component `@botzin/ui` exports has a story (T-403: "a story for every single UI element"). The package's
// exports are read with the TypeScript checker, entry by entry, as a consumer sees them; the stories are read from the
// story files' `preview.meta({ component, subcomponents })` calls, which is what Storybook's index and the components
// manifest are built from. A component is covered when the story file that mirrors its source file names it as the
// meta's component or a subcomponent, imported from the package entry that exports it, under a `<Group>/<Name>` title.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';

/** This app's folder. */
const APP = fileURLToPath(new URL('../../', import.meta.url));
/** The components package, through this app's dependency on it. */
const UI = join(APP, 'node_modules/@botzin/ui');
/** Where the story files live; below it, `ui/` mirrors `packages/ui/src/`. */
const STORIES = join(APP, 'src/stories');
/** The title groups a story may sit in (`docs/specs/ui/storybook.md`, "Story files"). */
const GROUPS = ['Blocks', 'Examples', 'HUD', 'Lobby', 'Pad', 'Touch'];

/** One exported component: the entry that exports it, its name and its source file below `src/`. */
type ExportedComponent = {
  readonly entry: string;
  readonly name: string;
  readonly source: string;
};

/** What one story file's meta names. */
type StoryMeta = {
  readonly components: ReadonlyMap<string, string>;
  readonly file: string;
  readonly hasRender: boolean;
  readonly storyCount: number;
  readonly title: string | undefined;
};

/**
 * Reads the package's `exports` map: each JavaScript entry and its source file.
 * @returns entry specifier (`@botzin/ui/panel`) to absolute source path
 */
const packageEntries = (): ReadonlyMap<string, string> => {
  const manifest = JSON.parse(
    readFileSync(join(UI, 'package.json'), 'utf8')
  ) as { exports: Record<string, string | { import?: string }> };
  const entries = new Map<string, string>();
  for (const [key, target] of Object.entries(manifest.exports)) {
    const file = typeof target === 'string' ? undefined : target.import;
    if (file !== undefined && /\.tsx?$/.test(file)) {
      entries.set(`@botzin/ui/${key.slice(2)}`, join(UI, file));
    }
  }
  return entries;
};

/**
 * Every component the package exports: a PascalCase value with a call signature declared in a `.tsx` file.
 * @returns the components, sorted by entry and name
 */
const exportedComponents = (): readonly ExportedComponent[] => {
  const entries = packageEntries();
  const program = ts.createProgram([...entries.values()], {
    allowImportingTsExtensions: true,
    jsx: ts.JsxEmit.Preserve,
    jsxImportSource: '@solidjs/web',
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    resolveJsonModule: true,
    skipLibCheck: true,
    strict: true,
    target: ts.ScriptTarget.ES2022
  });
  const checker = program.getTypeChecker();
  const found: ExportedComponent[] = [];
  for (const [entry, file] of entries) {
    const source = program.getSourceFile(file);
    const module = source && checker.getSymbolAtLocation(source);
    if (module === undefined) throw new Error(`cannot read ${file}`);
    for (const exported of checker.getExportsOfModule(module)) {
      const symbol =
        exported.flags & ts.SymbolFlags.Alias
          ? checker.getAliasedSymbol(exported)
          : exported;
      const declaration = symbol.valueDeclaration;
      if (declaration === undefined || !/^[A-Z]/.test(exported.name)) continue;
      const declaredIn = declaration.getSourceFile().fileName;
      const callable =
        checker
          .getTypeOfSymbolAtLocation(symbol, declaration)
          .getCallSignatures().length > 0;
      if (callable && declaredIn.endsWith('.tsx')) {
        found.push({
          entry,
          name: exported.name,
          source: relative(join(UI, 'src'), declaredIn).replaceAll('\\', '/')
        });
      }
    }
  }
  return found.toSorted((a, b) =>
    `${a.entry}#${a.name}`.localeCompare(`${b.entry}#${b.name}`)
  );
};

/**
 * Every story file below `src/stories`, relative to it.
 * @param dir the folder to walk
 * @returns the story files
 */
const storyFiles = (dir = STORIES): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const path = join(dir, item.name);
    if (item.isDirectory()) return storyFiles(path);
    return item.name.endsWith('.stories.tsx')
      ? [relative(STORIES, path).replaceAll('\\', '/')]
      : [];
  });

/**
 * A property of an object literal: its initializer, or the identifier of a shorthand property.
 * @param object the object literal
 * @param name the property name
 * @returns the property's value expression
 */
const property = (
  object: ts.ObjectLiteralExpression,
  name: string
): ts.Expression | undefined => {
  for (const item of object.properties) {
    if (item.name?.getText() !== name) continue;
    if (ts.isPropertyAssignment(item)) return item.initializer;
    if (ts.isShorthandPropertyAssignment(item)) return item.name;
  }
  return undefined;
};

/**
 * Reads what a story file's `preview.meta(...)` names: its component and subcomponents, each as
 * `<module specifier>#<imported name>`, its title, and how many `meta.story(...)` exports it has.
 * @param file the story file below `src/stories`
 * @returns the meta
 */
const readStoryMeta = (file: string): StoryMeta => {
  const text = readFileSync(join(STORIES, file), 'utf8');
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const imports = new Map<string, string>();
  let meta: ts.ObjectLiteralExpression | undefined;
  let storyCount = 0;
  /** Collects the named imports, the meta object and the story calls. */
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const bindings = node.importClause?.namedBindings;
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          const imported = (element.propertyName ?? element.name).text;
          imports.set(
            element.name.text,
            `${node.moduleSpecifier.text}#${imported}`
          );
        }
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression)
    ) {
      const call = node.expression.getText();
      const [argument] = node.arguments;
      if (
        call === 'preview.meta' &&
        argument !== undefined &&
        ts.isObjectLiteralExpression(argument)
      ) {
        meta = argument;
      }
      if (call === 'meta.story') storyCount += 1;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const components = new Map<string, string>();
  if (meta !== undefined) {
    const component = property(meta, 'component');
    if (component !== undefined && ts.isIdentifier(component)) {
      components.set(component.text, imports.get(component.text) ?? '');
    }
    const subcomponents = property(meta, 'subcomponents');
    if (
      subcomponents !== undefined &&
      ts.isObjectLiteralExpression(subcomponents)
    ) {
      for (const item of subcomponents.properties) {
        const name = item.name?.getText();
        if (name !== undefined) components.set(name, imports.get(name) ?? '');
      }
    }
  }
  const title = meta && property(meta, 'title');
  return {
    components,
    file,
    hasRender: meta !== undefined && property(meta, 'render') !== undefined,
    storyCount,
    title:
      title !== undefined && ts.isStringLiteral(title) ? title.text : undefined
  };
};

const components = exportedComponents();
const metas = new Map(
  storyFiles().map((file) => [file, readStoryMeta(file)] as const)
);

describe('@botzin/ui story coverage', () => {
  test('the package exports components (the enumeration works)', () => {
    expect(components.map((c) => c.name)).toContain('Panel');
    expect(components.map((c) => c.name)).toContain('GaugeFill');
  });

  for (const component of components) {
    const storyFile = `ui/${component.source.replace(/\.tsx$/, '.stories.tsx')}`;

    test(`${component.entry} ${component.name}: named by ${storyFile}`, () => {
      const meta = metas.get(storyFile);
      expect(meta, `missing story file src/stories/${storyFile}`).toBeDefined();
      expect(meta?.components.get(component.name)).toBe(
        `${component.entry}#${component.name}`
      );
    });
  }

  for (const [file, meta] of metas) {
    test(`${file}: a <Group>/<Component> title, a meta render and at least one story`, () => {
      expect(meta.storyCount).toBeGreaterThan(0);
      // The components manifest reads a component's props from its JSX in the story file (ADR 0038).
      expect(meta.hasRender).toBe(true);
      const [group, name, ...rest] = (meta.title ?? '').split('/');
      expect(rest).toEqual([]);
      expect(GROUPS).toContain(group ?? '');
      expect([...meta.components.keys()][0]).toBe(name);
      expect(file.endsWith(`/${name ?? ''}.stories.tsx`)).toBe(true);
    });
  }

  test('the mirrored tree has no story file for a source file that is gone', () => {
    const sources = new Set(
      components.map((c) => `ui/${c.source.replace(/\.tsx$/, '.stories.tsx')}`)
    );
    const orphans = [...metas.keys()].filter(
      (file) => file.startsWith('ui/') && !sources.has(file)
    );
    expect(orphans).toEqual([]);
  });
});
