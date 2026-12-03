const RELEASE = /^\d+-\d+-\d+-\d+\.\d+\.\d+$/u;

/**
 * The public game route of a locale (`/en/game`, `/br/game`). `/en` and `/en/` (and the trailing-slash form) are the
 * same page and redirect to the route, keeping the pin and every other query parameter.
 */
// spec: docs/specs/game/i18n.md#routes
const PUBLIC_ROUTE = /^\/(en|br)(?:\/game)?\/?$/u;

/** Redirects an old client's same-origin content request to the immutable content URL. */
export const legacyContent = async (
  request: Request,
  root: string,
  shell?: { fetch(request: Request): Promise<Response> }
) => {
  const url = new URL(request.url);
  if (
    !['GET', 'HEAD'].includes(request.method) ||
    !/^\/(?:assets|sim)\/\d{4}-\d{1,2}-\d{1,2}-\d{1,2}\.\d{1,2}\.\d{1,2}\//u.test(
      url.pathname
    )
  )
    return undefined;
  // Each new client publishes a small compatibility manifest under its own sim ID.
  if (shell && /^\/sim\/[^/]+\/release\.json$/u.test(url.pathname)) {
    const local = await shell.fetch(request);
    if (local.status !== 404) return local;
  }
  return Response.redirect(
    root.replace(/\/+$/u, '') + url.pathname + url.search,
    307
  );
};

/** Serves the selected immutable client behind a public locale URL. */
export const gamePage = async (
  request: Request,
  assets: { fetch(request: Request): Promise<Response> }
) => {
  const url = new URL(request.url);
  // Old bookmarks may still name the immutable HTML directly. A browser navigation enters the public route.
  const archive = /^\/client\/([^/]+)\/(en|br)(?:\/index\.html|\/)?$/u.exec(
    url.pathname
  );
  const archivedVersion = archive?.[1];
  const archivedLocale = archive?.[2];
  if (archivedVersion && archivedLocale && RELEASE.test(archivedVersion)) {
    if (
      request.method === 'GET' &&
      request.headers.get('sec-fetch-mode') === 'navigate'
    ) {
      url.pathname = `/${archivedLocale}/game`;
      url.searchParams.set('version', archivedVersion);
      return new Response(null, {
        headers: {
          'Cache-Control': 'no-store',
          Location: url.href,
          Vary: 'Sec-Fetch-Mode'
        },
        status: 302
      });
    }
    const asset = await assets.fetch(request);
    const response = new Response(asset.body, asset);
    response.headers.append('Vary', 'Sec-Fetch-Mode');
    return response;
  }
  const locale = PUBLIC_ROUTE.exec(url.pathname)?.[1];
  if (!locale || !['GET', 'HEAD'].includes(request.method))
    return assets.fetch(request);
  const canonical = `/${locale}/game`;

  const requested = url.searchParams.get('version');
  const channel = await assets.fetch(
    new Request(new URL('/client/channels/stable.json', url), {
      cache: 'no-store'
    })
  );
  const data: unknown = channel.ok ? await channel.json() : null;
  const stable =
    data &&
    typeof data === 'object' &&
    'client' in data &&
    typeof data.client === 'string' &&
    RELEASE.test(data.client)
      ? data.client
      : undefined;
  const version = requested ?? stable;
  /**
   * Sends the request to the public game route under `pinned`, keeping every other query parameter. A stale or unknown
   * pin, a locale entry and a trailing slash all come here.
   */
  const toPublic = (pinned: string) => {
    url.pathname = canonical;
    url.searchParams.set('version', pinned);
    return new Response(null, {
      headers: { 'Cache-Control': 'no-store', Location: url.href },
      status: 302
    });
  };
  if (typeof version !== 'string' || !RELEASE.test(version))
    return stable && requested !== stable
      ? toPublic(stable)
      : new Response('Unknown release', {
          status: requested === null ? 503 : 404
        });
  if (requested === null || url.pathname !== canonical)
    return toPublic(version);
  /** Fetches one file of the pinned client's locale folder, with the request's method. */
  const fetchPage = (path: string) =>
    assets.fetch(
      new Request(new URL(`/client/${version}/${locale}/${path}`, url), {
        method: request.method
      })
    );
  // The public document also reflects the current channel. Archive validators apply only to its source HTML.
  // A client published before the game route kept its game at the locale's folder.
  let page = await fetchPage('game/');
  if (page.status === 404) page = await fetchPage('');
  // WHY: a pin the site does not publish is a dead end that runs no code; stable always recovers it.
  if (page.status === 404 && stable && version !== stable)
    return toPublic(stable);
  const headers = new Headers(page.headers);
  headers.set('Cache-Control', 'no-store');
  headers.delete('etag');
  headers.delete('last-modified');
  let body: BodyInit | null = page.body;
  if (stable && version !== stable) headers.delete('content-length');
  if (page.ok && stable && version !== stable && request.method === 'GET') {
    const fragment = await assets.fetch(
      new Request(new URL(`/client/${stable}/${locale}/migration/`, url))
    );
    if (fragment.ok) {
      const [html, landing] = await Promise.all([page.text(), fragment.text()]);
      // Run the stable rule before the archived client can consume a room invitation.
      body =
        landing.trimStart().startsWith('<script') && html.includes('<head>')
          ? html.replace('<head>', () => '<head>' + landing)
          : html.replace('</body>', () => landing + '</body>');
      headers.delete('content-encoding');
      headers.delete('content-length');
    }
  }
  return new Response(body, { headers, status: page.status });
};
