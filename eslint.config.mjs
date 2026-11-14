import baseConfig from '@botzin/eslint-config/base';
import { defineConfig, globalIgnores } from 'eslint/config';

/**
 * Root ESLint configuration. It lints root files and `docs/` only: every
 * workspace owns its own `eslint.config.mjs`, which lint-staged and the
 * workspace `lint` script resolve per file.
 */
export default defineConfig([
  globalIgnores([
    'apps/**',
    'packages/**',
    'tooling/**',
    'vendor/**',
    'originals/**',
    'binaries/**',
    'target/**',
    // Written by the skills installer (`.agents/skills/`); generated, so its key order is not ours.
    'skills-lock.json'
  ]),
  ...baseConfig
]);
