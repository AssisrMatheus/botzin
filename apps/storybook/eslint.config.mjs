import baseConfig from '@botzin/eslint-config/base';
import solidConfig from '@botzin/eslint-config/solid';
import { defineConfig, globalIgnores } from 'eslint/config';

/** ESLint configuration for this workspace. */
export default defineConfig([
  // T-427: the released assets `asset-pack push` copies in (git-ignored, never ours to lint).
  globalIgnores(['dist/', '__generated__/', 'public/assets/']),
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
