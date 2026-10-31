import astroConfig from '@botzin/eslint-config/astro';
import baseConfig from '@botzin/eslint-config/base';
import { defineConfig } from 'eslint/config';

/** ESLint configuration for this workspace. */
export default defineConfig([
  ...baseConfig,
  ...astroConfig,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    }
  }
]);
