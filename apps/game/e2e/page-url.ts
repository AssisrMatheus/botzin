// The page the browser harnesses open (T-405). The game is served per locale (`/en/game/`, `/br/game/`), the only whole
// game scene, and `/` and `/[lang]/` only redirect to it, so every harness opens the English game directly: no run
// depends on the browser's languages or a choice an earlier run stored, and none passes through the redirect. Change
// the page here, in one place.

/** The game page inside a build's folder: the English page. */
// spec: docs/specs/game/i18n.md#routes
export const GAME_PAGE = 'en/game/';

/** The game page of the dev or preview server listening on `port` on the loopback address (a Bun server's `port` may be typed undefined). */
export const gamePageUrl = (port: number | string | undefined) =>
  `http://127.0.0.1:${String(port)}/${GAME_PAGE}`;
