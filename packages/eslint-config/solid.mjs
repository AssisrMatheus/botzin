import solidV2 from 'eslint-plugin-solid/configs/v2';
import { defineConfig } from 'eslint/config';

/**
 * Solid 2 lint rules for JSX modules (ADR 0034): `eslint-plugin-solid`'s `v2` preset, which flags Solid 1 and React
 * habits (destructured props, single-argument effects, `className`, removed APIs) and reactivity mistakes. A workspace
 * that writes Solid components spreads it after the base configuration.
 */
export default defineConfig([
  {
    ...solidV2,
    files: ['**/*.{jsx,tsx}']
  }
]);
