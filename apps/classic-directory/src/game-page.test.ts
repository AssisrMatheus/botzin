import { expect, test } from 'bun:test';

import { gamePage } from './game-page.ts';

const origin = 'https://botzin.test';
const latest = '2026-11-27-15.51.13';
/** Serves a fake stable pointer and echoes the exact asset path requested. */
const assets = {
  /** Answers a request from the fixture. */
  fetch(request: Request) {
    const path = new URL(request.url).pathname;
    return Promise.resolve(
      path === '/client/channels/stable.json'
        ? Response.json({ client: latest })
        : new Response(
            path.endsWith('/migration/')
              ? '<a>Migrate</a>'
              : '<body>' + path + '</body>'
          )
    );
  }
};

test.each(['br', 'en'])(
  'public /%s resolves latest and serves explicitly pinned builds',
  async (locale) => {
    const bare = origin + '/' + locale;
    const latestResponse = await gamePage(
      new Request(bare + '?lobby=xyz'),
      assets
    );
    expect(latestResponse.status).toBe(302);
    const target = new URL(latestResponse.headers.get('location') ?? '');
    expect(target.pathname).toBe('/' + locale);
    expect(target.searchParams.get('version')).toBe(latest);
    expect(target.searchParams.get('lobby')).toBe('xyz');
    const older = '2026-11-24-15.13.30';
    const pinned = await gamePage(
      new Request(bare + '?version=' + older),
      assets
    );
    expect(await pinned.text()).toBe(
      '<body>/client/' + older + '/' + locale + '/<a>Migrate</a></body>'
    );
    expect(pinned.headers.get('cache-control')).toBe('no-store');
    const current = await gamePage(new Request(target), assets);
    expect(await current.text()).not.toContain('Migrate');
    expect(
      (await gamePage(new Request(bare + '?version=../assets'), assets)).status
    ).toBe(404);
  }
);
