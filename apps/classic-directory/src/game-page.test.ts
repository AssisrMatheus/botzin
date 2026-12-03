import { expect, test } from 'bun:test';

import { gamePage, legacyContent } from './game-page.ts';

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
    expect(target.pathname).toBe(`/${locale}/game`);
    expect(target.searchParams.get('version')).toBe(latest);
    expect(target.searchParams.get('lobby')).toBe('xyz');
    const older = '2026-11-24-15.13.30';
    const pinned = await gamePage(
      new Request(`${bare}/game?version=${older}`),
      assets
    );
    expect(await pinned.text()).toBe(
      '<body>/client/' +
        older +
        '/' +
        locale +
        '/game/<script src="stable-landing.js"></script></body>'
    );
    expect(pinned.headers.get('cache-control')).toBe('no-store');
    const current = await gamePage(new Request(target), assets);
    expect(await current.text()).not.toContain('stable-landing.js');
    const malformed = await gamePage(
      new Request(bare + '?version=../assets'),
      assets
    );
    expect(malformed.status).toBe(302);
    expect(
      new URL(malformed.headers.get('location') ?? '').searchParams.get(
        'version'
      )
    ).toBe(latest);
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
    origin + '/br/game?match=round&version=2026-11-24-15.13.30'
  );
  expect((await gamePage(new Request(path), assets)).status).toBe(200);
});

/** Serves the fixture, but answers 404 for every client page except the listed versions. */
const published = (versions: string[], stable: null | string = latest) => ({
  /** Answers a request from the fixture. */
  fetch(request: Request) {
    const path = new URL(request.url).pathname;
    if (path === '/client/channels/stable.json')
      return Promise.resolve(
        stable
          ? Response.json({ client: stable })
          : new Response(null, { status: 404 })
      );
    return Promise.resolve(
      versions.some((version) => path.startsWith('/client/' + version + '/'))
        ? new Response('<body>' + path + '</body>')
        : new Response('missing', { status: 404 })
    );
  }
});

test('a well-formed pin that is not published redirects to stable, keeping the query', async () => {
  const response = await gamePage(
    new Request(origin + '/br/game?version=2026-11-20-1.0.0&lobby=x'),
    published([latest])
  );
  expect(response.status).toBe(302);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('location')).toBe(
    origin + '/br/game?version=' + latest + '&lobby=x'
  );
});

test('a HEAD request for an unpublished pin redirects too', async () => {
  const response = await gamePage(
    new Request(origin + '/en/game?version=2026-11-20-1.0.0', {
      method: 'HEAD'
    }),
    published([latest])
  );
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe(
    origin + '/en/game?version=' + latest
  );
});

test('a missing stable page is passed through without a redirect loop', async () => {
  const response = await gamePage(
    new Request(origin + '/br/game?version=' + latest),
    published([])
  );
  expect(response.status).toBe(404);
  expect(response.headers.get('location')).toBeNull();
});

test('an unreadable stable channel keeps the 404 for a named pin and 503 for none', async () => {
  const none = published([], null);
  expect(
    (await gamePage(new Request(origin + '/br/game?version=bogus'), none))
      .status
  ).toBe(404);
  expect(
    (
      await gamePage(
        new Request(origin + '/br/game?version=2026-11-20-1.0.0'),
        none
      )
    ).status
  ).toBe(404);
  expect((await gamePage(new Request(origin + '/br'), none)).status).toBe(503);
});

// spec: docs/specs/game/i18n.md#routes
test('the deployed worker handles every public locale and game entry', async () => {
  const config = Bun.JSONC.parse(
    await Bun.file(new URL('../wrangler.jsonc', import.meta.url)).text()
  );
  for (const locale of ['en', 'br']) {
    for (const suffix of ['', '/', '/game', '/game/']) {
      expect(config).toHaveProperty(
        'assets.run_worker_first',
        expect.arrayContaining(['/' + locale + suffix])
      );
    }
  }
});

test('legacy data routes redirect directly while the versioned shell can answer a simulation manifest', async () => {
  const root = 'https://assets.example/botzin';
  for (const path of [
    `/assets/${latest}/game/files/stone.ktx2`,
    `/sim/${latest}/maps/world_1/shapes.blob`
  ]) {
    const url = new Request(origin + path + '?v=1');
    const result = await legacyContent(url, root, assets);
    expect(result?.status).toBe(307);
    expect(result?.headers.get('Location')).toBe(root + path + '?v=1');
  }
  const manifest = new Request(`${origin}/sim/${latest}/release.json`);
  expect((await legacyContent(manifest, root, assets))?.status).toBe(200);
  const older = await legacyContent(manifest, root, {
    /** The old manifest lives on the external content server. */
    fetch: () => Promise.resolve(new Response(null, { status: 404 }))
  });
  expect(older?.headers.get('Location')).toBe(
    `${root}/sim/${latest}/release.json`
  );
  expect(
    await legacyContent(new Request(origin + '/en/game'), root)
  ).toBeUndefined();
});

// spec: docs/specs/ui/classic-menu.md#lobby-invites
test('an invite personalizes the served head without interpreting player text as markup', async () => {
  const url = new URL('/en/game', origin);
  const room = 'a'.repeat(32);
  url.search = new URLSearchParams({
    banner: 'world_1_reviewed.png',
    channel: '1',
    inviteMap: 'Brave River',
    inviter: 'A&B "<tag>"',
    lobby: room,
    occupancy: '2',
    version: latest
  }).toString();
  const html =
    '<head><title data-invite="{player} invites you to join them on {map}.">Game</title>' +
    '<meta property="og:title" data-invite="{player} invites you to join them on {map}." content="Game">' +
    '<meta name="description" data-invite="({count} in room)" content="Game description">' +
    `<meta property="og:image" data-invite-assets="${latest}" content="icon.png">` +
    '<meta property="og:url" content="https://botzin.test/en/game"></head>';
  const fixture = {
    /** Serves a release with localized invitation templates. */
    fetch: (request: Request) =>
      new URL(request.url).pathname.endsWith('stable.json')
        ? assets.fetch(request)
        : Promise.resolve(new Response(html))
  };
  const response = await gamePage(new Request(url), fixture);
  const result = await response.text();
  expect(result).toContain('invites you to join them on Brave River.');
  expect(result).toContain('content="(2 in room)"');
  expect(result).toContain('lobby=' + room);
  expect(result).toContain(
    `${origin}/room-preview/${latest}/world_1_reviewed.png`
  );
  expect(result).toContain('A&amp;B "&lt;tag&gt;" invites you');
  expect(result).not.toContain('content="A&B "');
  url.searchParams.delete('occupancy');
  expect(await (await gamePage(new Request(url), fixture)).text()).toBe(html);
});
