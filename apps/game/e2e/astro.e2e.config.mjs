// T-162: the dev server the e2e suites start. It is the app's own config with Vite's file watcher off, so a source file
// another worker saves during a run cannot hot-reload a page that is mid-check (a reload ended the inspector and
// effects groups with "reading 'querySelector' of null" in work/t-162/new-e2e-3.log). A run tests the tree it started on.
// T-252: two more differences from the app's config. The dev toolbar is off: its audit app keeps a debounce timer that the
// restart check's `live.timeouts` counted (`work/t-242/diag.log`, `audit-*.js` `mutationDebounce`), and it is no app code. And
// the Vite dependency cache is this server's own (`BOTZIN_E2E_VITE_CACHE`, set by `e2e/dev-cache.ts`): servers of parallel runs
// shared `node_modules/.vite`, re-optimised each other's dependencies and reloaded each other's pages (`work/t-242-val/recheck-restart.log`).
import process from 'node:process';

import app from '../astro.config.mjs';

const cacheDir = process.env.BOTZIN_E2E_VITE_CACHE;

export default {
  ...app,
  devToolbar: { enabled: false },
  vite: {
    ...app.vite,
    ...(cacheDir === undefined || cacheDir === '' ? {} : { cacheDir }),
    server: { ...app.vite?.server, watch: null }
  }
};
