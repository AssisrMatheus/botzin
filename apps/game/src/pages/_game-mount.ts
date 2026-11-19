// spec: docs/specs/game/shell.md#solid
// Mounts the shell into the game page (ADR 0034): the browser half of `[locale]/index.astro`. Solid renders into the
// page's mount element with `render`, as Solid's own Vite setup does; WebGPU and the canvas exist only in a browser, so
// nothing is rendered on the server.
//
// spec: docs/specs/game/i18n.md#the-page-locale-in-the-browser
// `_page-locale.ts` is the first import: ES modules evaluate in import order, so the messages' locale is set before any
// module of the shell runs, and long before the first message renders.
import './_page-locale.ts';

import { createComponent, render } from '@solidjs/web';

import { Game } from '../shell/Game.tsx';

/** The element the page renders for the shell (`[locale]/index.astro`). */
const root = document.getElementById('game');

if (root !== null) {
  render(() => createComponent(Game, {}), root);
}
