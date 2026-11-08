import baseConfig from '@botzin/eslint-config/base';
import { defineConfig } from 'eslint/config';

/** ESLint configuration for this workspace: data only, so it lints the manifest, the README and this file. */
export default defineConfig([...baseConfig]);
