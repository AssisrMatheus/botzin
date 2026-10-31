import baseConfig from '@botzin/eslint-config/base';
import { defineConfig } from 'eslint/config';

/** Lint the benchmark runner and workspace metadata. */
export default defineConfig([
  ...baseConfig,
  {
    languageOptions: {
      globals: {
        Bun: 'readonly',
        console: 'readonly',
        process: 'readonly',
        Response: 'readonly',
        URL: 'readonly'
      }
    }
  }
]);
