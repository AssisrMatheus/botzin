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
              ? '<script src="stable-landing.js"></script>'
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
      '<body>/client/' +
        older +
        '/' +
        locale +
        '/<script src="stable-landing.js"></script></body>'
    );
    expect(pinned.headers.get('cache-control')).toBe('no-store');
    const current = await gamePage(new Request(target), assets);
    expect(await current.text()).not.toContain('stable-landing.js');
    expect(
      (await gamePage(new Request(bare + '?version=../assets'), assets)).status
    ).toBe(404);
  }
);

test('an archived locale bookmark enters the public route with its original pin and query', async () => {
  const path = origin + '/client/2026-11-24-15.13.30/br/';
  const navigation = await gamePage(
    new Request(path + '?match=round', {
      headers: { 'sec-fetch-mode': 'navigate' }
    }),
    assets
  );
  expect(navigation.headers.get('location')).toBe(
    origin + '/br?match=round&version=2026-11-24-15.13.30'
  );
  expect((await gamePage(new Request(path), assets)).status).toBe(200);
});
