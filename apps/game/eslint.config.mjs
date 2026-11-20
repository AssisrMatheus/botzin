import astroConfig from '@botzin/eslint-config/astro';
import baseConfig from '@botzin/eslint-config/base';
import solidConfig from '@botzin/eslint-config/solid';
import { defineConfig } from 'eslint/config';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// spec: docs/specs/game/engine/state.md#purity-by-file-name
// The pure file names: an owner's `state.ts` and its split parts, or `<owner>.state.ts` and `<owner>.<kind>.ts` in a
// shared folder. A pure file imports values only from other pure files; everything else is `import type`.
const PURE_KINDS = ['actions', 'effects', 'reducer', 'selectors', 'state'];
const PURE_FILES = PURE_KINDS.flatMap((kind) => [
  `src/**/${kind}.ts`,
  `src/**/*.${kind}.ts`
]);
// Any module specifier except a relative path to a pure file (`./state.ts`, `../assets/scope.state.ts`).
const NOT_A_PURE_MODULE = `^(?!\\.{1,2}/(?:[^/]+/)*(?:[^/]*\\.)?(?:${PURE_KINDS.join('|')})\\.ts$)`;

// spec: docs/specs/game/engine/file-layout.md#what-each-top-level-folder-may-import
// One zone per scene folder, read from disk so a new scene is covered when its folder appears: a scene imports its
// own folder and `scenes/params.ts`, never another scene's folder.
const SCENES_DIR = join(import.meta.dirname, 'src', 'scenes');
const SCENE_NAMES = existsSync(SCENES_DIR)
  ? readdirSync(SCENES_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  : [];
const sceneZones = SCENE_NAMES.map((name) => ({
  except: [`./${name}`, './params.ts'],
  from: './src/scenes',
  message:
    'A scene reaches another scene only through scenes/params.ts and context.navigate.',
  target: `./src/scenes/${name}`
}));
const SHELL_COMPONENTS = './src/shell/**/*.tsx';

/** ESLint configuration for this workspace. */
export default defineConfig([
  // T-136: the debug build output (`pnpm build:debug`), like `dist/` in the base config.
  // T-427: the released assets `asset-pack push` copies into `public/assets/` (git-ignored, never ours to lint).
  { ignores: ['dist-debug/', 'public/assets/'] },
  ...baseConfig,
  ...astroConfig,
  ...solidConfig,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    }
  },
  // spec: docs/specs/game/engine/file-layout.md#what-each-top-level-folder-may-import
  // Import zones between the engine, the render kit, the scenes and the shell (T-361).
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    rules: {
      'import/no-restricted-paths': [
        'error',
        {
          // Zones resolve against this workspace, not the working directory: lint-staged lints from the repository root.
          basePath: import.meta.dirname,
          zones: [
            {
              from: ['./src/render-kit', './src/scenes'],
              message:
                'engine/ holds no scene content: it never imports render-kit/ or scenes/.',
              target: './src/engine'
            },
            {
              // A glob `from` cannot share a zone with plain paths.
              from: SHELL_COMPONENTS,
              message:
                'engine/ never imports the shell components; it talks to the UI only through the shell bus.',
              target: './src/engine'
            },
            {
              from: ['./src/scenes', './src/shell'],
              message:
                'render-kit/ decides how things look, never what a scene does: it never imports scenes/ or shell/.',
              target: './src/render-kit'
            },
            {
              from: SHELL_COMPONENTS,
              message:
                'A scene never imports the shell components; it writes to the shell bus through effects.',
              target: './src/scenes'
            },
            {
              except: ['./registry.ts', './params.ts'],
              from: './src/scenes',
              message:
                'The shell reaches scenes only through scenes/registry.ts (dynamic imports) and scenes/params.ts.',
              target: './src/shell'
            },
            {
              from: './src/render-kit',
              message:
                'The shell never imports the render kit; the engine is a dynamic import.',
              target: './src/shell'
            },
            ...sceneZones
          ]
        }
      ]
    }
  },
  {
    files: [
      'src/engine/**/*.ts',
      'src/render-kit/**/*.ts',
      'src/scenes/**/*.ts'
    ],
    rules: { 'import/no-cycle': 'error' }
  },
  // spec: docs/specs/game/engine/effects.md#kits-and-triggers
  // Effects and audio kits receive presentation inputs, never the simulation snapshot.
  {
    files: ['src/render-kit/effects/**/*.ts', 'src/render-kit/audio/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@botzin/snapshot', '@botzin/snapshot/*'],
              message:
                'Render kits receive plain values from the scene, not simulation snapshots.'
            }
          ]
        }
      ]
    }
  },
  // spec: docs/specs/game/engine/state.md#purity-by-file-name
  // Pure files: no three.js, engine, asset runtime or audio values, no clock, no randomness, no timers (T-361).
  {
    files: PURE_FILES,
    ignores: ['**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              allowTypeImports: true,
              message:
                'A pure file imports values only from other pure files (state, actions, effects, reducer, selectors); use `import type`.',
              regex: NOT_A_PURE_MODULE
            }
          ]
        }
      ],
      'no-restricted-globals': [
        'error',
        {
          message: 'Pure files read no clock; time is an argument.',
          name: 'Date'
        },
        {
          message: 'Pure files read no clock; time is an argument.',
          name: 'performance'
        },
        { message: 'Pure files read no randomness.', name: 'crypto' },
        {
          message: 'Scheduled things are state, not timers.',
          name: 'setTimeout'
        },
        {
          message: 'Scheduled things are state, not timers.',
          name: 'setInterval'
        },
        {
          message: 'Scheduled things are state, not timers.',
          name: 'requestAnimationFrame'
        },
        {
          message: 'Scheduled things are state, not timers.',
          name: 'queueMicrotask'
        }
      ],
      'no-restricted-properties': [
        'error',
        {
          message: 'Pure files read no randomness.',
          object: 'Math',
          property: 'random'
        },
        {
          message: 'Pure files read no clock; time is an argument.',
          object: 'Date',
          property: 'now'
        },
        {
          message: 'Pure files read no clock; time is an argument.',
          object: 'performance',
          property: 'now'
        }
      ]
    }
  }
]);
