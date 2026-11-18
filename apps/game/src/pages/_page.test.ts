import { describe, expect, test } from 'bun:test';

import { createPage, type PageWindow, sceneUrl, shareUrl } from './_page.ts';

const ID = 'AAAAAAAAAAAAAAAAAAAAAA';
const SECRET = 'BBBBBBBBBBBBBBBBBBBBBB';

// spec: docs/specs/game/engine/scene-management.md#navigation
describe('sceneUrl', () => {
  test('sets the scene and its params, keeps other params and the fragment byte for byte', () => {
    const href =
      'http://127.0.0.1:4321/play?debug&clock=manual#room=abc&secret=K%2Fz=';

    expect(sceneUrl(href, 'match', { map: 'iceland' })).toBe(
      'http://127.0.0.1:4321/play?debug=&clock=manual&scene=match&map=iceland#room=abc&secret=K%2Fz='
    );
  });

  test('works without a fragment', () => {
    expect(sceneUrl('https://x.test/', 'menu', {})).toBe(
      'https://x.test/?scene=menu'
    );
  });
});

// spec: docs/specs/game/shell.md#the-page-url
describe('shareUrl', () => {
  test('drops the host flag and carries the credentials only in the fragment', () => {
    const url = new URL(
      shareUrl('http://localhost:4321/?match&host&debug', {
        roomId: ID,
        secret: SECRET
      })
    );

    expect(url.searchParams.has('host')).toBe(false);
    expect(url.searchParams.has('match')).toBe(true);
    expect(url.search).not.toContain(SECRET);
    expect(url.hash).toBe(`#r=${ID}&s=${SECRET}`);
  });
});

/** A fake page that records what the capabilities do to it. */
const fakePage = (href: string) => {
  const url = new URL(href);
  const calls: string[] = [];
  const listeners = new Set<() => void>();
  const page: PageWindow = {
    /** Records the listener. */
    addEventListener: (_type, listener) => {
      listeners.add(listener);
    },
    history: {
      /** Records a pushed URL. */
      pushState: (_data, _unused, next) => {
        calls.push(`push ${String(next)}`);
      },
      /** Records a replaced URL. */
      replaceState: (_data, _unused, next) => {
        calls.push(`replace ${String(next)}`);
      }
    },
    location: {
      hash: url.hash,
      href,
      /** Records a navigation. */
      replace: (next) => {
        calls.push(`leave ${String(next)}`);
      },
      search: url.search
    },
    /** Drops the listener. */
    removeEventListener: (_type, listener) => {
      listeners.delete(listener);
    }
  };

  return { calls, listeners, page };
};

// spec: docs/specs/game/shell.md#the-page-url
describe('createPage', () => {
  const HREF = `http://localhost:4321/?match&host&debug#r=${ID}&s=${SECRET}`;

  test('hands out the query and the fragment the page had when it mounted', () => {
    const page = createPage(fakePage(HREF).page);

    expect(page.search).toBe('?match&host&debug');
    expect(page.hash).toBe(`#r=${ID}&s=${SECRET}`);
  });

  test('replace leaves the page for the URL it is given', () => {
    const { calls, page } = fakePage(HREF);

    createPage(page).replace('https://cdn.test/client/2026-11-18-9.0.1/?match');
    expect(calls).toEqual([
      'leave https://cdn.test/client/2026-11-18-9.0.1/?match'
    ]);
  });

  test('shareRoom replaces the URL with the share URL: no host flag, the room only in the fragment', () => {
    const { calls, page } = fakePage('http://localhost:4321/?match&host');

    createPage(page).shareRoom({ roomId: ID, secret: SECRET });
    expect(calls).toEqual([
      `replace http://localhost:4321/?match=#r=${ID}&s=${SECRET}`
    ]);
  });

  test('writeScene pushes or replaces the scene URL and keeps the fragment byte for byte', () => {
    const { calls, page } = fakePage(HREF);
    const capabilities = createPage(page);

    capabilities.writeScene('menu', {}, 'push');
    capabilities.writeScene('match', { map: 'iceland' }, 'replace');
    expect(calls).toEqual([
      `push http://localhost:4321/?match=&host=&debug=&scene=menu#r=${ID}&s=${SECRET}`,
      `replace http://localhost:4321/?match=&host=&debug=&scene=match&map=iceland#r=${ID}&s=${SECRET}`
    ]);
  });

  test('onHide follows pagehide until it is unsubscribed', () => {
    const { listeners, page } = fakePage(HREF);
    let hidden = 0;
    const stop = createPage(page).onHide(() => {
      hidden += 1;
    });

    for (const listener of listeners) {
      listener();
    }

    expect(hidden).toBe(1);
    stop();
    expect(listeners.size).toBe(0);
  });
});
