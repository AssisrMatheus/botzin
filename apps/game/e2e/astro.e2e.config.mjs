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
    // T-332: `watch: null` is dropped, not applied: Astro's own `server.watch` (`{ ignored: undefined }`, `astro/dist/core/create-vite.js`
    // "server") is merged with the user's `vite.server` by Vite's `mergeConfig`, whose `mergeConfigRecursively` does
    // `if (value == null) continue` on every override (`vite/dist/node/chunks/node.js`), so the watcher stayed on and
    // hot-updated pages. An ignore-everything watcher (chokidar `ignored`, the same option Astro sets to `['**']` for a
    // build) is a real value, and merges over Astro's `undefined`.
    server: { ...app.vite?.server, watch: { ignored: ['**'] } }
  }
};
