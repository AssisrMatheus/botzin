// T-162: the dev server the e2e suites start. It is the app's own config with Vite's file watcher off, so a source file
// another worker saves during a run cannot hot-reload a page that is mid-check (a reload ended the inspector and
// effects groups with "reading 'querySelector' of null" in work/t-162/new-e2e-3.log). A run tests the tree it started on.
import app from '../astro.config.mjs';

export default {
  ...app,
  vite: { ...app.vite, server: { ...app.vite?.server, watch: null } }
};
