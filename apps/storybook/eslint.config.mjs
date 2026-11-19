import baseConfig from '@botzin/eslint-config/base';
import solidConfig from '@botzin/eslint-config/solid';
import { defineConfig, globalIgnores } from 'eslint/config';

/** ESLint configuration for this workspace. */
export default defineConfig([
  globalIgnores(['dist/', '__generated__/']),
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
