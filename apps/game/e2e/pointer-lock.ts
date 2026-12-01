// The trigger press of a player in a match, as page code. The match fires only on a left press over its canvas while
// the pointer lock is held: a press elsewhere (the HUD, the window) never fires (c615715d), and a press without the lock
// only requests it and is consumed (f4e05eae, `scenes/match/controls.ts` `onButton`). A covered, automated window cannot
// take a real lock, so the page reports the canvas as the lock holder, the state a player is in after the capture click,
// and the press is dispatched on the canvas; it bubbles to the window, where the match listens.

/** Page statements (no return) that hold the lock on the match canvas and press the left button on it. */
export const LOCKED_PRESS =
  "{ const canvas = document.querySelector('canvas'); if (document.pointerLockElement !== canvas) Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => canvas }); canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); }";
