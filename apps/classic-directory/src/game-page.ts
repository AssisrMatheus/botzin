const RELEASE = /^\d+-\d+-\d+-\d+\.\d+\.\d+$/u;

// spec: docs/specs/game/i18n.md#routes
/** Serves the selected immutable client behind a public locale URL. */
export const gamePage = async (
  request: Request,
  assets: { fetch(request: Request): Promise<Response> }
) => {
  const url = new URL(request.url);
  const locale = /^\/(en|br)\/?$/u.exec(url.pathname)?.[1];
  if (!locale || !['GET', 'HEAD'].includes(request.method))
    return assets.fetch(request);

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
  if (typeof version !== 'string' || !RELEASE.test(version))
    return new Response('Unknown release', {
      status: requested === null ? 503 : 404
    });
  if (requested === null || url.pathname.endsWith('/')) {
    url.pathname = '/' + locale;
    url.searchParams.set('version', version);
    return new Response(null, {
      headers: { 'Cache-Control': 'no-store', Location: url.href },
      status: 302
    });
  }
  // The public document also reflects the current channel. Archive validators apply only to its source HTML.
  const page = await assets.fetch(
    new Request(new URL(`/client/${version}/${locale}/`, url), {
      method: request.method
    })
  );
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
      const [html, link] = await Promise.all([page.text(), fragment.text()]);
      body = html.replace('</body>', () => link + '</body>');
      headers.delete('content-encoding');
      headers.delete('content-length');
    }
  }
  return new Response(body, { headers, status: page.status });
};
