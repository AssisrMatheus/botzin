/** Byte interval used by R2 for a single partial read. */
type ByteRange = { length: number; offset: number };

/** Per-colocation Cloudflare Cache API seam. */
type ContentCache = Pick<Cache, 'match' | 'put'>;

/** Wrangler binds the private content bucket and the approved game origin. */
type ContentEnv = {
  BOTZIN_CONTENT_METADATA_TOKEN?: string;
  CONTENT: {
    get(
      key: string,
      options?: { range: ByteRange }
    ): Promise<ContentObject | null>;
    head(key: string): Promise<ContentObject | null>;
  };
  GAME_ORIGIN: string;
};

/** Metadata on every R2 result; only GET results have bodies. */
type ContentObject = {
  body?: ReadableStream<Uint8Array>;
  httpEtag: string;
  range?: ByteRange;
  size: number;
  uploaded: Date;
  writeHttpMetadata(headers: Headers): void;
};

/** Cloudflare's execution context keeps a cache write alive after the response starts. */
type Context = { waitUntil(work: Promise<unknown>): void };

/** Cloudflare exposes the default edge cache on the standard cache storage object. */
declare const caches: { default: ContentCache };

/** The shell publisher reads only the descriptors that declare a release and its offline inventory. */
const date =
  '[1-9][0-9]{3}-(?:[1-9]|1[0-2])-(?:[1-9]|[12][0-9]|3[01])-(?:[0-9]|1[0-9]|2[0-3])[.](?:[0-9]|[1-5][0-9])[.](?:[0-9]|[1-5][0-9])';
const descriptor = new RegExp(
  `^/botzin/(?:assets/${date}/index[.]json|sim/${date}/release[.]json|offline/${date}/${date}[.]json|bootstrap-clients[.]sha256)$`,
  'u'
);

/**
 * The reset e-mail's four pictures. Mail clients fetch them with no Origin, Referer or fetch metadata, so these
 * immutable keys are the only public objects; the hash is the pictures' content hash.
 * spec: docs/specs/networking/accounts.md#password-reset
 */
const emailArt =
  /^\/botzin\/email\/[0-9a-f]{16}\/(?:logo|mascot|backdrop|steel)[.]png$/u;

/** Browser embeds can omit Origin. In that case only the game page's own Referer is accepted. */
const gameRequest = (request: Request, origin: string): boolean => {
  if (request.headers.get('Sec-Fetch-Mode') === 'navigate') return false;
  const stated = request.headers.get('Origin');
  if (stated !== null) return stated === origin;
  const referer = request.headers.get('Referer');
  if (
    !referer ||
    !['audio', 'image', 'video'].includes(
      request.headers.get('Sec-Fetch-Dest') ?? ''
    )
  )
    return false;
  try {
    return new URL(referer).origin === origin;
  } catch {
    return false;
  }
};

/** The cache stores complete immutable objects under their canonical GET URL. */
const cacheKey = (url: URL, headers?: Headers): Request =>
  new Request(url.origin + url.pathname, { headers });

