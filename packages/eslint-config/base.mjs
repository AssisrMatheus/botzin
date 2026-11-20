import eslint from '@eslint/js';
import json from '@eslint/json';
import markdown from '@eslint/markdown';
import eslintConfigPrettier from 'eslint-config-prettier/flat';
import importPlugin from 'eslint-plugin-import';
import jsdocPlugin from 'eslint-plugin-jsdoc';
import eslintPluginJsonc from 'eslint-plugin-jsonc';
import { configs as perfectionistConfigs } from 'eslint-plugin-perfectionist';
import { Alphabet } from 'eslint-plugin-perfectionist/alphabet';
import { defineConfig, globalIgnores } from 'eslint/config';
import { configs as tseslintConfigs } from 'typescript-eslint';

const JS_FILES = ['**/*.{js,jsx,mjs,cjs}'];
const JS_TS_FILES = ['**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}'];
const TS_FILES = ['**/*.{ts,tsx,mts,cts}'];
const JSONC_NAMED_JSON_FILES = [
  'tsconfig.json',
  'wrangler.jsonc',
  '**/*.jsonc'
];

const REQUIRE_JSDOC = [
  'error',
  {
    require: {
      ArrowFunctionExpression: true,
      ClassDeclaration: true,
      ClassExpression: true,
      FunctionDeclaration: true,
      FunctionExpression: true,
      MethodDefinition: true
    }
  }
];

/** Characters in character-code order, the order TypeScript's organize-imports sorts export names by. */
const ORDINAL_ALPHABET = Alphabet.generateRecommendedAlphabet()
  .sortByCharCodeAt()
  .getCharacters();

export const requiredJavascriptJsdocRules = {
  ...jsdocPlugin.configs['flat/recommended'].rules,
  'jsdoc/check-alignment': 'off',
  'jsdoc/require-description': 'error',
  'jsdoc/require-jsdoc': REQUIRE_JSDOC
};

export const requiredTypescriptJsdocRules = {
  ...jsdocPlugin.configs['flat/recommended-typescript'].rules,
  'jsdoc/check-alignment': 'off',
  'jsdoc/require-description': 'error',
  'jsdoc/require-jsdoc': REQUIRE_JSDOC,
  'jsdoc/require-param': 'off',
  'jsdoc/require-param-type': 'off',
  'jsdoc/require-returns': 'off',
  'jsdoc/require-returns-type': 'off'
};

/**
 * Shared ESLint rules for JavaScript, TypeScript, JSON, Markdown and JSDoc.
 */
export default defineConfig([
  globalIgnores([
    '**/__generated__/',
    '**/project.inlang/cache/',
    'node_modules/',
    '**/node_modules/**',
    'dist/',
    '**/dist/**',
    'build/',
    '**/build/**',
    '**/*.d.ts',
    '**/*.d.mts',
    '**/*.d.cts',
    '.astro/',
    '**/.astro/**',
    '.turbo/',
    '**/.turbo/**',
    '.husky/_/',
    '**/.husky/_/**',
    '.agents/',
    '**/.agents/**',
    '.claude/',
    '**/.claude/**',
    '.eslint-config-inspector/',
    '**/.eslint-config-inspector/**',
    'coverage/',
    '**/coverage/**',
    'vendor/**/*',
    'work/**/*',
    'graphify-out/',
    '**/graphify-out/**',
    'originals/**/*',
    'pnpm-lock.yaml',
    'AGENTS.md',
    '**/AGENTS.md',
    'CLAUDE.md',
    '**/CLAUDE.md'
  ]),

  {
    ...eslint.configs.recommended,
    files: JS_TS_FILES
  },

  {
    extends: [perfectionistConfigs['recommended-natural']],
    files: JS_TS_FILES,
    rules: {
      'perfectionist/sort-interfaces': 'error',
      'perfectionist/sort-intersection-types': 'error',
      'perfectionist/sort-jsx-props': 'off',
      'perfectionist/sort-modules': 'error',
      // Prettier's organize-imports plugin (TypeScript's own sorter) rewrites export lists on every format: values
      // first, then types, each by character code. This rule states the same order, so the two never undo each other.
      'perfectionist/sort-named-exports': [
        'error',
        {
          alphabet: ORDINAL_ALPHABET,
          groups: ['value-export', 'type-export'],
          ignoreCase: false,
          type: 'custom'
        }
      ],
      'perfectionist/sort-object-types': 'error',
      'perfectionist/sort-union-types': 'error',
      'perfectionist/sort-variable-declarations': 'error'
    }
  },

  // `eslint-plugin-import` under its own `import` name, so `bun lint` runs these rules natively; a renamed copy such
  // as `import-x` would run in JavaScript (docs/architecture/tooling.md, "Lint and format").
  {
    files: JS_TS_FILES,
    // Rules and plugin only: the preset's `languageOptions` pin `ecmaVersion: 2018`, which rejects `import.meta`.
    plugins: importPlugin.flatConfigs.recommended.plugins,
    rules: importPlugin.flatConfigs.recommended.rules
  },
  {
    ...importPlugin.flatConfigs.typescript,
    files: JS_TS_FILES,
    settings: {
      ...importPlugin.flatConfigs.typescript.settings,
      // Bun builtins the resolver cannot see on disk.
      'import/core-modules': ['bun:test'],
      'import/resolver': { typescript: true }
    }
  },

  ...tseslintConfigs.strictTypeChecked.map((config) => ({
    ...config,
    files: TS_FILES
  })),
  ...tseslintConfigs.stylisticTypeChecked.map((config) => ({
    ...config,
    files: TS_FILES
  })),
  {
    files: TS_FILES,
    languageOptions: {
      parserOptions: {
        allowDefaultProject: ['*.config.mjs', '*.config.js', '*.config.ts'],
        projectService: true
      }
    },
    rules: {
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        {
          fixStyle: 'inline-type-imports'
        }
      ]
    }
  },

  {
    extends: ['json/recommended'],
    files: ['**/*.json'],
    ignores: JSONC_NAMED_JSON_FILES,
    language: 'json/json',
    plugins: { json },
    rules: {
      // `json/sort-keys` rather than `jsonc/sort-keys`: Bun runs it natively, with the same defaults.
      'json/sort-keys': 'error'
    }
  },
  {
    extends: ['json/recommended'],
    files: JSONC_NAMED_JSON_FILES,
    language: 'json/jsonc',
    languageOptions: {
      allowTrailingCommas: true
    },
    plugins: { json, jsonc: eslintPluginJsonc },
    rules: {
      'json/sort-keys': 'error',
      // Bun has no native trailing-comma rule for JSONC, so this one still runs from eslint-plugin-jsonc.
      'jsonc/comma-dangle': ['error', 'never']
    }
  },

  ...markdown.configs.recommended,
  {
    // GitHub-flavoured Markdown, so task lists and tables parse as such.
    files: ['**/*.md'],
    language: 'markdown/gfm'
  },

  {
    ...jsdocPlugin.configs['flat/recommended'],
    files: JS_FILES,
    rules: requiredJavascriptJsdocRules
  },
  {
    ...jsdocPlugin.configs['flat/recommended-typescript'],
    files: TS_FILES,
    rules: requiredTypescriptJsdocRules
  },

  {
    ...eslintConfigPrettier,
    files: JS_TS_FILES
  }
]);
