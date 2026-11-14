import eslint from '@eslint/js';
import json from '@eslint/json';
import markdown from '@eslint/markdown';
import eslintConfigPrettier from 'eslint-config-prettier/flat';
import { importX } from 'eslint-plugin-import-x';
import jsdocPlugin from 'eslint-plugin-jsdoc';
import eslintPluginJsonc from 'eslint-plugin-jsonc';
import { configs as perfectionistConfigs } from 'eslint-plugin-perfectionist';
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
      'perfectionist/sort-object-types': 'error',
      'perfectionist/sort-union-types': 'error',
      'perfectionist/sort-variable-declarations': 'error'
    }
  },

  {
    ...importX.flatConfigs.recommended,
    files: JS_TS_FILES,
    settings: {
      ...importX.flatConfigs.recommended.settings,
      // Bun builtins the resolver cannot see on disk.
      'import-x/core-modules': ['bun:test']
    }
  },
  {
    ...importX.flatConfigs.typescript,
    files: JS_TS_FILES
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
    plugins: { json, jsonc: eslintPluginJsonc },
    rules: {
      'jsonc/sort-keys': 'error'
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
      'jsonc/comma-dangle': ['error', 'never'],
      'jsonc/sort-keys': 'error'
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