/** Applies R2 object metadata to a complete, conditional or ranged representation. */
const objectResponse = (
  object: ContentObject | null,
  request: Request
): Response => {
  if (!object) return new Response(null, { status: 404 });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('ETag', object.httpEtag);
  headers.set('Last-Modified', object.uploaded.toUTCString());
  headers.set('Accept-Ranges', 'bytes');
  if (
    request.headers
      .get('If-None-Match')
      ?.split(',')
      .some((tag) =>
        ['*', object.httpEtag].includes(tag.trim().replace(/^W\//u, ''))
      )
  ) {
    void object.body?.cancel();
    return new Response(null, { headers, status: 304 });
  }
  let status = 200;
  let length = object.size;
  if (object.range && request.headers.has('Range')) {
    length = object.range.length;
    const start = object.range.offset;
    headers.set(
      'Content-Range',
      `bytes ${String(start)}-${String(start + length - 1)}/${String(object.size)}`
    );
    status = 206;
  }
  headers.set('Content-Length', String(length));
  return new Response(request.method === 'HEAD' ? null : object.body, {
    headers,
    status
  });
};

/** Reads from the private bucket and fills the edge cache only for complete immutable GETs. */
const objectRead = async (
  request: Request,
  env: ContentEnv,
  ctx: Context,
  url: URL,
  key: string,
  mutable: boolean,
  cache: ContentCache
) => {
  const ranged =
    request.headers.has('Range') &&
    !request.headers.has('If-Range') &&
    request.method === 'GET';
  if (!mutable) {
    const conditions = new Headers();
    for (const name of [
      'If-None-Match',
      'If-Modified-Since',
      ...(ranged ? ['Range'] : [])
    ]) {
      const value = request.headers.get(name);
      if (value) conditions.set(name, value);
    }
    const hit = await cache.match(cacheKey(url, conditions));
    if (hit) return { cacheState: 'HIT', response: hit };
  }
  let object;
  if (request.method === 'HEAD') object = await env.CONTENT.head(key);
  else if (ranged) {
    const summary = await env.CONTENT.head(key);
    if (!summary)
      return {
        cacheState: 'MISS',
        response: new Response(null, { status: 404 })
      };
    const range = /^bytes=(\d*)-(\d*)$/u.exec(
      request.headers.get('Range') ?? ''
    );
    if (range && (range[1] || range[2])) {
      const from = range[1]
        ? Number(range[1])
        : Math.max(0, summary.size - Number(range[2]));
      const to =
        range[1] && range[2]
          ? Math.min(Number(range[2]), summary.size - 1)
          : summary.size - 1;
      if (from > to || from >= summary.size)
        return {
          cacheState: 'MISS',
          response: new Response(null, {
            headers: { 'Content-Range': `bytes */${String(summary.size)}` },
            status: 416
          })
        };
      object = await env.CONTENT.get(key, {
        range: { length: to - from + 1, offset: from }
      });
    } else object = await env.CONTENT.get(key);
  } else object = await env.CONTENT.get(key);
  const response = objectResponse(object, request);
  if (!mutable && request.method === 'GET' && response.status === 200)
    ctx.waitUntil(cache.put(cacheKey(url), response.clone()));
  return { cacheState: mutable ? 'BYPASS' : 'MISS', response };
};

/** Serves the game and its offline installer. Authorization precedes every edge cache lookup. */
// spec: docs/specs/release/versions.md#serving
export default {
  /** Checks every caller before resolving any object or touching the shared edge cache. */
  async fetch(
    request: Request,
    env: ContentEnv,
    ctx: Context,
    cache?: ContentCache
  ): Promise<Response> {
    const url = new URL(request.url);
    let key;
    try {
      key = decodeURIComponent(url.pathname.slice(1));
    } catch {
      return new Response(null, { status: 400 });
    }
    const origin = env.GAME_ORIGIN;
    const publicArt =
      emailArt.test(url.pathname) && ['GET', 'HEAD'].includes(request.method);
    const fromGame = gameRequest(request, origin);
    const allowed = publicArt || fromGame;
    const metadata =
      request.headers.get('Sec-Fetch-Mode') !== 'navigate' &&
      descriptor.test(url.pathname) &&
      env.BOTZIN_CONTENT_METADATA_TOKEN &&
      request.headers.get('Authorization') ===
        `Bearer ${env.BOTZIN_CONTENT_METADATA_TOKEN}`;
    const headers = new Headers({
      'Cache-Control': 'private, no-store',
      Vary: 'Origin, Referer, Sec-Fetch-Dest, Sec-Fetch-Mode',
      'X-Botzin-Content-Host': 'cloudflare-r2'
    });
    if (!allowed && !metadata)
      return new Response(null, { headers, status: 403 });
    if (
      !key.startsWith('botzin/') ||
      key.split('/').some((part) => part.startsWith('.') || part.includes('\\'))
    )
      return new Response(null, { headers, status: 404 });
    if (fromGame) {
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Timing-Allow-Origin', origin);
      headers.set(
        'Access-Control-Expose-Headers',
        'ETag, Content-Range, Accept-Ranges'
      );
    }
    if (fromGame && request.method === 'OPTIONS') {
      headers.set('Access-Control-Allow-Methods', 'GET, HEAD');
      headers.set(
        'Access-Control-Allow-Headers',
        'Range, If-None-Match, If-Modified-Since, If-Range'
      );
      return new Response(null, { headers, status: 204 });
    }
    if (!['GET', 'HEAD'].includes(request.method))
      return new Response(null, { headers, status: 405 });
    const mutable =
      key.startsWith('botzin/sim/channels/') ||
      key === 'botzin/bootstrap-clients.sha256';
    const { cacheState, response } = await objectRead(
      request,
      env,
      ctx,
      url,
      key,
      mutable,
      cache ?? caches.default
    );
    const result = new Response(
      request.method === 'HEAD' ? null : response.body,
      response
    );
    if (!mutable && (response.ok || response.status === 304))
      headers.set('Cache-Control', 'private, max-age=31536000, immutable');
    headers.forEach((value, name) => {
      result.headers.set(name, value);
    });
    result.headers.set('X-Botzin-Cache', cacheState);
    result.headers.set('X-Content-Type-Options', 'nosniff');
    return result;
  }
};
