import baseConfig from '@botzin/eslint-config/base';
import solidConfig from '@botzin/eslint-config/solid';
import { defineConfig } from 'eslint/config';

/** ESLint configuration for this workspace. */
export default defineConfig([
  ...baseConfig,
  ...solidConfig,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    }
  }
]);
