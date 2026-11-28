// spec: docs/specs/ui/classic-menu.md#leaving-the-page
/**
 * The leave prompt. The original quits straight from its menu; a browser tab holds a seat in a room, so the page asks
 * the browser to confirm before the tab is closed, reloaded or navigated away. The app's own navigations (release
 * reloads, match launches, the service-worker update) go through {@link allowLeave} and never prompt.
 *
 * `installLeaveGuard` runs once at the game-island boundary (`pages/_GameIsland.tsx`). The URL is never read here.
 */

/** How long {@link allowLeave} keeps the prompt off: long enough for the browser to start the navigation it asked for. */
const BYPASS_MS = 2000;

let bypassed = false;
let bypassTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Runs an intentional navigation without the leave prompt. The bypass lasts a short window, not one call, because a
 * browser fires `beforeunload` after the navigating script returns; it ends by itself if the navigation never happens.
 * @param navigate the `location` call (`replace`, `assign`, `reload`) or the code that makes it
 * @returns what `navigate` returns
 */
export function allowLeave<T>(navigate: () => T): T {
  bypassed = true;
  clearTimeout(bypassTimer);
  bypassTimer = setTimeout(() => {
    bypassed = false;
  }, BYPASS_MS);
  return navigate();
}

/** Ends the bypass at once: the navigation it covered is known to be over or cancelled. */
export function endBypass() {
  clearTimeout(bypassTimer);
  bypassed = false;
}

/**
 * Registers the `beforeunload` handler on the top-level window. A framed page (the graphics benchmark's local match
 * frame) skips it: the parent already guards the tab, and a prompt from inside the frame would stall the run.
 * @param win the window to guard (a test passes a fake)
 * @returns a function that removes the handler
 */
export function installLeaveGuard(win: Window = window): () => void {
  if (win.self !== win.top) return () => undefined;
  win.addEventListener('beforeunload', confirmLeave);
  return () => {
    win.removeEventListener('beforeunload', confirmLeave);
  };
}

/**
 * Closes the tab, the way the original's Exit quits. A tab the script did not open refuses `window.close()`; the page
 * then navigates to `about:blank`, which goes through the leave prompt.
 * @param win the window to close (a test passes a fake)
 */
export function leaveTab(win: Pick<Window, 'close' | 'closed' | 'location'>) {
  win.close();
  if (!win.closed) win.location.assign('about:blank');
}

/** Asks the browser for its native "leave site?" confirmation. */
function confirmLeave(event: BeforeUnloadEvent) {
  if (bypassed) return;
  event.preventDefault();
  // Chrome only prompts when `returnValue` is set, and `preventDefault` alone is not enough there.
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- Chrome requires the legacy property to show the prompt
  event.returnValue = '';
}

/** Replaces the page with `url` without the leave prompt. */
export const replaceLocation = (url: string, win: Window = window) => {
  allowLeave(() => {
    win.location.replace(url);
  });
};

/** Navigates to `url` without the leave prompt. */
export const assignLocation = (url: string, win: Window = window) => {
  allowLeave(() => {
    win.location.assign(url);
  });
};

/** Reloads the page without the leave prompt. */
export const reloadLocation = (win: Window = window) => {
  allowLeave(() => {
    win.location.reload();
  });
};
