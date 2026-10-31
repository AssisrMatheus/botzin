import { configs as astroConfigs } from 'eslint-plugin-astro';
import jsdocPlugin from 'eslint-plugin-jsdoc';
import { defineConfig } from 'eslint/config';

import { requiredTypescriptJsdocRules } from './base.mjs';

/**
 * Astro-specific lint rules, kept separate like a framework-specific config.
 */
export default defineConfig([
  ...astroConfigs.recommended,
  {
    files: ['**/content.config.{js,mjs,ts,mts}'],
    settings: {
      'import-x/core-modules': ['astro:content']
    }
  },
  {
    files: ['**/*.astro'],
    plugins: { jsdoc: jsdocPlugin },
    rules: requiredTypescriptJsdocRules
  }
]);
