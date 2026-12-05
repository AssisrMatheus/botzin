// The page's capabilities (owner rule, 2026-11-18): the only code that touches `location` and `history` after the
// params are read. The engine, the scenes and the net code receive this object and ask the page to reload, to write
// the active scene into the address bar or to share a room; they never read or write the URL themselves. The file sits
// beside the Astro page it serves (the underscore keeps it out of the routes) with `_page-params.ts`, which reads the
// URL into params.

import { formatRoomFragment } from '@botzin/transport/room-url';

import type { EnginePage } from '../engine/engine.ts';

import { allowLeave } from '../shell/leave-guard.ts';

/** The part of `window` the page's capabilities use; a test passes a fake. */
export type PageWindow = {
  readonly addEventListener: (type: 'pagehide', listener: () => void) => void;
  readonly history: Pick<History, 'pushState' | 'replaceState'>;
  readonly location: Pick<Location, 'hash' | 'href' | 'replace' | 'search'>;
  readonly removeEventListener: (
    type: 'pagehide',
    listener: () => void
  ) => void;
};

/** The query parameter that names the active scene. */
export const SCENE_QUERY_KEY = 'scene';

/**
 * The page URL for the active scene: `href` with `scene=<name>` and the scene's URL-safe params set, every other
 * query parameter (debug flags) kept, and the `#` fragment kept byte for byte.
 */
// spec: docs/specs/game/engine/scene-management.md#navigation
export const sceneUrl = (
  href: string,
  name: string,
  query: Readonly<Record<string, string>>
): string => {
  const hashAt = href.indexOf('#');
  const fragment = hashAt === -1 ? '' : href.slice(hashAt);
  const url = new URL(hashAt === -1 ? href : href.slice(0, hashAt));

  url.searchParams.set(SCENE_QUERY_KEY, name);

  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, value);
  }

  return `${url.origin}${url.pathname}${url.search}${fragment}`;
};

/** The page URL a host shares: the same page without `host`, with the room in the fragment. */
// spec: docs/specs/game/shell.md#the-page-url
export const shareUrl = (
  href: string,
  credentials: { readonly roomId: string; readonly secret: string }
) => {
  const url = new URL(href);

  url.searchParams.delete('host');
  url.hash = formatRoomFragment(credentials);

  return url.toString();
};

/**
 * The capabilities of `page` (the real `window`, or a fake). The query and the fragment are read once, here, when the
 * page mounts; the writes read `location.href` at call time, so the fragment is kept byte for byte.
 */
// spec: docs/specs/game/shell.md#the-page-url
export const createPage = (page: PageWindow): EnginePage => ({
  hash: page.location.hash,
  /** The current URL: the rejoin link the match keeps on this device. */
  link: () => page.location.href,
  /** Follows `pagehide`: the page is closed or navigated away. */
  onHide: (listener) => {
    page.addEventListener('pagehide', listener);

    return () => {
      page.removeEventListener('pagehide', listener);
    };
  },
  /** Leaves this page for another URL (a version reload). */
  replace: (url) => {
    allowLeave(() => {
      page.location.replace(new URL(url, page.location.href).href);
    });
  },
  search: page.location.search,
  /** The credentials go in the address bar's fragment, which the browser never sends anywhere (INV-NET-003). */
  shareRoom: (credentials) => {
    page.history.replaceState(
      null,
      '',
      shareUrl(page.location.href, credentials)
    );
  },
  /** Writes the active scene into the URL. */
  writeScene: (name, query, history) => {
    const url = sceneUrl(page.location.href, name, query);

    if (history === 'push') {
      page.history.pushState(null, '', url);
    } else {
      page.history.replaceState(null, '', url);
    }
  }
});
