// T-136 (ADR 0019 Decision 4.1): the one build-time debug gate. True in `astro dev` and in a debug build
// (`pnpm --filter @botzin/game build:debug`, `astro build --mode debug`); a production build replaces
// `import.meta.env.DEV` and `MODE` statically, so this folds to `false` and the minifier drops every branch it guards.
// A URL flag such as `?debug` is only ever read behind it (INV-LEVERS-002).

/** True only in a development or debug build; never in production. */
export const DEBUG_BUILD: boolean =
  import.meta.env.DEV || import.meta.env.MODE === 'debug';
